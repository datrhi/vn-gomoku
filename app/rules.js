export const SIZE = 15;
export const DEFAULT_RULE = Object.freeze({ blockedEnds: true, edgeBlocked: false, overline: false });
export function validateRule(rule) {
  if (!rule || ['blockedEnds','edgeBlocked','overline'].some(k => typeof rule[k] !== 'boolean')) throw Error('Luật chơi không hợp lệ.');
  return { blockedEnds: rule.blockedEnds, edgeBlocked: rule.edgeBlocked, overline: rule.overline };
}
export const ruleBits = rule => Number(rule.blockedEnds) | (Number(rule.edgeBlocked) << 1) | (Number(rule.overline) << 2);
export const ruleName = rule => rule.blockedEnds ? 'Caro · chặn hai đầu' : 'Caro · không xét chặn';
export function position(moves = [], rule = DEFAULT_RULE) {
  validateRule(rule);
  if (!Array.isArray(moves) || moves.length > SIZE * SIZE) throw Error('Ván cờ không hợp lệ.');
  const board = Array(SIZE * SIZE).fill(0);
  let winner = 0, line = [];
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    if (winner || !Number.isInteger(move) || move < 0 || move >= board.length || board[move]) throw Error('Lịch sử nước đi không hợp lệ.');
    const player = i % 2 + 1;
    board[move] = player;
    line = winningLine(board, move, rule);
    if (line.length) winner = player;
  }
  return { board, winner, line, draw: !winner && moves.length === board.length, turn: moves.length % 2 + 1 };
}
export function winningLine(board, move, rule) {
  return winningLines(board, move, rule)[0] || [];
}
function winningLines(board, move, rule) {
  const player = board[move];
  if (!player) return [];
  const lines = [];
  const x = move % SIZE, y = Math.floor(move / SIZE);
  for (const [dx, dy] of [[1,0],[0,1],[1,1],[1,-1]]) {
    const run = [move];
    let blocked = 0;
    for (const sign of [-1,1]) {
      let nx = x + dx * sign, ny = y + dy * sign;
      while (nx >= 0 && nx < SIZE && ny >= 0 && ny < SIZE) {
        const cell = board[ny * SIZE + nx];
        if (cell !== player) { if (cell && cell !== player) blocked++; break; }
        run.push(ny * SIZE + nx);
        nx += dx * sign; ny += dy * sign;
      }
      if (rule.edgeBlocked && (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE)) blocked++;
    }
    if ((rule.overline ? run.length >= 5 : run.length === 5) && (!rule.blockedEnds || blocked < 2)) lines.push(run);
  }
  return lines;
}
// Evaluate both sides regardless of whose turn it is, using the actual win rules.
// Work on a copy so previews never alter the board or the saved/online history.
export function winningThreats(board, rule) {
  const moves = [[], [], []], stones = new Set(), preview = [...board];
  for (let move = 0; move < preview.length; move++) {
    if (preview[move]) continue;
    for (const player of [1, 2]) {
      preview[move] = player;
      const lines = winningLines(preview, move, rule);
      if (lines.length) {
        moves[player].push(move);
        for (const line of lines) for (const stone of line) if (stone !== move) stones.add(stone);
      }
    }
    preview[move] = 0;
  }
  return { moves, stones };
}
export function canPlay(state, view, locked = false) {
  if (!state || view !== 'game' || locked) return false;
  const p = position(state.moves, state.rule);
  return !p.winner && !p.draw && (state.mode === 'local' || p.turn === state.human);
}
export function undoCount(state) {
  if (!state.moves.length) return 0;
  if (state.mode === 'local') return 1;
  const turn = state.moves.length % 2 + 1;
  // If AI has not replied, undo only the human move. Do not remove an AI opening.
  return turn === state.human ? (state.moves.length >= 2 ? 2 : 0) : 1;
}
