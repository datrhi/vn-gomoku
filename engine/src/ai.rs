use crate::board::{Board, Cell, SIZE};
use crate::eval::{evaluate, move_score};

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
            Self::Easy => 1,
            Self::Medium => 2,
            Self::Hard => 4,
            Self::Expert => 6,
            Self::Master => 10,
        }
    }
    pub fn candidate_radius(self) -> usize {
        if matches!(self, Self::Easy) { 1 } else { 2 }
    }
    pub fn max_candidates(self) -> usize {
        match self {
            Self::Easy | Self::Medium => 18,
            Self::Hard => 18,
            Self::Expert => 20,
            Self::Master => 24,
        }
    }
    pub fn noise_amplitude(self) -> i32 {
        match self {
            Self::Easy => 5000,
            Self::Medium => 800,
            _ => 0,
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
            Difficulty::Master => (90000, 2000.),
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
type Move = (usize, usize);

// One fixed table per request, shared across iterative-deepening iterations.
// Full keys are checked; collisions replace entries, never reuse other positions.
#[derive(Clone, Copy)]
struct Entry {
    key: u64,
    depth: usize,
    score: i32,
    bound: u8,
    best: Move,
}
struct Search {
    budget: Budget,
    table: Vec<Option<Entry>>,
    cap: usize,
}
impl Search {
    fn new(d: Difficulty) -> Self {
        Self {
            budget: Budget::new(d),
            table: vec![None; 1 << 16],
            cap: d.max_candidates(),
        }
    }
}
fn key(board: &Board, turn: Cell) -> u64 {
    board.hash()
        ^ (board.rule as u64).wrapping_mul(0x517cc1b727220a95)
        ^ if turn == Cell::Black {
            0xa0761d6478bd642f
        } else {
            0xe7037ed1a0b428db
        }
}
fn ordered(board: &mut Board, player: Cell, radius: usize) -> Vec<Move> {
    let mut moves = board.get_candidates(radius);
    let mut scores = Vec::with_capacity(moves.len());
    for &m in &moves {
        let own = move_score(board, m.0, m.1, player);
        let opp = move_score(board, m.0, m.1, player.opponent());
        scores.push((m, own + opp * 11 / 10));
    }
    scores.sort_by_key(|&(m, score)| (std::cmp::Reverse(score), m.1, m.0));
    moves.clear();
    moves.extend(scores.into_iter().map(|(m, _)| m));
    moves
}
fn wins(board: &mut Board, m: Move, player: Cell) -> bool {
    board.place(m.0, m.1, player).unwrap();
    let won = board.check_winner_at(m.0, m.1) == Some(player);
    board.undo(m.0, m.1);
    won
}
fn winning_moves(board: &mut Board, player: Cell) -> Vec<Move> {
    board
        .get_candidates(1)
        .into_iter()
        .filter(|&m| wins(board, m, player))
        .collect()
}

pub fn best_move(board: &Board, player: Cell, difficulty: Difficulty) -> Move {
    if board.move_count() == 0 {
        return (7, 7);
    }
    if board.is_full() {
        return (SIZE, SIZE);
    }
    let mut b = board.clone();
    if let Some(&m) = winning_moves(&mut b, player).first() {
        return m;
    }
    let threats = winning_moves(&mut b, player.opponent());
    let mut candidates = ordered(&mut b, player, difficulty.candidate_radius());
    // Caro may allow a defence at the far end of a five, not just its gap.
    // Keep every move that neutralizes ALL immediate threats, before pruning.
    if !threats.is_empty() {
        let mut safe = Vec::new();
        for &m in &candidates {
            b.place(m.0, m.1, player).unwrap();
            let defended = !threats
                .iter()
                .any(|&t| b.get(t.0, t.1) == Cell::Empty && wins(&mut b, t, player.opponent()));
            b.undo(m.0, m.1);
            if defended {
                safe.push(m);
            }
        }
        if safe.len() == 1 {
            return safe[0];
        }
        if !safe.is_empty() {
            candidates = safe;
        }
    }
    let mut best = candidates[0];
    if matches!(difficulty, Difficulty::Expert | Difficulty::Master) {
        // A separate tactical allowance leaves time for positional search even
        // when no continuous-four proof exists. Unknown is never called a win.
        let mut tactical = Budget::new(difficulty);
        tactical.limit /= 3;
        tactical.millis /= 3.;
        let depth = if matches!(difficulty, Difficulty::Master) {
            16
        } else {
            10
        };
        if let Some(m) = forcing_move(&mut b, player, depth, &mut tactical) {
            return m;
        }
    }
    candidates.truncate(difficulty.max_candidates());
    let mut search = Search::new(difficulty);
    for depth in 1..=difficulty.depth() {
        let mut iteration_best = best;
        let mut iteration_score = -WIN * 2;
        let mut finished = true;
        // Principal variation first, and carry root alpha between siblings.
        if let Some(i) = candidates.iter().position(|&m| m == best) {
            candidates.swap(0, i);
        }
        for &(x, y) in &candidates {
            b.place(x, y, player).unwrap();
            let result = negamax(
                &mut b,
                player.opponent(),
                depth - 1,
                -WIN * 2,
                if difficulty.noise_amplitude() == 0 {
                    -iteration_score
                } else {
                    WIN * 2
                },
                (x, y),
                1,
                4,
                &mut search,
            );
            b.undo(x, y);
            let Some(score) = result else {
                finished = false;
                break;
            };
            let score = -score + random_noise(difficulty.noise_amplitude());
            if score > iteration_score {
                iteration_score = score;
                iteration_best = (x, y);
            }
        }
        if !finished {
            break;
        }
        best = iteration_best;
        if iteration_score >= WIN - 225 {
            break;
        }
    }
    best
}

// Continuous-four search: only pursue attacks with a real legal winning
// continuation. Enumerate EVERY legal defender reply, including counter-wins
// and Caro end closures. Thus a found line is a proof, not a pattern guess.
// A depth/budget stop simply means no proof was found.
fn forcing_move(
    board: &mut Board,
    attacker: Cell,
    depth: usize,
    budget: &mut Budget,
) -> Option<Move> {
    if depth == 0 || budget.exhausted() {
        return None;
    }
    if let Some(&m) = winning_moves(board, attacker).first() {
        return Some(m);
    }
    for m in ordered(board, attacker, 2) {
        if budget.exhausted() {
            return None;
        }
        board.place(m.0, m.1, attacker).unwrap();
        let threats = winning_moves(board, attacker);
        let mut forced = !threats.is_empty();
        if forced {
            // All empty cells: no assumption about which Caro defences matter.
            'replies: for y in 0..SIZE {
                for x in 0..SIZE {
                    if board.get(x, y) != Cell::Empty {
                        continue;
                    }
                    if budget.exhausted() {
                        forced = false;
                        break 'replies;
                    }
                    board.place(x, y, attacker.opponent()).unwrap();
                    let counter_win = board.check_winner_at(x, y) == Some(attacker.opponent());
                    let still_wins = !counter_win
                        && threats.iter().any(|&t| {
                            board.get(t.0, t.1) == Cell::Empty && wins(board, t, attacker)
                        });
                    let continuation = !counter_win
                        && (still_wins
                            || forcing_move(board, attacker, depth - 1, budget).is_some());
                    board.undo(x, y);
                    if !continuation {
                        forced = false;
                        break 'replies;
                    }
                }
            }
        }
        board.undo(m.0, m.1);
        if forced {
            return Some(m);
        }
    }
    None
}

fn negamax(
    board: &mut Board,
    turn: Cell,
    depth: usize,
    mut alpha: i32,
    beta: i32,
    last: Move,
    ply: usize,
    extensions: usize,
    search: &mut Search,
) -> Option<i32> {
    if search.budget.exhausted() {
        return None;
    }
    if board.check_winner_at(last.0, last.1).is_some() {
        return Some(-WIN + ply as i32);
    }
    if board.is_full() {
        return Some(0);
    }
    let hash = key(board, turn);
    let slot = hash as usize & (search.table.len() - 1);
    let entry = search.table[slot].filter(|e| e.key == hash);
    // Mate values include root ply; the same position has the same ply in this
    // request (no passes/captures). Quiescence nodes aren't cached.
    if depth > 0 {
        if let Some(e) = entry {
            if e.depth >= depth
                && (e.bound == 0
                    || e.bound == 1 && e.score >= beta
                    || e.bound == 2 && e.score <= alpha)
            {
                return Some(e.score);
            }
        }
    }
    let own = winning_moves(board, turn);
    if !own.is_empty() {
        return Some(WIN - ply as i32 - 1);
    }
    let threats = winning_moves(board, turn.opponent());
    if depth == 0 && (threats.is_empty() || extensions == 0) {
        return Some(evaluate(board, turn));
    }
    let mut moves = ordered(board, turn, 2);
    if !threats.is_empty() {
        moves.retain(|&m| {
            board.place(m.0, m.1, turn).unwrap();
            let safe = !threats
                .iter()
                .any(|&t| board.get(t.0, t.1) == Cell::Empty && wins(board, t, turn.opponent()));
            board.undo(m.0, m.1);
            safe
        });
        if moves.is_empty() {
            return Some(-WIN + ply as i32 + 2);
        }
    } else {
        moves.truncate(search.cap);
    }
    if let Some(e) = entry {
        if let Some(i) = moves.iter().position(|&m| m == e.best) {
            moves.swap(0, i);
        }
    }
    let original_alpha = alpha;
    let mut value = -WIN * 2;
    let mut best = moves[0];
    for m in moves {
        board.place(m.0, m.1, turn).unwrap();
        let result = negamax(
            board,
            turn.opponent(),
            depth.saturating_sub(1),
            -beta,
            -alpha,
            m,
            ply + 1,
            if depth == 0 {
                extensions - 1
            } else {
                extensions
            },
            search,
        );
        board.undo(m.0, m.1);
        let score = -result?;
        if score > value {
            value = score;
            best = m;
        }
        alpha = alpha.max(value);
        if alpha >= beta {
            break;
        }
    }
    if depth > 0 {
        search.table[slot] = Some(Entry {
            key: hash,
            depth,
            score: value,
            bound: if value <= original_alpha {
                2
            } else if value >= beta {
                1
            } else {
                0
            },
            best,
        });
    }
    Some(value)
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
    #[test]
    fn forcing_search_finds_cross_four_and_does_not_mutate_board() {
        let mut b = Board::with_rule(1);
        for (x, y) in [(5, 7), (6, 7), (8, 7), (7, 5), (7, 6), (7, 8)] {
            b.place(x, y, Cell::Black).unwrap();
        }
        let hash = b.hash();
        let found = forcing_move(&mut b, Cell::Black, 8, &mut Budget::new(Difficulty::Master));
        assert!(found.is_some());
        assert_eq!(b.hash(), hash);
        assert_eq!(b.move_count(), 6);
        assert_eq!(best_move(&b, Cell::Black, Difficulty::Master), (7, 7));
    }
    #[test]
    fn counter_win_refutes_forcing_attack() {
        let mut b = Board::with_rule(4);
        for x in [5, 6, 7] {
            b.place(x, 7, Cell::Black).unwrap();
        }
        for x in [0, 1, 2, 3] {
            b.place(x, 0, Cell::White).unwrap();
        }
        assert_eq!(
            forcing_move(&mut b, Cell::Black, 6, &mut Budget::new(Difficulty::Expert)),
            None
        );
        assert_eq!(best_move(&b, Cell::Black, Difficulty::Master), (4, 0));
    }
    #[test]
    fn blocked_ends_and_overlines_are_not_tactical_wins() {
        for rule in 0..8 {
            let mut b = Board::with_rule(rule);
            for x in [4, 5, 7, 8] {
                b.place(x, 7, Cell::Black).unwrap();
            }
            for x in [3, 9] {
                b.place(x, 7, Cell::White).unwrap();
            }
            assert_eq!(
                winning_moves(&mut b, Cell::Black).contains(&(6, 7)),
                rule & 1 == 0
            );
            let mut b = Board::with_rule(rule);
            for x in [3, 4, 5, 7, 8] {
                b.place(x, 7, Cell::Black).unwrap();
            }
            assert_eq!(
                winning_moves(&mut b, Cell::Black).contains(&(6, 7)),
                rule & 4 != 0
            );
        }
    }
    #[test]
    fn caro_defence_can_close_the_far_end_instead_of_filling_the_gap() {
        let mut b = Board::with_rule(1);
        for x in [4, 5, 7, 8] {
            b.place(x, 7, Cell::White).unwrap();
        }
        b.place(3, 7, Cell::Black).unwrap();
        let threats = winning_moves(&mut b, Cell::White);
        assert_eq!(threats, vec![(6, 7)]);
        b.place(9, 7, Cell::Black).unwrap();
        assert!(winning_moves(&mut b, Cell::White).is_empty());
    }
    #[test]
    fn zobrist_is_order_independent_and_undo_restores_it() {
        let mut a = Board::new();
        let mut b = Board::new();
        a.place(3, 4, Cell::Black).unwrap();
        a.place(7, 8, Cell::White).unwrap();
        b.place(7, 8, Cell::White).unwrap();
        b.place(3, 4, Cell::Black).unwrap();
        assert_eq!(a.hash(), b.hash());
        assert_ne!(key(&a, Cell::Black), key(&a, Cell::White));
        a.undo(7, 8);
        a.undo(3, 4);
        assert_eq!(a.hash(), Board::new().hash());
        b.rule = 1;
        assert_ne!(key(&a, Cell::Black), key(&b, Cell::Black));
    }
    #[test]
    fn exhausted_proof_budget_returns_unknown_and_restores_board() {
        let mut b = Board::new();
        b.place(7, 7, Cell::Black).unwrap();
        let hash = b.hash();
        let mut budget = Budget::new(Difficulty::Master);
        budget.limit = 3;
        assert_eq!(forcing_move(&mut b, Cell::White, 16, &mut budget), None);
        assert_eq!(b.hash(), hash);
        assert_eq!(b.move_count(), 1);
    }
}
