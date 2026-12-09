// Firebase Realtime Database falso para pruebas. Toda la lógica (datos, reglas, listeners)
// vive en Node; aquí solo se habla con window.__fb (binding de Playwright).
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export function getDatabase() { return { __db: true }; }
const norm = (p) => String(p || "").split("/").filter(Boolean).join("/");
function mkRef(path) {
  path = norm(path);
  const parts = path ? path.split("/") : [];
  return { __ref: true, path, key: parts.length ? parts[parts.length - 1] : null, q: null };
}
export function ref(db, path) { return mkRef(path); }
export function query(r, ...cs) {
  const q = {};
  cs.forEach((c) => Object.assign(q, c));
  return { ...r, q };
}
export const orderByValue = () => ({ orderByValue: true });
export const endAt = (v) => ({ endAt: v });
export const limitToLast = (n) => ({ limitToLast: n });

class Snap {
  constructor(key, val, order) { this.key = key; this._v = val === undefined ? null : val; this._o = order; }
  val() { return clone(this._v); }
  exists() { return this._v !== null; }
  forEach(cb) {
    const v = this._v;
    if (!v || typeof v !== "object") return false;
    const keys = this._o || Object.keys(v).sort(cmpKey);
    for (const k of keys) { if (cb(new Snap(k, v[k])) === true) return true; }
    return false;
  }
  child(p) { let v = this._v; for (const s of norm(p).split("/")) v = v && typeof v === "object" ? v[s] : null; return new Snap(norm(p).split("/").pop(), v ?? null); }
}
function cmpKey(a, b) {
  const ia = /^-?\d+$/.test(a), ib = /^-?\d+$/.test(b);
  if (ia && ib) return Number(a) - Number(b);
  if (ia) return -1; if (ib) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
function denied(path) { const e = new Error("PERMISSION_DENIED: " + path); e.code = "PERMISSION_DENIED"; return e; }

const listeners = new Map();
let lid = 0;
window.__fbNotify = (id, payload) => {
  const L = listeners.get(id); if (!L) return;
  if (payload.denied) { if (L.err) L.err(denied(L.path)); listeners.delete(id); return; }
  try { L.cb(new Snap(L.key, payload.val, payload.order)); } catch (e) { console.error(e); }
};
export function onValue(r, cb, err) {
  const id = "l" + (++lid);
  listeners.set(id, { cb, err, path: r.path, key: r.key });
  window.__fb("listen", id, r.path, r.q || null);
  return () => { listeners.delete(id); window.__fb("unlisten", id); };
}
export async function get(r) {
  const res = await window.__fb("get", r.path, r.q || null);
  if (res.denied) throw denied(r.path);
  return new Snap(r.key, res.val, res.order);
}
async function write(op, path, val) {
  const res = await window.__fb(op, path, clone(val) ?? null);
  if (res && res.denied) throw denied(res.path || path);
}
export function set(r, v) { return write("set", r.path, v); }
export function update(r, obj) { return write("update", r.path, obj); }
export function push(r, v) {
  const p = window.__fb("push", r.path, clone(v)).then((res) => { if (res.denied) throw denied(r.path); return res; });
  return p;
}
export async function runTransaction(r, fn) {
  for (let i = 0; i < 30; i++) {
    const cur = await window.__fb("get", r.path, null, true);
    if (cur.denied) throw denied(r.path);
    const next = fn(clone(cur.val));
    if (next === undefined) return { committed: false, snapshot: new Snap(r.key, cur.val) };
    const res = await window.__fb("cas", r.path, cur.val, clone(next));
    if (res.denied) throw denied(r.path);
    if (res.ok) return { committed: true, snapshot: new Snap(r.key, res.val) };
  }
  throw new Error("maxretry");
}
export function onDisconnect(r) {
  return { remove: () => window.__fb("onDisconnectRemove", r.path), set: (v) => window.__fb("onDisconnectSet", r.path, v) };
}
