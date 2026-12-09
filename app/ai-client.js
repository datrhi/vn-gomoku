export class AIClient {
  worker = null;
  pending = null;
  serial = 0;
  constructor(factory = () => new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' })) { this.factory = factory; }
  cancel() {
    this.worker?.terminate(); this.worker = null;
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(new DOMException('Cancelled', 'AbortError')); this.pending = null; }
  }
  think(state) {
    this.cancel();
    return new Promise((resolve, reject) => {
      const id = ++this.serial;
      try {
        this.worker = this.factory();
        this.pending = { id, reject, timer: setTimeout(() => {
          const failure = this.pending;
          this.worker?.terminate(); this.worker = null; this.pending = null;
          failure?.reject(Error('Máy tính quá lâu. Hãy bấm Thử lại.'));
        }, 15000) };
        this.worker.onmessage = ({ data }) => {
          if (!this.pending || this.pending.id !== id || data.id !== id) return;
          clearTimeout(this.pending.timer); this.pending = null;
          this.worker.terminate(); this.worker = null;
          if (data.error) reject(Error(data.error));
          else if (!Number.isInteger(data.move) || data.move < 0 || data.move >= 225) reject(Error('Nước đi của máy không hợp lệ.'));
          else resolve(data.move);
        };
        this.worker.onerror = () => {
          const failure = this.pending;
          clearTimeout(failure?.timer); this.pending = null;
          this.worker?.terminate(); this.worker = null;
          failure?.reject(Error('Chưa tải được bộ máy. Kiểm tra kết nối lần đầu rồi thử lại.'));
        };
        this.worker.postMessage({ id, moves: [...state.moves], rule: state.rule, difficulty: state.difficulty });
      } catch (error) { clearTimeout(this.pending?.timer); this.pending = null; this.worker?.terminate(); this.worker = null; reject(error); }
    });
  }
}
