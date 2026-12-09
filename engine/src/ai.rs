use crate::board::{Board, Cell};
use crate::eval::evaluate;

#[derive(Clone, Copy, Debug)]
pub enum Difficulty {
    Easy,
    Medium,
    Hard,
    Expert,
    Master,
}

impl Difficulty {
    pub fn depth(self) -> usize {
        match self {
            Difficulty::Easy => 1,
            Difficulty::Medium => 2,
            Difficulty::Hard => 4,
            Difficulty::Expert => 6,
            Difficulty::Master => 8,
        }
    }

    pub fn candidate_radius(self) -> usize {
        match self {
            Difficulty::Easy => 1,
            Difficulty::Medium => 2,
            Difficulty::Hard => 2,
            Difficulty::Expert => 2,
            Difficulty::Master => 2,
        }
    }

    /// Max candidates to evaluate at each node — caps branching factor.
    /// With alpha-beta, effective nodes ≈ max_candidates^(depth/2).
    pub fn max_candidates(self) -> usize {
        match self {
            Difficulty::Easy => usize::MAX,
            Difficulty::Medium => usize::MAX,
            Difficulty::Hard => 15,
            Difficulty::Expert => 10,
            Difficulty::Master => 8,
        }
    }

    /// Noise amplitude added to move scores — higher means more mistakes.
    pub fn noise_amplitude(self) -> i32 {
        match self {
            Difficulty::Easy => 5000,
            Difficulty::Medium => 800,
            Difficulty::Hard => 0,
            Difficulty::Expert => 0,
            Difficulty::Master => 0,
        }
    }
}

/// Generate a random noise value in [-amplitude, +amplitude].
fn random_noise(amplitude: i32) -> i32 {
    if amplitude == 0 {
        return 0;
    }
    #[cfg(target_arch = "wasm32")]
    {
        ((js_sys::Math::random() * 2.0 - 1.0) * amplitude as f64) as i32
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let c = COUNTER.fetch_add(1, Ordering::Relaxed);
        let hash = c.wrapping_mul(2654435761) ^ c.wrapping_mul(2246822519).rotate_right(16);
        ((hash % (2 * amplitude as usize + 1)) as i32) - amplitude
    }
}

