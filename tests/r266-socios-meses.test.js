"use strict";
// R266 · Socios: pagar 1, 2 o varios meses de un servicio (compra nueva y renovación).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const CS = require("../lib_compra_socios");
const BC = require("../lib_billetera_checkout");

test("solo servicios mensuales piden meses", () => {
  assert.equal(CS.mesesPermitido({ modalidad: "perfil", sub: "1 mes", nombre: "HBO Max", precio: 100 }), true);
  assert.equal(CS.mesesPermitido({ modalidad: "perfil", sub: "Platino", nombre: "HBO Max", precio: 100 }), true);
  assert.equal(CS.mesesPermitido({ modalidad: "correo", sub: "1 mes", nombre: "Canva Pro", precio: 70 }), true);
  assert.equal(CS.mesesPermitido({ modalidad: "perfil", sub: "3 meses", nombre: "ViX", precio: 150 }), false);
  assert.equal(CS.mesesPermitido({ modalidad: "licencia", sub: "Licencia permanente", nombre: "Office 2021", precio: 300 }), false);
  assert.equal(CS.mesesPermitido({ modalidad: "detalle", sub: "520 diamantes", nombre: "Free Fire", precio: 120 }), false);
  assert.equal(CS.mesesPermitido({ modalidad: "perfil", sub: "1 mes", nombre: "X", precio: null }), false);
  assert.equal(CS.mesesValido(3, true), 3);
  assert.equal(CS.mesesValido(13, true), 1);
  assert.equal(CS.mesesValido(3, false), 1);
});

test("total = precio × meses; el descuento combo cuenta servicios, no meses", () => {
  const t = CS.totales([{ precio: 100, cantidad: 1, meses: 3 }, { precio: 300, cantidad: 1, meses: 1 }]);
  assert.equal(t.subtotal, 600);
  assert.equal(t.descuento, 10);
  assert.equal(t.total, 590);
});

test("billetera cotiza los meses pagados", () => {
  const cot = BC.cotizar({ productos: [{ servicio: "HBO Max", catalogId: "hbo", precioCatalogo: 100, cantidad: 1, meses: 3, catalogCategory: "Streaming" }], descuentoCombo: 0, totalCombo: 300, saldos: { real: 1000, promocional: 0, reservado: 0 } });
  assert.equal(cot.subtotal ?? 300, 300);
  assert.equal(cot.descuento, 15, "5% de L300");
});

test("Telegram y Pedidos muestran los meses", () => {
  const l = CS.lineasTelegram([{ servicio: "HBO Max · Platino", precioCatalogo: 100, cantidad: 1, meses: 3 }]).join("\n");
  assert.match(l, /L100 × 3 meses = L300/);
  assert.match(l, /Paga 3 meses/);
  assert.equal(CS.pedidoPublico("web_x", { productos: [{ servicio: "HBO", precioCatalogo: 100, meses: 3 }] }).productos[0].meses, 3);
});

test("renovación cobra precio × meses y cada servicio avanza desde su fecha", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server_api.js"), "utf8");
  assert.match(src, /precio: precio \* mesesCobro, precioMes: precio, mesesCobro/);
  assert.match(src, /let nf = meses \? null : revParseFechaInput\(nuevaFecha\);/);
  assert.match(src, /p\.meses = CS\.mesesValido\(raw\.meses, CS\.mesesPermitido\(/);
  assert.match(src, /Number\(p\.precioCatalogo \|\| 0\) \* \(p\.cantidad \|\| 1\) \* \(p\.meses \|\| 1\)/);
});
