// Base de datos falsa en Node que aplica las reglas reales de database.rules.json
// (lectura, escritura en cascada, .validate con comodines $ y $other), y avisa a las páginas.
import fs from "node:fs";

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const split = (p) => String(p || "").split("/").filter(Boolean);
const J = (v) => JSON.stringify(v === undefined ? null : v);

// normaliza como RTDB: arrays -> objetos, null y objetos vacíos se borran
export function normalize(v) {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) { const o = {}; v.forEach((x, i) => { o[i] = x; }); v = o; }
  if (typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) { const n = normalize(x); if (n !== null) o[k] = n; }
    return Object.keys(o).length ? o : null;
  }
  if (typeof v === "number" && !isFinite(v)) throw new Error("número inválido");
  return v;
}
// al leer: objetos con claves 0..n-1 vuelven a ser arrays (como RTDB)
function toClient(v) {
  if (!isObj(v)) return v;
  const keys = Object.keys(v);
  const out = {};
  for (const k of keys) out[k] = toClient(v[k]);
  if (keys.length && keys.every((k) => /^\d+$/.test(k))) {
    const max = Math.max(...keys.map(Number));
    if (max < keys.length * 2) { const a = []; keys.forEach((k) => { a[Number(k)] = out[k]; }); for (let i = 0; i <= max; i++) if (a[i] === undefined) a[i] = null; return a; }
  }
  return out;
}
export function getAt(root, path) {
  let v = root;
  for (const s of split(path)) { if (!isObj(v)) return null; v = v[s]; if (v === undefined) return null; }
  return v ?? null;
}
function setAt(root, path, val) {
  const parts = split(path);
  if (!parts.length) return normalize(val) || {};
  const r = structuredClone(root || {});
  let o = r;
  for (let i = 0; i < parts.length - 1; i++) { if (!isObj(o[parts[i]])) o[parts[i]] = {}; o = o[parts[i]]; }
  o[parts[parts.length - 1]] = normalize(val);
  return normalize(r) || {};
}

class RS {
  constructor(root, parts) { this.r = root; this.p = parts; }
  _v() { return getAt(this.r, this.p.join("/")); }
  child(p) { return new RS(this.r, [...this.p, ...split(p)]); }
  parent() { return new RS(this.r, this.p.slice(0, -1)); }
  val() { const v = this._v(); return isObj(v) ? v : v; }
  exists() { return this._v() !== null; }
  isNumber() { return typeof this._v() === "number"; }
  isString() { return typeof this._v() === "string"; }
  isBoolean() { return typeof this._v() === "boolean"; }
  hasChild(k) { return this.child(k).exists(); }
  hasChildren(arr) { const v = this._v(); if (!isObj(v)) return false; return arr ? arr.every((k) => v[k] !== undefined) : true; }
}

