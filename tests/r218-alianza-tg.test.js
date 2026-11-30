// R218 · Bot Telegram de la alianza Publinexthn: vínculo seguro, menús de Diana, Sublicuentas atiende pedidos, avisos y tarea diaria.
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
const API = require("../lib_alianza_api");
const enviados = [], cola = [];
const bot = { sendMessage: async (chatId, texto, o) => { enviados.push({ chatId: String(chatId), texto, o }); return {}; }, answerCallbackQuery: async () => {} };
const T = crearAlianzaTg({ db, bot, enqueue: async (j) => { cola.push(j); return { id: "x" }; }, getDestinoChatIds: async () => ["5728675990"], env: {} });
const DIANA = 7001, SUB = 9001, OTRO = 8001;
const esSuper = (id) => async () => id === SUB;
const ultimo = (chat) => [...enviados].reverse().find((m) => m.chatId === String(chat));
const msg = (from, text) => ({ chat: { id: from, type: "private" }, from: { id: from, first_name: "Prueba" }, text, message_id: Math.floor(Math.random() * 1e6) });
const cb = (from, data) => ({ id: "q", data, from: { id: from }, message: { chat: { id: from } } });
const botones = (m) => ((m && m.o && m.o.reply_markup && m.o.reply_markup.inline_keyboard) || []).flat();
async function api(actor, body) { let status = 200, out; const res = { setHeader() {}, status(s) { status = s; return this; }, json(x) { out = x; return this; }, end() { return this; } }; await API.handleAlianza(db, actor, body, res); return { status, ...out }; }
const dianaWeb = { tipo: "alianza", allianceId: "publinexthn", usuario: "diana", sid: null };
const subWeb = { tipo: "sublicuentas", usuario: "sublicuentas", allianceId: null };
async function tokenVinculo(venceMin = 10) {
  const token = crypto.randomBytes(18).toString("base64url");
  await db.collection("alianza_tg_tokens").doc(crypto.createHash("sha256").update(token).digest("hex")).set({ allianceId: "publinexthn", usuario: "diana", venceAt: new Date(Date.now() + venceMin * 60000).toISOString(), usadoAt: null });
  return token;
}

test("sin vínculo: el bot no muestra nada de la alianza; un usuario cualquiera sigue al flujo normal", async () => {
  assert.equal(await T.tryMensaje(msg(OTRO, "hola"), { esSuper: esSuper(OTRO) }), false);
  await T.tryCallback(cb(OTRO, "alz:car"), { esSuper: esSuper(OTRO) });
  assert.match(ultimo(OTRO).texto, /no está vinculado/);
  await T.tryCallback(cb(OTRO, "alz:s:ped"), { esSuper: esSuper(OTRO) });
  assert.match(ultimo(OTRO).texto, /Solo Sublicuentas/);
});

test("vínculo: token de un uso, vencido rechazado, solo chat privado", async () => {
  const viejo = await tokenVinculo(-1);
  assert.equal(await T.tryVincular(msg(DIANA, `/start alz_${viejo}`)), true); assert.match(ultimo(DIANA).texto, /venció/);
  const tk = await tokenVinculo();
  assert.equal(await T.tryVincular({ ...msg(DIANA, `/start alz_${tk}`), chat: { id: DIANA, type: "group" } }), true); assert.match(ultimo(DIANA).texto, /chat privado/);
  await T.tryVincular(msg(DIANA, `/start alz_${tk}`));
  assert.ok(enviados.some((m) => m.chatId === String(DIANA) && /Telegram conectado/.test(m.texto)));
  await T.tryVincular(msg(OTRO, `/start alz_${tk}`)); assert.match(ultimo(OTRO).texto, /ya se usó/);
  assert.equal(db.store.get(`alianza_telegram/${DIANA}`).activo, true);
});

let cliId;
test("Diana: cartera y nuevo pedido paso a paso; Sublicuentas recibe el aviso", async () => {
  await api({ ...subWeb, allianceId: "publinexthn" }, { accion: "fijar_costo_plataforma", allianceId: "publinexthn", plataforma: "Netflix", costo: "75" });
  cliId = (await api(dianaWeb, { accion: "crear_cliente", nombre: "Juan María (prueba)", operationId: "op-tg-cli01" })).clienteId;
  await T.tryCallback(cb(DIANA, "alz:car"), {}); assert.match(ultimo(DIANA).texto, /PUB-0001 · Juan María/);
  await T.tryCallback(cb(DIANA, "alz:np"), {});
  await T.tryMensaje(msg(DIANA, "pub-0001"), {}); assert.match(ultimo(DIANA).texto, /¿Qué servicio/);
  await T.tryCallback(cb(DIANA, "alz:np:p:0"), {});
  await T.tryCallback(cb(DIANA, "alz:np:t:n"), {});
  await T.tryMensaje(msg(DIANA, "1 pantalla"), {});
  await T.tryCallback(cb(DIANA, "alz:np:ok"), {});
  assert.ok(enviados.some((m) => /Pedido PED-0001 enviado/.test(m.texto)));
  const r = await T.procesarAvisos();
  assert.equal(r.enviados, 1); assert.equal(cola[0].chatId, "5728675990"); assert.match(cola[0].text, /Pedido PED-0001 de Publinexthn/); assert.match(cola[0].text, /Nota: 1 pantalla/);
  assert.equal((await T.procesarAvisos()).enviados, 0, "cada aviso sale una sola vez");
});

