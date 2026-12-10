import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaroRoom } from '../worker/rooms.js';
import { DEFAULT_RULE } from '../app/rules.js';
function socket(role){return{readyState:1,attachment:{role,lastPing:Date.now()},messages:[],deserializeAttachment(){return this.attachment;},serializeAttachment(v){this.attachment=v;},send(s){this.messages.push(JSON.parse(s));},close(code){this.closed=code;this.readyState=3;}};}
async function fixture(turnSeconds){
  const data=new Map(),sockets=[];let alarm;
  const storage={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),deleteAll:async()=>data.clear(),deleteAlarm:async()=>{alarm=null;},setAlarm:async v=>{alarm=v;}};
  const ctx={storage,getWebSockets:()=>sockets};const room=new CaroRoom(ctx);
  const created=await room.fetch(new Request('https://room/create',{method:'POST',body:JSON.stringify({code:'ABC234',rule:DEFAULT_RULE,turnSeconds})}));assert.equal(created.status,200);
  const host=socket('host');sockets.push(host);
  const joined=await room.fetch(new Request('https://room/join',{method:'POST'}));assert.equal(joined.status,200);
  const guest=socket('guest');sockets.push(guest);
  const send=(ws,data)=>room.webSocketMessage(ws,JSON.stringify(data));
  return{room,ctx,data,sockets,host,guest,send,get alarm(){return alarm;}};
}
test('room is authoritative: host start, turn/occupancy/range checks and no private tokens in broadcasts',async()=>{
  const f=await fixture();
  await f.send(f.guest,{type:'start'});assert.equal(f.guest.messages.at(-1).type,'error');
  await f.send(f.host,{type:'start'});assert.equal(f.room.room.phase,'playing');
  await f.send(f.guest,{type:'move',move:0});assert.equal(f.room.room.moves.length,0);
  await f.send(f.host,{type:'move',move:0});assert.deepEqual(f.room.room.moves,[0]);
  for(const move of [0,-1,225,1.5,'1'])await f.send(f.guest,{type:'move',move});assert.equal(f.room.room.moves.length,1);
  await f.send(f.guest,{type:'move',move:1});assert.deepEqual(f.room.room.moves,[0,1]);
  const snapshot=f.host.messages.findLast(m=>m.type==='state');assert(!JSON.stringify(snapshot).includes(f.room.room.host));assert(!('guest' in snapshot));
  assert.equal((await f.room.fetch(new Request('https://room/join',{method:'POST'}))).status,409);
  await f.send(f.host,{type:'rematch'});assert.deepEqual(f.room.room.moves,[0,1]);
});
test('host exit deletes room, disconnects everyone, and late socket events cannot affect a new room',async()=>{
  const f=await fixture();await f.send(f.host,{type:'leave'});
  assert.equal(f.room.room,null);assert.equal(f.data.size,0);assert.equal(f.alarm,null);
  assert.equal(f.host.closed,4000);assert.equal(f.guest.closed,4000);assert.equal(f.guest.messages.at(-1).type,'closed');
  assert.equal((await f.room.fetch(new Request('https://room/join',{method:'POST'}))).status,404);
  await f.room.fetch(new Request('https://room/create',{method:'POST',body:JSON.stringify({code:'ABC234',rule:DEFAULT_RULE})}));
  await f.room.webSocketClose(f.host);assert(f.room.room);
});
test('guest exit resets room to lobby, frees slot, preserves host and works after hibernation',async()=>{
  const f=await fixture();await f.send(f.host,{type:'start'});await f.send(f.host,{type:'move',move:10});
  const restored=new CaroRoom(f.ctx);await restored.webSocketMessage(f.guest, JSON.stringify({type:'leave'}));
  assert.equal(restored.room.phase,'lobby');assert.deepEqual(restored.room.moves,[]);assert.equal(restored.room.guest,null);assert.equal(f.host.readyState,1);
  assert.equal((await restored.fetch(new Request('https://room/join',{method:'POST'}))).status,200);
});
test('disconnect and heartbeat expiry preserve both seats, the board and turn', async()=>{
  const f=await fixture();
  await f.send(f.host,{type:'start'});
  await f.send(f.host,{type:'move',move:112});
  await f.room.webSocketClose(f.host);
  assert.equal(f.guest.messages.at(-1).hostConnected,false);
  await f.send(f.guest,{type:'move',move:113});
  assert.deepEqual(f.room.room.moves,[112]);
  const replacement=socket('host'); f.sockets.push(replacement);
  await f.room.webSocketClose(f.host);
  await f.send(f.guest,{type:'move',move:113});
  assert.deepEqual(f.room.room.moves,[112,113]);
  f.guest.attachment.lastPing=Date.now()-60_000;
  await f.room.alarm();
  assert.equal(replacement.messages.at(-1).guestConnected,false);
  assert(f.room.room.guest);
  assert.deepEqual(f.room.room.moves,[112,113]);
  assert.equal((await f.room.fetch(new Request('https://room/join',{method:'POST'}))).status,409);
});
test('room expires only after both seats stay offline for the full retention period', async()=>{
  const f=await fixture();
  await f.room.webSocketClose(f.host);
  await f.room.alarm();
  assert.equal(f.room.room.offlineSince,undefined);
  await f.room.webSocketClose(f.guest);
  await f.room.alarm();
  assert(f.room.room.offlineSince);
  assert(f.alarm>Date.now());
  f.room.room.offlineSince-=24*60*60_000;
  await f.room.save();
  const restored=new CaroRoom(f.ctx);
  await restored.alarm();
  assert.equal(restored.room,null);
});
test('session validation and explicit departure require the original seat token', async()=>{
  const f=await fixture();
  const request=(path,token)=>f.room.fetch(new Request(`https://room/${path}`,{method:'POST',body:JSON.stringify({token})}));
  assert.equal((await request('session','wrong-token')).status,403);
  const token=f.room.room.guest;
  assert.equal((await request('session',token)).status,200);
  await f.room.webSocketClose(f.guest);
  assert.equal((await request('session',token)).status,200);
  assert.equal((await request('leave',token)).status,200);
  assert.equal((await request('session',token)).status,403);
  assert(f.room.room.host);
});

