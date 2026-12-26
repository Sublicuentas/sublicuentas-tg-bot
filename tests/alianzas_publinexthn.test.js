'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calcularRenovacion, calcularCorte } = require('../lib_alianzas_publinexthn.js');

test('Juan Maria: L150 - L75 = L75; 50/50; Diana transfiere L112.50', () => {
  const r = calcularRenovacion({
    id:'r1', clienteId:'PUB-0001', ingresoCentavos:15000,
    costoCentavos:7500, cobroConfirmado:true, costoVerificado:true
  });
  assert.equal(r.utilidadCentavos, 7500);
  assert.equal(r.dianaCentavos, 3750);
  assert.equal(r.sublicuentasCentavos, 3750);
  assert.equal(r.transferirCentavos, 11250);
});

test('Corte excluye pagos y costos sin confirmar', () => {
  const r1=calcularRenovacion({id:'a',clienteId:'1',ingresoCentavos:15000,costoCentavos:7500,cobroConfirmado:true,costoVerificado:true});
  const r2=calcularRenovacion({id:'b',clienteId:'2',ingresoCentavos:9000,costoCentavos:4500,cobroConfirmado:false,costoVerificado:true});
  const c=calcularCorte({movimientos:[r1,r2],anticiposCentavos:2500});
  assert.deepEqual(c.incluidos,['a']);
  assert.deepEqual(c.rechazados,[{id:'b',motivo:'Cobro o costo pendiente'}]);
  assert.equal(c.saldoCentavos,8750);
});

test('No duplica movimientos de una liquidacion', () => {
  const r=calcularRenovacion({id:'x',clienteId:'1',ingresoCentavos:10000,costoCentavos:2000,cobroConfirmado:true,costoVerificado:true});
  assert.throws(()=>calcularCorte({movimientos:[r,r]}),/duplicado/);
});

test('Costos pueden provocar utilidad negativa sin ocultarla', () => {
  const r=calcularRenovacion({id:'a',clienteId:'1',ingresoCentavos:5000,costoCentavos:7000,cobroConfirmado:true,costoVerificado:true});
  assert.equal(r.utilidadCentavos,-2000);
  assert.equal(r.dianaCentavos,-1000);
  assert.equal(r.sublicuentasCentavos,-1000);
});
