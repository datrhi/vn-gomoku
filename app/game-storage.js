import { position, validateRule } from './rules.js';
import { validateTurnSeconds } from './turn-clock.js';
export const SAVE_KEY = 'vn-gomoku-game-v1';
export const RECOVERY_KEY = `${SAVE_KEY}-recovery`;
export function validateSave(value) {
  if (!value || value.schema !== 1 || !['local','bot'].includes(value.mode)
    || ![1,2].includes(value.human) || !Number.isInteger(value.difficulty) || value.difficulty < 0 || value.difficulty > 4
    || !Number.isFinite(value.elapsed) || value.elapsed < 0) throw Error('Không đọc được ván đã lưu.');
  position(value.moves, value.rule);
  const turnSeconds = validateTurnSeconds(value.turnSeconds);
  const turnRemaining = value.turnRemaining === undefined ? turnSeconds : value.turnRemaining;
  if (!Number.isFinite(turnRemaining) || turnRemaining < 0 || turnRemaining > turnSeconds) throw Error('Đồng hồ ván đã lưu không hợp lệ.');
  return { schema: 1, mode: value.mode, rule: validateRule(value.rule), human: value.human, difficulty: value.difficulty,
    moves: [...value.moves], elapsed: value.elapsed,
    ...(value.turnSeconds !== undefined ? { turnSeconds, turnRemaining } : {}) };
}
export function readSave(storage = localStorage) {
  const raw = storage.getItem(SAVE_KEY);
  return raw === null ? null : validateSave(JSON.parse(raw));
}
export function saveGame(state, storage = localStorage) {
  const record = validateSave(state);
  storage.setItem(SAVE_KEY, JSON.stringify(record));
}
export function preserveSave(storage = localStorage) {
  const raw = storage.getItem(SAVE_KEY);
  if (raw !== null) storage.setItem(RECOVERY_KEY, raw);
}
