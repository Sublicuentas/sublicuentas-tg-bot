// lib_alianza_motor.js = COPIA FIEL de Sublichat HQ api/_alianza-motor.js · R212 · Alianza Sublicuentas × Publinexthn — MOTOR FINANCIERO PURO (Etapa C).
// COPIA FIEL en el bot: lib_alianza_motor.js. Amplía el borrador del PR #1 del bot (lib_alianzas_publinexthn.js)
// conservando sus nombres calcularRenovacion / calcularCorte.
//
// Reglas (Plan maestro Publinexthn, 28/11/2026):
//  · Dinero SIEMPRE en centavos enteros de HNL. Nada de flotantes binarios: los montos escritos se leen como texto.
//  · Por renovación: utilidad = ingreso confirmado − costo real atribuible; Diana 50 %, Sublicuentas 50 %.
//    Centavo impar: queda del lado de Sublicuentas (positivo o negativo) → la suma SIEMPRE es la utilidad exacta.
//    Diana transfiere = costo atribuible (lo adelantó Sublicuentas) + 50 % de Sublicuentas.
//  · Solo entra al corte lo COBRADO y CONFIRMADO por Diana dentro del período (por fecha de cobro, no de vencimiento).
//    Cobro pendiente → no suma. Costo sin verificar → esa renovación queda bloqueada (pasa al siguiente corte).
//  · Cuenta madre compartida: el costo se reparte entre los cupos usados; los cupos vacíos son costo ocioso visible;
//    asignado + ocioso = costo de origen, nunca más.
//  · Prepagos: un costo de varios meses se reparte por días entre períodos; cada tramo se imputa UNA sola vez.
//  · Cortes 1–15 y 16–último día real (28/29/30/31), en fechas de Honduras.
//  · Un corte aprobado es inmutable (instantánea + huella); las correcciones son ajustes compensatorios.
//  · Sin I/O: la API pone permisos (allianceId en servidor), lectura de datos y auditoría.
// CommonJS a propósito (lo usan módulos ESM de HQ y el bot).
"use strict";
const crypto = require("crypto");

const PORCENTAJE_DIANA_BP = 5000; // puntos base (50.00 %). Se guarda en la instantánea de cada corte.

