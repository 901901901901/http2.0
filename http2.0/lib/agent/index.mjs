// index.mjs — FastAgent: host başına conn pool + TLS/h2c connect
import net from 'node:net';
import Conn from '../conn/index.mjs';
import h11 from 'http1.1';
const { RawTls13Socket } = h11;
import { PREFACE, BIG_WINDOW, putSettings, putWindowUpdate } from '../../shared.mjs';

export class FastAgent {
  constructor() { this.conns = {}; }

  request(opts, cb) {
    opts = opts || {};
    var host = opts.host || opts.hostname || 'localhost';
    var port = opts.port || (opts.tls ? 443 : 80);
    var tls = !!(opts.tls || opts.https);
    // son-host cache: tek host'lu client'larda key string'i hiç üretilmez
    var conn = (host === this._lh && port === this._lp && tls === this._lt) ? this._lc : null;
    if (conn && (conn.goaway || conn.socket.destroyed)) conn = null;
    if (!conn) {
      var key = (tls ? 'tls:' : '') + host + ':' + port;
      conn = this.conns[key];
      if (!conn || conn.goaway || conn.socket.destroyed) {
        conn = this._connect(host, port, key, tls, opts);
      }
      this._lh = host; this._lp = port; this._lt = tls; this._lc = conn;
    }
    var req = conn.request(opts);
    if (cb) req.on('response', cb);
    return req;
  }

  destroy() {
    for (var k in this.conns) this.conns[k].socket.destroy();
    this.conns = {};
  }

  _connect(host, port, key, tls, opts) {
    var agent = this;
    var socket = tls
      ? new RawTls13Socket({ host: (opts && opts.servername) || host, ip: (opts && opts.ip) || null, port: port, alpn: ['h2'] })
      : net.connect({ host: host, port: port });
    if (tls) socket.connect();
    var conn = new Conn(socket, false);
    conn.host = host; conn.port = port; conn.isTls = tls;
    conn.authority = (opts && opts.authority) ||
      host + ((tls ? port !== 443 : port !== 80) ? ':' + port : '');
    agent.conns[key] = conn;
    socket.on('data', function(chunk) { conn.onData(chunk); });
    socket.on('error', function(e) { conn._failAll(e); });
    socket.on('close', function() {
      conn._failAll(new Error('socket closed'));
      delete agent.conns[key];
    });
    socket.once(tls ? 'secureConnect' : 'connect', function() {
      conn._sendAlloc(52, function(out) {
        var n = PREFACE.copy(out, 0);
        n = putSettings(out, n);
        return putWindowUpdate(out, n, 0, BIG_WINDOW);
      });
      conn.ready = true;
      conn._flushQueue();
    });
    return conn;
  }
}

var defaultAgent = null;

export function request(opts, cb) {
  if (!defaultAgent) defaultAgent = new FastAgent();
  return defaultAgent.request(opts, cb);
}

export { FastAgent as Agent };
