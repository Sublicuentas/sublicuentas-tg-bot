// R281 · Cuentas «por activación» (link): no salen vencidas al día siguiente de pagar; el próximo pago es el «cubre hasta», la fecha de Control Maestro o la anotada.
const test = require("node:test"); const assert = require("node:assert/strict");
const F = require("../lib_finanzas_cuentas");
const c = { id: "c1", plataforma: "HBO Max", correo: "heli@ejemplo.test", planHbo: "platinum" };
const cfg = { modalidad: "link", moneda: "USDT", frecuencia: "puntual" };
const lote = { id: "l1", fecha: "2026-12-09", createdAt: "2026-12-09T10:00:00Z", moneda: "USDT", costoTotalMoneda: 2, costoTotalHnl: 56 };
test("pagada por link sin «cubre hasta»: sin fecha y nunca vencida", () => {
  const f = F.filaCuenta(c, cfg, [lote], null, "2026-12-21");
  assert.equal(f.proximoPago, ""); assert.equal(f.vencido, false); assert.equal(f.sinFecha, true); assert.equal(f.porActivacion, true);
});
test("con «cubre hasta» en la compra, o fecha en Control Maestro, usa esa", () => {
  assert.equal(F.filaCuenta(c, cfg, [{ ...lote, vigenciaHasta: "2027-01-09" }], null, "2026-12-21").proximoPago, "2027-01-09");
  const f = F.filaCuenta({ ...c, fechaVencimiento: "15/01/2027" }, cfg, [lote], null, "2026-12-21");
  assert.equal(f.proximoPago, "2027-01-15"); assert.equal(f.vencido, false);
  assert.equal(F.filaCuenta({ ...c, vence: "2026-12-20" }, cfg, [lote], null, "2026-12-21").vencido, true, "si la activación ya venció, sí avisa");
});
test("mensual sigue igual: fecha de pago + 30 días", () => {
  const f = F.filaCuenta(c, { ...cfg, frecuencia: "mensual" }, [lote], null, "2026-12-21");
  assert.equal(f.proximoPago, "2027-01-08"); assert.equal(f.porActivacion, false);
});
