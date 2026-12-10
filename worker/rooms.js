import { position, validateRule } from '../app/rules.js';
import { validateTurnSeconds, timeoutMove } from '../app/turn-clock.js';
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
  async scheduleAlarm() {
    const now = Date.now();
    const maintenance = this.room.offlineSince == null ? now + CHECK_INTERVAL : this.room.offlineSince + ROOM_RETENTION;
    await this.ctx.storage.setAlarm(this.room.turnDeadline == null ? maintenance : Math.min(maintenance, this.room.turnDeadline));
  }
  resetTurn(now = Date.now()) {
    this.room.selectedMove = -1;
    this.room.turnDeadline = this.room.turnSeconds ? now + this.room.turnSeconds * 1000 : null;
  }
  async commitMove(move) {
    this.room.moves.push(move);
    const result = position(this.room.moves, this.room.rule);
    this.resetTurn();
    if (result.winner || result.draw) {
      this.room.finished = Date.now();
      this.room.turnDeadline = null;
    }
    await this.save(); await this.scheduleAlarm(); this.broadcast();
  }
  async expireTurn() {
    if (this.room.phase !== 'playing' || this.room.turnDeadline == null || Date.now() < this.room.turnDeadline) return false;
    const p = position(this.room.moves, this.room.rule);
    if (p.winner || p.draw) return false;
    // Start the next full turn when the alarm runs; never replay missed turns in a burst.
    await this.commitMove(timeoutMove(p.board, this.room.selectedMove));
    return true;
  }
  sockets() { return this.ctx.getWebSockets().filter(ws => ws.readyState === 1); }
  connected(role) { return this.sockets().some(ws => ws.deserializeAttachment()?.role === role); }
  player(role) { return role === (this.room.firstPlayer || 'host') ? 1 : 2; }
  snapshot(role) {
    return { type: 'state', code: this.room.code, role, firstPlayer: this.room.firstPlayer || 'host', rule: this.room.rule, moves: this.room.moves,
      turnSeconds: this.room.turnSeconds || 0, turnDeadline: this.room.turnDeadline ?? null, serverNow: Date.now(),
      selectedMove: (this.room.moves.length % 2 + 1 === this.player(role)) ? (this.room.selectedMove ?? -1) : -1,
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
      let rule, turnSeconds;
      try { rule = validateRule(data.rule); turnSeconds = validateTurnSeconds(data.turnSeconds); } catch (e) { return error(e.message); }
      const host = crypto.randomUUID();
      this.room = { code: data.code, rule, turnSeconds, turnDeadline: null, selectedMove: -1, host, guest: null, firstPlayer: 'host', moves: [], phase: 'lobby', started: null };
      await this.save();
      await this.scheduleAlarm();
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
      await this.scheduleAlarm();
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
      const firstPlayer = data.firstPlayer === undefined ? 'host' : data.firstPlayer;
      if (!['host', 'guest'].includes(firstPlayer)) return this.reject(ws, 'Người đánh trước không hợp lệ.');
      this.room.firstPlayer = firstPlayer;
      this.room.moves = []; this.room.phase = 'playing'; this.room.started = Date.now(); this.room.finished = null;
      this.resetTurn();
      await this.save(); await this.scheduleAlarm(); this.broadcast(); return;
    }
    if (data.type === 'move' || data.type === 'select') {
      // A late packet must never become a move in a later turn.
      if (await this.expireTurn()) return this.reject(ws, 'Đã hết thời gian của lượt.');
      if (this.room.turnSeconds && (data.moveCount !== this.room.moves.length || data.turnDeadline !== this.room.turnDeadline)) return this.reject(ws, 'Lượt chơi đã thay đổi.');
    }
    if (data.type === 'select') {
      const p = position(this.room.moves, this.room.rule);
      const player = this.player(role);
      if (this.room.phase !== 'playing' || p.winner || p.draw || p.turn !== player || !Number.isInteger(data.move)
        || data.move < -1 || data.move >= 225 || (data.move >= 0 && p.board[data.move])) return this.reject(ws, 'Ô đang chọn không hợp lệ.');
      this.room.selectedMove = data.move;
      await this.save(); return;
    }
    if (data.type === 'move') {
      if (this.room.phase !== 'playing' || (!this.room.turnSeconds && (!this.connected('host') || !this.connected('guest')))) return this.reject(ws, 'Chưa đủ người hoặc ván chưa bắt đầu.');
      const p = position(this.room.moves, this.room.rule);
      const player = this.player(role);
      if (p.winner || p.draw || p.turn !== player || !Number.isInteger(data.move) || data.move < 0 || data.move >= 225 || p.board[data.move]) return this.reject(ws, 'Nước đi không hợp lệ hoặc chưa đến lượt.');
      await this.commitMove(data.move); return;
    }
    this.reject(ws, 'Lệnh không được hỗ trợ.');
  }
  reject(ws, message) { ws.send(JSON.stringify({ type:'error', message })); }
  async removeGuest() {
    if (!this.room) return;
    // Delete credentials before closing; a late close event must not affect a
    // replacement guest. A guest leaving a match ends that match, not the room.
    this.room.guest = null; this.room.firstPlayer = 'host';
    this.room.moves = []; this.room.phase = 'lobby'; this.room.started = null; this.room.finished = null;
    this.room.turnDeadline = null; this.room.selectedMove = -1;
    for (const ws of this.sockets()) {
      if (ws.deserializeAttachment()?.role === 'guest') this.disconnect(ws, 4001, 'Left room');
    }
    await this.save(); await this.scheduleAlarm(); this.broadcast();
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
    await this.expireTurn();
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
    await this.scheduleAlarm();
  }
}
