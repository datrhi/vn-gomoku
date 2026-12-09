use crate::board::{Board, Cell, SIZE};
const AXES: [(i32, i32); 4] = [(1, 0), (0, 1), (1, 1), (1, -1)];

fn at(board: &Board, x: i32, y: i32) -> Option<Cell> {
    if x >= 0 && y >= 0 && x < SIZE as i32 && y < SIZE as i32 {
        Some(board.get(x as usize, y as usize))
    } else {
        None
    }
}
// Five-cell windows detect broken threes/fours as well as consecutive runs.
// Reject windows that cannot become a win under the actual selected rules.
fn window(board: &Board, x: i32, y: i32, dx: i32, dy: i32, player: Cell) -> i32 {
    let mut count = 0;
    for i in 0..5 {
        match at(board, x + dx * i, y + dy * i) {
            Some(c) if c == player => count += 1,
            Some(Cell::Empty) => {}
            _ => return 0,
        }
    }
    let ends = [at(board, x - dx, y - dy), at(board, x + 5 * dx, y + 5 * dy)];
    if board.rule & 4 == 0 && ends.contains(&Some(player)) {
        return 0;
    }
    if board.rule & 1 != 0
        && ends
            .iter()
            .all(|&c| c == Some(player.opponent()) || c.is_none() && board.rule & 2 != 0)
    {
        return 0;
    }
    match count {
        5 => 1_000_000,
        4 => 12_000,
        3 => 800,
        2 => 60,
        1 => 4,
        _ => 0,
    }
}

pub fn evaluate(board: &Board, player: Cell) -> i32 {
    let mut score = 0;
    for y in 0..SIZE {
        for x in 0..SIZE {
            for (dx, dy) in AXES {
                score += window(board, x as i32, y as i32, dx, dy, player)
                    - window(board, x as i32, y as i32, dx, dy, player.opponent());
            }
            let bonus = 14 - (x as i32 - 7).abs() - (y as i32 - 7).abs();
            if board.get(x, y) == player {
                score += bonus;
            } else if board.get(x, y) == player.opponent() {
                score -= bonus;
            }
        }
    }
    // Heuristics must never be confused with a proven mate.
    score.clamp(-1_000_000, 1_000_000)
}

pub fn move_score(board: &mut Board, x: usize, y: usize, player: Cell) -> i32 {
    board.place(x, y, player).unwrap();
    if board.check_winner_at(x, y) == Some(player) {
        board.undo(x, y);
        return 2_000_000;
    }
    let mut score = 0;
    let mut forcing_axes = 0;
    for (dx, dy) in AXES {
        let mut axis = 0;
        for offset in 0..5 {
            axis += window(
                board,
                x as i32 - dx * offset,
                y as i32 - dy * offset,
                dx,
                dy,
                player,
            );
        }
        if axis >= 12_000 {
            forcing_axes += 1;
        }
        score += axis;
    }
    if forcing_axes >= 2 {
        score += 60_000;
    }
    board.undo(x, y);
    score + (14 - (x as i32 - 7).abs() - (y as i32 - 7).abs())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scores_center_and_longer_lines() {
        let mut b = Board::new();
        assert_eq!(evaluate(&b, Cell::Black), 0);
        b.place(7, 7, Cell::Black).unwrap();
        assert!(evaluate(&b, Cell::Black) > 0);
        b.place(8, 7, Cell::Black).unwrap();
        let two = evaluate(&b, Cell::Black);
        b.place(9, 7, Cell::Black).unwrap();
        assert!(evaluate(&b, Cell::Black) > two);
        assert_eq!(evaluate(&b, Cell::Black), -evaluate(&b, Cell::White));
    }
    #[test]
    fn broken_four_is_a_real_threat() {
        let mut b = Board::new();
        for x in [4, 5, 7, 8] {
            b.place(x, 7, Cell::Black).unwrap();
        }
        assert!(evaluate(&b, Cell::Black) >= 12_000);
        assert!(move_score(&mut b, 6, 7, Cell::Black) >= 2_000_000);
    }
    #[test]
    fn blocked_five_and_overline_are_not_scored_as_wins() {
        let mut b = Board::with_rule(1);
        for x in 4..9 {
            b.place(x, 7, Cell::Black).unwrap();
        }
        for x in [3, 9] {
            b.place(x, 7, Cell::White).unwrap();
        }
        assert!(evaluate(&b, Cell::Black).abs() < 1_000_000);
        let mut b = Board::with_rule(0);
        for x in [3, 4, 5, 7, 8] {
            b.place(x, 7, Cell::Black).unwrap();
        }
        assert!(move_score(&mut b, 6, 7, Cell::Black) < 2_000_000);
    }
}
