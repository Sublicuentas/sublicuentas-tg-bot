// R283 · «Clientes en esta cuenta» muestra a los clientes de Diana amarrados a esa cuenta aunque su puesto se haya borrado.
const test = require("node:test"); const assert = require("node:assert/strict"); const fs = require("node:fs"); const path = require("node:path");
const AB = require("../lib_alianza_buscar");
const fakeDb = (docs) => ({ collection: () => ({ where: () => ({ get: async () => ({ docs: docs.map((d) => ({ id: d.id, data: () => d })) }) }) }) });
test("enCuenta: encuentra a Estrella en la Paramount de Sublicuentas (mismo correo y plataforma)", async () => {
  const db = fakeDb([
    { id: "c64", allianceId: "publinexthn", codigo: "PUB-0064", nombre: "Estrella Lanza", estado: "activo", servicios: [{ plataforma: "Paramount+", correo: "UFCbox2026@capuchino.lat", perfil: "Estrella", pinPerfil: "1234", inventarioId: "inv1", compraId: "amarre-1" }] },
    { id: "c65", allianceId: "publinexthn", codigo: "PUB-0065", nombre: "Otra", estado: "activo", servicios: [{ plataforma: "HBO Max", correo: "ufcbox2026@capuchino.lat", inventarioId: "inv2" }] },
    { id: "c66", allianceId: "publinexthn", codigo: "PUB-0066", nombre: "Propia", estado: "activo", servicios: [{ plataforma: "Paramount+", correo: "ufcbox2026@capuchino.lat" }] },
  ]);
  const xs = await AB.enCuenta(db, "ufcbox2026@capuchino.lat", "paramount");
  assert.equal(xs.length, 1); assert.equal(xs[0].nombre, "Estrella Lanza"); assert.equal(xs[0].fid, "alz_publinexthn_c64"); assert.equal(xs[0].perfil, "Estrella");
});
test("el panel del bot la vuelve a poner y muestra el sobrecupo (6/5) como algo normal", () => {
  const s = fs.readFileSync(path.join(__dirname, "..", "index_06_handlers.js"), "utf8");
  assert.match(s, /AB\.enCuenta\(db, acceso, plataforma\)/); assert.match(s, /Se volvió a poner a/); assert.match(s, /SOBRECUPO \(\+\$\{ocupados - capacidad\}\)/); assert.doesNotMatch(s, /Revise quién ya no debería estar/);
});