// Iterative deepening is bounded by both time and nodes. A Web Worker can be
// terminated by the UI for undo/new-game; no unfinished result crosses games.
struct Budget {
    nodes: usize,
    limit: usize,
    millis: f64,
    #[cfg(target_arch = "wasm32")]
    start: f64,
    #[cfg(not(target_arch = "wasm32"))]
    start: std::time::Instant,
}
impl Budget {
    fn new(d: Difficulty) -> Self {
        let (limit, millis) = match d {
            Difficulty::Easy => (500, 100.),
            Difficulty::Medium => (3000, 250.),
            Difficulty::Hard => (12000, 650.),
            Difficulty::Expert => (35000, 1200.),
            Difficulty::Master => (70000, 2000.),
        };
        Self {
            nodes: 0,
            limit,
            millis,
            #[cfg(target_arch = "wasm32")]
            start: js_sys::Date::now(),
            #[cfg(not(target_arch = "wasm32"))]
            start: std::time::Instant::now(),
        }
    }
    fn exhausted(&mut self) -> bool {
        self.nodes += 1;
        if self.nodes >= self.limit {
            return true;
        }
        if self.nodes % 64 != 0 {
            return false;
        }
        #[cfg(target_arch = "wasm32")]
        let elapsed = js_sys::Date::now() - self.start;
        #[cfg(not(target_arch = "wasm32"))]
        let elapsed = self.start.elapsed().as_secs_f64() * 1000.;
        elapsed >= self.millis
    }
}
const WIN: i32 = 10_000_000;
pub fn best_move(board: &Board, player: Cell, difficulty: Difficulty) -> (usize, usize) {
    if board.move_count() == 0 {
        return (7, 7);
    }
    let mut candidates = board.get_candidates(difficulty.candidate_radius());
    if candidates.is_empty() {
        return (SIZE_SENTINEL, SIZE_SENTINEL);
    }
    // Scan all tactical candidates before truncating: always win or block a
    // single immediate threat, including at Easy and near board boundaries.
    let mut block = None;
    let mut b = board.clone();
    for &(x, y) in &candidates {
        b.place(x, y, player).unwrap();
        let won = b.check_winner_at(x, y) == Some(player);
        b.undo(x, y);
        if won {
            return (x, y);
        }
        b.place(x, y, player.opponent()).unwrap();
        if b.check_winner_at(x, y) == Some(player.opponent()) {
            block = Some((x, y));
        }
        b.undo(x, y);
    }
    if let Some(m) = block {
        return m;
    }
    candidates.sort_by_cached_key(|&(x, y)| std::cmp::Reverse(quick_score(board, x, y, player)));
    let cap = difficulty.max_candidates().min(18);
    candidates.truncate(cap);
    let mut best = candidates[0];
    let mut budget = Budget::new(difficulty);
    for depth in 1..=difficulty.depth() {
        let mut iteration_best = best;
        let mut iteration_score = -WIN * 2;
        let mut finished = true;
        for &(x, y) in &candidates {
            b.place(x, y, player).unwrap();
            let result = minimax(
                &mut b,
                depth - 1,
                -WIN * 2,
                WIN * 2,
                false,
                player,
                (x, y),
                cap,
                &mut budget,
            );
            b.undo(x, y);
            let Some(score) = result else {
                finished = false;
                break;
            };
            let score = score + random_noise(difficulty.noise_amplitude());
            if score > iteration_score {
                iteration_score = score;
                iteration_best = (x, y);
            }
        }
        if !finished {
            break;
        }
        best = iteration_best;
        if iteration_score >= WIN {
            break;
        }
    }
    best
}
const SIZE_SENTINEL: usize = 15;
fn minimax(
    board: &mut Board,
    depth: usize,
    mut alpha: i32,
    mut beta: i32,
    maximizing: bool,
    ai_player: Cell,
    last: (usize, usize),
    cap: usize,
    budget: &mut Budget,
) -> Option<i32> {
    if budget.exhausted() {
        return None;
    }
    if let Some(winner) = board.check_winner_at(last.0, last.1) {
        return Some(if winner == ai_player {
            WIN + depth as i32
        } else {
            -WIN - depth as i32
        });
    }
    if board.is_full() {
        return Some(0);
    }
    if depth == 0 {
        return Some(evaluate(board, ai_player));
    }
    let turn = if maximizing {
        ai_player
    } else {
        ai_player.opponent()
    };
    let mut candidates = board.get_candidates(2);
    candidates.sort_by_cached_key(|&(x, y)| std::cmp::Reverse(quick_score(board, x, y, turn)));
    candidates.truncate(cap);
    let mut value = if maximizing { -WIN * 2 } else { WIN * 2 };
    for (x, y) in candidates {
        board.place(x, y, turn).unwrap();
        let result = minimax(
            board,
            depth - 1,
            alpha,
            beta,
            !maximizing,
            ai_player,
            (x, y),
            cap,
            budget,
        );
        board.undo(x, y);
        let score = result?;
        if maximizing {
            value = value.max(score);
            alpha = alpha.max(value);
        } else {
            value = value.min(score);
            beta = beta.min(value);
        }
        if beta <= alpha {
            break;
        }
    }
    Some(value)
}

/// Quick heuristic for move ordering — scores a candidate move by checking
/// how it extends friendly lines and blocks opponent lines through this cell.
/// Runs in O(1) per candidate (bounded by 4 directions × up to 4 steps each).
fn quick_score(board: &Board, x: usize, y: usize, player: Cell) -> i32 {
    let mut score = 0i32;
    let opponent = player.opponent();
    // Check each of 4 axes through (x,y) — count consecutive stones in both directions
    let axes: [(i32, i32); 4] = [(1, 0), (0, 1), (1, 1), (1, -1)];
    for &(dx, dy) in &axes {
        // Count friendly stones extending through this cell
        let own = count_consecutive(board, x, y, dx, dy, player)
            + count_consecutive(board, x, y, -dx, -dy, player);
        // Count opponent stones this cell would block
        let opp = count_consecutive(board, x, y, dx, dy, opponent)
            + count_consecutive(board, x, y, -dx, -dy, opponent);
        // Prioritize: 4-in-a-row > blocking 4 > 3-in-a-row > blocking 3 > ...
        score += match own {
            4.. => 10000, // completing a five
            3 => 1000,    // making an open four
            2 => 100,     // making a three
            1 => 10,
            _ => 0,
        };
        score += match opp {
            4.. => 9000, // must block opponent's five
            3 => 900,    // block opponent's four
            2 => 80,     // block opponent's three
            1 => 5,
            _ => 0,
        };
    }
    // Center preference (tiebreaker)
    score += (7 - (x as i32 - 7).abs() + 7 - (y as i32 - 7).abs()) / 2;
    score
}

