// R271 · Diana pide códigos en el bot de Telegram, solo de sus cuentas.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
process.env.ALIANZA_INICIO_PUBLINEXTHN = process.env.ALIANZA_INICIO_PUBLINEXTHN || "2000-01-01"; // R228 · estas pruebas no dependen de la fecha real de inicio (01/12/2026)
function fakeDb() {
  const store = new Map(); let auto = 0;
  const cmp = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : v);
  const docRef = (col, id) => ({
    id,
    async get() { const d = store.get(`${col}/${id}`); return { id, exists: !!d, data: () => (d ? structuredClone(d) : undefined) }; },
    async set(data, opts) { const k = `${col}/${id}`; store.set(k, opts?.merge ? { ...(store.get(k) || {}), ...structuredClone(data) } : structuredClone(data)); },
    async delete() { store.delete(`${col}/${id}`); },
  });
  const query = (col, filters = [], lim = Infinity, order = null) => ({
    where(f, op, v) { return query(col, [...filters, [f, op, v]], lim, order); },
    limit(n) { return query(col, filters, n, order); },
    orderBy(f, dir) { return query(col, filters, lim, [f, dir]); },
    select() { return this; },
    async get() {
      let docs = [...store.entries()].filter(([k]) => k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes("/")).map(([k, d]) => ({ id: k.slice(col.length + 1), ref: docRef(col, k.slice(col.length + 1)), data: () => structuredClone(d), _d: d }));
      for (const [f, op, v] of filters) docs = docs.filter((x) => (op === ">=" ? cmp(x._d[f]) >= cmp(v) : op === "<=" ? cmp(x._d[f]) <= cmp(v) : op === "==" ? x._d[f] === v : true));
      if (order) docs.sort((a, b) => String(a._d[order[0]]).localeCompare(String(b._d[order[0]])) * (order[1] === "desc" ? -1 : 1));
      docs = docs.slice(0, lim);
      return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
    },
  });
  return {
    store,
    collection: (col) => ({ ...query(col), doc: (id) => docRef(col, id || `auto${++auto}`), add: async (d) => { const r = docRef(col, `auto${++auto}`); await r.set(d); return r; } }),
    async runTransaction(fn) { return fn({ get: (x) => x.get(), set: (ref, data, opts) => ref.set(data, opts), update: (ref, data) => ref.set(data, { merge: true }) }); },
  };
}



const db = fakeDb();
process.env.ALIANZA_SESSION_SECRET = "s".repeat(40);
const { crearAlianzaTg } = require("../index_41_alianza_tg");
const enviados = [], llamadas = [];
const bot = { sendMessage: async (chatId, texto, o) => { enviados.push({ chatId: String(chatId), texto, o }); return {}; }, answerCallbackQuery: async () => {} };
const imap = {}; for (const f of ["cmdCode", "cmdHogar", "cmdPrime", "cmdLink", "cmdInbox"]) imap[f] = async (chatId, correo) => { llamadas.push([f, correo]); };
const T = crearAlianzaTg({ db, bot, enqueue: async () => ({}), getDestinoChatIds: async () => [], env: {}, imap });
const DIANA = 7001, OTRO = 8001;
const ultimo = (chat) => [...enviados].reverse().find((m) => m.chatId === String(chat));
const msg = (from, text) => ({ chat: { id: from, type: "private" }, from: { id: from }, text });
const cb = (from, data) => ({ id: "q", data, from: { id: from }, message: { chat: { id: from } } });
const botones = (m) => ((m && m.o && m.o.reply_markup && m.o.reply_markup.inline_keyboard) || []).flat();

test.before(async () => {
  await db.collection("alianza_telegram").doc(String(DIANA)).set({ allianceId: "publinexthn", usuario: "diana", chatId: String(DIANA), activo: true });
  await db.collection("alianza_clientes").doc("c1").set({ allianceId: "publinexthn", codigo: "PUB-0001", nombre: "Cliente Prueba", estado: "activo", servicios: [
    { plataforma: "Netflix", correo: "propia@prueba.test", clave: "x" },
    { plataforma: "Paramount+", correo: "nuestra@prueba.test", clave: "y", inventarioId: "inv1", origenEntrega: "sublicuentas" },
  ] });
  await db.collection("alianza_cuentas").doc("k1").set({ allianceId: "publinexthn", plataforma: "Disney+", correo: "completa@prueba.test", estado: "activa" });
  await db.collection("alianza_cuentas").doc("k2").set({ allianceId: "otra", plataforma: "Max", correo: "ajena@prueba.test", estado: "activa" });
});

