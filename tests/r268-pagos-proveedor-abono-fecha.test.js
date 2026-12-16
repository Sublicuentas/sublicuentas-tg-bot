"use strict";
// R268 · Avisos de pagos a proveedores (3 días, 1 día, hoy, vencidos) y abonos con la fecha real en que entró el dinero.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const PP = require("../lib_pagos_proveedor");
const T = require("../index_45_pagos_proveedor");

const hoy = "2026-12-16";
const datos = {
  inv: [{ id: "p1", plataforma: "primevideo", correo: "Prime1@ejemplo.test", capacidad: 5 }, { id: "par1", plataforma: "paramount", correo: "par1@ejemplo.test" }, { id: "hbo9", plataforma: "hbomax", correo: "hbo9@ejemplo.test" }],
  cfgs: [{ id: "p1", modalidad: "tarjeta", moneda: "USD", frecuencia: "mensual", proximoPago: "2026-12-17", proximoPagoAt: "2026-12-01T00:00:00Z" }, { id: "par1", modalidad: "tarjeta", moneda: "HNL", frecuencia: "mensual", proximoPago: "2026-12-30" }, { id: "hbo9", frecuencia: "puntual", proximoPago: "2026-12-16" }],
  lotes: [],
  vipExtras: [{ id: "v1", correo: "extra1@ejemplo.test", estadoSeguimiento: "activo", proximoPagoProveedor: "2026-12-19", costoMensualUsdt: 3.5, proveedor: "Trap" }, { id: "v2", correo: "extra2@ejemplo.test", estadoSeguimiento: "baja", proximoPagoProveedor: "2026-12-17" }],
  spotifyFin: [{ id: "f1", proximaRenovacion: "2026-12-14", costoMensualHnl: 180 }], spotifyFam: [{ id: "f1", madreCorreo: "spf@ejemplo.test" }],
};

test("3 días, 1 día, hoy y vencidos; fuera las de pago puntual y las dadas de baja", () => {
  const xs = PP.pagosProximos(datos, hoy, { dias: 3 });
  assert.deepEqual(xs.map((x) => [x.plataforma, x.dias]), [["Spotify Familiar", -2], ["Prime Video", 1], ["Netflix VIP (extra)", 3]]);
  assert.equal(xs[1].cuando, "mañana"); assert.equal(xs[0].cuando, "vencido hace 2 días");
  assert.equal(xs[2].monto, "USDT 3.5");
  const t = PP.textoAviso(xs);
  assert.match(t, /⚠️ Vencidos sin pagar:\n• Spotify Familiar · spf@ejemplo\.test · L180/);
  assert.match(t, /🟠 Mañana:\n• Prime Video · prime1@ejemplo\.test/);
  assert.doesNotMatch(PP.textoAviso(xs, { conCorreo: false }), /@/);
});

test("la tarea de las 8 AM manda a Telegram de Sublicuentas y push sin correos", async () => {
  const col = (name) => ({ get: async () => ({ docs: (datos[{ inventario: "inv", fin_cuentas_costo: "cfgs", fin_lotes: "lotes", fin_vip_extras: "vipExtras", fin_spotify_cuentas: "spotifyFin", spotify_familias: "spotifyFam" }[name]] || []).map((d) => ({ id: d.id, data: () => d })) }) });
  const enviados = [], pushes = [];
  const r = await T.tareaDiaria({ db: { collection: col }, admin: {}, hoy, enqueue: async (x) => enviados.push(x), destinos: async () => ["111"], push: { avisar: async (_db, _a, o) => pushes.push(o) } });
  assert.equal(r.items, 3); assert.equal(enviados.length, 1); assert.match(enviados[0].text, /Pagos a proveedores \(16\/12\/2026\)/); assert.equal(enviados[0].parseMode, undefined);
  assert.equal(pushes[0].usuarios[0], "sublicuentas"); assert.doesNotMatch(pushes[0].cuerpo, /@/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8"), /id: "pagos_proveedor_8am", type: "daily", hour: 8, minute: 5/);
  // la copia del bot es igual a la de Sublichat HQ (salvo la primera línea y la ruta del require)
  const hq = path.join(__dirname, "..", "..", "hq2", "api", "_pagos-proveedor.js");
  if (fs.existsSync(hq)) assert.equal(fs.readFileSync(path.join(__dirname, "..", "lib_pagos_proveedor.js"), "utf8").split("\n").slice(1).join("\n"), fs.readFileSync(hq, "utf8").split("\n").slice(1).join("\n").replace('require("./_finanzas-cuentas")', 'require("./lib_finanzas_cuentas")'));
});

test("abono desde Telegram: pregunta qué día entró el dinero y lo guarda con esa fecha", () => {
  const s = fs.readFileSync(path.join(__dirname, "..", "index_31_finanzas_libro.js"), "utf8");
  assert.match(s, /async function registrarAbonoTg\(\{ cuentaId, monto, bancoId, opId, actor, fechaPago = "" \}\)/);
  assert.match(s, /callback_data: `fl:ab:f:\$\{f\}`/);
  assert.match(s, /if \(p\.mode === "flAbFechaTxt"\)/);
  assert.match(s, /registrarAbonoTg\(\{ cuentaId: p\.cuentaId, monto: p\.monto, bancoId: p\.bancoId, opId: p\.opId, actor: await actorDe\(userId\), fechaPago \}\)/);
});
