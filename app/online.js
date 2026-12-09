const TICKET_KEY = 'vn-gomoku-room';

export function readRoomTicket() {
  try {
    const ticket = JSON.parse(localStorage.getItem(TICKET_KEY));
    if (/^[A-HJ-NP-Z2-9]{6}$/.test(ticket?.code ?? '') && typeof ticket.token === 'string'
        && ['host', 'guest'].includes(ticket.role)) return ticket;
  } catch {}
  return null;
}

export class RoomClient {
  socket = null;
  timer = null;
  heartbeat = null;
  deadline = null;
  closed = false;
  ready = false;
  retryDelay = 1000;

  constructor(ticket, { onState, onClose, onError, onReconnect }) {
    Object.assign(this, ticket, { onState, onClose, onError, onReconnect });
    try { localStorage.setItem(TICKET_KEY, JSON.stringify(ticket)); } catch {}
  }

  connect() {
    if (this.closed || this.socket || document.hidden || !navigator.onLine) return;
    clearTimeout(this.timer);
    const url = new URL(`/api/rooms/${this.code}/socket`, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', this.token);
    const socket = this.socket = new WebSocket(url);
    this.deadline = setTimeout(() => this.interrupted(socket), 10_000);
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message.type === 'state') {
        if (!this.ready) {
          this.ready = true;
          this.retryDelay = 1000;
          clearTimeout(this.deadline);
          this.heartbeat = setInterval(() => {
            this.send({ type: 'ping' });
            this.deadline ??= setTimeout(() => this.interrupted(socket), 15_000);
          }, 10_000);
          this.deadline = null;
        }
        this.onState(message);
      } else if (message.type === 'pong') {
        clearTimeout(this.deadline);
        this.deadline = null;
      } else if (message.type === 'error') this.onError(message.message);
      else if (message.type === 'closed') this.finish(message.message);
    };
    socket.onclose = ({ code }) => {
      if (this.socket !== socket) return;
      if (code === 4000 || code === 4001) this.finish('Phòng đã đóng hoặc bạn đã rời phòng.');
      else if (code === 4002) this.finish('Ván cờ đã được mở ở tab khác.', false);
      else void this.interrupted(socket);
    };
  }

  async interrupted(socket) {
    if (this.socket !== socket) return;
    this.suspend();
    if (!document.hidden && navigator.onLine) {
      try {
        await roomRequest(`/api/rooms/${this.code}/session`, { token: this.token });
      } catch (error) {
        if (!this.socket && !this.closed && (error.status === 403 || error.status === 404)) {
          this.finish(error.message);
        }
      }
    }
    if (this.socket || this.closed || document.hidden || !navigator.onLine) return;
    this.timer = setTimeout(() => this.connect(), this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, 10_000);
  }

  send(message) {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  suspend() {
    clearTimeout(this.timer);
    clearTimeout(this.deadline);
    clearInterval(this.heartbeat);
    this.deadline = null;
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    socket?.close();
    if (!this.closed) this.onReconnect();
  }

  finish(message, clearTicket = true) {
    if (this.closed) return;
    this.closed = true;
    this.suspend();
    if (clearTicket && readRoomTicket()?.token === this.token) {
      try { localStorage.removeItem(TICKET_KEY); } catch {}
    }
    this.onClose(message);
  }

  async leave() {
    try {
      await roomRequest(`/api/rooms/${this.code}/leave`, { token: this.token });
    } catch (error) {
      if (error.status !== 403 && error.status !== 404) throw error;
    }
    this.finish('Đã rời phòng.');
  }
}

export async function roomRequest(path, body = {}) {
  if (!navigator.onLine) throw Error('Cần kết nối Internet để chơi online.');
  const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  let data;
  try { data = await response.json(); } catch { throw Error('Chưa kết nối được dịch vụ phòng.'); }
  if (!response.ok) throw Object.assign(Error(data.error || 'Không kết nối được phòng.'), { status: response.status });
  return data;
}