test("R271 · el menú de Diana trae el botón Códigos", async () => {
  await T.tryMensaje(msg(DIANA, "/menu"));
  assert.ok(botones(ultimo(DIANA)).some((b) => b.callback_data === "alz:cod"));
});

test("R271 · cuenta de su ficha: todos los tipos; se registra en bitácora sin el correo completo", async () => {
  await T.tryCallback(cb(DIANA, "alz:cod"));
  await T.tryMensaje(msg(DIANA, "Propia@Prueba.test"));
  const tipos = botones(ultimo(DIANA)).map((b) => b.callback_data);
  for (const t of ["code", "hogar", "prime", "link", "inbox"]) assert.ok(tipos.includes(`alz:cod:${t}`), t);
  await T.tryCallback(cb(DIANA, "alz:cod:code"));
  assert.deepEqual(llamadas.at(-1), ["cmdCode", "propia@prueba.test"]);
  const aud = [...db.store.entries()].filter(([k, v]) => k.startsWith("alianza_auditoria/") && v.accion === "codigo_tg");
  assert.ok(aud.length && !JSON.stringify(aud).includes("propia@prueba.test"));
});

test("R271 · cuenta completa suya también vale (por comando /hogar)", async () => {
  await T.tryMensaje(msg(DIANA, "/hogar completa@prueba.test"));
  assert.deepEqual(llamadas.at(-1), ["cmdHogar", "completa@prueba.test"]);
});

test("R271 · cuenta de Sublicuentas: código sí; enlace de clave y bandeja no", async () => {
  const n = llamadas.length;
  await T.tryMensaje(msg(DIANA, "/code nuestra@prueba.test"));
  assert.deepEqual(llamadas.at(-1), ["cmdCode", "nuestra@prueba.test"]);
  await T.tryMensaje(msg(DIANA, "/link nuestra@prueba.test"));
  await T.tryMensaje(msg(DIANA, "/inbox nuestra@prueba.test"));
  assert.equal(llamadas.length, n + 1);
  assert.match(ultimo(DIANA).texto, /solo puede pedir código/);
});

test("R287 · acceso general: cualquier correo da código/Hogar/Prime; enlace de clave y bandeja no; correo mal escrito se rechaza", async () => {
  const n = llamadas.length;
  await T.tryMensaje(msg(DIANA, "/code nueva.recien@gmail.com"));
  assert.deepEqual(llamadas.at(-1), ["cmdCode", "nueva.recien@gmail.com"]);
  await T.tryMensaje(msg(DIANA, "/hogar otra.cuenta@prueba.test"));
  assert.deepEqual(llamadas.at(-1), ["cmdHogar", "otra.cuenta@prueba.test"]);
  await T.tryMensaje(msg(DIANA, "/link nueva.recien@gmail.com"));
  await T.tryMensaje(msg(DIANA, "/inbox nueva.recien@gmail.com"));
  assert.equal(llamadas.length, n + 2, "link e inbox no se dan en cuentas que no son suyas");
  await T.tryCallback(cb(DIANA, "alz:cod"));
  await T.tryMensaje(msg(DIANA, "mal-escrito"));
  assert.match(ultimo(DIANA).texto, /mal escrito/);
});

test("R271 · sin vínculo no hay códigos por la alianza", async () => {
  const n = llamadas.length;
  const r = await T.tryMensaje(msg(OTRO, "/code propia@prueba.test"));
  assert.equal(r, false); assert.equal(llamadas.length, n);
});

test("R271 · imapAllowed calla para Diana (index_41 le responde) y el módulo IMAP usa db", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "index_07_imap.js"), "utf8");
  assert.match(src, /const \{ bot, db, EMAIL_ACCOUNTS \} = require\("\.\/index_01_core"\)/);
  assert.match(src, /alianza_telegram"\)\.doc\(String\(userId/);
});

test("R272 · Diana pide una cuenta completa para ella desde el bot", async () => {
  await T.tryCallback(cb(DIANA, "alz:np"));
  assert.ok(botones(ultimo(DIANA)).some((b) => b.callback_data === "alz:np:yo"));
  await T.tryCallback(cb(DIANA, "alz:np:yo"));
  await T.tryCallback(cb(DIANA, "alz:np:p:1")); // Disney+
  assert.match(ultimo(DIANA).texto, /cuenta completa/);
  await T.tryCallback(cb(DIANA, "alz:np:ok"));
  const ped = [...db.store.entries()].filter(([k]) => k.startsWith("alianza_pedidos/")).map(([, v]) => v).pop();
  assert.equal(ped.plataforma, "Disney+ (cuenta completa)"); assert.equal(ped.cuentaCompleta, true); assert.equal(ped.clienteId, "");
});
