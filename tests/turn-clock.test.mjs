import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timeoutMove,validateTurnSeconds} from '../app/turn-clock.js';
test('timeout prefers a valid preview, otherwise chooses only empty squares, including the final square',()=>{
  const board=Array(225).fill(1);board[17]=0;board[224]=0;
  assert.equal(timeoutMove(board,17,()=>0.99),17);
  assert.equal(timeoutMove(board,-1,()=>0),17);
  assert.equal(timeoutMove(board,0,()=>0.99),224);
  assert.equal(timeoutMove(board,225,()=>0),17);
  board[17]=2;assert.equal(timeoutMove(board,-1),224);
  board[224]=2;assert.equal(timeoutMove(board,-1),-1);
  assert.equal(validateTurnSeconds(),0);
});
