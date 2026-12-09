import { position, validateRule } from '../app/rules.js';
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const error = (message, status = 400) => json({ error: message }, status);
export const ROOM_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const HEARTBEAT_TIMEOUT = 45_000;
const CHECK_INTERVAL = 15_000;
const ROOM_RETENTION = 24 * 60 * 60_000;
export class CaroRoom {
  constructor(ctx) { this.ctx = ctx; this.room = null; this.loaded = false; }
  async load() {
    if (!this.loaded) { this.room = await this.ctx.storage.get('room') || null; this.loaded = true; }
  }
  async save() { await this.ctx.storage.put('room', this.room); }
  sockets() { return this.ctx.getWebSockets().filter(ws => ws.readyState === 1); }
  connected(role) { return this.sockets().some(ws => ws.deserializeAttachment()?.role === role); }
  snapshot(role) {
    return { type: 'state', code: this.room.code, role, rule: this.room.rule, moves: this.room.moves,
      phase: this.room.phase, guestReserved: Boolean(this.room.guest), started: this.room.started, finished: this.room.finished, hostConnected: this.connected('host'), guestConnected: this.connected('guest') };
  }
  broadcast() {
    if (!this.room) return;
    for (const ws of this.sockets()) {
      const role = ws.deserializeAttachment()?.role;
      if (role === 'host' || role === 'guest') {
        try { ws.send(JSON.stringify(this.snapshot(role))); } catch {}
      }
    }
  }
  async destroy(reason = 'Chủ phòng đã rời. Phòng đã đóng.') {
    this.room = null;
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
    for (const ws of this.sockets()) {
      try { ws.serializeAttachment({role:'left'}); ws.send(JSON.stringify({ type: 'closed', message: reason })); ws.close(4000, 'Room closed'); } catch {}
    }
  }
  async fetch(request) {
    await this.load();
    const path = new URL(request.url).pathname;
    if (path === '/create' && request.method === 'POST') {
      if (this.room) return error('Mã phòng đã được sử dụng.', 409);
      const data = await request.json();
      let rule;
      try { rule = validateRule(data.rule); } catch (e) { return error(e.message); }
      const host = crypto.randomUUID();
      this.room = { code: data.code, rule, host, guest: null, moves: [], phase: 'lobby', started: null };
      await this.save();
      await this.ctx.storage.setAlarm(Date.now() + CHECK_INTERVAL);
      return json({ code: data.code, token: host, role: 'host' });
    }
    if (!this.room) return error('Phòng không tồn tại hoặc đã đóng.', 404);
    if (path === '/join' && request.method === 'POST') {
      if (this.room.guest || this.room.phase !== 'lobby') return error('Phòng đã đủ hai người.', 409);
      const guest = crypto.randomUUID();
      this.room.guest = guest;
      await this.save();
      return json({ code: this.room.code, token: guest, role: 'guest' });
    }
    if (path === '/session' || path === '/leave' || path === '/socket') {
      if (path !== '/socket' && request.method !== 'POST') return error('Phương thức không hợp lệ.', 405);
      const token = path !== '/socket'
        ? (await request.json())?.token
        : new URL(request.url).searchParams.get('token');
      if (!this.room) return error('Phòng không tồn tại hoặc đã đóng.', 404);
      const role = token && (token === this.room.host ? 'host' : token === this.room.guest ? 'guest' : null);
      if (!role) return error('Phiên chơi đã kết thúc.', 403);
      if (path === '/session') return json({ role });
      if (path === '/leave') {
        if (role === 'host') await this.destroy();
        else await this.removeGuest();
        return json({ left: true });
      }
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return error('Yêu cầu WebSocket.', 426);
      for (const ws of this.sockets()) {
        if (ws.deserializeAttachment()?.role === role) this.disconnect(ws, 4002, 'Session replaced');
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.serializeAttachment({ role, lastPing: Date.now() });
      this.ctx.acceptWebSocket(server);
      this.room.offlineSince = null;
      await this.save();
      await this.ctx.storage.setAlarm(Date.now() + CHECK_INTERVAL);
      this.broadcast();
      return new Response(null, { status: 101, webSocket: client });
    }
    return error('Không tìm thấy.', 404);
  }
  async webSocketMessage(ws, message) {
    await this.load();
    if (!this.room) { ws.close(4000, 'Room closed'); return; }
    let data;
    try {
      if (typeof message !== 'string' || message.length > 1024) throw Error('Tin nhắn không hợp lệ.');
      data = JSON.parse(message);
    } catch { ws.send(JSON.stringify({ type:'error', message:'Tin nhắn không hợp lệ.' })); return; }
    const attachment = ws.deserializeAttachment();
    if (!attachment || !['host','guest'].includes(attachment.role)) { ws.close(4003, 'Invalid player'); return; }
    if (!data || typeof data !== 'object') return this.reject(ws, 'Tin nhắn không hợp lệ.');
    const role = attachment.role;
    attachment.lastPing = Date.now(); ws.serializeAttachment(attachment);
    if (data.type === 'ping') { ws.send(JSON.stringify({ type:'pong' })); return; }
    if (data.type === 'leave') {
      if (role === 'host') await this.destroy();
      else await this.removeGuest();
      return;
    }
    if (data.type === 'start' || data.type === 'rematch') {
      if (role !== 'host') return this.reject(ws, 'Chỉ chủ phòng được bắt đầu ván.');
      if (!this.connected('guest')) return this.reject(ws, 'Đang chờ người chơi thứ hai.');
      const p = position(this.room.moves, this.room.rule);
      if (data.type === 'start' && this.room.phase !== 'lobby') return this.reject(ws, 'Ván đã bắt đầu.');
      if (data.type === 'rematch' && !(p.winner || p.draw)) return this.reject(ws, 'Hãy chơi hết ván hiện tại.');
      this.room.moves = []; this.room.phase = 'playing'; this.room.started = Date.now(); this.room.finished = null;
      await this.save(); this.broadcast(); return;
    }
    if (data.type === 'move') {
      if (this.room.phase !== 'playing' || !this.connected('host') || !this.connected('guest')) return this.reject(ws, 'Chưa đủ người hoặc ván chưa bắt đầu.');
      const p = position(this.room.moves, this.room.rule);
      const player = role === 'host' ? 1 : 2;
      if (p.winner || p.draw || p.turn !== player || !Number.isInteger(data.move) || data.move < 0 || data.move >= 225 || p.board[data.move]) return this.reject(ws, 'Nước đi không hợp lệ hoặc chưa đến lượt.');
      this.room.moves.push(data.move);
      const result = position(this.room.moves, this.room.rule);
      if (result.winner || result.draw) this.room.finished = Date.now();
      await this.save(); this.broadcast(); return;
    }
    this.reject(ws, 'Lệnh không được hỗ trợ.');
  }
  reject(ws, message) { ws.send(JSON.stringify({ type:'error', message })); }
  async removeGuest() {
    if (!this.room) return;
    // Delete credentials before closing; a late close event must not affect a
    // replacement guest. A guest leaving a match ends that match, not the room.
    this.room.guest = null;
    this.room.moves = []; this.room.phase = 'lobby'; this.room.started = null; this.room.finished = null;
    for (const ws of this.sockets()) {
      if (ws.deserializeAttachment()?.role === 'guest') this.disconnect(ws, 4001, 'Left room');
    }
    await this.save(); this.broadcast();
  }
  disconnect(ws, code, reason) {
    ws.serializeAttachment({ role: 'left' });
    try { ws.close(code, reason); } catch {}
  }
  async webSocketClose(ws) {
    await this.load();
    if (!['host', 'guest'].includes(ws.deserializeAttachment()?.role)) return;
    this.disconnect(ws, 4004, 'Disconnected');
    this.broadcast();
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }
  async alarm() {
    await this.load();
    if (!this.room) return;
    const now = Date.now();
    let changed = false;
    for (const ws of this.sockets()) {
      const attachment = ws.deserializeAttachment();
      if (['host', 'guest'].includes(attachment?.role) && now - attachment.lastPing > HEARTBEAT_TIMEOUT) {
        this.disconnect(ws, 4004, 'Heartbeat expired');
        changed = true;
      }
    }
    if (this.connected('host') || this.connected('guest')) {
      if (this.room.offlineSince != null) {
        this.room.offlineSince = null;
        changed = true;
      }
    } else {
      if (this.room.offlineSince == null) {
        this.room.offlineSince = now;
        changed = true;
      }
      if (now - this.room.offlineSince >= ROOM_RETENTION) {
        await this.destroy('Phòng đã hết hạn chờ kết nối lại.');
        return;
      }
    }
    if (changed) {
      await this.save();
      this.broadcast();
    }
    await this.ctx.storage.setAlarm(this.room.offlineSince == null
      ? now + CHECK_INTERVAL
      : this.room.offlineSince + ROOM_RETENTION);
  }
}
