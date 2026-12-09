pub const SIZE: usize = 15;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cell {
    Empty,
    Black,
    White,
}

impl Cell {
    pub fn opponent(self) -> Self {
        match self {
            Cell::Black => Cell::White,
            Cell::White => Cell::Black,
            Cell::Empty => Cell::Empty,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Board {
    cells: [[Cell; SIZE]; SIZE],
    move_count: usize,
    pub rule: u8,
    hash: u64,
}

impl Board {
    pub fn new() -> Self {
        Self {
            cells: [[Cell::Empty; SIZE]; SIZE],
            move_count: 0,
            rule: 4,
            hash: 0,
        }
    }

    pub fn with_rule(rule: u8) -> Self {
        Self {
            rule,
            ..Self::new()
        }
    }

    pub fn get(&self, x: usize, y: usize) -> Cell {
        self.cells[y][x]
    }

    pub fn place(&mut self, x: usize, y: usize, stone: Cell) -> Result<(), &'static str> {
        if x >= SIZE || y >= SIZE || stone == Cell::Empty {
            return Err("out of bounds");
        }
        if self.cells[y][x] != Cell::Empty {
            return Err("cell occupied");
        }
        self.hash ^= stone_key(x, y, stone);
        self.cells[y][x] = stone;
        self.move_count += 1;
        Ok(())
    }

    pub fn undo(&mut self, x: usize, y: usize) {
        self.hash ^= stone_key(x, y, self.cells[y][x]);
        self.cells[y][x] = Cell::Empty;
        self.move_count -= 1;
    }

    pub fn is_full(&self) -> bool {
        self.move_count >= SIZE * SIZE
    }

    pub fn move_count(&self) -> usize {
        self.move_count
    }

    /// Check if placing at (x, y) created a win. Only examines the 4 lines
    /// through that cell — O(1) instead of O(n²).
    pub fn check_winner_at(&self, x: usize, y: usize) -> Option<Cell> {
        let cell = self.cells[y][x];
        if cell == Cell::Empty {
            return None;
        }
        let directions: [(i32, i32); 4] = [(1, 0), (0, 1), (1, 1), (1, -1)];
        for &(dx, dy) in &directions {
            if self.line_wins(x, y, dx, dy, cell) {
                return Some(cell);
            }
        }
        None
    }

    /// Full-board scan fallback (used only for undo/reset correctness).
    pub fn check_winner(&self) -> Option<Cell> {
        let directions = [(1, 0), (0, 1), (1, 1), (1, -1i32)];
        for y in 0..SIZE {
            for x in 0..SIZE {
                let cell = self.cells[y][x];
                if cell == Cell::Empty {
                    continue;
                }
                for &(dx, dy) in &directions {
                    if self.line_wins(x, y, dx, dy, cell) {
                        return Some(cell);
                    }
                }
            }
        }
        None
    }

    // Scan the entire maximal run: an overline must never be mistaken for five.
    // Board edges are not opponent stones and therefore do not block a Caro end.
    fn line_wins(&self, x: usize, y: usize, dx: i32, dy: i32, stone: Cell) -> bool {
        let mut count = 1;
        let mut blocked = 0;
        for sign in [-1, 1] {
            let mut nx = x as i32 + dx * sign;
            let mut ny = y as i32 + dy * sign;
            while nx >= 0 && nx < SIZE as i32 && ny >= 0 && ny < SIZE as i32 {
                let cell = self.get(nx as usize, ny as usize);
                if cell != stone {
                    if cell == stone.opponent() {
                        blocked += 1;
                    }
                    break;
                }
                count += 1;
                nx += dx * sign;
                ny += dy * sign;
            }
            if self.rule & 2 != 0 && (nx < 0 || nx >= SIZE as i32 || ny < 0 || ny >= SIZE as i32) {
                blocked += 1;
            }
        }
        let length_ok = if self.rule & 4 != 0 {
            count >= 5
        } else {
            count == 5
        };
        length_ok && (self.rule & 1 == 0 || blocked < 2)
    }

    /// Get cells near existing stones (for AI move candidate generation)
    pub fn get_candidates(&self, radius: usize) -> Vec<(usize, usize)> {
        let mut seen = [[false; SIZE]; SIZE];
        let mut candidates = Vec::new();

        for y in 0..SIZE {
            for x in 0..SIZE {
                if self.cells[y][x] == Cell::Empty {
                    continue;
                }
                let y_min = y.saturating_sub(radius);
                let y_max = (y + radius + 1).min(SIZE);
                let x_min = x.saturating_sub(radius);
                let x_max = (x + radius + 1).min(SIZE);
                for ny in y_min..y_max {
                    for nx in x_min..x_max {
                        if self.cells[ny][nx] == Cell::Empty && !seen[ny][nx] {
                            seen[ny][nx] = true;
                            candidates.push((nx, ny));
                        }
                    }
                }
            }
        }

        if candidates.is_empty() && !self.is_full() {
            candidates.push((SIZE / 2, SIZE / 2));
        }
        candidates
    }

    /// Incremental Zobrist key; rules and side-to-move are added by search.
    pub fn hash(&self) -> u64 {
        self.hash
    }

    pub fn cells(&self) -> &[[Cell; SIZE]; SIZE] {
        &self.cells
    }
}

// Deterministic SplitMix64 keys avoid a random table or extra WASM imports.
fn stone_key(x: usize, y: usize, stone: Cell) -> u64 {
    let mut z = ((y * SIZE + x) * 2 + if stone == Cell::Black { 1 } else { 2 }) as u64;
    z = z.wrapping_add(0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
    z ^ (z >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_new_board_is_empty() {
        let board = Board::new();
        for y in 0..SIZE {
            for x in 0..SIZE {
                assert_eq!(board.get(x, y), Cell::Empty);
            }
        }
    }

    #[test]
    fn test_place_stone() {
        let mut board = Board::new();
        assert!(board.place(7, 7, Cell::Black).is_ok());
        assert_eq!(board.get(7, 7), Cell::Black);
    }

    #[test]
    fn test_place_on_occupied() {
        let mut board = Board::new();
        board.place(7, 7, Cell::Black).unwrap();
        assert!(board.place(7, 7, Cell::White).is_err());
    }

    #[test]
    fn test_place_out_of_bounds() {
        let mut board = Board::new();
        assert!(board.place(15, 0, Cell::Black).is_err());
    }

    #[test]
    fn test_win_horizontal() {
        let mut board = Board::new();
        for x in 0..5 {
            board.place(x, 0, Cell::Black).unwrap();
        }
        assert_eq!(board.check_winner(), Some(Cell::Black));
    }

    #[test]
    fn test_win_vertical() {
        let mut board = Board::new();
        for y in 0..5 {
            board.place(0, y, Cell::Black).unwrap();
        }
        assert_eq!(board.check_winner(), Some(Cell::Black));
    }

    #[test]
    fn test_win_diagonal() {
        let mut board = Board::new();
        for i in 0..5 {
            board.place(i, i, Cell::Black).unwrap();
        }
        assert_eq!(board.check_winner(), Some(Cell::Black));
    }

    #[test]
    fn test_win_anti_diagonal() {
        let mut board = Board::new();
        for i in 0..5 {
            board.place(14 - i, i, Cell::Black).unwrap();
        }
        assert_eq!(board.check_winner(), Some(Cell::Black));
    }

    #[test]
    fn test_no_winner_four_in_a_row() {
        let mut board = Board::new();
        for x in 0..4 {
            board.place(x, 0, Cell::Black).unwrap();
        }
        assert_eq!(board.check_winner(), None);
    }

    #[test]
    fn test_is_full() {
        let board = Board::new();
        assert!(!board.is_full());
    }
}
