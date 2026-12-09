export class RoomClient {
  socket = null; heartbeat = null; closed = false;
  constructor(onState, onClose, onError) { Object.assign(this, { onState,onClose,onError }); }
  async connect({ code,token,role }) {
    this.code = code; this.role = role;
    const url = new URL(`/api/rooms/${code}/socket`,location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token',token);
    await new Promise((resolve,reject) => {
      this.socket = new WebSocket(url);
      const timer = setTimeout(() => { this.leave(); reject(Error('Kết nối phòng quá lâu.')); },10000);
      this.socket.onopen = () => { clearTimeout(timer); this.heartbeat = setInterval(() => this.send({type:'ping'}),10000); resolve(); };
      this.socket.onmessage = ({ data }) => {
        let message; try { message = JSON.parse(data); } catch { return; }
        if (message.type === 'state') this.onState(message);
        else if (message.type === 'error') this.onError(message.message);
        else if (message.type === 'closed') this.finish(message.message);
      };
      this.socket.onerror = () => { clearTimeout(timer); reject(Error('Không kết nối được phòng. Vui lòng thử lại.')); };
      this.socket.onclose = () => { clearTimeout(timer); reject(Error('Kết nối đã đóng.')); this.finish('Kết nối đã đóng. Phòng không còn khả dụng.'); };
    });
  }
  send(message) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }
  finish(message) { if (this.closed) return; this.closed = true; clearInterval(this.heartbeat); this.socket?.close(); this.onClose(message); }
  leave() { if (this.closed) return; this.closed = true; this.send({type:'leave'}); clearInterval(this.heartbeat); this.socket?.close(); }
}
export async function roomRequest(path, body = {}) {
  if (!navigator.onLine) throw Error('Cần kết nối Internet để chơi online.');
  const response = await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  let data;
  try { data = await response.json(); } catch { throw Error('Chưa kết nối được dịch vụ phòng.'); }
  if (!response.ok) throw Error(data.error || 'Không kết nối được phòng.');
  return data;
}
