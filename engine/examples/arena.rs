//! Line protocol for reproducible engine comparisons: `rule level move,move,...`.
use gomoku_engine::{
    ai::{Difficulty, best_move},
    board::{Board, Cell},
};
use std::io::{self, BufRead};
fn main() {
    for line in io::stdin().lock().lines() {
        let line = line.unwrap();
        let fields: Vec<_> = line.split_whitespace().collect();
        if fields.len() < 2 {
            continue;
        }
        let mut board = Board::with_rule(fields[0].parse().unwrap());
        let level = match fields[1] {
            "0" => Difficulty::Easy,
            "1" => Difficulty::Medium,
            "2" => Difficulty::Hard,
            "3" => Difficulty::Expert,
            _ => Difficulty::Master,
        };
        let mut turn = Cell::Black;
        if fields.len() > 2 {
            for m in fields[2].split(',') {
                let m: usize = m.parse().unwrap();
                board.place(m % 15, m / 15, turn).unwrap();
                turn = turn.opponent();
            }
        }
        let start = std::time::Instant::now();
        let (x, y) = best_move(&board, turn, level);
        println!("{} {}", y * 15 + x, start.elapsed().as_millis());
    }
}
