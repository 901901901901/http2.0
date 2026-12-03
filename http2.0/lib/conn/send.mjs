// send.mjs — giden frame primitifleri: HEADERS/DATA yazımı + flow-control queue
import { frameHeader } from '../../shared.mjs';
import { usePool, acquire, release } from '../../shared.mjs';

export function _send(buf) { this.socket.write(buf); }

// pooled frame write: buffer socket flush'ına kadar havuzda kalır,
// write callback'inde geri döner — zero alloc sıcak yol.
// cb'siz yolda socket başına 1 paylaşılan release callback + FIFO kuyruk
// (write cb'leri yazım sırasıyla gelir → shift() doğru buf'ı döner).
export function _wcb() {
  var f = this._wcbF;
  if (!f) { var q = this._wrq = []; f = this._wcbF = function() { release(q.shift()); }; }
  return f;
}

export function _sendAlloc(total, fill) {
  var pooled = usePool(total);
  var buf = pooled ? acquire(total) : Buffer.allocUnsafe(total);
  var n = fill(buf);
  var view = n === buf.length ? buf : buf.subarray(0, n);
  if (!pooled) { this._send(view); return; }
  var f = this._wcb(), q = this._wrq;
  q.push(buf);
  try { this.socket.write(view, f); }
  catch (e) { q.pop(); release(buf); throw e; }
}

// closure'suz tek-frame write: HEADERS/DATA hot path'i
export function _sendFrame(type, flags, sid, payload) {
  var total = 9 + payload.length;
  var pooled = usePool(total);
  var buf = pooled ? acquire(total) : Buffer.allocUnsafe(total);
  var p = frameHeader(buf, 0, payload.length, type, flags, sid);
  payload.copy(buf, p);
  var n = p + payload.length;
  var view = n === buf.length ? buf : buf.subarray(0, n);
  if (!pooled) { this._send(view); return; }
  var f = this._wcb(), q = this._wrq;
  q.push(buf);
  try { this.socket.write(view, f); }
  catch (e) { q.pop(); release(buf); throw e; }
}

export function sendHeaders(sid, hbuf, endStream) {
  this._sendFrame(0x1, endStream ? 0x5 : 0x4, sid, hbuf);
}

export function sendData(sid, payload, endStream) {
  if (payload.length > this.txWin) { this._queueData(sid, payload, endStream); return; }
  this.txWin -= payload.length;
  this._sendFrame(0x0, endStream ? 0x1 : 0x0, sid, payload);
}

export function _queueData(sid, payload, endStream) {
  (this.dataQ = this.dataQ || []).push([sid, payload, endStream]);
}

export function _flushDataQ() {
  var q = this.dataQ;
  if (!q) return;
  while (q.length && this.txWin > 0) {
    var it = q[0];
    if (it[1].length > this.txWin) break;
    q.shift();
    this.txWin -= it[1].length;
    this._sendFrame(0x0, it[2] ? 0x1 : 0x0, it[0], it[1]);
  }
  if (!q.length) this.dataQ = null;
}
