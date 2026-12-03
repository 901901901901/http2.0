// index.mjs — http2.0 public API (fast lane only).
// Flat, stream-free HTTP/2 (h2c + h2 over TLS1.3). No compat layer.
import FastServer from './lib/server/index.mjs';
import { FastAgent, request } from './lib/agent/index.mjs';
import { hpackEncode } from './lib/hpack/index.mjs';

export function createServer(handler) { return new FastServer(handler); }
export { FastAgent as Agent, request };
export { hpackEncode as encodeHeaders };

const api = { createServer, Agent: FastAgent, encodeHeaders: hpackEncode, request };
api.fast = api;
export { api as fast };
export default api;