const timedSend = (f, ws, data) => f.send(ws, {moveCount:f.room.room.moves.length,turnDeadline:f.room.room.turnDeadline,...data});
test('turn alarms commit the latest selected square, survive hibernation and disconnection, and reset the next clock', async t=>{
  let now=1_800_000_000_000; t.mock.method(Date,'now',()=>now);
  const f=await fixture(3);
  await f.send(f.host,{type:'start'});
  assert.equal(f.alarm,now+3000);
  await timedSend(f,f.host,{type:'select',move:112});
  await timedSend(f,f.host,{type:'select',move:113});
  assert.equal(f.room.snapshot('guest').selectedMove,-1,'opponent cannot see the preview');
  assert.equal(f.room.snapshot('host').selectedMove,113);
  const before=f.room.room.turnDeadline;
  now+=1000;await timedSend(f,f.host,{type:'select',move:114});
  assert.equal(f.room.room.turnDeadline,before,'selection never buys extra time');
  await f.room.webSocketClose(f.host);
  now+=2000;
  const restored=new CaroRoom(f.ctx);await restored.alarm();
  assert.deepEqual(restored.room.moves,[114]);
  assert.equal(restored.room.selectedMove,-1);
  assert.equal(restored.room.turnDeadline,now+3000);
  assert.equal(f.alarm,now+3000);
  // The connected opponent can play while the other seat reconnects.
  await restored.webSocketMessage(f.guest,JSON.stringify({type:'move',move:115,moveCount:1,turnDeadline:restored.room.turnDeadline}));
  assert.deepEqual(restored.room.moves,[114,115]);
});
test('cancelled selection falls back to a free square and stale or late packets never add a second move', async t=>{
  let now=1_800_000_000_000;t.mock.method(Date,'now',()=>now);
  const f=await fixture(2);await f.send(f.host,{type:'start'});
  const stale={type:'move',move:112,moveCount:0,turnDeadline:f.room.room.turnDeadline};
  await timedSend(f,f.guest,{type:'select',move:113});assert.equal(f.room.room.selectedMove,-1);
  await timedSend(f,f.host,{type:'select',move:112});
  await timedSend(f,f.host,{type:'select',move:-1});assert.equal(f.room.room.selectedMove,-1);
  now+=2000;await f.send(f.host,stale);
  assert.equal(f.room.room.moves.length,1);
  assert(Number.isInteger(f.room.room.moves[0]));
  assert.equal(f.host.messages.at(-1).type,'error');
  await f.room.alarm();assert.equal(f.room.room.moves.length,1,'duplicate alarm cannot commit twice');
  now+=2000;await f.room.alarm();assert.equal(f.room.room.moves.length,2);
  assert.notEqual(f.room.room.moves[0],f.room.room.moves[1]);
  await f.send(f.host,stale);assert.equal(f.room.room.moves.length,2,'old own-turn packet cannot play in the new own-turn');
});
test('timeout can win, stops the clock, and rematch gets a fresh full turn', async t=>{
  let now=1_800_000_000_000;t.mock.method(Date,'now',()=>now);
  const f=await fixture(1);await f.send(f.host,{type:'start'});
  for(const move of [112,0,113,2,114,4,115,6]) await timedSend(f,f.room.room.moves.length%2?f.guest:f.host,{type:'move',move});
  await timedSend(f,f.host,{type:'select',move:116});
  now+=1000;await f.room.alarm();
  assert.equal(f.room.room.moves.at(-1),116);assert.equal(f.room.room.finished,now);assert.equal(f.room.room.turnDeadline,null);
  now+=1000;await f.room.alarm();assert.equal(f.room.room.moves.length,9);
  await f.send(f.host,{type:'rematch'});assert.deepEqual(f.room.room.moves,[]);assert.equal(f.room.room.turnDeadline,now+1000);
  await f.send(f.guest,{type:'leave'});assert.equal(f.room.room.turnDeadline,null);
});
test('unlimited rooms do not auto-play and invalid limits are rejected', async t=>{
  let now=1_800_000_000_000;t.mock.method(Date,'now',()=>now);
  const f=await fixture();await f.send(f.host,{type:'start'});
  now+=60_000;await f.room.alarm();assert.deepEqual(f.room.room.moves,[]);assert.equal(f.room.room.turnDeadline,null);
  for(const turnSeconds of [-1,1.5,86401,'3',null]) {
    const r=new CaroRoom({storage:{get:async()=>null}});
    const response=await r.fetch(new Request('https://room/create',{method:'POST',body:JSON.stringify({code:'ABC234',rule:DEFAULT_RULE,turnSeconds})}));
    assert.equal(response.status,400);
  }
});

