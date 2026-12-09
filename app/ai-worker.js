import init, { Game } from './wasm/gomoku_engine.js';
import { ruleBits } from './rules.js';
const ready = init();
self.onmessage = async ({ data }) => {
  let game;
  try {
    await ready;
    game = new Game(ruleBits(data.rule));
    for (const move of data.moves) {
      if (!game.play_move(move % 15, Math.floor(move / 15))) throw Error('Ván cờ gửi đến máy không hợp lệ.');
    }
    const result = game.ai_move(data.difficulty);
    if (!result) throw Error('Máy không tìm được nước đi.');
    self.postMessage({ id: data.id, move: result.y * 15 + result.x });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message || String(error) });
  } finally { game?.free(); }
};
