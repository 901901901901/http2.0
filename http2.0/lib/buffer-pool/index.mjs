// lib/buffer-pool/index.mjs — boyut sınıflı Buffer havuzu: frame write'larda alloc'suz yol.
// superws lib/buffer-pool ile aynı mimari.
const CLASSES = [
  { size: 32,     cap: 512, stack: [] },
  { size: 256,    cap: 256, stack: [] },
  { size: 2048,   cap: 128, stack: [] },
  { size: 16384,  cap: 32,  stack: [] },
  { size: 131072, cap: 8,   stack: [] }
];
const MAX_POOL = 131072;
const NO_POOL = process.env.HTTP2_NO_POOL === '1';

export function usePool(total) { return !NO_POOL && total <= MAX_POOL; }

export function acquire(total) {
  if (!NO_POOL) for (let i = 0; i < CLASSES.length; i++) {
    const c = CLASSES[i];
    if (total <= c.size) return c.stack.pop() || Buffer.allocUnsafe(c.size);
  }
  return Buffer.allocUnsafe(total);
}

// yalnızca acquire'dan gelen sınıf boyutlu buffer'lar stack'e döner
export function release(buf) {
  if (NO_POOL) return;
  for (let i = 0; i < CLASSES.length; i++) {
    const c = CLASSES[i];
    if (buf.length === c.size) {
      if (c.stack.length < c.cap) c.stack.push(buf);
      return;
    }
  }
}