test('host chooses X for each match; turns, private selections and restored seats follow that choice', async()=>{
  const f=await fixture();
  await f.send(f.guest,{type:'start',firstPlayer:'guest'});
  assert.equal(f.room.room.phase,'lobby');
  for(const firstPlayer of [null,1,'spectator']) {
    await f.send(f.host,{type:'start',firstPlayer});
    assert.equal(f.room.room.phase,'lobby');
    assert.equal(f.host.messages.at(-1).type,'error');
  }
  await f.send(f.host,{type:'start',firstPlayer:'guest'});
  assert.equal(f.room.snapshot('host').firstPlayer,'guest');
  assert.equal(f.room.snapshot('guest').firstPlayer,'guest');
  await f.send(f.host,{type:'move',move:112});assert.deepEqual(f.room.room.moves,[]);
  await f.send(f.host,{type:'select',move:112});assert.equal(f.room.room.selectedMove,-1);
  await f.send(f.guest,{type:'select',move:112});
  assert.equal(f.room.snapshot('host').selectedMove,-1);
  assert.equal(f.room.snapshot('guest').selectedMove,112);
  const restored=new CaroRoom(f.ctx);await restored.load();
  assert.equal(restored.snapshot('guest').firstPlayer,'guest');
  assert.equal(restored.snapshot('guest').selectedMove,112);
  for(const move of [112,0,113,2,114,4,115,6,116]) {
    await f.send(f.room.room.moves.length%2?f.host:f.guest,{type:'move',move});
  }
  assert.equal(f.room.room.moves.length,9);
  await f.send(f.guest,{type:'rematch',firstPlayer:'host'});assert.equal(f.room.room.moves.length,9);
  await f.send(f.host,{type:'rematch',firstPlayer:'host'});
  assert.deepEqual(f.room.room.moves,[]);assert.equal(f.room.snapshot('guest').firstPlayer,'host');
  await f.send(f.host,{type:'move',move:112});assert.deepEqual(f.room.room.moves,[112]);
  await f.send(f.guest,{type:'leave'});assert.equal(f.room.snapshot('host').firstPlayer,'host');
});

test('guest playing X owns the timed selection after hibernation and timeout advances to host O', async t=>{
  let now=1_800_000_000_000;t.mock.method(Date,'now',()=>now);
  const f=await fixture(3);await f.send(f.host,{type:'start',firstPlayer:'guest'});
  await timedSend(f,f.guest,{type:'select',move:112});
  await f.room.webSocketClose(f.guest);
  now+=3000;
  const restored=new CaroRoom(f.ctx);await restored.alarm();
  assert.deepEqual(restored.room.moves,[112]);
  assert.equal(restored.snapshot('host').firstPlayer,'guest');
  await restored.webSocketMessage(f.host,JSON.stringify({type:'move',move:113,moveCount:1,turnDeadline:restored.room.turnDeadline}));
  assert.deepEqual(restored.room.moves,[112,113]);
});
