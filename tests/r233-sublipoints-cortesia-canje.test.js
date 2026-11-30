"use strict";
// R233 · SubliPoints: Diamante de cortesía en noviembre 2026 para quien vendió, y 2 meses para canjear (datos ficticios).
const test = require("node:test"); const assert = require("node:assert/strict");
const SP = require("../lib_sublipoints"); const R = require("../lib_recompensas_sp");

function fakeDb() {
  const cols = new Map(); const col = (n) => { if (!cols.has(n)) cols.set(n, new Map()); return cols.get(n); };
  const ref = (n, id) => ({ id, _n: n, get: async () => ({ exists: col(n).has(id), data: () => col(n).get(id) }),
    create: async (v) => { if (col(n).has(id)) { const e = new Error("ALREADY_EXISTS"); e.code = 6; throw e; } col(n).set(id, v); },
    set: async (v, o) => { col(n).set(id, o && o.merge ? { ...(col(n).get(id) || {}), ...v } : v); }, update: async (v) => { col(n).set(id, { ...(col(n).get(id) || {}), ...v }); } });
  const db = { _cols: cols, collection: (n) => ({ doc: (id) => ref(n, id), get: async () => ({ docs: [...col(n).entries()].map(([id, d]) => ({ id, data: () => d })) }),
    where: (f, _o, v) => ({ get: async () => ({ docs: [...col(n).entries()].filter(([, d]) => d[f] === v).map(([id, d]) => ({ id, data: () => d })) }) }) }),
    runTransaction: async (fn) => { let escribio = false; const tx = { get: async (r) => { if (escribio) throw new Error("lectura después de escritura"); return r.get(); }, set: (r, v) => { escribio = true; col(r._n).set(r.id, v); }, update: (r, v) => { escribio = true; col(r._n).set(r.id, { ...(col(r._n).get(r.id) || {}), ...v }); } }; return fn(tx); } };
  return db;
}
const realNow = Date.now;
const fijarHoy = (iso) => { Date.now = () => Date.parse(iso); };
test.afterEach(() => { Date.now = realNow; });
async function base() { const db = fakeDb(); await db.collection("sublipoints_config").doc("general").create({ inicio: "2026-11-24T00:00:00.000Z", excluidos: [] }); return db; }
const est = (items, id) => items.find((x) => x.id === id).estado;

test("noviembre: quien vendió queda en Diamante de cortesía con 0 puntos y puede canjear; quien no vendió, no", async () => {
  fijarHoy("2026-11-30T20:00:00Z");
  const db = await base();
  await db.collection("compras").doc("c1").set({ socio: "Lucy", socio_norm: "lucy", estado: "entregado", createdAt: new Date("2026-11-10T15:00:00Z") });
  await db.collection("compras").doc("c2").set({ socio: "Heber", socio_norm: "heber", estado: "cancelado", createdAt: new Date("2026-11-12T15:00:00Z") });
  await db.collection("renovaciones").doc("r1").set({ socio: "Manuel", socio_norm: "manuel", renovado: true, createdAt: new Date("2026-11-05T15:00:00Z") });
  const lucy = await SP.resumenSocio(db, "lucy");
  assert.equal(lucy.puntos, 0); assert.equal(lucy.nivel, "Diamante"); assert.equal(lucy.nivelPuntos, "Sin nivel"); assert.match(lucy.cortesia.motivo, /noviembre/); assert.equal(lucy.venceCanje, "2026-12-31");
  assert.equal((await SP.resumenSocio(db, "manuel")).nivel, "Diamante", "las renovaciones también cuentan");
  assert.equal((await SP.resumenSocio(db, "heber")).nivel, "Sin nivel", "un pedido cancelado no cuenta");
  const v = await R.vistaSocio(db, "lucy"); assert.equal(est(v.items, "dia_appletv"), "disponible"); assert.equal(est(v.items, "ley_duolingo"), "bloqueado");
  const r = await R.solicitar(db, { socio: "Lucy", recompensaId: "dia_canva_edu" }); assert.equal(r.ok, true); assert.equal(r.solicitud.mes, "2026-11");
  assert.equal((await R.solicitar(db, { socio: "Lucy", recompensaId: "dia_appletv" })).error, "ya_eligio_este_mes");
});

test("diciembre: los puntos empiezan de cero, pero el premio de noviembre se puede canjear hasta el 31/12", async () => {
  fijarHoy("2026-11-30T20:00:00Z");
  const db = await base();
  await db.collection("compras").doc("c1").set({ socio: "Jimena", socio_norm: "jimena", estado: "pago confirmado", createdAt: new Date("2026-11-20T15:00:00Z") });
  fijarHoy("2026-12-15T20:00:00Z");
  const v = await R.vistaSocio(db, "jimena");
  assert.equal(v.resumen.mes, "2026-12"); assert.equal(v.resumen.puntos, 0); assert.equal(v.resumen.nivel, "Sin nivel", "diciembre empieza de nuevo");
  assert.equal(v.pendientes.length, 1); assert.equal(v.pendientes[0].mes, "2026-11"); assert.equal(v.pendientes[0].nivel, "Diamante"); assert.equal(v.pendientes[0].venceCanje, "2026-12-31");
  assert.equal(est(v.pendientes[0].items, "dia_elevenreader"), "disponible");
  assert.equal((await R.solicitar(db, { socio: "Jimena", recompensaId: "dia_appletv" })).error, "sin_nivel", "sin mes = diciembre");
  const r = await R.solicitar(db, { socio: "Jimena", recompensaId: "dia_appletv", mes: "2026-11" }); assert.equal(r.ok, true); assert.equal(r.solicitud.mes, "2026-11");
  assert.equal((await R.vistaSocio(db, "jimena")).pendientes.length, 0, "ya canjeó noviembre");
  fijarHoy("2027-01-02T20:00:00Z");
  assert.equal((await R.solicitar(db, { socio: "Jimena", recompensaId: "dia_canva_edu", mes: "2026-11" })).error, "fuera_de_plazo");
});

test("plazo general de 2 meses y meses que se pueden canjear", () => {
  assert.equal(SP.venceCanje("2026-12"), "2027-01-31"); assert.equal(SP.venceCanje("2027-01"), "2027-02-28");
  assert.deepEqual(SP.mesesCanjeables("2027-01"), ["2027-01", "2026-12"]);
  assert.equal(SP.CORTESIAS_BASE["2026-11"].nivel, "Diamante");
});
