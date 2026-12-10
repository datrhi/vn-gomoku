import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTurnNotifier} from '../app/turn-notice.js';
function fixture(){
  const shown=[],vibrations=[];
  const notifier=createTurnNotifier({show:(...args)=>shown.push(args),hide(){},vibrate:()=>vibrations.push(true)});
  const update=(moves,patch={})=>notifier.update({key:'room:1',moves,turn:moves.length%2+1,human:1,local:false,ended:false,available:true,visible:true,...patch});
  return {notifier,shown,vibrations,update};
}
test('opening turn is announced; only new opponent moves vibrate, never duplicate snapshots or own moves',()=>{
  const f=fixture();f.update([]);assert.deepEqual(f.shown,[['Đến lượt bạn',1]]);assert.equal(f.vibrations.length,0);
  f.update([112]);assert.equal(f.shown.length,1);assert.equal(f.vibrations.length,0);
  f.update([112,113]);assert.equal(f.shown.length,2);assert.equal(f.vibrations.length,1);
  f.update([112,113]);f.update([112,113]);assert.equal(f.shown.length,2);assert.equal(f.vibrations.length,1);
});
test('initial restoration and repeated reconnects never replay historical haptics',()=>{
  const f=fixture();f.update([112,113]);assert.equal(f.vibrations.length,0);
  f.update([112,113],{available:false});f.update([112,113]);assert.equal(f.shown.length,2);assert.equal(f.vibrations.length,0);
  f.update([112,113,114,115]);assert.equal(f.vibrations.length,1);
  f.update([112,113,114,115]);assert.equal(f.vibrations.length,1);
});
test('background opponent move is announced and vibrates once when the game becomes visible',()=>{
  const f=fixture();f.update([112]);f.update([112,113],{visible:false});assert.equal(f.vibrations.length,0);
  f.update([112,113]);assert.deepEqual(f.shown,[['Đến lượt bạn',1]]);assert.equal(f.vibrations.length,1);
  f.update([112,113]);assert.equal(f.vibrations.length,1);
});
test('winning opponent move vibrates without falsely announcing another turn',()=>{
  const f=fixture();f.update([112]);f.update([112,113],{ended:true});
  assert.equal(f.vibrations.length,1);assert.equal(f.shown.length,0);
});
test('local turns name X/O, undo never vibrates, new matches and reset clear history',()=>{
  const f=fixture();f.update([],{local:true});f.update([112],{local:true});
  assert.deepEqual(f.shown,[['Đến lượt X',1],['Đến lượt O',2]]);assert.equal(f.vibrations.length,1);
  f.update([],{local:true});assert.equal(f.vibrations.length,1);
  f.update([],{key:'room:2'});assert.equal(f.vibrations.length,1);
  f.notifier.reset();f.update([112,113]);assert.equal(f.vibrations.length,1);
});
test('an old background alert is discarded when a newer own timeout has already consumed the turn',()=>{
  const f=fixture();f.update([112]);f.update([112,113],{visible:false});
  f.update([112,113,114],{visible:false});f.update([112,113,114]);
  assert.equal(f.vibrations.length,0);assert.equal(f.shown.length,0);
});