// ---------------------------------------------------------------------------------------------- dinero
function aCentavos(valor) {
  const s = String(valor == null ? "" : valor).trim().replace(/^L\s*/i, "").replace(/,/g, "");
  const m = s.match(/^(-)?(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) throw new TypeError(`Monto no válido: «${valor}»`);
  const c = Number(m[2]) * 100 + Number((m[3] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(c)) throw new RangeError("Monto demasiado grande");
  return m[1] ? -c : c;
}
function aLempiras(c) { const n = Math.abs(c), s = `L${Math.floor(n / 100).toLocaleString("en-US")}.${String(n % 100).padStart(2, "0")}`; return c < 0 ? "-" + s : s; }
function entero(v, campo, { negativo = false } = {}) {
  if (!Number.isSafeInteger(v) || (!negativo && v < 0)) throw new TypeError(`${campo} debe ser un entero${negativo ? "" : " no negativo"} en centavos`);
  return v;
}
// Reparto 50/50 determinista: Diana recibe la mitad truncada hacia cero; Sublicuentas, el resto (incluye el centavo impar).
function repartir(utilidadCentavos, bpDiana = PORCENTAJE_DIANA_BP) {
  entero(utilidadCentavos, "utilidad", { negativo: true });
  const diana = Math.trunc((utilidadCentavos * bpDiana) / 10000);
  return { dianaCentavos: diana, sublicuentasCentavos: utilidadCentavos - diana };
}

// ---------------------------------------------------------------------------------------------- fechas (Honduras)
const RE_YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
function ymdValida(s) { const m = RE_YMD.exec(String(s || "")); if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; }
function ultimoDiaMes(anio, mes) { return new Date(Date.UTC(anio, mes, 0)).getUTCDate(); }
function hoyHN(now = new Date()) { return now.toLocaleDateString("en-CA", { timeZone: "America/Tegucigalpa" }); }
/** Corte al que pertenece una fecha de cobro: «2026-11-A» (1–15) o «2026-11-B» (16–fin real del mes). */
function periodoCorte(fechaYmd) {
  if (!ymdValida(fechaYmd)) throw new TypeError(`Fecha no válida: «${fechaYmd}»`);
  const [y, m, d] = fechaYmd.split("-").map(Number), mm = String(m).padStart(2, "0");
  if (d <= 15) return { id: `${y}-${mm}-A`, inicio: `${y}-${mm}-01`, fin: `${y}-${mm}-15` };
  return { id: `${y}-${mm}-B`, inicio: `${y}-${mm}-16`, fin: `${y}-${mm}-${String(ultimoDiaMes(y, m)).padStart(2, "0")}` };
}
function periodoPorId(id) { const m = /^(\d{4})-(\d{2})-(A|B)$/.exec(String(id || "")); if (!m) throw new TypeError(`Corte no válido: «${id}»`); return periodoCorte(`${m[1]}-${m[2]}-${m[3] === "A" ? "01" : "16"}`); }
function dias(desde, hasta) { return Math.round((Date.parse(hasta + "T00:00:00Z") - Date.parse(desde + "T00:00:00Z")) / 864e5) + 1; }

// ---------------------------------------------------------------------------------------------- por renovación
function calcularRenovacion({ id, clienteId, ingresoCentavos, costoCentavos, pagadoPor = "SUBLICUENTAS", cobroConfirmado = false, costoVerificado = false, fechaCobro = "", allianceId = "publinexthn" }) {
  if (!id || !clienteId) throw new Error("id y clienteId son obligatorios");
  entero(ingresoCentavos, "ingresoCentavos");
  if (costoCentavos != null) entero(costoCentavos, "costoCentavos");
  if (pagadoPor !== "SUBLICUENTAS") throw new Error("Este convenio requiere que Sublicuentas adelante el costo");
  const costoConocido = costoCentavos != null && costoVerificado === true;
  const costo = costoCentavos == null ? 0 : costoCentavos;
  const utilidadCentavos = ingresoCentavos - costo;
  const { dianaCentavos, sublicuentasCentavos } = repartir(utilidadCentavos);
  return {
    id, clienteId, allianceId, fechaCobro, ingresoCentavos, costoCentavos: costoCentavos == null ? null : costo, utilidadCentavos, dianaCentavos, sublicuentasCentavos,
    transferirCentavos: costo + sublicuentasCentavos, pagadoPor,
    cobroConfirmado: cobroConfirmado === true, costoVerificado: costoConocido,
    liquidable: cobroConfirmado === true && costoConocido,
    motivo: cobroConfirmado !== true ? "cobro_pendiente" : !costoConocido ? "costo_por_verificar" : "",
  };
}

// ---------------------------------------------------------------------------------------------- costos reales
/**
 * Cuenta madre / fija compartida: reparte el costo entre los cupos asignados en el período.
 * asignaciones: [{ renovacionId, cupos = 1 }]. Devuelve { porRenovacion: {id: centavos}, ociosoCentavos }.
 * Cada cupo vale costo/capacidad; los centavos sobrantes van, en orden estable, a los primeros cupos USADOS.
 */
function distribuirCostoCuenta({ cuentaId, costoCentavos, capacidad, asignaciones = [] }) {
  entero(costoCentavos, "costoCentavos");
  if (!Number.isSafeInteger(capacidad) || capacidad < 1) throw new TypeError("capacidad debe ser un entero ≥ 1");
  const usados = asignaciones.reduce((a, x) => a + (x.cupos == null ? 1 : x.cupos), 0);
  if (usados > capacidad) throw new Error(`La cuenta ${cuentaId || ""} tiene ${capacidad} cupos y se asignaron ${usados}`.replace("  ", " "));
  const ids = new Set();
  for (const x of asignaciones) { if (!x.renovacionId || ids.has(x.renovacionId)) throw new Error("Asignación duplicada o sin renovación"); ids.add(x.renovacionId); }
  const base = Math.floor(costoCentavos / capacidad); let resto = costoCentavos - base * capacidad;
  const porRenovacion = {};
  for (const x of asignaciones.slice().sort((a, z) => String(a.renovacionId).localeCompare(String(z.renovacionId)))) {
    const n = x.cupos == null ? 1 : x.cupos; let c = base * n;
    const extra = Math.min(resto, n); c += extra; resto -= extra;
    porRenovacion[x.renovacionId] = c;
  }
  const asignado = Object.values(porRenovacion).reduce((a, v) => a + v, 0);
  return { cuentaId, costoCentavos, capacidad, cuposUsados: usados, cuposVacios: capacidad - usados, porRenovacion, asignadoCentavos: asignado, ociosoCentavos: costoCentavos - asignado };
}

/**
 * Prepago / contrato de varios meses: reparte el costo por días entre los cortes que cubre.
 * Devuelve [{ periodoId, desde, hasta, dias, centavos }] cuya suma es EXACTAMENTE el costo.
 */
function amortizarCosto({ costoId, costoCentavos, desde, hasta }) {
  entero(costoCentavos, "costoCentavos");
  if (!ymdValida(desde) || !ymdValida(hasta) || hasta < desde) throw new TypeError("Período del costo no válido");
  const total = dias(desde, hasta), tramos = [];
  let cursor = desde;
  while (cursor <= hasta) {
    const p = periodoCorte(cursor), fin = p.fin < hasta ? p.fin : hasta;
    tramos.push({ costoId, periodoId: p.id, desde: cursor, hasta: fin, dias: dias(cursor, fin) });
    const d = new Date(Date.parse(fin + "T00:00:00Z") + 864e5); cursor = d.toISOString().slice(0, 10);
  }
  let acum = 0;
  tramos.forEach((t, i) => { t.centavos = i === tramos.length - 1 ? costoCentavos - acum : Math.floor((costoCentavos * t.dias) / total); acum += t.centavos; });
  return tramos;
}

// ---------------------------------------------------------------------------------------------- corte quincenal
/**
 * movimientos: renovaciones ya calculadas (calcularRenovacion) o datos crudos con los mismos campos.
 * yaLiquidados: Set de ids incluidos en cortes anteriores (no se liquidan dos veces).
 * costosImputados: Set de claves «costoId|periodoId» ya descontadas en cortes anteriores (prepagos).
 */
/** R220 · cargos del corte que no son una renovación:
 *  · reparto "50/50": costo que baja la ganancia (cupos vacíos de cuentas compartidas): la pérdida o el costo se reparte.
 *  · reparto "diana": costo que Diana paga completo, venda o no venda (p. ej. Netflix VIP alquilada): se suma a lo que paga
 *    y NO toca la ganancia. Centavo impar a favor de Sublicuentas, como siempre. */
function aplicarCargos(t, cargos = []) {
  const lista = [];
  let c5050 = 0, cDiana = 0;
  for (const c of cargos) {
    if (!c || !c.id) throw new Error("Cargo sin identificador");
    entero(c.costoCentavos, "costo del cargo");
    if (!["50/50", "diana"].includes(c.reparto)) throw new Error(`Reparto no válido: ${c.reparto}`);
    if (c.reparto === "diana") cDiana += c.costoCentavos; else c5050 += c.costoCentavos;
    lista.push({ id: c.id, tipo: c.tipo || "", descripcion: c.descripcion || "", reparto: c.reparto, costoCentavos: c.costoCentavos });
  }
  if (c5050) { const r = repartir(-c5050); t.costosCentavos += c5050; t.utilidadCentavos -= c5050; t.dianaCentavos += r.dianaCentavos; t.sublicuentasCentavos += r.sublicuentasCentavos; }
  return { lista, c5050, cDiana };
}

function calcularCorte({ periodoId, movimientos, anticiposCentavos = 0, yaLiquidados = new Set(), costosImputados = new Set(), cargos = [] }) {
  if (!Array.isArray(movimientos)) throw new TypeError("movimientos debe ser arreglo");
  entero(anticiposCentavos, "anticiposCentavos");
  const per = periodoId ? periodoPorId(periodoId) : null;
  const ids = new Set(), rechazados = [], incluidos = [], items = [], costosUsados = new Set();
  let ingresosCentavos = 0, costosCentavos = 0, utilidadCentavos = 0, dianaCentavos = 0, sublicuentasCentavos = 0;
  for (const raw of movimientos) {
    if (!raw || !raw.id || ids.has(raw.id)) throw new Error("Movimiento duplicado o sin identificador");
    ids.add(raw.id);
    const m = raw.liquidable === undefined || raw.motivo === undefined ? calcularRenovacion(raw) : raw;
    if (yaLiquidados.has(m.id)) { rechazados.push({ id: m.id, motivo: "ya_liquidado" }); continue; }
    if (!m.cobroConfirmado) { rechazados.push({ id: m.id, motivo: "cobro_pendiente" }); continue; }
    if (per && !(m.fechaCobro >= per.inicio && m.fechaCobro <= per.fin)) { rechazados.push({ id: m.id, motivo: "fuera_del_corte" }); continue; }
    if (!m.costoVerificado) { rechazados.push({ id: m.id, motivo: "costo_por_verificar", bloquea: true }); continue; }
    const claveCosto = raw.origenCostoId ? `${raw.origenCostoId}|${raw.periodoCostoId || periodoId || ""}` : "";
    if (claveCosto && (costosImputados.has(claveCosto) || costosUsados.has(claveCosto)) && !raw.costoCompartido) { rechazados.push({ id: m.id, motivo: "costo_ya_imputado", bloquea: true }); continue; }
    if (claveCosto) costosUsados.add(claveCosto);
    incluidos.push(m.id);
    items.push({ id: m.id, clienteId: m.clienteId, fechaCobro: m.fechaCobro, ingresoCentavos: m.ingresoCentavos, costoCentavos: m.costoCentavos, utilidadCentavos: m.utilidadCentavos, dianaCentavos: m.dianaCentavos, sublicuentasCentavos: m.sublicuentasCentavos, transferirCentavos: m.transferirCentavos, origenCostoId: raw.origenCostoId || "" });
    ingresosCentavos += m.ingresoCentavos; costosCentavos += m.costoCentavos; utilidadCentavos += m.utilidadCentavos; dianaCentavos += m.dianaCentavos; sublicuentasCentavos += m.sublicuentasCentavos;
  }
  const t = { costosCentavos, utilidadCentavos, dianaCentavos, sublicuentasCentavos };
  const cg = aplicarCargos(t, cargos);
  ({ costosCentavos, utilidadCentavos, dianaCentavos, sublicuentasCentavos } = t);
  const transferenciaBrutaCentavos = costosCentavos + sublicuentasCentavos + cg.cDiana;
  return {
    periodo: per, incluidos, rechazados, items, cargos: cg.lista, cargosCompartidosCentavos: cg.c5050, cargosDianaCentavos: cg.cDiana,
    ingresosCentavos, costosCentavos, utilidadCentavos, dianaCentavos, sublicuentasCentavos, anticiposCentavos,
    transferenciaBrutaCentavos, saldoCentavos: transferenciaBrutaCentavos - anticiposCentavos,
    conPerdida: utilidadCentavos < 0, bloqueados: rechazados.filter((r) => r.bloquea).map((r) => r.id), costosImputadosNuevos: [...costosUsados],
  };
}

// ---------------------------------------------------------------------------------------------- estados del corte
const ESTADOS = ["BORRADOR", "EN_REVISION", "APROBADO", "TRANSFERENCIA_REPORTADA", "LIQUIDADO", "AJUSTADO"];
const TRANSICIONES = {
  enviar_revision: { de: ["BORRADOR"], a: "EN_REVISION", roles: ["alianza", "admin"] },
  devolver: { de: ["EN_REVISION"], a: "BORRADOR", roles: ["admin"] },
  aprobar: { de: ["EN_REVISION"], a: "APROBADO", roles: ["admin"] },
  reportar_transferencia: { de: ["APROBADO", "TRANSFERENCIA_REPORTADA"], a: "TRANSFERENCIA_REPORTADA", roles: ["alianza", "admin"] },
  liquidar: { de: ["TRANSFERENCIA_REPORTADA"], a: "LIQUIDADO", roles: ["admin"] },
  ajustar: { de: ["APROBADO", "TRANSFERENCIA_REPORTADA", "LIQUIDADO", "AJUSTADO"], a: "AJUSTADO", roles: ["admin"] },
};
function transicion(estado, accion, rol, { corte = null } = {}) {
  const t = TRANSICIONES[accion];
  if (!t) throw new Error(`Acción desconocida: ${accion}`);
  if (!t.de.includes(estado)) throw new Error(`No se puede «${accion}» un corte en estado ${estado}`);
  if (!t.roles.includes(rol)) throw new Error(`El rol ${rol} no puede «${accion}»`);
  if (accion === "aprobar" && corte) {
    if (corte.bloqueados && corte.bloqueados.length) throw new Error(`Hay ${corte.bloqueados.length} renovación(es) con costo por verificar: concílielas o exclúyalas antes de aprobar`);
    if (corte.conPerdida && !corte.perdidaRevisada) throw new Error("El corte tiene pérdida: requiere revisión explícita antes de aprobar");
  }
  return t.a;
}

// Instantánea inmutable (porcentajes, costos y montos usados al aprobar) + huella para detectar cualquier cambio.
function estable(v) { if (Array.isArray(v)) return `[${v.map(estable).join(",")}]`; if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + estable(v[k])).join(",")}}`; return JSON.stringify(v); }
function instantanea(corte, { aprobadoPor, aprobadoAt, version = 1 } = {}) {
  const cuerpo = { version, porcentajeDianaBp: PORCENTAJE_DIANA_BP, periodo: corte.periodo, items: corte.items, ...(corte.cargos && corte.cargos.length ? { cargos: corte.cargos, cargosDianaCentavos: corte.cargosDianaCentavos } : {}), totales: { ingresosCentavos: corte.ingresosCentavos, costosCentavos: corte.costosCentavos, utilidadCentavos: corte.utilidadCentavos, dianaCentavos: corte.dianaCentavos, sublicuentasCentavos: corte.sublicuentasCentavos, anticiposCentavos: corte.anticiposCentavos, saldoCentavos: corte.saldoCentavos }, aprobadoPor, aprobadoAt };
  return { ...cuerpo, huella: crypto.createHash("sha256").update(estable(cuerpo)).digest("hex") };
}
function verificarInstantanea(s) { const { huella, ...cuerpo } = s || {}; return !!huella && crypto.createHash("sha256").update(estable(cuerpo)).digest("hex") === huella; }
/** Corrección de un corte cerrado: asiento compensatorio (no se edita el original). */
function ajusteCompensatorio({ corteId, motivo, deltaIngresoCentavos = 0, deltaCostoCentavos = 0, por, at }) {
  if (!corteId || !String(motivo || "").trim()) throw new Error("El ajuste exige corte y motivo");
  entero(deltaIngresoCentavos, "deltaIngreso", { negativo: true }); entero(deltaCostoCentavos, "deltaCosto", { negativo: true });
  const util = deltaIngresoCentavos - deltaCostoCentavos, r = repartir(util);
  return { tipo: "AJUSTE", corteId, motivo: String(motivo).trim(), deltaIngresoCentavos, deltaCostoCentavos, utilidadCentavos: util, ...r, transferirCentavos: deltaCostoCentavos + r.sublicuentasCentavos, por, at };
}

// ---------------------------------------------------------------------------------------------- lotes (doble clic)
/** Clave idempotente de un lote: mismos movimientos + misma acción ⇒ misma clave, sin importar el orden. */
function claveLote(accion, ids, allianceId = "publinexthn") {
  const lista = [...new Set((ids || []).map(String))].sort();
  if (!lista.length) throw new Error("Lote vacío");
  return crypto.createHash("sha256").update(`${allianceId}|${accion}|${lista.join(",")}`).digest("hex").slice(0, 32);
}
/** Confirmación de cobros en lote: devuelve solo lo que falta confirmar (repetir no duplica). */
function confirmarCobrosLote(confirmados, ids) { const ya = new Set(confirmados || []), nuevos = []; for (const id of new Set(ids || [])) if (!ya.has(id)) nuevos.push(id); return { nuevos, repetidos: (ids || []).length - nuevos.length }; }

// ---------------------------------------------------------------------------------------------- importación del Excel de Diana
const COLS = { codigo: ["codigo cliente", "id externo", "codigo"], cliente: ["nombre cliente", "cliente"], servicio: ["servicio"], precio: ["precio venta hnl", "precio venta l", "precio"], cuenta: ["correo cuenta administrada", "cuenta id", "cuenta", "correo"], claveCuenta: ["clave cuenta", "clave de la cuenta", "contrasena cuenta"], pin: ["pin", "pin perfil"], dispositivo: ["dispositivo (celular o tv)", "dispositivo"], perfil: ["perfil o cupo", "perfil"], inicio: ["fecha inicio aaaa-mm-dd", "fecha inicio"], vence: ["fecha renovacion aaaa-mm-dd", "fecha renovacion", "fecha vencimiento aaaa-mm-dd", "fecha vencimiento"], tipoCosto: ["tipo costo"], costo: ["costo real hnl", "costo atribuido l", "costo"], costoDesde: ["periodo costo inicio"], costoHasta: ["periodo costo fin"], estadoCobro: ["estado cobro", "estado pago"], cuentaFija: ["cuenta fija id"], proveedor: ["proveedor / referencia", "proveedor"], obs: ["observaciones", "notas"], telefono: ["telefono", "teléfono", "celular", "whatsapp"], clave: ["contrasena", "contraseña", "password", "clave"] };
const sinAcentos = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
function mapearEncabezados(encabezados) {
  const idx = {};
  encabezados.forEach((h, i) => { const k = sinAcentos(h); for (const [campo, alias] of Object.entries(COLS)) if (idx[campo] == null && alias.includes(k)) idx[campo] = i; });
  return idx;
}
const RE_MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * Vista previa de importación (no escribe). filas: arrays tal como vienen del XLSX, la primera es el encabezado.
 * Devuelve personas (sin duplicar), servicios (uno por fila), avisos por fila y totales. Cobro por defecto PENDIENTE.
 */
function previaImportacion(filas, { allianceId = "publinexthn", existentes = new Set() } = {}) {
  if (!Array.isArray(filas) || filas.length < 2) return { personas: [], servicios: [], avisos: [{ fila: 0, nivel: "error", texto: "El archivo no trae filas de datos." }], omitidas: 0 };
  const idx = mapearEncabezados(filas[0]), avisos = [], personas = new Map(), servicios = [], vistos = new Set();
  if (idx.telefono != null) avisos.push({ fila: 1, nivel: "aviso", texto: "La columna de teléfono se IGNORA: no se importan teléfonos." });
  if (idx.claveCuenta == null && idx.clave != null) idx.claveCuenta = idx.clave; // R223 · la clave de la cuenta va a la ficha del cliente (nunca a la vista previa ni a la bitácora)
  for (const c of ["cliente", "servicio", "precio", "vence"]) if (idx[c] == null) avisos.push({ fila: 1, nivel: "error", texto: `Falta la columna «${c}».` });
  let omitidas = 0;
  filas.slice(1).forEach((f, i) => {
    const n = i + 2, v = (c) => (idx[c] == null ? "" : f[idx[c]]), txt = (c) => String(v(c) == null ? "" : v(c)).trim();
    if (!f || f.every((x) => x == null || String(x).trim() === "")) return;
    if (/ejemplo|demostraci|ilustrativ/i.test(`${txt("codigo")} ${txt("obs")} ${txt("cliente")}`)) { omitidas++; avisos.push({ fila: n, nivel: "aviso", texto: "Fila de ejemplo: se omite." }); return; }
    const nombre = txt("cliente"), servicio = txt("servicio");
    if (!nombre || !servicio) { avisos.push({ fila: n, nivel: "error", texto: "Falta cliente o servicio." }); return; }
    let precio = null, costo = null;
    try { precio = aCentavos(v("precio")); } catch (_) { avisos.push({ fila: n, nivel: "error", texto: `Precio no válido: «${txt("precio")}».` }); }
    if (txt("costo")) { try { costo = aCentavos(v("costo")); } catch (_) { avisos.push({ fila: n, nivel: "error", texto: `Costo no válido: «${txt("costo")}».` }); } }
    else avisos.push({ fila: n, nivel: "aviso", texto: "Sin costo real: quedará «costo por verificar» (no se liquida hasta conciliarlo)." });
    if (/usd|\$|eur/i.test(`${txt("precio")} ${txt("costo")}`)) avisos.push({ fila: n, nivel: "aviso", texto: "Moneda distinta de lempiras: indique el tipo de cambio." });
    const fecha = (c) => { const x = v(c); if (x instanceof Date) return x.toISOString().slice(0, 10); const s = String(x == null ? "" : x).trim();
      const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s.slice(0, 10); }; // R223 · también 20/12/2026
    const inicio = fecha("inicio"), vence = fecha("vence");
    if (vence && !ymdValida(vence)) avisos.push({ fila: n, nivel: "error", texto: `Vencimiento no válido: «${vence}» (use AAAA-MM-DD).` });
    if (inicio && !ymdValida(inicio)) avisos.push({ fila: n, nivel: "error", texto: `Inicio no válido: «${inicio}».` });
    if (ymdValida(inicio) && ymdValida(vence) && vence < inicio) avisos.push({ fila: n, nivel: "error", texto: "El vencimiento es anterior al inicio." });
    const cuenta = txt("cuenta");
    if (cuenta && cuenta.includes("@") && !RE_MAIL.test(cuenta)) avisos.push({ fila: n, nivel: "aviso", texto: `Correo de cuenta no válido: «${cuenta}».` });
    const codigo = txt("codigo"), claveP = codigo ? `c:${sinAcentos(codigo)}` : `n:${sinAcentos(nombre)}`;
    if (!personas.has(claveP)) personas.set(claveP, { clave: claveP, codigo, nombre, allianceId, servicios: 0, filas: [] });
    const p = personas.get(claveP); p.servicios++; p.filas.push(n);
    const claveS = [claveP, sinAcentos(servicio), sinAcentos(cuenta), idx.claveCuenta != null ? "" : vence].join("|"); // R223 · con claves: no se duplica aunque cambie la fecha
    if (vistos.has(claveS) || existentes.has(claveS)) { avisos.push({ fila: n, nivel: "error", texto: "Duplicado: mismo cliente, servicio, cuenta y vencimiento." }); return; }
    vistos.add(claveS);
    const plat = plataformaDeHoja(servicio), dRaw = sinAcentos(txt("dispositivo")), dispositivo = /^(tv|tele|smart|roku)/.test(dRaw) ? "tv" : /^(cel|movil|telefono|tablet|iphone|android|pc|lap|compu)/.test(dRaw) ? "cel" : "";
    const claveAcceso = idx.claveCuenta != null ? txt("claveCuenta").slice(0, 120) : undefined;
    if (claveAcceso !== undefined) {
      if (!plat.conocida) avisos.push({ fila: n, nivel: "aviso", texto: `No reconozco el servicio «${servicio}»: se guarda con ese nombre.` });
      if (!cuenta && !claveAcceso) avisos.push({ fila: n, nivel: "aviso", texto: `${nombre}: sin correo ni clave; su ficha no mostrará acceso.` });
      if (/mala|vencid|cambiar|no sirve/i.test(claveAcceso)) avisos.push({ fila: n, nivel: "aviso", texto: `${nombre}: la clave parece marcada como mala; corríjala después.` });
      if (PERFILES_CON_DISPOSITIVO.has(plat.clave) && !dispositivo && (cuenta || claveAcceso)) avisos.push({ fila: n, nivel: "aviso", texto: `${nombre} (${servicio}): falta «Dispositivo» (Celular o TV); la ficha lo dejará pendiente y no mostrará el acceso.` });
    }
    servicios.push({ fila: n, clave: claveS, persona: claveP, servicio, plataforma: plat.clave, precioCentavos: precio, costoCentavos: costo, costoVerificado: false, cuenta, correo: claveAcceso !== undefined ? cuenta : undefined, claveAcceso, pin: txt("pin").slice(0, 12), dispositivo, perfil: txt("perfil"), inicio, vence, notas: txt("obs").slice(0, 200), tipoCosto: txt("tipoCosto"), costoDesde: fecha("costoDesde"), costoHasta: fecha("costoHasta"), cuentaFijaId: txt("cuentaFija"), proveedor: txt("proveedor"), estadoCobro: "PENDIENTE", allianceId });
  });
  const errores = avisos.filter((a) => a.nivel === "error").length;
  const cruzados = [...personas.values()].filter((p) => p.servicios > 1).map((p) => ({ nombre: p.nombre, plataformas: servicios.filter((s) => s.persona === p.clave).map((s) => s.servicio) }));
  return { personas: [...personas.values()], servicios, avisos, omitidas, errores, cruzados, listo: errores === 0 && servicios.length > 0, loteId: servicios.length ? claveLote("importar", servicios.map((s) => s.clave), allianceId) : "" };
}

// ---------------------------------------------------------------------------------------------- R223 · Excel de Diana por plataforma
// Un libro con UNA HOJA POR PLATAFORMA (Netflix VIP, Disney Premium, HBO Max…), cada fila una cuenta/perfil:
//   Nombre cliente | Correo | Clave | Lo que paga | Día que paga | Perfil | PIN | Dispositivo | Día pago proveedor | Notas
// «Libre» en el nombre = cupo libre (no es cliente). El mismo nombre en varias hojas = UNA persona con varios servicios (combo cruzado).
// La clave viaja solo para guardarse en la ficha del cliente: nunca sale en la vista previa, en la bitácora ni en el lote.
const PLAT_HOJA = [
  [/netflix.*(vip|completa|privad)|vip.*netflix/, "vipnetflix", "Netflix VIP"], [/netflix/, "netflix", "Netflix"],
  [/disney.*(est[aá]ndar|standard|basic)/, "disneys", "Disney+ Estándar"], [/disney/, "disneyp", "Disney+ Premium"],
  [/hbo|^max\b|\bmax$/, "hbomax", "HBO Max"], // «HBO Max Standard / Platinum»: misma política de ficha; el nombre completo queda para los costos [/prime|amazon/, "primevideo", "Prime Video"], [/spotify/, "spotify", "Spotify"],
  [/crunchy/, "crunchyroll", "Crunchyroll"], [/paramount/, "paramount", "Paramount+"], [/\bvix\b/, "vix", "ViX"],
  [/youtube/, "youtube", "YouTube Premium"], [/canva/, "canva", "Canva"], [/iptv/, "iptv", "IPTV"], [/deezer/, "deezer", "Deezer"],
  [/viki|rakuten/, "viki", "Viki Rakuten"], [/oleada/, "oleadatv", "Oleada TV"], [/gemini/, "gemini", "Gemini Pro"], [/universal/, "universal", "Universal+"],
];
function plataformaDeHoja(nombre) {
  const k = sinAcentos(nombre);
  for (const [re, clave, etiqueta] of PLAT_HOJA) if (re.test(k)) return { clave, etiqueta, conocida: true };
  return { clave: k.replace(/[^a-z0-9]/g, "") || "otra", etiqueta: String(nombre || "").trim() || "Otra", conocida: false };
}
const PERFILES_CON_DISPOSITIVO = new Set(["netflix", "disneyp", "disneys", "hbomax", "primevideo", "vix", "universal"]);
const COLS_PLAT = { cliente: ["nombre cliente", "cliente", "nombre"], correo: ["correo", "correo cuenta", "email", "usuario"], clave: ["clave", "contrasena", "contraseña", "password"],
  paga: ["lo que paga", "precio", "paga", "monto", "lo que paga l"], dia: ["dia que paga", "fecha que paga", "fecha que el cliente paga", "dia de pago", "fecha de pago", "vence", "fecha vencimiento"],
  perfil: ["perfil", "perfil o cupo", "cupo"], pin: ["pin"], dispositivo: ["dispositivo", "dispositivo (celular o tv)"], proveedor: ["dia pago proveedor", "pago al proveedor", "pago proveedor"], notas: ["notas", "observaciones"],
  telefono: ["telefono", "celular", "whatsapp"] };
/** Próxima fecha (AAAA-MM-DD) en que cae ese día del mes, contando desde hoy; si el mes es más corto, el último día. */
function proximaFechaDia(dia, hoy) {
  const [y, m, d] = hoy.split("-").map(Number); const en = (yy, mm) => `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(dia, ultimoDiaMes(yy, mm))).padStart(2, "0")}`;
  if (Math.min(dia, ultimoDiaMes(y, m)) >= d) return en(y, m);
  return m === 12 ? en(y + 1, 1) : en(y, m + 1);
}
function fechaDePago(valor, hoy) {
  const s = String(valor == null ? "" : valor).trim();
  if (/^\d{1,2}$/.test(s)) { const n = Number(s); return n >= 1 && n <= 31 ? { ymd: proximaFechaDia(n, hoy), dia: n } : null; }
  if (ymdValida(s.slice(0, 10))) return { ymd: s.slice(0, 10), dia: Number(s.slice(8, 10)) };
  const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
  if (m) { const ymd = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; if (ymdValida(ymd)) return { ymd, dia: Number(m[1]) }; }
  return null;
}
function previaPlataformas(hojas, { allianceId = "publinexthn", existentes = new Set(), hoy = hoyHN() } = {}) {
  const avisos = [], personas = new Map(), servicios = [], vistos = new Set(), libres = [];
  let omitidas = 0;
  if (!Array.isArray(hojas) || !hojas.length) return { personas: [], servicios: [], avisos: [{ hoja: "", fila: 0, nivel: "error", texto: "El archivo no trae hojas." }], omitidas: 0, errores: 1, libres: [], listo: false, loteId: "" };
  for (const h of hojas) {
    const filas = Array.isArray(h && h.filas) ? h.filas : [], nombreHoja = String((h && h.nombre) || "").trim();
    if (/^(instrucciones|leame|léame|como llenar)/i.test(nombreHoja)) continue;
    // El encabezado es la primera fila que trae «cliente» y «correo» o «clave» (el título de arriba se salta).
    const iEnc = filas.findIndex((f) => { const k = (f || []).map(sinAcentos); return k.some((x) => COLS_PLAT.cliente.includes(x)) && k.some((x) => COLS_PLAT.correo.includes(x) || COLS_PLAT.clave.includes(x)); });
    if (iEnc < 0) { if (filas.some((f) => (f || []).some((c) => String(c).trim()))) avisos.push({ hoja: nombreHoja, fila: 0, nivel: "aviso", texto: "Hoja sin encabezado «Nombre cliente / Correo / Clave»: se omite." }); continue; }
    const idx = {}; filas[iEnc].forEach((x, i) => { const k = sinAcentos(x); for (const [campo, alias] of Object.entries(COLS_PLAT)) if (idx[campo] == null && alias.includes(k)) idx[campo] = i; });
    const plat = plataformaDeHoja(nombreHoja);
    if (!plat.conocida) avisos.push({ hoja: nombreHoja, fila: 0, nivel: "aviso", texto: `No reconozco la plataforma «${nombreHoja}»: se guarda con ese nombre.` });
    if (idx.telefono != null) avisos.push({ hoja: nombreHoja, fila: iEnc + 1, nivel: "aviso", texto: "La columna de teléfono se IGNORA: no se importan teléfonos." });
    if (idx.dia == null) avisos.push({ hoja: nombreHoja, fila: iEnc + 1, nivel: "error", texto: "Falta la columna «Día que paga»." });
    filas.slice(iEnc + 1).forEach((f, j) => {
      const n = iEnc + j + 2, v = (c) => (idx[c] == null ? "" : String(f[idx[c]] == null ? "" : f[idx[c]]).trim());
      if (!f || f.every((x) => x == null || String(x).trim() === "")) return;
      const nombre = v("cliente"), correo = v("correo"), clave = v("clave");
      if (/ejemplo|demostraci|ilustrativ/i.test(`${nombre} ${v("notas")}`)) { omitidas++; return; }
      if (!nombre || /^libre$|^disponible$|^vac[ií]o$/i.test(nombre)) { if (correo || clave) libres.push({ hoja: nombreHoja, fila: n, plataforma: plat.etiqueta }); else omitidas++; return; }
      const fp = fechaDePago(v("dia"), hoy);
      if (!fp) { avisos.push({ hoja: nombreHoja, fila: n, nivel: "error", texto: `«Día que paga» no válido para ${nombre}: «${v("dia")}» (escriba el día, de 1 a 31).` }); return; }
      let precio = null; if (v("paga")) { try { precio = aCentavos(v("paga")); } catch (_) { avisos.push({ hoja: nombreHoja, fila: n, nivel: "error", texto: `«Lo que paga» no válido para ${nombre}: «${v("paga")}».` }); return; } }
      else avisos.push({ hoja: nombreHoja, fila: n, nivel: "aviso", texto: `${nombre}: sin «Lo que paga».` });
      if (!correo && !clave && !v("perfil")) avisos.push({ hoja: nombreHoja, fila: n, nivel: "aviso", texto: `${nombre}: sin correo ni clave; su ficha no mostrará acceso.` });
      if (correo && correo.includes("@") && !RE_MAIL.test(correo)) avisos.push({ hoja: nombreHoja, fila: n, nivel: "aviso", texto: `${nombre}: el correo no parece válido.` });
      if (/mala|vencid|cambiar|no sirve/i.test(clave)) avisos.push({ hoja: nombreHoja, fila: n, nivel: "aviso", texto: `${nombre}: la clave dice «${clave.replace(/[^\p{L}\s]/gu, "").slice(0, 20)}»; corríjala después en su ficha.` });
      const dRaw = sinAcentos(v("dispositivo")), dispositivo = /^(tv|tele|smart|roku)/.test(dRaw) ? "tv" : /^(cel|movil|telefono|tablet|iphone|android|pc|lap|compu)/.test(dRaw) ? "cel" : "";
      if (PERFILES_CON_DISPOSITIVO.has(plat.clave) && !dispositivo && (correo || clave)) avisos.push({ hoja: nombreHoja, fila: n, nivel: "aviso", texto: `${nombre}: falta «Dispositivo» (Celular o TV); la ficha lo pedirá antes de mostrar el acceso.` });
      const claveP = `n:${sinAcentos(nombre)}`;
      if (!personas.has(claveP)) personas.set(claveP, { clave: claveP, codigo: "", nombre, allianceId, servicios: 0, plataformas: [], filas: [] });
      const p = personas.get(claveP); p.servicios++; p.plataformas.push(plat.etiqueta); p.filas.push(`${nombreHoja}:${n}`);
      const claveS = ["p", claveP, plat.clave, sinAcentos(correo), sinAcentos(v("perfil"))].join("|");
      if (vistos.has(claveS) || existentes.has(claveS)) { avisos.push({ hoja: nombreHoja, fila: n, nivel: "error", texto: `${nombre}: repetido (mismo cliente, plataforma, correo y perfil)${existentes.has(claveS) ? " — ya estaba importado" : ""}.` }); return; }
      vistos.add(claveS);
      servicios.push({ hoja: nombreHoja, fila: n, clave: claveS, persona: claveP, plataforma: plat.clave, servicio: plat.etiqueta, precioCentavos: precio, correo, claveAcceso: clave, perfil: v("perfil"), pin: v("pin").slice(0, 12), dispositivo, vence: fp.ymd, diaPago: fp.dia, diaPagoProveedor: /^\d{1,2}$/.test(v("proveedor")) ? Number(v("proveedor")) : null, notas: v("notas").slice(0, 200), allianceId });
    });
  }
  const lista = [...personas.values()], errores = avisos.filter((a) => a.nivel === "error").length;
  return { personas: lista, servicios, avisos, omitidas, errores, libres, cruzados: lista.filter((p) => p.servicios > 1).map((p) => ({ nombre: p.nombre, plataformas: p.plataformas })),
    listo: errores === 0 && servicios.length > 0, loteId: servicios.length ? claveLote("importar", servicios.map((s) => s.clave), allianceId) : "" };
}

// ---------------------------------------------------------------------------------------------- sorteos de la alianza (R221)
/** Boletos de un sorteo calculados desde los cobros CONFIRMADOS (no se guardan aparte): mismo resultado en la Web, la ficha y el bot. */
function reglasSorteo(r = {}) { return ({ compra: r.compra !== false, renovacion: r.renovacion !== false, combo: r.combo !== false,
    boletosPorCobro: Math.min(5, Math.max(1, Math.trunc(Number(r.boletosPorCobro) || 1))), maxPorCliente: Math.min(50, Math.max(1, Math.trunc(Number(r.maxPorCliente) || 10))), montoMinimoCentavos: Math.max(0, Math.trunc(Number(r.montoMinimoCentavos) || 0)) }); }
function boletosSorteo(s, cobros) {
    const R = reglasSorteo(s.reglas); const porCli = new Map(); const out = [];
    const xs = cobros.filter((x) => !x.anulado && x.cobroConfirmado && x.fechaCobro && x.fechaCobro >= s.fechaInicio && x.fechaCobro <= s.fechaFin && x.ingresoCentavos >= R.montoMinimoCentavos
      && (x.comboId ? R.combo : x.tipo === 'renovacion' ? R.renovacion : R.compra)).sort((a, c) => (a.fechaCobro + a.id).localeCompare(c.fechaCobro + c.id));
    for (const x of xs) for (let k = 1; k <= R.boletosPorCobro; k++) {
      const n = porCli.get(x.clienteId) || 0; if (n >= R.maxPorCliente) break;
      porCli.set(x.clienteId, n + 1);
      out.push({ codigo: `${String(s.codigo || 'S')}-${x.id.slice(-6).toUpperCase()}-${k}`, clienteId: x.clienteId, clienteCodigo: x.clienteCodigo, clienteNombre: x.clienteNombre, cobroId: x.id, fecha: x.fechaCobro, origen: `${x.plataforma} · ${x.tipo === 'renovacion' ? 'renovación' : x.comboId ? 'combo' : 'compra'}` });
    }
    return out;
  }

module.exports = {
  reglasSorteo, boletosSorteo,
  PORCENTAJE_DIANA_BP, aCentavos, aLempiras, repartir, hoyHN, periodoCorte, periodoPorId, ultimoDiaMes,
  calcularRenovacion, distribuirCostoCuenta, amortizarCosto, calcularCorte,
  ESTADOS, transicion, instantanea, verificarInstantanea, ajusteCompensatorio,
  claveLote, confirmarCobrosLote, mapearEncabezados, previaImportacion,
  previaPlataformas, plataformaDeHoja, fechaDePago, proximaFechaDia,
};
