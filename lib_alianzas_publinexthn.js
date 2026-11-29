'use strict';

/**
 * Motor financiero puro de alianza Publinexthn.
 * Unidad monetaria: centavos enteros de HNL. NUNCA usar float para dinero.
 * Sin I/O: la API debe suministrar costos reales del período y validar permisos.
 */
function enteroNoNegativo(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(field + ' debe ser un entero no negativo en centavos');
  }
  return value;
}

function calcularRenovacion({ id, clienteId, ingresoCentavos, costoCentavos,
  pagadoPor = 'SUBLICUENTAS', cobroConfirmado = false, costoVerificado = false }) {
  if (!id || !clienteId) throw new Error('id y clienteId son obligatorios');
  ingresoCentavos = enteroNoNegativo(ingresoCentavos, 'ingresoCentavos');
  costoCentavos = enteroNoNegativo(costoCentavos, 'costoCentavos');
  if (pagadoPor !== 'SUBLICUENTAS') throw new Error('Este convenio requiere adelanto de Sublicuentas');

  const utilidadCentavos = ingresoCentavos - costoCentavos;
  // Redondeo determinista: la suma siempre será exactamente la utilidad.
  const dianaCentavos = Math.floor(utilidadCentavos / 2);
  const sublicuentasCentavos = utilidadCentavos - dianaCentavos;
  return {
    id, clienteId, ingresoCentavos, costoCentavos, utilidadCentavos,
    dianaCentavos, sublicuentasCentavos,
    transferirCentavos: costoCentavos + sublicuentasCentavos,
    pagadoPor, cobroConfirmado: cobroConfirmado === true,
    costoVerificado: costoVerificado === true,
    liquidable: cobroConfirmado === true && costoVerificado === true,
  };
}

function calcularCorte({ movimientos, anticiposCentavos = 0 }) {
  if (!Array.isArray(movimientos)) throw new TypeError('movimientos debe ser arreglo');
  enteroNoNegativo(anticiposCentavos, 'anticiposCentavos');
  const ids = new Set();
  const rechazados = [];
  let ingresosCentavos = 0, costosCentavos = 0, utilidadCentavos = 0;
  let dianaCentavos = 0, sublicuentasCentavos = 0;
  const incluidos = [];
  for (const m of movimientos) {
    if (!m || !m.id || ids.has(m.id)) throw new Error('Movimiento duplicado o sin identificador');
    ids.add(m.id);
    if (!m.liquidable) { rechazados.push({ id: m.id, motivo: 'Cobro o costo pendiente' }); continue; }
    const x = calcularRenovacion(m);
    incluidos.push(x.id);
    ingresosCentavos += x.ingresoCentavos;
    costosCentavos += x.costoCentavos;
    utilidadCentavos += x.utilidadCentavos;
    dianaCentavos += x.dianaCentavos;
    sublicuentasCentavos += x.sublicuentasCentavos;
  }
  const transferenciaBrutaCentavos = costosCentavos + sublicuentasCentavos;
  return {
    incluidos, rechazados, ingresosCentavos, costosCentavos, utilidadCentavos,
    dianaCentavos, sublicuentasCentavos, anticiposCentavos,
    transferenciaBrutaCentavos,
    saldoCentavos: transferenciaBrutaCentavos - anticiposCentavos,
  };
}

module.exports = { calcularRenovacion, calcularCorte };
