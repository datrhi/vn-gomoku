import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveGame,readSave,preserveSave,SAVE_KEY,RECOVERY_KEY } from '../app/game-storage.js';
import { DEFAULT_RULE } from '../app/rules.js';
import { AIClient } from '../app/ai-client.js';
const memory=()=>{const entries=new Map();return {getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v)};};
test('save/restoration preserves rules, side, difficulty, moves and elapsed time; corrupt data is backed up',()=>{
  const storage=memory(),state={schema:1,mode:'bot',rule:{...DEFAULT_RULE,edgeBlocked:true},human:2,difficulty:4,moves:[112,113],elapsed:123};
  saveGame(state,storage);assert.deepEqual(readSave(storage),state);
  storage.setItem(SAVE_KEY,'broken');assert.throws(()=>readSave(storage));preserveSave(storage);assert.equal(storage.getItem(RECOVERY_KEY),'broken');
  for(const patch of [{schema:2},{moves:[0,0]},{difficulty:9},{human:3},{elapsed:-1},{rule:{}}])assert.throws(()=>saveGame({...state,...patch},storage));
  assert.throws(()=>saveGame(state,{setItem(){throw Error('quota');}}));
});
test('cancelling a worker rejects pending work and stale responses cannot complete another game',async()=>{
  const workers=[];const ai=new AIClient(()=>{const w={postMessage(data){this.data=data;},terminate(){this.terminated=true;}};workers.push(w);return w;});
  const state={moves:[112],rule:DEFAULT_RULE,difficulty:2};
  const first=ai.think(state);const old=workers[0];const rejected=assert.rejects(first,{name:'AbortError'});ai.cancel();await rejected;assert(old.terminated);
  const second=ai.think(state);old.onmessage({data:{id:old.data.id,move:7}});
  workers[1].onmessage({data:{id:workers[1].data.id,move:113}});assert.equal(await second,113);assert(workers[1].terminated);
});

test('timed save preserves remaining seconds, old saves stay unlimited, invalid clocks cannot load',()=>{
  const storage=memory();
  const state={schema:1,mode:'local',rule:DEFAULT_RULE,human:1,difficulty:1,moves:[112],elapsed:5,turnSeconds:20,turnRemaining:7.5};
  saveGame(state,storage);assert.deepEqual(readSave(storage),state);
  for(const patch of [{turnSeconds:-1},{turnSeconds:1.5},{turnRemaining:-1},{turnRemaining:21},{turnRemaining:Infinity},{turnRemaining:null}])assert.throws(()=>saveGame({...state,...patch},storage));
});