/// Count consecutive stones of `stone` color starting from (x,y) in direction (dx,dy),
/// NOT counting (x,y) itself.
fn count_consecutive(board: &Board, x: usize, y: usize, dx: i32, dy: i32, stone: Cell) -> i32 {
    let mut count = 0;
    let mut nx = x as i32 + dx;
    let mut ny = y as i32 + dy;
    while nx >= 0 && nx < 15 && ny >= 0 && ny < 15 && board.get(nx as usize, ny as usize) == stone {
        count += 1;
        nx += dx;
        ny += dy;
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{Board, Cell};

    #[test]
    fn test_ai_returns_valid_move() {
        let mut board = Board::new();
        board.place(7, 7, Cell::Black).unwrap();
        let (x, y) = best_move(&board, Cell::White, Difficulty::Easy);
        assert!(x < 15 && y < 15);
        assert_eq!(board.get(x, y), Cell::Empty);
    }

    #[test]
    fn test_ai_takes_winning_move() {
        let mut board = Board::new();
        // White has 4 in a row, needs to complete
        board.place(0, 0, Cell::White).unwrap();
        board.place(1, 0, Cell::White).unwrap();
        board.place(2, 0, Cell::White).unwrap();
        board.place(3, 0, Cell::White).unwrap();
        // Black stones elsewhere
        board.place(7, 7, Cell::Black).unwrap();
        board.place(8, 7, Cell::Black).unwrap();

        let (x, y) = best_move(&board, Cell::White, Difficulty::Medium);
        assert_eq!((x, y), (4, 0), "AI should complete the five");
    }

    #[test]
    fn test_ai_blocks_opponent_four() {
        let mut board = Board::new();
        // Black has half-four along the board edge (only one open end at (4,0))
        board.place(0, 0, Cell::Black).unwrap();
        board.place(1, 0, Cell::Black).unwrap();
        board.place(2, 0, Cell::Black).unwrap();
        board.place(3, 0, Cell::Black).unwrap();

        let (x, y) = best_move(&board, Cell::White, Difficulty::Medium);
        assert_eq!((x, y), (4, 0), "AI should block at (4,0), got ({x},{y})");
    }

    #[test]
    fn test_first_move_center() {
        let board = Board::new();
        let (x, y) = best_move(&board, Cell::Black, Difficulty::Easy);
        assert_eq!((x, y), (7, 7), "First move should be center");
    }

    /// Strength test: Master must block an open-three that Hard also blocks.
    #[test]
    fn test_master_blocks_open_three() {
        let mut board = Board::new();
        // Black open three at row 7: (5,7)(6,7)(7,7) with both ends open
        board.place(5, 7, Cell::Black).unwrap();
        board.place(6, 7, Cell::Black).unwrap();
        board.place(7, 7, Cell::Black).unwrap();
        // White stones elsewhere
        board.place(0, 0, Cell::White).unwrap();
        board.place(1, 1, Cell::White).unwrap();

        let hard_move = best_move(&board, Cell::White, Difficulty::Hard);
        let master_move = best_move(&board, Cell::White, Difficulty::Master);
        // Both must block — either (4,7) or (8,7)
        assert!(
            hard_move == (4, 7) || hard_move == (8, 7),
            "Hard should block open-three, got ({},{})",
            hard_move.0,
            hard_move.1
        );
        assert!(
            master_move == (4, 7) || master_move == (8, 7),
            "Master should block open-three, got ({},{})",
            master_move.0,
            master_move.1
        );
    }
}
