// hpack/dynamic.mjs — encoder-side dynamic table (RFC 7541 §2.3.2)
// Index 62 = en yeni entry. FIFO eviction; pos mutlak index → head dirty-prefix
// cancel olduğu için index hesabı O(1): idx = 62 + (q.length-1 - e.pos)

const DEFAULT_MAX = 4096;

function DynTable() {
  this.q = [];        // entry'ler, pos sırasıyla (oldest→newest)
  this.head = 0;      // eviction pointer — q[0..head) ölü
  this.size = 0;      // byte toplamı (name+value+32)
  this.max = DEFAULT_MAX;
  this.names = new Map(); // lname -> { m: Map(value->entry), e: newestEntry }
}

// entry: {n,lname, v, s(size), pos}
function entrySize(name, value) {
  return Buffer.byteLength(name, 'utf8') + Buffer.byteLength(value, 'utf8') + 32;
}

DynTable.prototype.setLimit = function(max) {
  this.max = max;
  this._evict();
};

DynTable.prototype._evict = function() {
  var q = this.q, names = this.names;
  while (this.size > this.max && this.head < q.length) {
    var e = q[this.head++];
    this.size -= e.s;
    var b = names.get(e.ln);
    if (b) {
      b.m.delete(e.v);
      if (b.m.size === 0) names.delete(e.ln);
      else if (b.e === e) {
        // bucket'taki en yeni kalan entry'yi bul (pos max)
        var best = null;
        b.m.forEach(function(x) { if (!best || x.pos > best.pos) best = x; });
        b.e = best;
      }
    }
  }
  // head şişince compaction — pos'ları düzelt
  if (this.head > 512 && this.head * 2 > q.length) {
    var alive = q.slice(this.head);
    for (var i = 0; i < alive.length; i++) alive[i].pos = i;
    this.q = alive;
    this.head = 0;
  }
};

// insert(name, value) — lname küçük harf varsayılır
DynTable.prototype.insert = function(name, value, lname) {
  var s = entrySize(name, value);
  if (s > this.max) return null; // tek başına sığmaz
  var b = this.names.get(lname);
  if (!b) { b = { m: new Map(), e: null }; this.names.set(lname, b); }
  var e = b.m.get(value);
  if (e) return e; // zaten var — tekrar insert etme
  e = { n: name, ln: lname, v: value, s: s, pos: this.q.length };
  b.m.set(value, e);
  b.e = e;
  this.q.push(e);
  this.size += s;
  this._evict();
  return e;
};

// find(name, value, lname) → entry | null
DynTable.prototype.find = function(value, lname) {
  var b = this.names.get(lname);
  return b ? (b.m.get(value) || null) : null;
};

// nameBucket(lname) → {m,e} | undefined — literal-with-name-index için
DynTable.prototype.nameBucket = function(lname) {
  return this.names.get(lname);
};

// entry → wire index (62 = newest)
DynTable.prototype.indexOf = function(e) {
  return 62 + (this.q.length - 1 - e.pos);
};

export { DynTable, DEFAULT_MAX };
