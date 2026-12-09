import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaroRoom } from '../worker/rooms.js';
import { DEFAULT_RULE } from '../app/rules.js';
function socket(role){return{readyState:1,attachment:{role,lastPing:Date.now()},messages:[],deserializeAttachment(){return this.attachment;},serializeAttachment(v){this.attachment=v;},send(s){this.messages.push(JSON.parse(s));},close(code){this.closed=code;this.readyState=3;}};}
async function fixture(){
  const data=new Map(),sockets=[];let alarm;
  const storage={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),deleteAll:async()=>data.clear(),deleteAlarm:async()=>{alarm=null;},setAlarm:async v=>{alarm=v;}};
  const ctx={storage,getWebSockets:()=>sockets};const room=new CaroRoom(ctx);
  const created=await room.fetch(new Request('https://room/create',{method:'POST',body:JSON.stringify({code:'ABC234',rule:DEFAULT_RULE})}));assert.equal(created.status,200);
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
  const restored=new CaroRoom(f.ctx);await restored.webSocketClose(f.guest);
  assert.equal(restored.room.phase,'lobby');assert.deepEqual(restored.room.moves,[]);assert.equal(restored.room.guest,null);assert.equal(f.host.readyState,1);
  assert.equal((await restored.fetch(new Request('https://room/join',{method:'POST'}))).status,200);
});
test('host disconnect or expired heartbeat removes room; guest expiry only removes guest',async()=>{
  const f=await fixture();await f.room.webSocketClose(f.host);assert.equal(f.room.room,null);
  const g=await fixture();g.host.attachment.lastPing=Date.now()-60000;await g.room.alarm();assert.equal(g.room.room,null);
  const h=await fixture();h.guest.attachment.lastPing=Date.now()-60000;await h.room.alarm();assert(h.room.room);assert.equal(h.room.room.guest,null);
});
