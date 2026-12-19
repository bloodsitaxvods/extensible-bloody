// Pruebas de extensible-bloody: panel (PC), panel (celular), overlay OBS con clave, overlay sin clave,
// todos abiertos a la vez. Chat de Twitch, EventSub y API de Twitch simulados. Firebase falso con reglas reales.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { FakeFB, getAt } from "./fakefb.mjs";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));

const REPO = process.argv[2] || path.resolve(HERE, "..");
const MOCK = path.join(HERE, "mock");
const fb = new FakeFB(path.join(REPO, "database.rules.json"));
const ADMIN = { uid: "uidGenry", email: "genry@test.com" };
const ADMIN2 = { uid: "uidElla", email: "ella@test.com" };
const COUNTER = { uid: "uidOverlay", email: "overlay@bloodsitax.app", password: "claveSecreta123" };
fb.adminWrite("admins", { [ADMIN.uid]: true, [ADMIN2.uid]: true });
fb.adminWrite("counters", { [COUNTER.uid]: true });

// ---------- servidor estático del repo ----------
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0].split("#")[0]);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(REPO, p.replace(/^\/extensible-bloody/, ""));
  if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream" });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(8765, r));
const BASE = "http://localhost:8765/extensible-bloody/";

// ---------- resultados ----------
let pass = 0, fail = 0; const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  OK  " + name); }
  else { fail++; fails.push(name); console.log("  FALLA " + name + (extra !== undefined ? "  -> " + JSON.stringify(extra) : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 6000, step = 50) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(step); }
  return false;
}
const db = (p) => getAt(fb.root, p);
const hist = () => Object.values(db("history") || {});
const subsN = () => db("meta/tally/count") || 0;   // subs acumuladas (registro interno)

// ---------- Twitch simulado ----------
const irc = new Set();       // sockets de chat abiertos (uno por copia que escucha)
const eventsub = new Set();
const iso = (ms) => new Date(ms).toISOString();
// seguidores que Twitch devuelve (del más nuevo al más viejo). fa = cuándo siguió
let followersApi = [];   // la API de Twitch da la hora del follow en segundos (sin milésimas); el aviso de EventSub, con milésimas
const addFollower = (id, name, fa) => { followersApi = followersApi.filter((f) => f.user_id !== id); followersApi.push({ user_id: id, user_name: name, user_login: name.toLowerCase(), followed_at: iso(Math.floor(fa / 1000) * 1000) }); followersApi.sort((a, b) => Date.parse(b.followed_at) - Date.parse(a.followed_at)); };
let ircId = 0;
const ts = () => Date.now();
function sendIrc(line) { for (const ws of irc) { try { ws.send(line + "\r\n"); } catch (e) {} } }
const tagStr = (o) => "@" + Object.entries(o).map(([k, v]) => `${k}=${v}`).join(";");
function sub(user, plan = "1000", extra = {}) {
  const id = "sub-" + (++ircId);
  sendIrc(tagStr({ "display-name": user, id, login: user.toLowerCase(), "msg-id": "sub", "msg-param-sub-plan": plan, "room-id": "1", "tmi-sent-ts": ts(), "user-id": "u" + ircId, ...extra }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
  return id;
}
function massGift(gifter, n, gid) {
  sendIrc(tagStr({ "display-name": gifter, id: "mm-" + gid, login: gifter.toLowerCase(), "msg-id": "submysterygift", "msg-param-mass-gift-count": n, "msg-param-origin-id": gid, "msg-param-sub-plan": "1000", "room-id": "1", "tmi-sent-ts": ts(), "user-id": "g1" }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
  for (let i = 0; i < n; i++) {
    sendIrc(tagStr({ "display-name": gifter, id: "gift-" + gid + "-" + i, login: gifter.toLowerCase(), "msg-id": "subgift", "msg-param-origin-id": gid, "msg-param-recipient-display-name": "Rec" + i, "msg-param-sub-plan": "1000", "msg-param-gift-months": 1, "room-id": "1", "tmi-sent-ts": ts(), "user-id": "g1" }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
  }
}
function giftMonths(gifter, months) {
  const id = "gm-" + (++ircId);
  sendIrc(tagStr({ "display-name": gifter, id, login: "x", "msg-id": "subgift", "msg-param-recipient-display-name": "Alguien", "msg-param-sub-plan": "1000", "msg-param-gift-months": months, "room-id": "1", "tmi-sent-ts": ts(), "user-id": "gm" }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
}
function cheer(user, bits) {
  const id = "bits-" + (++ircId);
  sendIrc(tagStr({ bits, "display-name": user, id, "room-id": "1", "tmi-sent-ts": ts(), "user-id": "b" + ircId }) + ` :${user}!${user}@${user}.tmi.twitch.tv PRIVMSG #bloodsitax :cheer${bits}`);
}
function sharedChatSub() {
  sendIrc(tagStr({ "display-name": "OtroCanal", id: "shared-" + (++ircId), "msg-id": "sub", "msg-param-sub-plan": "1000", "room-id": "1", "source-room-id": "999", "tmi-sent-ts": ts(), "user-id": "zz" }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
}
function followEvent(uid, name, fa = Date.now()) {
  const msg = JSON.stringify({ metadata: { message_type: "notification", subscription_type: "channel.follow" }, payload: { event: { user_id: uid, user_login: name.toLowerCase(), user_name: name, followed_at: iso(fa) } } });
  for (const ws of eventsub) { try { ws.send(msg); } catch (e) {} }
}

// ---------- navegador ----------
const CHROME = ["/usr/bin/google-chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ["--no-sandbox"] });
const pageInfo = new Map();   // page -> { name, errors: [] }
let dialogPolicy = () => true;
const dialogs = [];

async function makeContext(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, ...opts });
  await ctx.exposeBinding("__fb", (src, op, ...a) => fb.handle(src.frame, op, ...a));
  await ctx.route("https://www.gstatic.com/firebasejs/**", (route) => {
    const u = route.request().url();
    const f = u.includes("firebase-database") ? "db.js" : u.includes("firebase-auth") ? "auth.js" : "app.js";
    route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(path.join(MOCK, f), "utf8") });
  });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await ctx.route("https://id.twitch.tv/oauth2/validate", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ client_id: "cid123", user_id: "mod1", login: "genrymod" }) }));
  await ctx.route("https://api.twitch.tv/helix/**", (r) => {
    const u = r.request().url();
    if (u.includes("/users?")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [{ id: "bid1" }] }) });
    if (u.includes("/channels/followers")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: followersApi, total: followersApi.length, pagination: {} }) });
    if (u.includes("/eventsub/subscriptions")) return r.fulfill({ status: 202, contentType: "application/json", body: "{}" });
    r.fulfill({ status: 404, body: "" });
  });
  await ctx.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, (ws) => {
    ws.onMessage((m) => {
      const s = String(m);
      if (s.startsWith("JOIN")) { irc.add(ws); ws.send(":tmi.twitch.tv 001 justinfan1 :Welcome, GLHF!\r\n"); }
      if (s.startsWith("PING")) ws.send("PONG :tmi.twitch.tv\r\n");
    });
    ws.onClose(() => irc.delete(ws));
  });
  await ctx.routeWebSocket(/eventsub\.wss\.twitch\.tv/, (ws) => {
    eventsub.add(ws);
    ws.send(JSON.stringify({ metadata: { message_type: "session_welcome" }, payload: { session: { id: "sess1", keepalive_timeout_seconds: 10 } } }));
    ws.onClose(() => eventsub.delete(ws));
  });
  return ctx;
}
async function openPage(ctx, url, name, testAuth) {
  const page = await ctx.newPage();
  const info = { name, errors: [] };
  pageInfo.set(page, info);
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|ERR_FAILED|Failed to load resource/.test(m.text())) info.errors.push(m.text()); });
  page.on("pageerror", (e) => info.errors.push("pageerror: " + e.message));
  page.on("dialog", async (d) => { dialogs.push({ page: name, msg: d.message() }); if (dialogPolicy(d.message())) await d.accept(); else await d.dismiss(); });
  page.on("framenavigated", (f) => fb.frameGone(f));
  page.on("framedetached", (f) => fb.frameGone(f));
  page.on("close", () => fb.pageGone(page));
  await page.addInitScript((a) => { window.__TESTAUTH = a; window.__TEST = { followCheckMs: 1500, followGraceMs: 1200, bitsRetryMs: 1500, rulesCheckMs: 1500 }; }, testAuth);
  await page.goto(url);
  return page;
}
async function loginPanel(page) {
  await page.click("#btnLogin");
  await page.waitForSelector("#panel", { state: "visible" });
  await until(() => page.evaluate(() => document.getElementById("whoami").textContent.length > 0));
}

