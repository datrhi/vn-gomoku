import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RULE, SIZE, winningThreats } from '../app/rules.js';

function boardWith(xs, os = []) {
  const board = Array(SIZE * SIZE).fill(0);
  for (const i of xs) board[i] = 1;
  for (const i of os) board[i] = 2;
  return board;
}
const sorted = values => [...values].sort((a,b)=>a-b);

test('both sides have public winning destinations and bold stones, without mutating the board', () => {
  const board = Object.freeze(boardWith([108,109,110,111], [153,154,155,156]));
  const threats = winningThreats(board, DEFAULT_RULE);
  assert.deepEqual(threats.moves[1], [107,112]);
  assert.deepEqual(threats.moves[2], [152,157]);
  assert.deepEqual(sorted(threats.stones), [108,109,110,111,153,154,155,156]);
  assert.equal(board[112], 0);
  assert.equal(winningThreats(boardWith([108,109,110]), DEFAULT_RULE).stones.size, 0);
});

test('a four can be completed horizontally, vertically, diagonally or across a gap', () => {
  for (const step of [1,15,16,14]) for (let gap=0; gap<5; gap++) {
    const line = Array.from({length:5},(_,i)=>64+i*step);
    const stones = line.filter((_,i)=>i!==gap);
    const threats = winningThreats(boardWith(stones), DEFAULT_RULE);
    assert(threats.moves[1].includes(line[gap]), `step ${step}, gap ${gap}`);
    assert.deepEqual(sorted(threats.stones), sorted(stones));
  }
});

test('all eight rule combinations respect two blocked ends, board edges and overlines', () => {
  for (let bits=0; bits<8; bits++) {
    const rule = {blockedEnds:!!(bits&1),edgeBlocked:!!(bits&2),overline:!!(bits&4)};
    const blocked = winningThreats(boardWith([109,110,112,113],[108,114]),rule);
    assert.equal(blocked.moves[1].includes(111), !rule.blockedEnds);
    assert.equal(blocked.stones.has(109), !rule.blockedEnds);
    const edge = winningThreats(boardWith([0,1,2,3],[5]),rule);
    assert.equal(edge.moves[1].includes(4), !(rule.blockedEnds && rule.edgeBlocked));
    assert.equal(edge.stones.has(0), !(rule.blockedEnds && rule.edgeBlocked));
    const long = winningThreats(boardWith([108,109,111,112,113]),rule);
    assert.equal(long.moves[1].includes(110), rule.overline);
  }
});

test('an edge alone leaves one end open, and occupied cells cannot be winning destinations', () => {
  const threats = winningThreats(boardWith([0,1,2,3]), {...DEFAULT_RULE,edgeBlocked:true});
  assert.deepEqual(threats.moves[1], [4]);
  const blocked = winningThreats(boardWith([108,109,110,111],[107,112]), DEFAULT_RULE);
  assert.deepEqual(blocked.moves[1], []);
  assert.equal(blocked.stones.size, 0);
});

test('one destination can win for both sides; all intersecting winning lines are bold', () => {
  const xs=[108,109,110,111], os=[52,67,82,97];
  const threats = winningThreats(boardWith(xs,os),DEFAULT_RULE);
  assert(threats.moves[1].includes(112));
  assert(threats.moves[2].includes(112));
  assert.deepEqual(sorted(threats.stones), sorted([...xs,...os]));
  const cross = winningThreats(boardWith([...xs,...os]),DEFAULT_RULE);
  assert(cross.moves[1].includes(112));
  assert.deepEqual(sorted(cross.stones),sorted([...xs,...os]));
});
