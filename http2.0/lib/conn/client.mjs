// client.mjs — client tarafı: request queue, _sendRequest, response headers
import { EventEmitter } from 'node:events';
import { frameHeader, hpackDecode, hpackEncodeDynInto } from '../../shared.mjs';
const resResume = function() {}, resPause = function() {};

export function _flushQueue() {
  if (!this.ready || this.goaway) return;
  var q = this.reqQueue;
  this.reqQueue = [];
  for (var i = 0; i < q.length; i++) this._sendRequest(q[i]);
}

export function request(opts) {
  var req = new EventEmitter();
  req.on('error', function() {}); // never throw on unhandled 'error'
  req._chunks = null;
  req._ended = false;
  req.write = function(c) { (this._chunks || (this._chunks = [])).push(Buffer.isBuffer(c) ? c : Buffer.from(c)); return true; };
  var self = this;
  req.end = function(chunk) {
    if (chunk) (this._chunks || (this._chunks = [])).push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (this._ended) return;
    this._ended = true;
    if (self.ready) self._sendRequest({ req: req, opts: opts });
    else self.reqQueue.push({ req: req, opts: opts });
  };
  return req;
}

export function _sendRequest(r) {
  var req = r.req, opts = r.opts || {};
  var sid = this.nextSid; this.nextSid += 2;
  var path = opts.path || '/';
  var method = String(opts.method || 'GET').toUpperCase();
  var authority = opts.authority || this.authority ||
    this.host + ((this.isTls ? this.port !== 443 : this.port !== 80) ? ':' + this.port : '');

  var res = new EventEmitter();
  res.statusCode = 0; res.headers = {};
  res.resume = resResume; res.pause = resPause;
  res.req = req;

  var chunks = req._chunks;
  var bodyLen = 0;
  if (chunks) for (var i = 0; i < chunks.length; i++) bodyLen += chunks[i].length;
  var body = bodyLen ? (chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)) : null;

  // opts.hpack: pre-encoded header block (stateless literal — dynamic table'ı bozmaz)
  // yoksa conn encTable ile dynamic encode (tekrar header'lar indexed gider)
  var hb = opts.hpack;
  if (!hb) {
    // header block: pseudo headers first — _hdrs/_hb conn-scratch,
    // encode frame'e senkron kopyalandığı için her istek sıfır alloc
    var hdrs = this._hdrs || (this._hdrs = []);
    hdrs.length = 0;
    hdrs.push(':method', method, ':scheme', opts.scheme || (this.isTls ? 'https' : 'http'), ':authority', authority, ':path', path);
    var custom = opts.headers;
    if (custom) for (var k in custom) {
      var v = custom[k];
      if (Array.isArray(v)) for (var j = 0; j < v.length; j++) hdrs.push(k, String(v[j]));
      else hdrs.push(k, String(v));
    }
    var cap = 320;
    for (var hi = 0; hi < hdrs.length; hi += 2) {
      cap += Buffer.byteLength(String(hdrs[hi])) + Buffer.byteLength(String(hdrs[hi + 1]));
    }
    if (!this._hb || this._hb.length < cap) this._hb = Buffer.allocUnsafe(cap);
    hb = this._hb.subarray(0, hpackEncodeDynInto(this.encTable, hdrs, this._hb));
  }

  this.pending[sid] = { req: req, res: res };
  this.streamRx[sid] = { n: 0, peer: 0 };

  if (!body) {
    this._sendFrame(0x1, 0x5, sid, hb); // END_HEADERS|END_STREAM
  } else if (body.length <= this.txWin) {
    this.txWin -= body.length;
    this._sendAlloc(9 + hb.length + 9 + body.length, function(out) {
      var p = frameHeader(out, 0, hb.length, 0x1, 0x4, sid);
      hb.copy(out, p); p += hb.length;
      p = frameHeader(out, p, body.length, 0x0, 0x1, sid);
      body.copy(out, p);
      return p + body.length;
    });
  } else {
    this.sendHeaders(sid, hb, false);
    this.sendData(sid, body, true);
  }
}

export function _clientHeaders(sid, hpack, endStream) {
  var s = this.pending[sid];
  if (!s) return;
  var pairs = hpackDecode(this.table, hpack);
  var status = 0, headers = {}, isTrailer = s.gotHeaders;
  for (var i = 0; i < pairs.length; i += 2) {
    var n = pairs[i], v = pairs[i + 1];
    if (n === ':status') status = parseInt(v, 10);
    else if (headers[n] === undefined) headers[n] = v;
    else if (Array.isArray(headers[n])) headers[n].push(v);
    else headers[n] = [headers[n], v];
  }
  if (!isTrailer) {
    s.gotHeaders = true;
    s.res.statusCode = status;
    s.res.headers = headers;
    s.req.emit('response', s.res);
  } else {
    s.res.emit('trailers', headers);
  }
  if (endStream) {
    delete this.pending[sid];
    delete this.streamRx[sid];
    s.res.emit('end');
  }
}
