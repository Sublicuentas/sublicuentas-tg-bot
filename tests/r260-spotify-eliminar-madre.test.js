"use strict";
// R260 · Bot · Spotify Familiar: eliminar la cuenta madre (solo Sublicuentas, solo vacía) y sin la leyenda «Falta quitar en la app de Spotify». Datos ficticios.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { FakeDb } = require("./helpers/fake-firestore");
const B = path.join(__dirname, "..");
function cargar() {
  const db = new FakeDb(); const enviados = [];
  for (const k of Object.keys(require.cache)) if (/index_38_spotify|lib_spotify_familias/.test(k)) delete require.cache[k];
  require.cache[require.resolve(path.join(B, "index_01_core"))] = { id: "c", filename: "c", loaded: true, exports: { db, bot: { sendMessage: async (chatId, text, opts) => { enviados.push({ chatId, text, opts }); } } } };
  return { db, enviados, M: require("../index_38_spotify_familias"), S: require("../lib_spotify_familias") };
}
const q = (data) => ({ data, from: { id: 9, username: "op" }, message: { chat: { id: 9 } } });
const botones = (e) => (e.opts?.reply_markup?.inline_keyboard || []).flat();
const SUBLI = { adminOk: true, superOk: true }, ADMIN = { adminOk: true, superOk: false };

test("cuenta vacía con correos eliminados: no sale la leyenda y Sublicuentas la puede eliminar", async () => {
  const { db, enviados, M, S } = cargar();
  const f = await S.crearFamilia(db, { madreCorreo: "madre4@ejemplo.test" });
  await S.vincularInvitado(db, { familiaId: f.id, correo: "viejo@ejemplo.test" });
  await S.eliminarCorreo(db, { familiaId: f.id, correo: "viejo@ejemplo.test", motivo: "manual" });
  await M.verCuenta(9, f.id, null, SUBLI);
  const v = enviados.at(-1);
  assert.doesNotMatch(v.text, /Falta quitar|viejo@ejemplo\.test/);
  assert.match(v.text, /Invitados: 0\/5/);
  assert.ok(botones(v).some((b) => b.text === "🗑 Eliminar cuenta madre"));
  await M.tryCallback(q(`spf:dm:${f.id}`), SUBLI);
  assert.match(enviados.at(-1).text, /¿Eliminar la cuenta madre/);
  await M.tryCallback(q(botones(enviados.at(-1))[0].callback_data), SUBLI);
  assert.ok(enviados.some((e) => /✅ Cuenta madre SP-\d+ eliminada \(madre4@ejemplo\.test\)/.test(e.text)));
  assert.equal((await S.leerFamilia(db, f.id)).estado, "inactiva");
  assert.match(enviados.at(-1).text, /No hay cuentas madre registradas/);
});

test("con invitados no se elimina; un admin que no es Sublicuentas no ve el botón", async () => {
  const { db, enviados, M, S } = cargar();
  const f = await S.crearFamilia(db, { madreCorreo: "madre5@ejemplo.test" });
  await S.vincularInvitado(db, { familiaId: f.id, correo: "uno@ejemplo.test" });
  await M.tryCallback(q(`spf:dm:${f.id}`), SUBLI);
  assert.match(enviados.at(-1).text, /tiene 1 invitado/);
  assert.equal((await S.leerFamilia(db, f.id)).estado !== "inactiva", true);
  await M.verCuenta(9, f.id, null, ADMIN);
  assert.ok(!botones(enviados.at(-1)).some((b) => /Eliminar cuenta madre/.test(b.text)));
  await M.tryCallback(q(`spf:dm:${f.id}`), ADMIN);
  assert.match(enviados.at(-1).text, /Solo Sublicuentas/);
});
