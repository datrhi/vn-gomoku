import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { position, winningLine, DEFAULT_RULE, ruleBits, undoCount } from '../app/rules.js';
import { initSync, Game } from '../app/wasm/gomoku_engine.js';
initSync({module:readFileSync(new URL('../app/wasm/gomoku_engine_bg.wasm',import.meta.url))});
const interleave=(xs,os)=>xs.flatMap((x,i)=>i<os.length?[x,os[i]]:[x]);
const blocked=interleave([109,110,111,112,113],[108,114,210,212]);
const edge=interleave([0,1,2,3,4],[5,210,212,214]);
const overline=interleave([0,1,2,4,5,3],[210,212,214,216,218]);
test('exact five, blocked ends, board edge and overline use the selected rules',()=>{
  assert.equal(position(blocked).winner,0);
  assert.equal(position(blocked,{...DEFAULT_RULE,blockedEnds:false}).winner,1);
  assert.equal(position(edge).winner,1);
  assert.equal(position(edge,{...DEFAULT_RULE,edgeBlocked:true}).winner,0);
  assert.equal(position(overline).winner,0);
  assert.equal(position(overline,{...DEFAULT_RULE,overline:true}).winner,1);
  for(const xs of [[0,15,30,45,60],[0,16,32,48,64],[14,28,42,56,70]]) {
    assert.equal(position(interleave(xs,[210,212,214,216])).winner,1);
  }
  assert.throws(()=>position([0,0]));assert.throws(()=>position([-1]));assert.throws(()=>position([1.5]));
  assert.throws(()=>position([...edge,99]));
});
test('JavaScript and actual WASM agree for every rule combination and randomized legal games',()=>{
  let seed=93;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
  for(let bits=0;bits<8;bits++) {
    const rule={blockedEnds:!!(bits&1),edgeBlocked:!!(bits&2),overline:!!(bits&4)};
    for(const moves of [blocked,edge,overline,...Array.from({length:20},()=>{
      const empty=Array.from({length:225},(_,i)=>i),history=[];
      while(empty.length&&history.length<100) {history.push(empty.splice(random()%empty.length,1)[0]);if(position(history,rule).winner)break;}
      return history;
    })]) {
      const game=new Game(ruleBits(rule));const legal=[];
      try {
        for(const move of moves) {
          const p=position(legal,rule); if(p.winner||p.draw)break;
          assert.equal(game.play_move(move%15,Math.floor(move/15)),true);legal.push(move);
          const expected=position(legal,rule);
          assert.deepEqual(game.get_board(),expected.board);
          assert.equal(game.get_winner(),expected.winner===1?'black':expected.winner===2?'white':null);
        }
      } finally {game.free();}
    }
  }
});
test('WASM bot takes a win, blocks a threat at all five levels, and rejects occupied cells',()=>{
  const history=interleave([0,1,2,3],[210,212,214,216]); // O must block X at 4
  for(let level=0;level<5;level++) {
    const g=new Game(1);
    try {
      for(const move of history)assert(g.play_move(move%15,Math.floor(move/15)));
      assert.equal(g.play_move(0,0),false);
      // This position is X to play: X should win immediately.
      const result=g.ai_move(level);assert.equal(result.y*15+result.x,4);assert.equal(result.winner,'black');
      assert.equal(g.ai_move(level),null);
    }finally{g.free();}
    const b=new Game(1);
    try {
      for(const move of history.slice(0,-1))b.play_move(move%15,Math.floor(move/15));
      const result=b.ai_move(level);assert.equal(result.y*15+result.x,4);
    }finally{b.free();}
  }
});
test('undo handles local, human-first, bot-first, and a cancelled bot reply',()=>{
  assert.equal(undoCount({mode:'local',moves:[0,1],human:1}),1);
  assert.equal(undoCount({mode:'bot',moves:[0],human:1}),1);
  assert.equal(undoCount({mode:'bot',moves:[0,1],human:1}),2);
  assert.equal(undoCount({mode:'bot',moves:[112],human:2}),0);
  assert.equal(undoCount({mode:'bot',moves:[112,111],human:2}),1);
  assert.equal(undoCount({mode:'bot',moves:[112,111,110],human:2}),2);
});
