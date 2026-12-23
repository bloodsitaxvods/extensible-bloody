// Pruebas de estadisticas.html: entra como admin, lee los datos de un extensible y revisa las cifras.
// Uso: node test-estadisticas.mjs ruta/al/export.json
// (el export de Firebase: Realtime Database > tres puntos > Exportar JSON)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { FakeFB, getAt } from "./fakefb.mjs";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const MOCK = path.join(HERE, "mock");
const EXPORT = process.argv[2];
if (!EXPORT || !fs.existsSync(EXPORT)) { console.log("Falta el export: node test-estadisticas.mjs export.json"); process.exit(2); }

const fb = new FakeFB(path.join(REPO, "database.rules.json"));
const ADMIN = { uid: "uidGenry", email: "genry@test.com" };
const OTHER = { uid: "uidNadie", email: "nadie@test.com" };
const data = JSON.parse(fs.readFileSync(EXPORT, "utf8"));
for (const k of ["config", "frameData", "frameList", "admins", "counters", "presence"]) delete data[k];
for (const [k, v] of Object.entries(data)) fb.adminWrite(k, v);
fb.adminWrite("admins", { [ADMIN.uid]: true });

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0].split("#")[0]);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(REPO, p.replace(/^\/extensible-bloody/, ""));
  if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream" });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(8766, r));
