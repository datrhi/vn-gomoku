import { position, validateRule } from './rules.js';
export const SAVE_KEY = 'vn-gomoku-game-v1';
export const RECOVERY_KEY = `${SAVE_KEY}-recovery`;
export function validateSave(value) {
  if (!value || value.schema !== 1 || !['local','bot'].includes(value.mode)
    || ![1,2].includes(value.human) || !Number.isInteger(value.difficulty) || value.difficulty < 0 || value.difficulty > 4
    || !Number.isFinite(value.elapsed) || value.elapsed < 0) throw Error('Không đọc được ván đã lưu.');
  position(value.moves, value.rule);
  return { schema: 1, mode: value.mode, rule: validateRule(value.rule), human: value.human, difficulty: value.difficulty,
    moves: [...value.moves], elapsed: value.elapsed };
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
