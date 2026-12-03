// index.mjs — Conn sınıfı: constructor + mixin bağlantısı.
// Metodlar concern başına ayrı dosyada düz fonksiyon; load anında prototype'a
// Object.assign ile yapıştırılır — instance başına sıfır overhead.
import { HeaderTable, DynTable } from '../hpack/index.mjs';
import * as send from './send.mjs';
import * as rx from './rx.mjs';
import * as client from './client.mjs';
import * as server from './server.mjs';

const noopLog = { child: function() { return this; } };

export class Conn {
  constructor(socket, isServer) {
    this.socket = socket;
    this.isServer = isServer;
    this.table = new HeaderTable(noopLog);
    this.encTable = new DynTable();
    this.inbuf = Buffer.alloc(0);
    this.txWin = 65535;
    this.rxPending = 0;
    this.streamRx = {};
    this.pending = {};
    this.nextSid = isServer ? 0 : 1;
    this.goaway = false;
    this.ready = false;
    this.reqQueue = [];
    this.hblk = null; this.hblkSid = 0; this.hblkEnd = false;
    this._hbSid = 0; this._hbEnd = false;
  }
}

Object.assign(Conn.prototype, send, rx, client, server);

export default Conn;