const BASE = "http://localhost:8766/extensible-bloody/";

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  OK  " + name); }
  else { fail++; console.log("  FALLA " + name + (extra !== undefined ? "  -> " + JSON.stringify(extra) : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(60); } return false; }

const CHROME = ["/usr/bin/google-chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ["--no-sandbox"] });
async function open(user, url, width = 1400) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
  await ctx.exposeBinding("__fb", (src, op, ...a) => fb.handle(src.frame, op, ...a));
  await ctx.route("https://www.gstatic.com/firebasejs/**", (route) => {
    const u = route.request().url();
    const f = u.includes("firebase-database") ? "db.js" : u.includes("firebase-auth") ? "auth.js" : "app.js";
    route.fulfill({ status: 200, contentType: "application/javascript", body: fs.readFileSync(path.join(MOCK, f), "utf8") });
  });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|twitch\.tv/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript((a) => { window.__TESTAUTH = a; }, { google: user });
  await page.goto(url);
  return { page, ctx, errors };
}
const txt = (page, sel) => page.$eval(sel, (e) => e.textContent.trim());

try {
  const before = JSON.stringify(fb.root);

  console.log("\n1) Sin permiso");
  {
    const { page, ctx } = await open(OTHER, BASE + "estadisticas.html");
    await page.click("#btnLogin");
    ok(await until(async () => /no tiene permiso/.test(await txt(page, "#gateMsg"))), "una cuenta que no es admin no ve nada");
    ok(await page.$eval("#app", (e) => e.hidden), "las estadísticas quedan ocultas");
    await ctx.close();
  }

  console.log("\n2) Admin: cifras");
  const { page, ctx, errors } = await open(ADMIN, BASE + "estadisticas.html");
  await page.click("#btnLogin");
  ok(await until(async () => (await txt(page, "#kSum")) !== "—"), "carga los datos");
  const S = {
    range: await txt(page, "#mRange"), up: await txt(page, "#kUptime"), sum: await txt(page, "#kSum"), sumN: await txt(page, "#kSumN"),
    run: await txt(page, "#kRun"), pause: await txt(page, "#kPause"), pauseN: await txt(page, "#kPauseN"), end: await txt(page, "#kEnd"), endN: await txt(page, "#kEndN"),
    cards: await page.$$eval("#cards .card", (cs) => cs.map((c) => c.innerText.replace(/\s+/g, " "))),
  };
  console.log("   " + S.range);
  ok(S.range.startsWith("Del 11/12 17:18:52 al 23/12 07:16:48") && /610 movimientos/.test(S.range), "rango y movimientos", S.range);
  ok(S.up === "254:08:04", "tiempo total del directo = el del panel (254:08:04)", S.up);
  ok(S.sum === "144:03:19", "sumado al timer", S.sum);
  ok(/automático 70 h 21 min 6 seg · manual 73 h 42 min 13 seg/.test(S.sumN), "automático y manual", S.sumN);
  ok(S.run === "149:03:20", "timer corriendo", S.run);
  ok(S.pause === "128:54:37" && S.pauseN === "29 pausas", "pausas", [S.pause, S.pauseN]);
  ok(S.end === "Llegó a 0" && S.endN === "23/12 a las 07:16:48", "final", [S.end, S.endN]);
  const card = (n) => S.cards.find((c) => c.startsWith(n)) || "";
  ok(/SUBS 336 contadas/i.test(card("SUBS")) && /Propias: 13 · Regaladas: 323/.test(card("SUBS")) && /Prime: 3/.test(card("SUBS")) && /Regalaron: 16 personas/.test(card("SUBS")), "tarjeta de subs", card("SUBS"));
  ok(/5,478 bits/.test(card("BITS")) && /Cheers: 54/.test(card("BITS")) && /1,000 bits \(FFNADIE_GG\)/.test(card("BITS")), "tarjeta de bits", card("BITS"));
  ok(/RAIDS 29 raids/i.test(card("RAIDS")) && /Viewers en total: 322/.test(card("RAIDS")) && /45 viewers \(Paumingg\)/.test(card("RAIDS")) && /No contados: 9/.test(card("RAIDS")), "tarjeta de raids", card("RAIDS"));
  ok(/FOLLOWS 97 follows/i.test(card("FOLLOWS")) && /Recuperados por la revisión: 28/.test(card("FOLLOWS")) && /importados: 3,779/.test(card("FOLLOWS")), "tarjeta de follows", card("FOLLOWS"));
  ok(/\$3,740 MXN/.test(card("PESOS")) && /Donaciones PayPal: 53/.test(card("PESOS")) && /Pagos sumados al timer: 7/.test(card("PESOS")), "tarjeta de pesos", card("PESOS"));
  ok(/MULTIPLICADOR 14 veces/i.test(card("MULTIPLICADOR")) && /El más largo: 1:30:00/.test(card("MULTIPLICADOR")) && /Extra ganado por el multiplicador: 44 h 46 min 37 seg/.test(card("MULTIPLICADOR")), "tarjeta del multiplicador", card("MULTIPLICADOR"));
  ok(/AJUSTES MANUALES 87 ajustes/i.test(card("AJUSTES")) && /Neto: 13 h 55 min/.test(card("AJUSTES")), "tarjeta de ajustes", card("AJUSTES"));
  ok(/NO CONTADOS 10/i.test(card("NO CONTADOS")), "tarjeta de no contados", card("NO CONTADOS"));
  const x2rows = await page.$$eval("#tX2 tr", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ")));
  ok(x2rows.length === 14 && /16\/12 00:43/.test(x2rows[6]) && /14:32:20/.test(x2rows[6]), "multiplicador vez por vez (14 filas)", [x2rows.length, x2rows[6]]);
  const types = await page.$$eval("#tTypes tr", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ")));
  ok(types.length === 7 && /Subs 62 h 56 min/.test(types[0]) && /43\.7%/.test(types[0]), "tiempo por tipo", types[0]);
  const days = await page.$$eval("#tDays tr", (r) => r.length);
  ok(days === 13, "13 días en la tabla", days);
  ok(await page.$$eval("#gDays .col", (c) => c.length) === 13 && await page.$$eval("#gHours .col", (c) => c.length) === 24, "gráficas de días y horas");
  const g = await page.$$eval("#tGift tr", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ")));
  ok(/MainSupportVaisravana 109 subs/.test(g[0]), "top de subs regaladas", g[0]);
  const rr = await page.$$eval("#tRaids tr", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ")));
  ok(/Kizashi_saya 97 viewers 6 raids/.test(rr[0]), "top de raids por viewers", rr[0]);
  const bg = await page.$$eval("#tBig tr", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ")));
  ok(bg.length === 10 && /\$1,000 MXN/.test(bg[0]) && /21:06:40/.test(bg[0]), "momentos más grandes", bg[0]);

  console.log("\n3) Actualizar y solo lectura");
  fb.adminWrite("history/zzNuevo", { ts: Date.now(), kind: "auto", text: "Follow de Prueba", delta: 10000 });
  await page.click("#btnRefresh");
  ok(await until(async () => /611 movimientos/.test(await txt(page, "#mRange"))), "ACTUALIZAR vuelve a leer");
  await sleep(500);
  const after = JSON.parse(JSON.stringify(fb.root));
  delete after.history.zzNuevo;
  ok(JSON.stringify(after) === before, "la página no escribió nada en Firebase");
  await page.setViewportSize({ width: 400, height: 900 });
  await sleep(400);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(over <= 2, "en celular no se sale de la pantalla", over);
  await page.screenshot({ path: path.join(HERE, "estadisticas-celular.png"), fullPage: true });
  await page.setViewportSize({ width: 1400, height: 1000 });
  await sleep(300);
  await page.screenshot({ path: path.join(HERE, "estadisticas.png"), fullPage: true });
  ok(errors.length === 0, "sin errores en la consola", errors);
  await ctx.close();

  console.log("\n4) Botón en el panel");
  {
    const { page, ctx } = await open(ADMIN, BASE + "index.html");
    await page.click("#btnLogin");
    await page.waitForSelector("#panel", { state: "visible" });
    const [pop] = await Promise.all([ctx.waitForEvent("page"), page.click("#btnStats")]);
    await pop.waitForLoadState();
    ok(/estadisticas\.html/.test(pop.url()), "Estadísticas abre la página en otra pestaña", pop.url());
    await ctx.close();
  }
} catch (e) {
  fail++; console.log("EXCEPCIÓN " + (e && e.stack || e));
}
console.log(`\n==== ${pass} OK, ${fail} fallas ====`);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
