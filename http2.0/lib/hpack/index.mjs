// index.mjs — HPACK decode (dynamic table) + encode (static index + Huffman literal)
import { HeaderTable, HeaderSetDecompressor as HSD, HuffmanTable } from '../compressor/index.mjs';
import { DynTable } from './dynamic.mjs';
const HUFF = HuffmanTable.huffmanTable;

// ---------- HPACK decode ----------

export function hpackDecode(table, buf) {
  buf.cursor = 0;
  var out = [];
  while (buf.cursor < buf.length) {
    var rep = HSD.header(buf);
    var name, value;
    if (rep.contextUpdate) {
      table.setSizeLimit(rep.newMaxSize);
      continue;
    }
    if (typeof rep.value === 'number') {
      var e = table[rep.value];
      name = e[0]; value = e[1];
    } else {
      name = (typeof rep.name === 'number') ? table[rep.name][0] : rep.name;
      value = rep.value;
      if (rep.index) {
        var entry = [name, value];
        entry._size = Buffer.byteLength(name) + Buffer.byteLength(value) + 32;
        table.add(entry);
      }
    }
    out.push(name, value);
  }
  return out;
}

// ---------- HPACK encode ----------

var STATIC_NAME_INDEX = {};
(function() {
  for (var i = 0; i < HeaderTable.staticTable.length; i++) {
    var n = HeaderTable.staticTable[i][0];
    if (!(n in STATIC_NAME_INDEX)) STATIC_NAME_INDEX[n] = i;
  }
})();

function putInt(out, pos, I, N, pattern) {
  var limit = (1 << N) - 1;
  if (I < limit) { out[pos] = pattern | I; return pos + 1; }
  out[pos] = pattern | limit;
  pos++;
  I -= limit;
  while (I >= 128) { out[pos++] = (I & 0x7f) | 0x80; I >>>= 7; }
  out[pos++] = I;
  return pos;
}

// exact name+value matches in the static table -> send as indexed field (0x80)
var STATIC_FULL = {
  ':methodGET': 2, ':methodPOST': 3,
  ':schemehttp': 6, ':schemehttps': 7,
  ':path/': 4, ':path/index.html': 5
};

function putStr(out, pos, s) {
  var b = Buffer.isBuffer(s) ? s : Buffer.from(String(s), 'utf8');
  var h = b.length >= 8 ? HUFF.encode(b) : null;
  if (h && h.length < b.length) {
    pos = putInt(out, pos, h.length, 7, 0x80);
    h.copy(out, pos);
    return pos + h.length;
  }
  pos = putInt(out, pos, b.length, 7, 0x00);
  b.copy(out, pos);
  return pos + b.length;
}

// headers: flat [name, value, ...] -> Buffer (stateless literal — opts.hpack için)
export function hpackEncode(headers) {
  var cap = 64;
  for (var i = 0; i < headers.length; i += 2) {
    cap += 16 + Buffer.byteLength(String(headers[i])) + Buffer.byteLength(String(headers[i + 1]));
  }
  var out = Buffer.allocUnsafe(cap);
  var pos = 0;
  for (i = 0; i < headers.length; i += 2) {
    var name = headers[i], value = headers[i + 1];
    var lname = String(name).toLowerCase();
    var fi = lname.charCodeAt(0) === 58 ? STATIC_FULL[lname + '' + String(value)] : undefined;
    if (fi !== undefined) { pos = putInt(out, pos, fi, 7, 0x80); continue; }
    var ni = STATIC_NAME_INDEX[name] !== undefined ? STATIC_NAME_INDEX[name]
             : STATIC_NAME_INDEX[lname];
    if (ni !== undefined) {
      pos = putInt(out, pos, ni + 1, 4, 0x00);
    } else {
      pos = putInt(out, pos, 0, 4, 0x00);
      pos = putStr(out, pos, lname);
    }
    pos = putStr(out, pos, value);
  }
  return out.slice(0, pos);
}

// hpackEncodeDynInto(table, headers, out) — aynı encode, çağıranın verdiği
// buffer'a yazar, biten pos'u döner. Scratch reuse = sıfır alloc sıcak yol.
export function hpackEncodeDynInto(table, headers, out) {
  var pos = 0;
  for (var i = 0; i < headers.length; i += 2) {
    var name = headers[i], value = headers[i + 1];
    var svalue = String(value);
    var lname = String(name).toLowerCase();

    // 1) static full match (sadece pseudo-header'lar olabilir)
    var fi = lname.charCodeAt(0) === 58 ? STATIC_FULL[lname + svalue] : undefined;
    if (fi !== undefined) { pos = putInt(out, pos, fi, 7, 0x80); continue; }

    // 2) dynamic exact match -> indexed (0x80)
    var e = table.find(svalue, lname);
    if (e) { pos = putInt(out, pos, table.indexOf(e), 7, 0x80); continue; }

    // 3) literal w/ incremental indexing (0x40, 6-bit index prefix — RFC 7541 §6.2.3)
    //    name index: static önce (küçük index), sonra dynamic bucket
    var ni = STATIC_NAME_INDEX[name] !== undefined ? STATIC_NAME_INDEX[name]
             : STATIC_NAME_INDEX[lname];
    if (ni !== undefined) {
      pos = putInt(out, pos, ni + 1, 6, 0x40);
    } else {
      var b = table.nameBucket(lname);
      if (b && b.e) {
        pos = putInt(out, pos, table.indexOf(b.e), 6, 0x40);
      } else {
        pos = putInt(out, pos, 0, 6, 0x40);
        pos = putStr(out, pos, lname);
      }
    }
    pos = putStr(out, pos, svalue);

    // 4) table'a insert (tekrar gönderimde indexed gider)
    table.insert(lname, svalue, lname);
  }
  return pos;
}

export function hpackEncodeDyn(table, headers) {
  var cap = 64;
  for (var i = 0; i < headers.length; i += 2) {
    cap += 16 + Buffer.byteLength(String(headers[i])) + Buffer.byteLength(String(headers[i + 1]));
  }
  var out = Buffer.allocUnsafe(cap);
  return out.slice(0, hpackEncodeDynInto(table, headers, out));
}

export { DynTable, HeaderTable };
