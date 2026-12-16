"use strict";
// R267 · El buscador del bot encuentra a los clientes de Diana (Publinexthn): sin claves ni PIN, con lo que Diana paga.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const AB = require("../lib_alianza_buscar");

const DOCS = {
  "alianza_clientes/c1": { allianceId: "publinexthn", codigo: "PUB-0048", nombre: "Estrella Lanza", telefono: "+504 9999-0000", estado: "activo",
    servicios: [{ plataformaNombre: "Paramount+", correo: "paramount1@ejemplo.test", clave: "SECRETA1", pinPerfil: "4321", perfil: "Estrella", fechaRenovacion: "15/01/2027", inventarioId: "par1" },
      { plataformaNombre: "HBO Max", correo: "suya@ejemplo.test", clave: "SECRETA2", fechaRenovacion: "20/01/2027" }] },
  "alianza_clientes/c2": { allianceId: "publinexthn", codigo: "PUB-0050", nombre: "Mario Ruiz", estado: "inactivo", servicios: [] },
  "alianzas/publinexthn": { preciosDiana: { paramount: { c: 5000 } } },
};
const db = { collection: (col) => ({
  where: () => ({ get: async () => ({ docs: Object.entries(DOCS).filter(([k]) => k.startsWith(col + "/")).map(([k, d]) => ({ id: k.split("/")[1], data: () => d })) }) }),
  doc: (id) => ({ get: async () => ({ exists: !!DOCS[`${col}/${id}`], data: () => DOCS[`${col}/${id}`] }) }) }) };

test("encuentra por nombre, código y correo; no los inactivos", async () => {
  AB._reset();
  assert.equal((await AB.buscar(db, "Estrella lanza")).length, 1);
  assert.equal((await AB.buscar(db, "pub-0048")).length, 1);
  assert.equal((await AB.buscar(db, "paramount1@ejemplo.test")).length, 1);
  assert.equal((await AB.buscar(db, "Mario Ruiz")).length, 0);
});

test("la ficha muestra cuenta Sublicuentas y lo que Diana paga, nunca claves ni PIN", async () => {
  const [c] = await AB.buscar(db, "Estrella");
  const t = AB.fichaTexto(c, DOCS["alianzas/publinexthn"]);
  assert.match(t, /Publinexthn\* · PUB-0048 \*Estrella Lanza/);
  assert.match(t, /Paramount\+[\s\S]*📌 Cuenta Sublicuentas \(puesto ocupado\) · Diana paga L50\/mes/);
  assert.match(t, /HBO Max[\s\S]*Cuenta de Diana \/ sin amarrar · Diana paga L30\/mes/);
  assert.match(t, /Diana paga \*L50\/mes\*/);
  assert.doesNotMatch(t, /SECRETA|4321/);
});

test("el buscador de admin la usa cuando no hay clientes de Sublicuentas y también debajo de los resultados", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "index_06_handlers.js"), "utf8");
  assert.match(src, /if \(await mostrarClientesAlianza\(chatId, q, \{ solo: true \}\)\) return; \/\/ R267/);
  assert.match(src, /await mostrarClientesAlianza\(chatId, q\); \/\/ R267/);
});
