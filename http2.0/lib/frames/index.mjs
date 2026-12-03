// lib/frames/index.mjs — h2 frame writer primitifleri + sabitler
const PREFACE = Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n');
const BIG_WINDOW = 16777216;
const RX_FLUSH = 8388608; // 8MB — window updates are rare, O(1) per DATA frame

// ---------- frame writers (out,pos) -> new pos ----------

export function frameHeader(out, pos, len, type, flags, sid) {
  out[pos] = (len >> 16) & 0xff;
  out[pos + 1] = (len >> 8) & 0xff;
  out[pos + 2] = len & 0xff;
  out[pos + 3] = type;
  out[pos + 4] = flags;
  out.writeUInt32BE(sid & 0x7fffffff, pos + 5);
  return pos + 9;
}

export function putSettings(out, pos) {
  pos = frameHeader(out, pos, 6, 0x4, 0, 0);
  out.writeUInt16BE(0x4, pos);       // INITIAL_WINDOW_SIZE
  out.writeUInt32BE(BIG_WINDOW, pos + 2);
  return pos + 6;
}

export function putSettingsAck(out, pos) {
  return frameHeader(out, pos, 0, 0x4, 1, 0);
}

export function putWindowUpdate(out, pos, sid, inc) {
  pos = frameHeader(out, pos, 4, 0x8, 0, sid);
  out.writeUInt32BE(inc & 0x7fffffff, pos);
  return pos + 4;
}

export function putPingAck(out, pos, payload) {
  pos = frameHeader(out, pos, 8, 0x6, 1, 0);
  payload.copy(out, pos);
  return pos + 8;
}

export { PREFACE, BIG_WINDOW, RX_FLUSH };
