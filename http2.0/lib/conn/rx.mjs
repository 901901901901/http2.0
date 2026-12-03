// rx.mjs — gelen frame pump: parse, ACK'lar, flow-control, stream routing
import { putSettingsAck, putWindowUpdate, putPingAck, RX_FLUSH } from '../../shared.mjs';
const EMPTY_BUF = Buffer.alloc(0);

export function _bumpRx(n, sid) {
  this.rxPending += n;
  var w = this.streamRx[sid] || (this.streamRx[sid] = { n: 0, peer: 0 });
  w.n += n;
  if (w.n >= RX_FLUSH) {
    var wn = w.n; w.n = 0;
    this._sendAlloc(13, function(out) { return putWindowUpdate(out, 0, sid, wn); });
  }
  if (this.rxPending >= RX_FLUSH) {
    var rn = this.rxPending; this.rxPending = 0;
    this._sendAlloc(13, function(out) { return putWindowUpdate(out, 0, 0, rn); });
  }
}

export function onData(chunk) {
  this.inbuf = this.inbuf.length ? Buffer.concat([this.inbuf, chunk]) : chunk;
  var buf = this.inbuf, pos = 0;
  while (pos + 9 <= buf.length) {
    var len = (buf[pos] << 16) | (buf[pos + 1] << 8) | buf[pos + 2];
    if (pos + 9 + len > buf.length) break;
    this.frame(buf[pos + 3], buf[pos + 4],
              buf.readUInt32BE(pos + 5) & 0x7fffffff,
              buf.slice(pos + 9, pos + 9 + len));
    pos += 9 + len;
  }
  this.inbuf = pos === buf.length ? EMPTY_BUF : (pos ? buf.slice(pos) : buf);
}

export function frame(type, flags, sid, payload) {
  switch (type) {
    case 0x0: this.onDataFrame(sid, flags, payload); break;
    case 0x1: case 0x9: this.onHeaders(sid, flags, payload, type === 0x9); break;
    case 0x4: this.onSettings(flags, payload); break;
    case 0x6: this.onPing(flags, payload); break;
    case 0x8: this.onWindowUpdate(sid, payload); break;
    case 0x3: this.onRst(sid); break;
    case 0x7: this.onGoaway(); break;
  }
}

export function onSettings(flags, payload) {
  if (payload && payload.length >= 6 && this.encTable) {
    // HEADER_TABLE_SIZE (0x1) — encoder table limitini peer belirler
    for (var p = 0; p + 6 <= payload.length; p += 6) {
      if (payload.readUInt16BE(p) === 0x1) {
        this.encTable.setLimit(payload.readUInt32BE(p + 2));
        break;
      }
    }
  }
  if (!(flags & 1)) {
    this._sendAlloc(9, function(out) { return putSettingsAck(out, 0); });
  }
  this._flushQueue();
}

export function onPing(flags, payload) {
  if (!(flags & 1)) {
    this._sendAlloc(17, function(out) { return putPingAck(out, 0, payload); });
  }
}

export function onWindowUpdate(sid, payload) {
  var inc = payload.readUInt32BE(0);
  if (sid === 0) {
    this.txWin += inc;
    if (this.txWin > 0x7fffffff) this.txWin = 0x7fffffff;
    this._flushDataQ();
  } else {
    var w = this.streamRx[sid];
    if (w) w.peer += inc; // peer telling us it received; nothing to do (we don't gate sends per-stream)
  }
}

export function onRst(sid) {
  var s = this.pending[sid];
  if (s) {
    delete this.pending[sid];
    if (s.req) s.req.emit('error', new Error('RST_STREAM'));
  }
}

export function onGoaway() {
  this.goaway = true;
  this._failAll(new Error('GOAWAY'));
}

export function _failAll(err) {
  for (var sid in this.pending) {
    var s = this.pending[sid];
    if (s.req) s.req.emit('error', err);
  }
  this.pending = {};
  for (var i = 0; i < this.reqQueue.length; i++) {
    this.reqQueue[i].req.emit('error', err);
  }
  this.reqQueue = [];
}

// header block assembly across CONTINUATION frames
export function _feedHeaders(sid, flags, payload, isCont, cb) {
  if (isCont) {
    if (this.hblk) {
      this.hblk = Buffer.concat([this.hblk, payload]);
      if (flags & 4) { var b = this.hblk; this.hblk = null; cb.call(this, this.hblkSid, b, this.hblkEnd); }
    }
    return;
  }
  if (!(flags & 4)) {
    this.hblk = payload; this.hblkSid = sid; this.hblkEnd = !!(flags & 1);
    return;
  }
  cb.call(this, sid, payload, !!(flags & 1));
}

export function onHeaders(sid, flags, payload, isCont) {
  if (this.isServer) this._feedHeaders(sid, flags, payload, isCont, this._serverHeaders);
  else this._feedHeaders(sid, flags, payload, isCont, this._clientHeaders);
}

export function onDataFrame(sid, flags, payload) {
  this._bumpRx(payload.length, sid);
  var s = this.pending[sid];
  if (!s) return;
  if (this.isServer) {
    if (payload.length) s.req.emit('data', payload);
    if (flags & 1) {
      delete this.pending[sid];
      delete this.streamRx[sid];
      s.req.emit('end');
    }
  } else {
    if (payload.length) s.res.emit('data', payload);
    if (flags & 1) {
      delete this.pending[sid];
      delete this.streamRx[sid];
      s.res.emit('end');
    }
  }
}
