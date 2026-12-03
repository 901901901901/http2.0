// index.mjs — h2c FastServer: preface doğrulama + SETTINGS/WINDOW_UPDATE grant
import net from 'node:net';
import { EventEmitter } from 'node:events';
import Conn from '../conn/index.mjs';
import { PREFACE, BIG_WINDOW, putSettings, putWindowUpdate } from '../../shared.mjs';

export class FastServer extends EventEmitter {
  constructor(handler) {
    super();
    this.handler = handler;
  }

  listen(port, host, cb) {
    this._srv = net.createServer((socket) => this._accept(socket));
    this._srv.listen(port, host, cb);
    return this._srv;
  }

  address() { return this._srv.address(); }
  close(cb) { this._srv.close(cb); }

  _accept(socket) {
    var conn = new Conn(socket, true);
    conn.handler = this.handler;
    conn.pfLen = 0;
    socket.on('data', (chunk) => {
      if (conn.pfLen < PREFACE.length) {
        var need = PREFACE.length - conn.pfLen;
        var take = Math.min(need, chunk.length);
        for (var i = 0; i < take; i++) {
          if (chunk[i] !== PREFACE[conn.pfLen + i]) { socket.destroy(); return; }
        }
        conn.pfLen += take;
        chunk = chunk.slice(take);
        if (conn.pfLen === PREFACE.length) {
          conn._sendAlloc(28, function(out) {
            var n = putSettings(out, 0);
            return putWindowUpdate(out, n, 0, BIG_WINDOW);
          });
          conn.ready = true;
        }
        if (!chunk.length) return;
      }
      conn.onData(chunk);
    });
    socket.on('error', function() {});
  }
}

export default FastServer;