const results = {};
try {
  // ======================================================================
  console.log("\n1) Arranque: panel PC, panel celular, overlay OBS con clave, overlay sin clave");
  const ctxPC = await makeContext();
  const pc = await openPage(ctxPC, BASE, "panel PC", { google: ADMIN, counter: COUNTER });
  await loginPanel(pc);
  ok(await until(() => db("timer") && db("prices")), "el panel crea timer y precios iniciales");

  const ctxObs = await makeContext({ viewport: { width: 1920, height: 1080 } });
  const obs = await openPage(ctxObs, BASE + "?display#k=" + COUNTER.password, "overlay OBS", { counter: COUNTER });
  ok(await until(() => Object.values(db("presence") || {}).some((p) => p.where === "Overlay OBS" && p.irc)), "overlay OBS con clave: presente y con chat");

  const ctxPhone = await makeContext({ viewport: { width: 390, height: 844 }, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", isMobile: true, hasTouch: true });
  const phone = await openPage(ctxPhone, BASE, "panel celular", { google: ADMIN2, counter: COUNTER });
  await loginPanel(phone);
  ok(await until(() => Object.values(db("presence") || {}).some((p) => p.mobile && p.listen === false)), "celular: entra y NO escucha el chat por defecto");
  ok(await until(() => Object.values(db("presence") || {}).filter((p) => p.irc).length === 2), "escuchan 2 copias (OBS + PC), el celular no", Object.values(db("presence") || {}));
  ok((await phone.textContent("#listenTx")).includes("no escucha"), "celular muestra 'no escucha el chat'");

  const ctxView = await makeContext({ viewport: { width: 1920, height: 1080 } });
  const viewer = await openPage(ctxView, BASE + "?display", "overlay sin clave", {});
  ok(await pc.evaluate(() => !document.getElementById("lightMeta") && !document.getElementById("metaBlock") && !document.getElementById("btnCopyMeta")), "el panel ya no tiene nada de la meta (bloque, luz, link)");
  ok(await pc.evaluate(() => !!document.getElementById("subsBlock")), "tiene el cuadro de Subs acumuladas");
  ok(await until(() => pc.evaluate(() => document.getElementById("lightTimer").classList.contains("on"))), "panel: luz 'Overlay timer' en verde");

  // ======================================================================
  console.log("\n2) Pon el tiempo exacto: pide confirmación");
  dialogPolicy = () => false;
  await pc.fill("#ovH", "10"); await pc.fill("#ovM", "0"); await pc.fill("#ovS", "0");
  await pc.click("#btnSetExact");
  await sleep(400);
  ok(dialogs.some((d) => /Cambiar el timer de 00:00:00 a 10:00:00/.test(d.msg) && /SUMA 10 h/.test(d.msg)), "sale el aviso con antes, después y cuánto suma");
  ok(db("timer/remainingMs") === 0, "si cancelas, el timer no cambia", db("timer"));
  dialogPolicy = () => true;
  await pc.fill("#ovH", "10"); await pc.fill("#ovM", "0"); await pc.fill("#ovS", "0");
  await pc.click("#btnSetExact");
  ok(await until(() => db("timer/remainingMs") === 36000000), "si aceptas, queda en 10:00:00");
  await pc.click("#btnPlay");
  ok(await until(() => db("timer/isRunning") === true), "PLAY arranca el timer");
  ok(await until(async () => /^09:59:5\d$/.test((await obs.textContent("#tmr .t-front")).trim()), 4000), "el overlay OBS muestra la cuenta regresiva", await obs.textContent("#tmr .t-front"));

  // ======================================================================
  console.log("\n3) Subs desde el chat (2 copias escuchando: no debe contar doble)");
  const t0 = db("timer/endTime");
  sub("Fan1");
  ok(await until(() => subsN() === 1), "subs acumuladas +1");
  await sleep(2500);
  ok(subsN() === 1, "sigue en 1 (la PC no la contó otra vez)");
  const dt1 = db("timer/endTime") - t0;
  ok(Math.abs(dt1 - 300000) < 1500, "el timer sumó 5 min una sola vez", dt1);
  ok(hist().filter((h) => /Sub T1 de Fan1/.test(h.text)).length === 1, "una sola línea en el historial");
  ok(fb.writers.filter((w) => w.path === "meta/tally").slice(-1)[0]?.uid === COUNTER.uid, "la contó el overlay de OBS (tiene prioridad)", fb.writers.filter((w) => w.path === "meta/tally").slice(-3));
  ok(await until(async () => (await pc.textContent("#subsBig")).trim() === "1"), "el panel muestra 1 en Subs acumuladas");

  console.log("\n4) Regalo de 5 subs (anuncio + 5 avisos)");
  const t1 = db("timer/endTime");
  massGift("Regalon", 5, "GID55");
  ok(await until(() => subsN() === 6), "subs +5 (total 6)");
  await sleep(2500);
  ok(subsN() === 6, "no cuenta de más con los avisos sueltos");
  const dt2 = db("timer/endTime") - t1;
  ok(Math.abs(dt2 - 1500000) < 2500, "timer +25 min (5 x 5 min)", dt2);
  ok(db("meta/fx") == null && db("meta/history") == null, "ya no escribe nada de la meta vieja (efectos, historial)");

  console.log("\n5) Sub regalado de 3 meses: deja nota");
  giftMonths("Generoso", 3);
  ok(await until(() => hist().some((h) => /Generoso/.test(h.text) && /3 meses/.test(h.note || ""))), "nota 'Regaló 3 meses juntos'");

  console.log("\n6) Lluvia de bits (5 cheers de 100 casi juntos)");
  const t2 = db("timer/endTime"), b0 = db("bits/total") || 0;
  for (let i = 0; i < 5; i++) cheer("Cheer" + i, 100);
  ok(await until(() => (db("bits/total") || 0) - b0 === 500), "bits acumulados +500");
  await sleep(1500);
  const dt3 = db("timer/endTime") - t2;
  ok(Math.abs(dt3 - 1500000) < 2500, "timer +25 min (5 x 5 min)", dt3);

  console.log("\n6b) Reglas viejas sin 'bits' (lo que pasó en el stream)");
  ok(await pc.evaluate(() => document.getElementById("rulesWarn").hidden), "con las reglas nuevas no sale el aviso rojo");
  const goodRules = fb.rules;
  const oldRules = structuredClone(goodRules); delete oldRules.bits;
  fb.rules = oldRules;
  const denialsBefore = fb.denials.length;
  ok(await until(() => pc.evaluate(() => !document.getElementById("rulesWarn").hidden && /total de bits/.test(document.getElementById("rulesWarn").textContent)), 6000), "el panel avisa en rojo: reglas viejas, no se puede guardar el total de bits");
  const t2b = db("timer/endTime"), b2b = db("bits/total") || 0, sent = Date.now();
  cheer("ConReglasViejas", 100);
  ok(await until(() => hist().some((h) => /100 bits de ConReglasViejas/.test(h.text) && h.kind === "auto")), "el tiempo de los bits entra igual");
  ok(Date.now() - sent < 5000, "y al momento (antes se trababa ~45 s)", Date.now() - sent);
  ok(Math.abs(db("timer/endTime") - t2b - 300000) < 1500, "+5 min");
  ok(await until(() => hist().some((h) => /bits pendientes de entrar/.test(h.text) && /reglas de Firebase/.test(h.note || ""))), "historial: bits pendientes por las reglas (se suman solos)");
  ok((db("bits/total") || 0) === b2b, "el total de bits todavía no cambia");
  cheer("Otro", 50);
  await sleep(2500);
  // cada copia que reclamó cheers avisa una sola vez (aquí OBS y la PC se repartieron los dos)
  ok(hist().filter((h) => /bits pendientes de entrar/.test(h.text)).length <= 2, "un aviso por copia, no uno por cheer");
  fb.rules = goodRules;                                     // publican las reglas nuevas
  fb.denials.splice(denialsBefore);                         // esos rechazos fueron a propósito
  ok(await until(() => (db("bits/total") || 0) === b2b + 150, 8000), "al publicar las reglas, los 150 bits pendientes entran solos", db("bits/total"));
  const recovered = () => hist().filter((h) => /Se sumaron \d+ bits que habían quedado pendientes/.test(h.text)).reduce((a, h) => a + Number(h.text.match(/\d+/)[0]), 0);
  ok(await until(() => recovered() === 150), "y queda anotado en el historial (150 en total)", recovered());
  ok(await until(() => pc.evaluate(() => document.getElementById("rulesWarn").hidden), 6000), "el aviso rojo desaparece");

  console.log("\n6d) Reglas sin la pausa del tiempo total: también avisa");
  const rulesNoPause = structuredClone(goodRules);
  delete rulesNoPause.uptime.paused; delete rulesNoPause.uptime.pausedAt; delete rulesNoPause.uptime.adj;
  const dBefore = fb.denials.length;
  fb.rules = rulesNoPause;
  ok(await until(() => pc.evaluate(() => !document.getElementById("rulesWarn").hidden && /pausa del tiempo total/.test(document.getElementById("rulesWarn").textContent)), 6000), "franja roja: falta publicar las reglas de la pausa");
  fb.rules = goodRules; fb.denials.splice(dBefore);
  ok(await until(() => pc.evaluate(() => document.getElementById("rulesWarn").hidden), 6000), "con las reglas nuevas se quita");

  console.log("\n6c) Todo queda en el historial");
  sendIrc(tagStr({ "display-name": "Chiquito", id: "raid-low-1", login: "chiquito", "msg-id": "raid", "msg-param-displayName": "Chiquito", "msg-param-viewerCount": 0, "room-id": "1", "tmi-sent-ts": ts(), "user-id": "r1" }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
  ok(await until(() => hist().some((h) => /Raid de Chiquito con 0 viewers/.test(h.text) && h.kind === "skip" && /menos del mínimo/.test(h.note))), "raid chico que no suma: queda anotado con el motivo");
  await sleep(1500);
  ok(hist().filter((h) => /Raid de Chiquito/.test(h.text)).length === 1, "una sola vez aunque escuchen varias copias");
  sendIrc(tagStr({ "display-name": "Grande", id: "raid-ok-1", login: "grande", "msg-id": "raid", "msg-param-displayName": "Grande", "msg-param-viewerCount": 25, "room-id": "1", "tmi-sent-ts": ts(), "user-id": "r2" }) + " :tmi.twitch.tv USERNOTICE #bloodsitax");
  ok(await until(() => hist().some((h) => /Raid de Grande con 25 viewers/.test(h.text) && h.kind === "auto")), "raid normal suma");

  console.log("\n7) Chat compartido de otro canal: no cuenta");
  const c7 = db("meta/tally/count");
  sharedChatSub(); await sleep(2000);
  ok(db("meta/tally/count") === c7, "sub de otro canal ignorada");

  console.log("\n8) Multiplicador x3: tiempo x3, subs +1. PLAY ya no lo muestra solo en OBS");
  await pc.click('[data-factor="3"]');
  ok(await until(() => db("boost/factor") === 3), "factor x3 guardado");
  await pc.fill("#boostMin", "10"); await pc.click("#btnBoostPlay");
  ok(await until(() => db("boost/isRunning") === true), "multiplicador corriendo");
  ok(!db("boost/visible"), "PLAY no lo puso visible solo");
  ok(await obs.evaluate(() => getComputedStyle(document.getElementById("tmr2")).display === "none"), "en OBS sigue oculto");
  ok(await pc.evaluate(() => { const e = document.getElementById("tmr2"); return getComputedStyle(e).display !== "none" && e.classList.contains("ghost-el"); }), "en la vista previa del panel se ve tenue");
  ok((await pc.textContent("#boostVis")).includes("OCULTO"), "indicador dice OCULTO EN OBS");
  await pc.click("#btnBoostShow");
  ok(await until(() => obs.evaluate(() => getComputedStyle(document.getElementById("tmr2")).display !== "none")), "al mostrarlo aparece en OBS");
  ok(await until(async () => (await obs.textContent("#tmr2 .x2l")).trim() === "x3"), "OBS muestra x3");
  ok(await until(async () => (await pc.textContent("#boostVis")) === "EN OBS"), "indicador dice EN OBS");
  const t3 = db("timer/endTime"), c8 = db("meta/tally/count");
  sub("FanX3");
  ok(await until(() => db("meta/tally/count") === c8 + 1), "subs +1 (sin multiplicador)");
  await sleep(1500);
  const dt4 = db("timer/endTime") - t3;
  ok(Math.abs(dt4 - 900000) < 1500, "timer +15 min (5 x 3)", dt4);
  await pc.click("#btnBoostShow");
  ok(await until(() => obs.evaluate(() => getComputedStyle(document.getElementById("tmr2")).display === "none")), "ocultarlo lo quita de OBS");
  await pc.click("#btnBoostPause");

  console.log("\n9) Candados viejos del registro de subs se limpian solos (nodo ligero)");
  const tal = db("meta/tally");
  const oldLocks = {}; for (let i = 0; i < 300; i++) oldLocks["eviejo" + i] = Date.now() - 40 * 60 * 1000;
  fb.adminWrite("meta/tally/locks", { ...tal.locks, ...oldLocks });
  ok(Object.keys(db("meta/tally/locks")).length >= 300, "simulado: 300 candados de hace 40 min");
  sub("Limpieza");
  ok(await until(() => Object.keys(db("meta/tally/locks") || {}).length < 50), "tras la siguiente sub quedan solo los recientes", Object.keys(db("meta/tally/locks") || {}).length);

  // ======================================================================
  console.log("\n10) Tiempo total: fecha y hora de inicio en hora Perú");
  ok((await pc.textContent("#upStartLbl")).includes("Sin definir"), "sin inicio: dice Sin definir");
  // inicio hace 2 h 30 min, escrito en hora Perú
  const startMs = Math.floor((Date.now() - 2.5 * 3600 * 1000) / 1000) * 1000;
  const pe = new Date(startMs - 5 * 3600 * 1000);
  const p2 = (n) => String(n).padStart(2, "0");
  await pc.fill("#upDate", `${pe.getUTCFullYear()}-${p2(pe.getUTCMonth() + 1)}-${p2(pe.getUTCDate())}`);
  await pc.fill("#upTime", `${p2(pe.getUTCHours())}:${p2(pe.getUTCMinutes())}:${p2(pe.getUTCSeconds())}`);
  await pc.click("#btnUpSave");
  ok(await until(() => db("uptime/start") === startMs), "guarda el inicio exacto (hora Perú -> UTC)", [db("uptime/start"), startMs]);
  ok(dialogs.some((d) => /El tiempo total quedará en 02:30:0\d/.test(d.msg)), "confirma mostrando en cuánto quedará (02:30:00)");
  ok(await until(async () => /^02:30:\d\d$/.test((await pc.textContent("#upClock")).trim())), "el reloj del panel marca 02:30:xx");
  ok(await until(async () => (await phone.inputValue("#upTime")) === `${p2(pe.getUTCHours())}:${p2(pe.getUTCMinutes())}:${p2(pe.getUTCSeconds())}`), "el celular ve la misma hora de Perú");
  // fecha en el futuro: rechazada
  const fut = new Date(Date.now() - 5 * 3600 * 1000 + 3 * 3600 * 1000);
  await pc.fill("#upDate", `${fut.getUTCFullYear()}-${p2(fut.getUTCMonth() + 1)}-${p2(fut.getUTCDate())}`);
  await pc.fill("#upTime", `${p2(fut.getUTCHours())}:${p2(fut.getUTCMinutes())}:00`);
  await pc.click("#btnUpSave");
  ok(await until(async () => (await pc.textContent("#upFlash")).includes("todavía no llega")), "hora futura: la rechaza");
  ok(db("uptime/start") === startMs, "y no cambia el inicio");
  // año viejo / a medias
  await pc.fill("#upDate", "2025-01-01"); await pc.fill("#upTime", "10:00:00");
  await pc.click("#btnUpSave");
  ok(await until(async () => (await pc.textContent("#upFlash")).includes("más de 60 días")), "fecha muy vieja: la rechaza");
  // mostrar / ocultar en OBS
  ok(await obs.evaluate(() => getComputedStyle(document.getElementById("tmr0")).display === "none"), "tiempo total oculto en OBS por defecto");
  ok(await pc.evaluate(() => document.getElementById("tmr0").classList.contains("ghost-el")), "en la vista previa se ve tenue");
  await pc.click("#btnUpShow");
  ok(await until(() => obs.evaluate(() => getComputedStyle(document.getElementById("tmr0")).display !== "none")), "MOSTRAR lo pone en OBS");
  ok(await until(async () => /02:30:\d\d/.test(await obs.textContent("#tmr0 .t-front .upt"))), "OBS muestra 02:30:xx");
  ok(await until(async () => (await pc.textContent("#upVis")) === "EN OBS"), "indicador EN OBS");
  // reiniciar a 0
  await pc.click("#btnUpReset");
  ok(await until(() => db("uptime/start") == null || db("uptime/start") === 0), "REINICIAR A 0 lo deja en 0");
  ok(await until(async () => (await obs.textContent("#tmr0 .t-front .upt")).trim() === "00:00:00"), "OBS muestra 00:00:00");
  ok(dialogs.some((d) => /Reiniciarlo a 00:00:00/.test(d.msg)), "pidió confirmación antes");
  await pc.click("#btnUpNow");
  ok(await until(() => Math.abs((db("uptime/start") || 0) - Date.now()) < 3000), "EMPEZÓ AHORA arranca desde ahora");
  console.log("\n10b) Tiempo total: PAUSA, PLAY, RESTAR y SUMAR");
  const upObs = async () => (await obs.textContent("#tmr0 .t-front .upt")).trim();
  const toSec = (t) => t.split(":").reduce((a, x) => a * 60 + Number(x), 0);
  await pc.fill("#upAdjH", "2"); await pc.click("#btnUpAdd");
  ok(await until(async () => /^0?2:00:0\d$/.test(await upObs())), "+ SUMAR 2 h: queda en 02:00:0x (en OBS)", await upObs());
  ok(dialogs.some((d) => /Sumarle 2 h/.test(d.msg) && /Quedará en 02:00:0\d/.test(d.msg)), "pide confirmación con el resultado");
  ok(await until(async () => db("uptime/adj") === true && (await pc.textContent("#upStartLbl")).includes("ajustado")), "la etiqueta avisa que el inicio está ajustado");
  await pc.click("#btnUpPause");
  ok(await until(() => db("uptime/paused") === true), "PAUSA guardada");
  ok(await until(async () => (await pc.textContent("#upRunText")) === "EN PAUSA"), "el panel dice EN PAUSA");
  ok(await until(async () => (await phone.textContent("#upRunText")) === "EN PAUSA"), "el celular también");
  const frozen = await upObs();
  await sleep(2500);
  ok((await upObs()) === frozen, "en pausa OBS no avanza", [frozen, await upObs()]);
  ok((await pc.textContent("#upClock")).trim() === frozen, "el reloj del panel tampoco");
  await pc.fill("#upAdjM", "30"); await pc.click("#btnUpSub");
  ok(await until(async () => toSec(await upObs()) === toSec(frozen) - 1800), "- RESTAR 30 min en pausa: baja exacto 30 min", [frozen, await upObs()]);
  ok(db("uptime/paused") === true, "y sigue en pausa");
  const beforePlay = toSec(await upObs());
  await sleep(1500);
  await pc.click("#btnUpPlay");
  ok(await until(() => db("uptime/paused") === false), "PLAY: corre otra vez");
  await sleep(2200);
  const afterPlay = toSec(await upObs());
  ok(afterPlay - beforePlay >= 1 && afterPlay - beforePlay <= 3, "sigue desde donde se quedó, sin saltar el tiempo de la pausa", [beforePlay, afterPlay]);
  ok(await until(async () => (await pc.textContent("#upRunText")) === "CORRIENDO"), "el panel dice CORRIENDO");
  await pc.fill("#upAdjH", "5"); await pc.click("#btnUpSub");
  ok(dialogs.some((d) => /No baja de 00:00:00/.test(d.msg)), "restar más de lo que hay: avisa que no baja de 0");
  ok(await until(async () => toSec(await upObs()) <= 2), "queda en 00:00:0x, nunca negativo", await upObs());
  ok(db("uptime/start") <= Date.now() + 1000, "el inicio nunca queda en el futuro");
  await pc.fill("#upAdjS", "90"); await pc.click("#btnUpAdd");
  ok(await until(async () => toSec(await upObs()) >= 90 && toSec(await upObs()) <= 94), "+ SUMAR 90 seg");
  ok(hist().some((h) => /Tiempo total en pausa/.test(h.text)) && hist().some((h) => /Tiempo total: restado 30 min/.test(h.text)) && hist().some((h) => /Tiempo total sigue corriendo/.test(h.text)), "todo queda en el historial");
  await pc.fill("#upAdjS", ""); await pc.click("#btnUpSub");
  ok(await until(async () => (await pc.textContent("#upFlash")).includes("Escribe cuánto")), "sin cantidad: avisa y no hace nada");
  await pc.click("#btnUpPause");
  await until(() => db("uptime/paused") === true);
  await pc.click("#btnUpNow");
  ok(await until(() => db("uptime/paused") !== true && !db("uptime/adj")), "EMPEZÓ AHORA quita la pausa y el ajuste");
  ok(await until(async () => toSec(await upObs()) <= 2), "y arranca desde 0");
  await pc.click("#btnUpShow");
  ok(await until(() => obs.evaluate(() => getComputedStyle(document.getElementById("tmr0")).display === "none")), "OCULTAR lo quita de OBS");

  // ======================================================================
  console.log("\n11) Follows: nuevos, ya existentes, repetidos, perdidos y la carrera con la importación");
  const YEAR = 365 * 86400000;
  addFollower("111", "Antigua", Date.now() - 2 * YEAR);
  addFollower("222", "Vieja", Date.now() - YEAR);
  const fJusto = Date.now() - 2000;
  addFollower("666", "Justo", fJusto);          // siguió hace 2 s; su aviso todavía no llega
  fb.adminWrite("follows/123", 1700000000000);              // lista vieja tipo Gray (solo un número)
  const fhist = (name) => hist().filter((h) => h.text === "Follow de " + name);
  const fdelta = () => hist().filter((h) => /^Follow de /.test(h.text) && h.delta > 0).reduce((a, h) => a + h.delta, 0);
  await pc.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
  await pc.fill("#clientId", "cid123"); await pc.press("#clientId", "Tab");
  ok(await until(() => db("config/clientId") === "cid123"), "client id guardado");
  fb.adminWrite("config/token", "tok123");     // como si volviera de autorizar en Twitch
  ok(await until(() => db("followsMeta/importedAt")), "al conectar follows importa solos los seguidores actuales");
  ok(db("followsImp/111") && db("followsImp/222") && db("followsImp/666"), "111, 222 y 666 quedan como 'ya seguían' (en la lista aparte de importados)", [db("followsImp/111"), db("followsImp/666")]);
  ok(db("follows/111") == null && db("follows/666") == null, "la importación no escribe en la lista de follows contados");
  ok(Math.abs(db("followsMeta/since") - Date.now()) < 10000, "se guarda desde cuándo cuenta el extensible");
  ok(await until(() => eventsub.size > 0), "una copia escucha follows por EventSub");
  ok(await until(() => db("followLeader/where") === "Overlay OBS"), "escucha los follows el overlay de OBS", db("followLeader"));

  console.log("   a) carrera: Justo siguió justo antes de importar y su aviso llega después");
  followEvent("666", "Justo", fJusto);
  ok(await until(() => fhist("Justo").some((h) => h.kind === "auto" && h.delta === 15000)), "SÍ suma (antes se perdía: 'ya seguía')", fhist("Justo"));
  ok(db("follows/666/s") === "ev" && db("follows/666/was") === "imp", "queda marcado como contado");

  console.log("   b) Twitch repite el mismo aviso");
  followEvent("666", "Justo", fJusto);
  await sleep(1500);
  ok(fhist("Justo").length === 1, "no suma otra vez ni ensucia el historial", fhist("Justo").length);

  console.log("   c) alguien que ya seguía da unfollow y follow otra vez");
  addFollower("111", "Antigua", Date.now());
  followEvent("111", "Antigua", Date.now());
  ok(await until(() => fhist("Antigua").some((h) => h.kind === "skip" && /ya seguía el canal antes/.test(h.note))), "no suma: 'ya seguía el canal antes del extensible'");

  console.log("   d) seguidor de la lista vieja exportada (formato Gray)");
  followEvent("123", "DeLaListaVieja", Date.now());
  ok(await until(() => fhist("DeLaListaVieja").some((h) => h.kind === "skip")), "no suma (estaba en la lista exportada)");

  console.log("   e) follow nuevo y después unfollow + follow");
  const fNuevo = Date.now();
  addFollower("333", "Nuevo", fNuevo);
  followEvent("333", "Nuevo", fNuevo);
  ok(await until(() => fhist("Nuevo").some((h) => h.kind === "auto")), "el follow nuevo suma 15 s");
  ok(db("follows/333/s") === "ev", "y queda en la lista (para que no se pueda abusar)");
  await sleep(2000);
  addFollower("333", "Nuevo", Date.now());
  followEvent("333", "Nuevo", Date.now());
  ok(await until(() => fhist("Nuevo").some((h) => h.kind === "skip" && /ya había dado follow antes en este extensible/.test(h.note))), "el segundo follow no suma");

  console.log("   f) Twitch NO manda el aviso de un follow nuevo");
  addFollower("777", "SinAviso", Date.now() - 500);
  ok(await until(() => fhist("SinAviso").some((h) => h.kind === "auto" && /Recuperado/.test(h.note || "")), 9000), "la revisión lo encuentra y lo suma (Recuperado)", fhist("SinAviso"));
  ok(db("follows/777/s") === "rev", "queda en la lista como recuperado");

  console.log("   g) aviso normal: la revisión no lo cuenta doble");
  const f888 = Date.now();
  addFollower("888", "Normal", f888);
  await sleep(400);
  followEvent("888", "Normal", f888);
  ok(await until(() => fhist("Normal").some((h) => h.kind === "auto")), "suma con su aviso");
  await sleep(4000);
  ok(fhist("Normal").length === 1, "la revisión no lo vuelve a sumar", fhist("Normal").length);

  console.log("   h) aviso que llega tarde, después de que la revisión ya lo recuperó");
  const f555 = Date.now() - 500;
  addFollower("555", "Tardado", f555);
  ok(await until(() => fhist("Tardado").some((h) => /Recuperado/.test(h.note || "")), 9000), "la revisión lo recupera");
  followEvent("555", "Tardado", f555);
  await sleep(1500);
  ok(fhist("Tardado").length === 1, "cuando por fin llega el aviso, no suma otra vez");

  console.log("   i) IMPORTAR a mitad del extensible con un follow cuyo aviso aún no llega");
  const f999 = Date.now() - 200;
  addFollower("999", "MitadStream", f999);
  addFollower("444", "", Date.now() - 3 * YEAR);           // uno viejo que faltaba en la lista
  await pc.click("#btnImportFol");
  ok(await until(() => db("followsImp/444")), "IMPORTAR agrega a los viejos que faltaban");
  ok(db("followsImp/999") == null, "pero NO marca a quien siguió durante el extensible", db("followsImp/999"));
  followEvent("999", "MitadStream", f999);
  ok(await until(() => fhist("MitadStream").some((h) => h.kind === "auto")), "su aviso llega y sí suma");
  await sleep(3500);
  ok(fhist("MitadStream").length === 1, "una sola vez");

  console.log("   k) importar DESPUÉS de contar un follow no lo pisa (el error que contaba doble)");
  const recJusto = JSON.stringify(db("follows/666"));
  await pc.click("#btnImportFol");
  ok(await until(async () => (await pc.textContent("#importInfo")).includes("seguidores")), "importación terminada");
  await sleep(800);
  ok(JSON.stringify(db("follows/666")) === recJusto, "el follow ya contado de Justo sigue intacto", [recJusto, db("follows/666")]);
  followEvent("666", "Justo", fJusto);
  await sleep(1500);
  ok(fhist("Justo").filter((h) => h.kind === "auto").length === 1, "y si Twitch repite el aviso, NO se cuenta dos veces");

  console.log("   l) dos importaciones a la vez: la segunda espera");
  const lockRes = await Promise.all([
    pc.evaluate(() => window.__fb("cas", "followsMeta/importing", null, Date.now())),
    phone.evaluate(() => window.__fb("cas", "followsMeta/importing", null, Date.now())),
  ]);
  ok(lockRes.filter((r) => r && r.ok).length === 1, "solo una copia consigue el candado de importar", lockRes);
  await pc.evaluate(() => window.__fb("set", "followsMeta/importing", null));

  console.log("   m) importados con el formato anterior siguen sirviendo");
  const fOld = Date.now() - 3000;
  fb.adminWrite("follows/1010", { t: Date.now(), fa: Math.floor(fOld / 1000) * 1000, s: "imp" });
  followEvent("1010", "FormatoViejo", fOld);
  ok(await until(() => fhist("FormatoViejo").some((h) => h.kind === "auto")), "mismo follow con formato viejo: suma");
  followEvent("1010", "FormatoViejo", Date.now());
  ok(await until(() => fhist("FormatoViejo").some((h) => h.kind === "skip")), "y un refollow después no suma");

  console.log("   j) total");
  // suman: Justo, Nuevo, SinAviso, Normal, Tardado, MitadStream, FormatoViejo = 7 x 15 s
  ok(fdelta() === 7 * 15000, "en total sumaron exactamente 7 follows (105 s)", fdelta() / 1000);
  ok(await until(async () => (await pc.textContent("#importInfo")).includes("seguidores")), "el panel muestra la última importación");

  console.log("\n12) Botones manuales: sub manual suma tiempo y +1 a subs acumuladas");
  const t6 = db("timer/endTime"), c12 = db("meta/tally/count");
  await pc.click('[data-quick="t1"]');
  ok(await until(() => db("meta/tally/count") === c12 + 1), "subs acumuladas +1");
  ok(await until(() => Math.abs(db("timer/endTime") - t6 - 300000) < 1500), "timer +5 min");

  // ======================================================================
  console.log("\n13) Celular: puede corregir a mano aunque no escuche el chat");
  const t7 = db("timer/endTime");
  await phone.click('[data-qadj="60"]');
  ok(await until(() => Math.abs(db("timer/endTime") - t7 - 60000) < 1500), "+1m desde el celular");
  const c13 = db("meta/tally/count");
  await phone.evaluate(() => document.getElementById("btnSubsAdd").click());
  ok(await until(() => db("meta/tally/count") === c13 + 1), "+1 a subs acumuladas desde el celular");

  console.log("\n13a) Cuadro de Subs acumuladas (solo el conteo, no el tiempo)");
  const tSubs = db("timer"), c13a = subsN();
  await pc.fill("#subsVal", "3"); await pc.click("#btnSubsAdd");
  ok(await until(() => subsN() === c13a + 3), "+ SUMAR 3");
  await pc.fill("#subsVal", "2"); await pc.click("#btnSubsSub");
  ok(await until(() => subsN() === c13a + 1), "- QUITAR 2");
  await pc.fill("#subsVal", "100"); await pc.click("#btnSubsSet");
  ok(await until(() => subsN() === 100), "NÚMERO FIJO 100 (con confirmación)");
  ok(dialogs.some((d) => /Poner las subs acumuladas en 100/.test(d.msg)), "pidió confirmación");
  ok(await until(async () => (await pc.textContent("#subsBig")).trim() === "100"), "el panel muestra 100");
  ok(await until(async () => (await phone.textContent("#subsBig")).trim() === "100"), "el celular también");
  const tSubs2 = db("timer");
  ok(tSubs2.isRunning === tSubs.isRunning && Math.abs((tSubs2.endTime || 0) - (tSubs.endTime || 0)) < 1500 && (tSubs.isRunning || tSubs2.remainingMs === tSubs.remainingMs), "el timer no se tocó");
  ok(hist().some((h) => /Subs acumuladas fijadas en 100/.test(h.text)), "queda en el historial");
  await pc.fill("#subsVal", ""); await pc.click("#btnSubsAdd");
  ok(await until(() => subsN() === 101), "con la casilla vacía suma 1");
  await pc.click("#btnSubsReset");
  ok(await until(() => subsN() === 0), "Reiniciar a 0");
  await pc.fill("#subsVal", "5"); await pc.click("#btnSubsSub");
  await sleep(800);
  ok(subsN() === 0, "no baja de 0");

  console.log("\n13e) AGREGAR AL TIMER: pesos, bits y subs (convierte con Precios y redondea hacia arriba)");
  const remNow = () => db("timer/isRunning") ? db("timer/endTime") - Date.now() : db("timer/remainingMs");
  const near = (a, b) => Math.abs(a - b) < 1500;
  const pesosT = () => db("pesos/total") || 0;
  ok(await pc.evaluate(() => !!document.getElementById("pesosBlock") && !!document.getElementById("btnPesosTimer") && !!document.getElementById("btnBitsTimer") && !!document.getElementById("btnSubsTimer")), "hay cuadro de pesos y botón AGREGAR AL TIMER en los tres");
  await pc.fill("#pesosVal", "8.43");
  ok(await until(async () => (await pc.textContent("#pesosConv")).includes("+26 seg")), "8.43 MXN = 25.29 seg: muestra +26 seg (redondeo hacia arriba)", await pc.textContent("#pesosConv"));
  // cancelar no cambia nada
  dialogPolicy = () => false;
  let r0 = remNow(), p0 = pesosT();
  await pc.click("#btnPesosTimer"); await sleep(800);
  ok(near(remNow(), r0) && pesosT() === p0, "si cancelas, no cambia nada");
  dialogPolicy = () => true;
  r0 = remNow();
  await pc.click("#btnPesosTimer");
  ok(await until(() => pesosT() === p0 + 8.43), "pesos acumulados +8.43");
  ok(near(remNow() - r0, 26000), "timer +26 seg", (remNow() - r0) / 1000);
  ok(dialogs.some((d) => /Agregar al timer \$8\.43 MXN/.test(d.msg) && /\+26 seg/.test(d.msg) && /1 min cada 20 MXN/.test(d.msg)), "la confirmación dice monto, tiempo y precio");
  ok(hist().some((h) => /\$8\.43 MXN agregados al timer/.test(h.text) && h.delta === 26000), "historial con +26 seg");
  ok(await until(() => Object.values(db("pops") || {}).some((p) => p.d === 26000 && /8\.43 MXN/.test(p.lab || ""))), "sale el +26 seg en OBS");
  ok((await pc.inputValue("#pesosVal")) === "", "la casilla se limpia (no se suma dos veces por accidente)");
  r0 = remNow(); p0 = pesosT();
  await pc.fill("#pesosVal", "125"); await pc.click("#btnPesosTimer");
  ok(await until(() => pesosT() === p0 + 125), "125 MXN al total");
  ok(near(remNow() - r0, 375000), "125 MXN = +6 min 15 seg", (remNow() - r0) / 1000);
  ok(await until(async () => (await pc.textContent("#pesosBig")).trim() === "$133.43"), "el cuadro muestra $133.43", await pc.textContent("#pesosBig"));
  // bits
  r0 = remNow(); const bb0 = db("bits/total") || 0;
  await pc.fill("#bitsAddVal", "150"); await pc.click("#btnBitsTimer");
  ok(await until(() => (db("bits/total") || 0) === bb0 + 150), "bits acumulados +150");
  ok(near(remNow() - r0, 450000), "150 bits = +7 min 30 seg", (remNow() - r0) / 1000);
  // subs T2
  r0 = remNow(); const sb0 = subsN(), pk0 = Object.keys(db("pops") || {}).length;
  await pc.fill("#subsVal", "3"); await pc.selectOption("#subsTier", "t2");
  ok(await until(async () => (await pc.textContent("#subsConv")).includes("+30 min")), "3 subs T2: muestra +30 min");
  await pc.click("#btnSubsTimer");
  ok(await until(() => subsN() === sb0 + 3), "subs acumuladas +3");
  ok(near(remNow() - r0, 1800000), "3 subs T2 = +30 min", (remNow() - r0) / 1000);
  ok(await until(() => Object.values(db("pops") || {}).filter((p) => /Sub T2 a mano \d\/3/.test(p.lab || "")).length === 3), "salen 3 números en OBS (uno por sub)");
  await pc.selectOption("#subsTier", "t1");
  // con multiplicador x3
  await pc.click("#btnBoostPlay");
  await until(() => db("boost/isRunning") === true);
  await pc.fill("#pesosVal", "20");
  ok(await until(async () => /\+3 min.*x3/.test(await pc.textContent("#pesosConv"))), "con x3 activo la vista previa dice +3 min (x3)", await pc.textContent("#pesosConv"));
  r0 = remNow();
  await pc.click("#btnPesosTimer");
  ok(await until(() => hist().some((h) => /\$20 MXN agregados al timer a mano · x3/.test(h.text))), "historial marca x3");
  ok(near(remNow() - r0, 180000), "20 MXN con x3 = +3 min", (remNow() - r0) / 1000);
  await pc.click("#btnBoostPause");
  // vacío
  await pc.fill("#pesosVal", ""); await pc.click("#btnPesosTimer");
  ok(await until(async () => (await pc.textContent("#pesosFlash")).includes("Escribe el monto")), "sin monto: avisa y no hace nada");
  // botones del total de pesos (solo el total)
  r0 = remNow(); p0 = pesosT();
  await pc.fill("#pesosVal", "50.5"); await pc.click("#btnPesosAdd");
  ok(await until(() => pesosT() === Math.round((p0 + 50.5) * 100) / 100), "+ SUMAR 50.50 al total");
  ok(near(remNow(), r0), "+ SUMAR no toca el timer");
  await pc.fill("#pesosVal", "0.5"); await pc.click("#btnPesosSub");
  ok(await until(() => pesosT() === Math.round((p0 + 50) * 100) / 100), "- QUITAR 0.50");
  await pc.fill("#pesosVal", "1000"); await pc.click("#btnPesosSet");
  ok(await until(() => pesosT() === 1000), "NÚMERO FIJO 1000");
  ok(await until(async () => (await phone.textContent("#pesosBig")).trim() === "$1,000"), "el celular también lo ve");
  await pc.click("#btnPesosReset");
  ok(await until(() => pesosT() === 0), "Reiniciar a 0");

  // ======================================================================
  console.log("\n13b) Números que caen (+5 min) en OBS");
  // que no queden números de las pruebas anteriores esperando su turno
  await until(() => obs.evaluate(() => document.querySelectorAll("#pops .pop").length === 0), 15000);
  fb.adminWrite("style/pops", { dur: 1.5, max: 6 });          // rápido para la prueba
  await obs.evaluate(() => {
    window.__popLog = [];
    const box = document.getElementById("pops");
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
      if (!n.classList || !n.classList.contains("pop")) continue;
      const r = n.getBoundingClientRect(), t = document.getElementById("tmr").getBoundingClientRect();
      const f = n.querySelector(".pf");
      window.__popLog.push({ text: f.firstElementChild.textContent, lab: (f.querySelector(".pl") || {}).textContent || "", color: getComputedStyle(f).color,
        side: n.classList.contains("l") ? "l" : "r", overlap: !(r.right <= t.left || r.left >= t.right || r.bottom <= t.top || r.top >= t.bottom),
        live: box.querySelectorAll(".pop").length, fs: parseFloat(n.style.fontSize), inside: r.left >= 0 && r.right <= window.innerWidth, delay: n.dataset.ts ? Date.now() - Number(n.dataset.ts) : -1 });
    } }).observe(box, { childList: true });
  });
  const plog = () => obs.evaluate(() => window.__popLog);
  const GREEN = "rgb(61, 255, 138)", BLUE = "rgb(61, 139, 255)", RED = "rgb(255, 77, 109)";
  const since = async () => (await plog()).length;
  let n0 = await since();
  sub("PopFan");
  ok(await until(async () => (await plog()).slice(n0).some((p) => p.text === "+5 min" && /Sub T1 de PopFan/.test(p.lab))), "sub: sale '+5 min' con etiqueta", (await plog()).slice(n0));
  let p1 = (await plog()).slice(n0).find((p) => p.text === "+5 min");
  ok(p1 && p1.color === GREEN, "en verde", p1 && p1.color);
  ok(p1 && !p1.overlap, "a un lado, sin tapar el timer");
  n0 = await since();
  massGift("Popper", 5, "GIDPOP");
  await until(async () => (await plog()).slice(n0).filter((p) => /Regalo de Popper \d\/5/.test(p.lab)).length >= 4, 8000);
  await obs.screenshot({ path: path.join(HERE, "shot-obs-pops.png") }).catch(() => {});
  ok(await until(async () => (await plog()).slice(n0).filter((p) => /Regalo de Popper \d\/5/.test(p.lab)).length === 5, 8000), "regalo de 5: salen 5 números, uno por sub");
  const g5 = (await plog()).slice(n0).filter((p) => /Regalo de Popper/.test(p.lab));
  ok(g5.every((p) => p.text === "+5 min" && !p.overlap), "cada uno '+5 min' y ninguno tapa el timer");
  ok(new Set(g5.map((p) => p.side)).size === 2, "repartidos a los dos lados", g5.map((p) => p.side));
  n0 = await since();
  await pc.fill("#adjS", "200"); await pc.click('[data-adj="1"][data-sign="1"]');
  ok(await until(async () => (await plog()).slice(n0).some((p) => p.text === "+3 min 20 seg")), "200 seg a mano: '+3 min 20 seg'", (await plog()).slice(n0).map((p) => p.text));
  n0 = await since();
  await pc.click("#btnBoostPlay");
  await until(() => db("boost/isRunning") === true);
  sub("PopMult");
  ok(await until(async () => (await plog()).slice(n0).some((p) => p.text === "+15 min" && /x3/.test(p.lab))), "con multiplicador x3: '+15 min' y la etiqueta dice x3");
  ok((await plog()).slice(n0).find((p) => p.text === "+15 min").color === BLUE, "en azul");
  await pc.click("#btnBoostPause");
  n0 = await since();
  await pc.click('[data-qadj="-300"]');
  ok(await until(async () => (await plog()).slice(n0).some((p) => p.text === "-5 min" && p.color === RED)), "quitar 5 min: '-5 min' en rojo");
  // interruptores
  await pc.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
  await pc.uncheck("#popManualOn");
  await until(() => db("style/pops/manualOn") === false);
  n0 = await since();
  await pc.click('[data-qadj="60"]');
  await sleep(1500);
  ok((await plog()).length === n0, "con 'lo que se suma a mano' apagado, el +1m manual no sale");
  await pc.check("#popManualOn");
  // color elegido en el panel
  await pc.evaluate(() => { const el = document.querySelector('[data-pc="bits"]'); el.value = "#ff9900"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  ok(await until(() => db("style/pops/bits") === "#ff9900"), "color de bits cambiado desde el panel");
  n0 = await since();
  cheer("PopBits", 100);
  ok(await until(async () => (await plog()).slice(n0).some((p) => /100 bits de PopBits/.test(p.lab) && p.color === "rgb(255, 153, 0)")), "los bits salen del color elegido");
  // botón de prueba
  n0 = await since();
  await pc.click('[data-poptest="odd"]');
  ok(await until(async () => (await plog()).slice(n0).some((p) => p.text === "+3 min 20 seg" && /Prueba/.test(p.lab))), "botón PROBAR se ve en OBS");
  // tamaño fijo (sin reducción): todos con el mismo tamaño
  ok((await plog()).every((p) => p.inside), "ninguno se sale de la pantalla por los lados", (await plog()).filter((p) => !p.inside));
  ok((await plog()).filter((p) => !/Regalo de Popper [45]/.test(p.lab)).every((p) => p.delay < 1500), "salen al momento (menos de 1.5 s después del evento)", (await plog()).map((p) => p.delay));
  const sizes = new Set((await plog()).map((p) => Math.round(p.fs)));
  ok(sizes.size === 1, "todos del mismo tamaño", [...sizes]);
  // se borran solos
  ok(await until(() => obs.evaluate(() => document.querySelectorAll("#pops .pop").length === 0), 6000), "se desvanecen y se borran solos");

  console.log("\n13c) Avalancha: regalo de 60 subs (que no se trabe)");
  n0 = await since();
  await obs.evaluate(() => { window.__popStats.maxLive = 0; window.__popStats.merged = 0; });
  const tBefore = (await obs.textContent("#tmr .t-front")).trim();
  massGift("Ballena", 60, "GID60");
  ok(await until(() => db("meta/tally/count") >= 60, 9000), "cuenta las 60 subs");
  await sleep(1200);
  const tDuring = (await obs.textContent("#tmr .t-front")).trim();
  ok(tDuring !== tBefore, "el timer sigue corriendo y actualizándose durante la avalancha", [tBefore, tDuring]);
  const st = await obs.evaluate(() => window.__popStats);
  ok(st.maxLive <= 6, "nunca más números a la vez que el máximo (6)", st.maxLive);
  ok(st.merged > 0, "lo que pasó de 30 en fila se juntó en uno", st);
  ok(await until(() => obs.evaluate(() => document.querySelectorAll("#pops .pop").length === 0), 15000), "al rato no queda ninguno en pantalla");
  ok(Object.keys(db("pops") || {}).every((k) => /^[\w-]+$/.test(k)), "avisos guardados con claves válidas");

  console.log("\n13d) Recargar el overlay no repite números viejos");
  await obs.reload();
  await obs.waitForLoadState("load");
  await sleep(2500);
  ok(await obs.evaluate(() => window.__popStats.shown === 0), "al recargar no salen los de antes");
  ok(await until(() => Object.values(db("presence") || {}).some((p) => p.where === "Overlay OBS" && p.irc), 8000), "OBS vuelve a escuchar el chat");

  console.log("\n14) Si OBS se cae, la PC cuenta sola (respaldo)");
  await obs.close();
  ok(await until(() => !Object.values(db("presence") || {}).some((p) => p.where === "Overlay OBS")), "OBS ya no aparece conectado");
  ok(await until(() => pc.evaluate(() => !document.getElementById("lightTimer").classList.contains("on"))), "la luz del overlay se pone en rojo");
  const c14 = db("meta/tally/count"), t8 = db("timer/endTime");
  sub("SinObs");
  ok(await until(() => db("meta/tally/count") === c14 + 1), "la PC contó la sub");
  await sleep(800);
  ok(Math.abs(db("timer/endTime") - t8 - 300000) < 1500, "y sumó el tiempo");

  // ======================================================================
  console.log("\n15) Reglas de Firebase");
  const viewerTry = await viewer.evaluate(async () => { try { await window.__fb("set", "timer/remainingMs", 1); const r = await window.__fb("set", "timer", { isRunning: false, endTime: 0, remainingMs: 1 }); return r; } catch (e) { return String(e); } });
  ok(viewerTry && viewerTry.denied, "overlay sin clave NO puede tocar el timer");
  const ctxC = await makeContext();
  const cPage = await openPage(ctxC, BASE + "?display#k=" + COUNTER.password, "overlay2", { counter: COUNTER });
  await until(() => Object.values(db("presence") || {}).some((p) => p.where === "Overlay OBS"));
  const r1 = await cPage.evaluate(() => window.__fb("set", "uptime/start", 5));
  ok(r1.denied, "overlay con clave NO puede cambiar el tiempo total");
  const r2 = await cPage.evaluate(() => window.__fb("set", "prices/t1", 99999));
  ok(r2.denied, "overlay con clave NO puede cambiar precios");
  const r3 = await pc.evaluate(() => window.__fb("set", "timer", { isRunning: false, endTime: 0, remainingMs: 5, hack: "x" }));
  ok(r3.denied, "ni un admin puede meter campos raros al timer");
  const r4 = await pc.evaluate(() => window.__fb("set", "timer/remainingMs", -5));
  ok(r4.denied, "tiempo negativo rechazado");
  const r5 = await pc.evaluate(() => window.__fb("set", "boost/factor", 50));
  ok(r5.denied, "multiplicador x50 rechazado (máximo x20)");
  const r6 = await pc.evaluate(() => window.__fb("set", "uptime/start", Date.now() + 86400000));
  ok(r6.denied, "inicio de tiempo total en el futuro rechazado");
  const r7 = await pc.evaluate(() => window.__fb("set", "meta/tally/count", "mil"));
  ok(r7.denied, "conteo de subs con texto rechazado");
  // ninguna escritura normal de la app fue rechazada (solo las de esta sección)
  const appDenials = fb.denials.filter((d) => !["timer/remainingMs", "timer", "uptime/start", "prices/t1", "boost/factor", "meta/tally/count"].includes(d.path) && !/^(timer|uptime\/start|prices|boost\/factor|meta\/tally)/.test(d.path));
  ok(appDenials.length === 0, "ninguna escritura normal de la app fue rechazada por las reglas", appDenials);

  // ======================================================================
  console.log("\n15b) Panel en pestaña de fondo: el reloj no se congela");
  const hidden = await pc.evaluate(() => document.hidden);
  const shown = (await pc.textContent("#tmr .t-front")).trim();
  const real = await pc.evaluate(() => 0);
  const remDb = db("timer/isRunning") ? db("timer/endTime") - Date.now() : db("timer/remainingMs");
  const toS = (t) => t.split(":").reduce((a, x) => a * 60 + Number(x), 0);
  ok(Math.abs(toS(shown) - Math.floor(remDb / 1000)) <= 2, `panel (oculto=${hidden}) muestra el tiempo real`, [shown, Math.floor(remDb / 1000)]);

  console.log("\n15c) El timer llega a 0");
  await pc.fill("#ovH", "0"); await pc.fill("#ovM", "0"); await pc.fill("#ovS", "3");
  await pc.click("#btnSetExact");
  ok(await until(() => db("timer/ended") === true, 9000), "a los 3 s se marca TERMINADO");
  await sleep(2500);
  ok(hist().filter((h) => h.kind === "end").length === 1, "una sola marca de FIN aunque haya varias copias abiertas", hist().filter((h) => h.kind === "end").length);
  ok(await until(async () => (await pc.textContent("#runText")).includes("TERMINADO")), "el panel dice TERMINADO");
  const c15 = db("meta/tally/count");
  sub("Tarde");
  ok(await until(() => db("meta/tally/count") === c15 + 1), "una sub después del final: subs acumuladas sí la cuenta");
  ok(await until(() => hist().some((h) => /Tarde/.test(h.text) && h.kind === "skip")), "el tiempo no: queda en naranja 'no sumó'");
  ok(!Object.values(db("pops") || {}).some((p) => /Tarde/.test(p.lab || "")), "y no sale ningún número en pantalla");
  ok(db("timer/remainingMs") === 0 && db("timer/isRunning") === false, "el timer sigue en 0", db("timer"));

  console.log("\n15d) Interruptor del celular: activar escucha");
  await phone.click("#listenChip");
  await phone.waitForLoadState("load");
  ok(await until(() => Object.values(db("presence") || {}).some((p) => p.mobile && p.listen === true && p.irc), 9000) || await (async () => { await phone.click("#btnLogin").catch(() => {}); return until(() => Object.values(db("presence") || {}).some((p) => p.mobile && p.listen === true && p.irc), 9000); })(), "al activarlo, el celular escucha el chat tras recargar");
  ok(dialogs.some((d) => /En celular no conviene/.test(d.msg)), "antes avisa que en celular no conviene");

  console.log("\n16) Errores de consola");
  for (const [p, info] of pageInfo) if (!p.isClosed() || info.name === "overlay OBS") ok(info.errors.length === 0, `sin errores de consola: ${info.name}`, info.errors.slice(0, 5));

  // capturas para revisar a ojo
  await pc.click("#btnUpPause").catch(() => {});
  await pc.fill("#upAdjM", "15");
  await pc.evaluate(() => document.querySelector(".up-block").scrollIntoView());
  await sleep(800);
  await pc.screenshot({ path: path.join(HERE, "shot-panel-uptime.png") });
  await pc.fill("#pesosVal", "8.43"); await pc.fill("#bitsAddVal", "150"); await pc.fill("#subsVal", "3");
  await pc.evaluate(() => document.getElementById("subsBlock").scrollIntoView());
  await sleep(1200);
  await pc.screenshot({ path: path.join(HERE, "shot-panel-subs.png") });
  await pc.evaluate(() => window.scrollTo(0, 0));
  await pc.screenshot({ path: path.join(HERE, "shot-panel-top.png") });
  await phone.evaluate(() => document.querySelector(".up-block").scrollIntoView());
  await phone.screenshot({ path: path.join(HERE, "shot-phone-uptime.png") });
} catch (e) {
  fail++; fails.push("EXCEPCIÓN: " + e.message); console.log(e);
} finally {
  console.log("RECHAZOS:", JSON.stringify(fb.denials));
  console.log(`\n==== ${pass} OK, ${fail} fallas ====`);
  if (fails.length) console.log(fails.join("\n"));
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
}