test("Sublicuentas: /alianza → entregar con referencia (sin claves) + venta pendiente de pago Diana; Diana es avisada", async () => {
  assert.equal(await T.tryMensaje(msg(SUB, "/alianza"), { esSuper: esSuper(SUB) }), true);
  await T.tryCallback(cb(SUB, "alz:s:ped"), { esSuper: esSuper(SUB) });
  const ent = botones(ultimo(SUB)).find((b) => /Entregar/.test(b.text));
  await T.tryCallback(cb(SUB, ent.callback_data), { esSuper: esSuper(SUB) });
  await T.tryMensaje(msg(SUB, "Netflix #12 clave 1234"), { esSuper: esSuper(SUB) }); assert.match(ultimo(SUB).texto, /No escriba claves/);
  await T.tryMensaje(msg(SUB, "Netflix #12 · perfil 3"), { esSuper: esSuper(SUB) });
  await T.tryMensaje(msg(SUB, "150"), { esSuper: esSuper(SUB) });
  assert.match(ultimo(SUB).texto, /PED-0001 entregado/); assert.match(ultimo(SUB).texto, /pendiente de pago Diana \(L150\.00\)/);
  const p = await api(dianaWeb, { accion: "listar_cobros", pendientes: true });
  assert.equal(p.cobros.length, 1); assert.equal(p.cobros[0].origen, "sublicuentas");
  await T.procesarAvisos();
  const aDiana = cola.filter((j) => j.chatId === String(DIANA));
  assert.ok(aDiana.some((j) => /PED-0001 ✅ entregado/.test(j.text) && /Netflix #12 · perfil 3/.test(j.text)));
  assert.ok(aDiana.some((j) => /Sublicuentas registró una venta/.test(j.text)));
  assert.ok(cola.every((j) => !/clave|contraseña/i.test(j.text)));
});

test("Diana confirma el cobro desde Renovaciones y el corte lo refleja; reporta un problema", async () => {
  await T.tryCallback(cb(DIANA, "alz:ren"), {});
  const b = botones(ultimo(DIANA)).find((x) => /^✅ PUB-0001/.test(x.text));
  await T.tryCallback(cb(DIANA, b.callback_data), {});
  assert.ok(enviados.some((m) => /Cobro confirmado/.test(m.texto)));
  await T.tryCallback(cb(DIANA, "alz:cor"), {});
  const c = [...enviados].reverse().find((m) => m.chatId === String(DIANA) && /^🧾 Corte/.test(m.texto));
  assert.match(c.texto, /A pagar a Sublicuentas: L112\.50/);
  await T.tryCallback(cb(DIANA, "alz:ped"), {});
  const inc = botones(ultimo(DIANA)).find((x) => /Problema con PED-0001/.test(x.text));
  await T.tryCallback(cb(DIANA, inc.callback_data), {});
  await T.tryMensaje(msg(DIANA, "El perfil pide código"), {});
  assert.match(ultimo(DIANA).texto, /Problema reportado|Publinexthn ·/);
  await T.procesarAvisos();
  assert.ok(cola.some((j) => j.chatId === "5728675990" && /Problema en el pedido PED-0001/.test(j.text)));
});

test("el bot no cierra cortes ni toca costos; desvincular o retirar quita el acceso", async () => {
  const a = await T.tryCallback(cb(DIANA, "alz:m"), {}); assert.equal(a, true);
  await db.collection("config").doc("sublichat_permisos").set({ retirados: { diana: { at: "2026-11-28" } } });
  await new Promise((r) => setTimeout(r, 5));
  await T.tryCallback(cb(DIANA, "alz:car"), {}); assert.match(ultimo(DIANA).texto, /no está vinculado/);
  await db.collection("config").doc("sublichat_permisos").set({});
  await api(subWeb, { accion: "desvincular_telegram", id: String(DIANA) });
  await T.tryCallback(cb(DIANA, "alz:car"), {}); assert.match(ultimo(DIANA).texto, /no está vinculado/);
  const s = fs.readFileSync(path.join(__dirname, "..", "index_41_alianza_tg.js"), "utf8");
  assert.doesNotMatch(s.match(/BOT_PERMITIDO = \{[\s\S]*?\};/)[0], /cerrar_corte|editar_costo|fijar_costo|anular/);
});

test("tarea diaria: el día de cierre avisa a Diana y a Sublicuentas; sin vencimientos ni cierre no molesta", async () => {
  const tk = await tokenVinculo(); await T.tryVincular(msg(DIANA, `/start alz_${tk}`));
  const fin = M2.periodoCorte(M2.hoyHN()).fin;
  const T2 = crearAlianzaTg({ db, bot, enqueue: async (j) => { cola.push(j); }, getDestinoChatIds: async () => ["5728675990"], env: {}, reloj: () => new Date(fin + "T15:00:00Z") });
  const antes = cola.length; const r = await T2.tareaDiaria();
  assert.equal(r.diaCierre, true); assert.equal(r.enviados, 2);
  assert.match(cola[antes].text, /Hoy cierra su corte/); assert.match(cola[antes + 1].text, /Hoy cierra el corte de Publinexthn/);
  const T3 = crearAlianzaTg({ db, bot, enqueue: async (j) => { cola.push(j); }, getDestinoChatIds: async () => ["5728675990"], env: {}, reloj: () => new Date("2026-12-05T15:00:00Z") });
  assert.equal((await T3.tareaDiaria()).enviados, 0);
});

test("lib_alianza_api.js es copia fiel de Sublichat HQ api/alianza.js (solo cambian las rutas de require)", () => {
  const s = fs.readFileSync(path.join(__dirname, "..", "lib_alianza_api.js"), "utf8");
  assert.match(s, /^\/\/ lib_alianza_api\.js · COPIA FIEL de Sublichat HQ api\/alianza\.js/);
  assert.match(s, /require\('\.\/lib_alianza_sesion\.js'\)/); assert.match(s, /require\('\.\/lib_alianza_motor\.js'\)/);
  assert.doesNotMatch(s, /require\('\.\/_/);
});
const M2 = require("../lib_alianza_motor");

test("R228 · antes del inicio de la alianza no hay aviso de cierre de corte (no hubo corte de noviembre)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "index_41_alianza_tg.js"), "utf8");
  assert.match(src, /diaCierre = hoy === per\.fin && per\.fin >= inicio;/);
  assert.match(src, /const inicio = ALZ\.inicioAlianza\(ALIANZA\);/);
  const ALZ = require("../lib_alianza_sesion.js"); const antes = process.env.ALIANZA_INICIO_PUBLINEXTHN; delete process.env.ALIANZA_INICIO_PUBLINEXTHN;
  assert.equal(ALZ.inicioAlianza("publinexthn"), "2026-12-01"); process.env.ALIANZA_INICIO_PUBLINEXTHN = antes;
});

test("R228 · Telegram: si el vendedor es Diana (socia), compra y renovación pasan directo a «pendiente a cargo de Diana»", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "index_31_finanzas_libro.js"), "utf8");
  assert.match(src, /const SOCIAS_PAGO_PENDIENTE = new Set\(\["diana"\]\);/);
  assert.match(src, /const vend = await vendedorDeOperacion\(datos\);/);
  assert.match(src, /if \(p\.socioAuto\) \{ p\.recibido = 0; p\.responsable = "vendedor"; p\.vendedorNombre = p\.socioNombre; return siguientePaso\(chatId, p\); \}/);
});

test("R229 · sorteos con tema/emoji/premio de todo tipo y paso de lo de Diana: misma lógica que Sublichat HQ", () => {
  const T = require("../lib_sorteo_temas.js");
  assert.equal(T.estilo({ tema: "navidad" }).emoji, "🎄");
  assert.equal(T.premio({ tipo: "descuento_fijo", valor: 50 }).nombre, "L50 de descuento");
  assert.equal(T.emojiValido("<b>"), "");
  const src = fs.readFileSync(path.join(__dirname, "..", "lib_alianza_api.js"), "utf8");
  assert.match(src, /COPIA FIEL de Sublichat HQ api\/alianza\.js \(R229\)/);
  assert.match(src, /const SST = require\('\.\/lib_sorteo_temas\.js'\);/);
  assert.match(src, /accion === 'traer_socia_previa' \|\| accion === 'traer_socia_confirmar'/);
  assert.match(src, /await sincronizarSociaAuto\(db, filtro, actor, ahora\);/);
});