export class FakeFB {
  constructor(rulesFile) {
    this.rules = JSON.parse(fs.readFileSync(rulesFile, "utf8")).rules;
    this.root = {};
    this.listeners = new Map();   // id -> { page, path, q, last }
    this.auth = new Map();        // page -> uid
    this.onDisc = new Map();      // page -> [paths]
    this.pushN = 0;
    this.denials = [];
    this.writers = [];          // quién escribió cada ruta (para revisar prioridades)
  }
  // nodos de regla a lo largo de la ruta, con variables $
  ruleChain(parts) {
    const out = [{ node: this.rules, vars: {} }];
    let node = this.rules, vars = {};
    for (const s of parts) {
      let next;
      if (node && node[s] !== undefined && !s.startsWith(".")) next = node[s];
      else if (node) {
        const w = Object.keys(node).find((k) => k.startsWith("$") && k !== "$other");
        const wo = node.$other !== undefined ? "$other" : null;
        const wk = w || wo;
        if (wk) { next = node[wk]; vars = { ...vars, [wk]: s }; }
      }
      node = next; out.push({ node, vars: { ...vars } });
    }
    return out;
  }
  ev(expr, ctx) {
    if (expr === true || expr === false) return expr;
    const names = ["auth", "root", "data", "newData", "now", ...Object.keys(ctx.vars)];
    const fn = new Function(...names, `return (${expr});`);
    try { return !!fn(ctx.auth, ctx.root, ctx.data, ctx.newData, ctx.now, ...Object.values(ctx.vars)); }
    catch (e) { return false; }
  }
  canRead(path, uid) {
    if (split(path)[0] === ".info") return true;
    const parts = split(path), chain = this.ruleChain(parts);
    const auth = uid ? { uid } : null, root = new RS(this.root, []);
    for (let d = 0; d < chain.length; d++) {
      const n = chain[d].node;
      if (n && n[".read"] !== undefined) {
        const pp = parts.slice(0, d);
        if (this.ev(n[".read"], { auth, root, data: new RS(this.root, pp), newData: new RS(this.root, pp), now: Date.now(), vars: chain[d].vars })) return true;
      }
    }
    return false;
  }
  canWrite(path, uid, newRoot) {
    const parts = split(path), chain = this.ruleChain(parts);
    const auth = uid ? { uid } : null, root = new RS(this.root, []);
    for (let d = 0; d < chain.length; d++) {
      const n = chain[d].node;
      if (n && n[".write"] !== undefined) {
        const pp = parts.slice(0, d);
        if (this.ev(n[".write"], { auth, root, data: new RS(this.root, pp), newData: new RS(newRoot, pp), now: Date.now(), vars: chain[d].vars })) return true;
      }
    }
    return false;
  }
  // .validate en los ancestros y en toda la data nueva debajo de la ruta
  validate(path, uid, newRoot) {
    const parts = split(path), chain = this.ruleChain(parts);
    const auth = uid ? { uid } : null, root = new RS(this.root, []), now = Date.now();
    const check = (n, pp, vars) => {
      if (!n || n[".validate"] === undefined) return true;
      if (getAt(newRoot, pp.join("/")) === null) return true;
      return this.ev(n[".validate"], { auth, root, data: new RS(this.root, pp), newData: new RS(newRoot, pp), now, vars });
    };
    for (let d = 0; d < chain.length - 1; d++) if (!check(chain[d].node, parts.slice(0, d), chain[d].vars)) return parts.slice(0, d).join("/") || "/";
    const walk = (n, pp, vars) => {
      if (!check(n, pp, vars)) return pp.join("/");
      const v = getAt(newRoot, pp.join("/"));
      if (!isObj(v) || !n) return null;
      for (const k of Object.keys(v)) {
        let cn, cv = vars;
        if (n[k] !== undefined) cn = n[k];
        else {
          const w = Object.keys(n).find((x) => x.startsWith("$") && x !== "$other");
          if (w) { cn = n[w]; cv = { ...vars, [w]: k }; }
          else if (n.$other !== undefined) { cn = n.$other; cv = { ...vars, $other: k }; }
        }
        if (cn === undefined) continue;
        const bad = walk(cn, [...pp, k], cv);
        if (bad) return bad;
      }
      return null;
    };
    const last = chain[chain.length - 1];
    return walk(last.node, parts, last.vars);
  }
  // escritura (una o varias rutas a la vez, como update)
  write(page, writes) {
    const uid = this.auth.get(page) || null;
    let nr = this.root;
    for (const [p, v] of writes) nr = setAt(nr, p, v);
    for (const [p] of writes) {
      if (!this.canWrite(p, uid, nr)) { this.denials.push({ path: p, uid, why: "write" }); return { denied: true, path: p }; }
      const bad = this.validate(p, uid, nr);
      if (bad) { this.denials.push({ path: p, uid, why: "validate " + bad, val: getAt(nr, bad) }); return { denied: true, path: bad }; }
    }
    this.root = nr;
    for (const [p] of writes) this.writers.push({ path: p, uid });
    if (this.writers.length > 5000) this.writers.splice(0, 2500);
    this.broadcast();
    return { ok: true };
  }
  adminWrite(path, val) { this.root = setAt(this.root, path, val); this.broadcast(); }
  read(path, q) {
    if (path === ".info/serverTimeOffset") return { val: 0 };
    if (path === ".info/connected") return { val: true };
    let v = getAt(this.root, path);
    let order;
    if (q && isObj(v)) {
      let keys = Object.keys(v);
      if (q.orderByValue) keys.sort((a, b) => (v[a] > v[b] ? 1 : v[a] < v[b] ? -1 : 0));
      else keys.sort();
      if (q.endAt !== undefined) keys = keys.filter((k) => v[k] <= q.endAt);
      if (q.limitToLast) keys = keys.slice(-q.limitToLast);
      const o = {}; keys.forEach((k) => { o[k] = v[k]; });
      v = keys.length ? o : null; order = keys;
    }
    return { val: toClient(v), order };
  }
  async handle(page, op, ...a) {
    const uid = this.auth.get(page) || null;
    switch (op) {
      case "setAuth": this.auth.set(page, a[0]); this.broadcast(); return true;
      case "listen": {
        const [id, path, q] = a;
        this.listeners.set(id + "@" + this.pid(page), { id, page, path, q, last: undefined });
        this.broadcast();
        return true;
      }
      case "unlisten": this.listeners.delete(a[0] + "@" + this.pid(page)); return true;
      case "get": {
        const [path, q] = a;
        if (!this.canRead(path, uid)) return { denied: true };
        return this.read(path, q);
      }
      case "set": return this.write(page, [[a[0], a[1]]]);
      case "update": {
        const [base, obj] = a;
        return this.write(page, Object.entries(obj || {}).map(([k, v]) => [split(base).concat(split(k)).join("/"), v]));
      }
      case "push": {
        const key = "-T" + Date.now().toString(36).padStart(9, "0") + String(++this.pushN).padStart(6, "0");
        const r = this.write(page, [[split(a[0]).concat(key).join("/"), a[1]]]);
        return { ...r, key };
      }
      case "cas": {
        const [path, expected, next] = a;
        if (J(this.read(path).val) !== J(expected) && J(normalize(getAt(this.root, path))) !== J(normalize(expected))) return { ok: false };
        const r = this.write(page, [[path, next]]);
        if (r.denied) return r;
        return { ok: true, val: this.read(path).val };
      }
      case "onDisconnectRemove": { const l = this.onDisc.get(page) || []; l.push(a[0]); this.onDisc.set(page, l); return true; }
      case "onDisconnectSet": return true;
    }
    throw new Error("op desconocida " + op);
  }
  pid(page) { if (!page.__pid) page.__pid = Math.random().toString(36).slice(2); return page.__pid; }
  // "page" en todo este archivo es en realidad un frame (el panel tiene la meta en un iframe)
  frameGone(frame) {
    for (const [k, L] of this.listeners) if (L.page === frame) this.listeners.delete(k);
    for (const p of this.onDisc.get(frame) || []) this.root = setAt(this.root, p, null);
    this.onDisc.delete(frame);
    this.auth.set(frame, null);
    this.broadcast();
  }
  pageGone(page) {
    const frames = new Set([...this.listeners.values()].map((L) => L.page).concat([...this.onDisc.keys()]));
    for (const f of frames) { let pg = null; try { pg = f.page(); } catch (e) {} if (pg === page) this.frameGone(f); }
  }
  broadcast() {
    for (const [k, L] of this.listeners) {
      if (L.page.isDetached() || L.page.page().isClosed()) { this.listeners.delete(k); continue; }
      const uid = this.auth.get(L.page) || null;
      let payload;
      if (!this.canRead(L.path, uid)) { payload = { denied: true }; this.listeners.delete(k); }
      else payload = this.read(L.path, L.q);
      const s = J(payload);
      if (s === L.last) continue;
      L.last = s;
      L.page.evaluate(([id, pl]) => window.__fbNotify && window.__fbNotify(id, pl), [L.id, payload]).catch(() => {});
    }
  }
}
