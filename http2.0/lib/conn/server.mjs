// server.mjs — server tarafı: HEADERS -> req/res objeleri
import { EventEmitter } from 'node:events';
import { frameHeader, hpackDecode, hpackEncodeDynInto } from '../../shared.mjs';

export function _serverHeaders(sid, hpack, endStream) {
  var pairs = hpackDecode(this.table, hpack);
  var headers = {}, method = 'GET', path = '/', scheme = 'http', authority = '';
  for (var i = 0; i < pairs.length; i += 2) {
    var n = pairs[i], v = pairs[i + 1];
    if (n.charCodeAt(0) === 58) { // ':'
      if (n === ':method') method = v;
      else if (n === ':path') path = v;
      else if (n === ':scheme') scheme = v;
      else if (n === ':authority') authority = v;
    } else if (headers[n] === undefined) headers[n] = v;
    else if (Array.isArray(headers[n])) headers[n].push(v);
    else headers[n] = [headers[n], v];
  }

  var conn = this;
  var req = new EventEmitter();
  req.on('error', function() {});
  req.method = method; req.url = path; req.scheme = scheme;
  req.headers = headers; req.authority = authority;
  req.httpVersion = '2.0';
  req.complete = endStream;

  var res = {
    statusCode: 200, _hdrs: null, _chunks: null, _ended: false,
    writeHead: function(status, hdrs) { this.statusCode = status; this._hdrs = hdrs || {}; return this; },
    write: function(c) { (this._chunks || (this._chunks = [])).push(Buffer.isBuffer(c) ? c : Buffer.from(c)); return true; },
    end: function(chunk) {
      if (this._ended) return;
      this._ended = true;
      if (chunk) (this._chunks || (this._chunks = [])).push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      var chunks = this._chunks || [];
      var bodyLen = 0;
      for (var i = 0; i < chunks.length; i++) bodyLen += chunks[i].length;
      var body = bodyLen ? (chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)) : null;

      var hl = conn._hl || (conn._hl = []);
      hl.length = 0;
      hl.push(':status', String(this.statusCode));
      var h = this._hdrs, hasCT = false, hasCL = false;
      if (h) for (var k in h) {
        var kl = k.toLowerCase();
        if (kl === 'content-type') hasCT = true;
        if (kl === 'content-length') hasCL = true;
        hl.push(kl, String(h[k]));
      }
      if (!hasCT) hl.push('content-type', 'text/plain');
      if (!hasCL && bodyLen) hl.push('content-length', String(bodyLen));
      var cap = 320;
      for (var hi = 0; hi < hl.length; hi += 2) {
        cap += Buffer.byteLength(String(hl[hi])) + Buffer.byteLength(String(hl[hi + 1]));
      }
      if (!conn._hb || conn._hb.length < cap) conn._hb = Buffer.allocUnsafe(cap);
      var hbuf = conn._hb.subarray(0, hpackEncodeDynInto(conn.encTable, hl, conn._hb));

      if (!body) {
        conn.sendHeaders(sid, hbuf, true);
      } else if (body.length <= conn.txWin) {
        // HEADERS + DATA in one write
        conn.txWin -= body.length;
        conn._sendAlloc(9 + hbuf.length + 9 + body.length, function(out) {
          var p = frameHeader(out, 0, hbuf.length, 0x1, 0x4, sid);
          hbuf.copy(out, p); p += hbuf.length;
          p = frameHeader(out, p, body.length, 0x0, 0x1, sid);
          body.copy(out, p);
          return p + body.length;
        });
      } else {
        conn.sendHeaders(sid, hbuf, false);
        conn.sendData(sid, body, true);
      }
      delete conn.streamRx[sid];
    }
  };

  if (!endStream) {
    this.streamRx[sid] = { n: 0, peer: 0 };
    this.pending[sid] = { req: req, res: res };
  }
  this.handler(req, res);
  if (endStream) process.nextTick(function() { req.emit('end'); });
}
