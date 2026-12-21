// lib_finanzas_cuentas.js · R268 — COPIA de Sublichat HQ api/_finanzas-cuentas.js (solo lectura; la usa lib_pagos_proveedor.js).
// PDF «Finanzas: reparar registro de compras y cargar cuentas automáticamente» (16/11/2026).
// · Control Maestro (colección `inventario`) es la fuente operativa: aquí SOLO se lee (correo, plan, ocupados, capacidad).
//   Nunca se escriben correos, claves, capacidad, asignaciones, precios de venta, vencimientos ni clientes.
// · Clave de vínculo = id interno de la cuenta (no el correo). Una cuenta con 5 perfiles = UNA cuenta de proveedor.
// · Lo financiero va en `fin_cuentas_costo/{cuentaId}` (modalidad, moneda, frecuencia, tarjeta mínima) y cada pago real es
//   UNA compra (`fin_lotes`, vía fin_compra_registrar, con `cuentaInventarioId`). Sin compra = «Costo pendiente de
//   configurar», nunca L0 ni compra ficticia. Sincronizar NO crea compras, ventas ni ingresos.
"use strict";

// R200g (23/11/2026) · Todas las plataformas aceptan tarjeta, gift card y link/activación (más PayPal/Binance donde aplica),
// con historial de pagos. + Disney Premium, Disney Standard (sin ESPN) y Viki Rakuten. Las monedas en USD se convierten
// a Lempiras con la tasa de venta de BAC Honduras del día (editable: si el banco cobró otro monto, se escribe el real).
const TODAS_MOD = ["tarjeta", "gift_card", "link", "binance", "paypal", "otro"];
const PLATAFORMAS = Object.freeze({
  netflix: { id: "netflix", nombre: "Netflix Premium", monedas: ["USD", "HNL", "USDT"], modalidades: TODAS_MOD, frecuencias: ["mensual", "puntual"], defecto: { modalidad: "tarjeta", moneda: "USD", frecuencia: "mensual" } },
  paramount: { id: "paramount", nombre: "Paramount+", monedas: ["HNL", "USD", "USDT"], modalidades: TODAS_MOD, frecuencias: ["mensual", "puntual"], defecto: { modalidad: "tarjeta", moneda: "HNL", frecuencia: "mensual" } },
  crunchyroll: { id: "crunchyroll", nombre: "Crunchyroll", monedas: ["PHP", "HNL", "USD", "USDT"], modalidades: TODAS_MOD, frecuencias: ["mensual", "anual", "puntual"], defecto: { modalidad: "tarjeta", moneda: "PHP", frecuencia: "mensual" } },
  primevideo: { id: "primevideo", nombre: "Prime Video", monedas: ["USD", "HNL"], modalidades: TODAS_MOD.filter((m) => m !== "binance"), frecuencias: ["trimestral", "mensual", "anual", "puntual"], defecto: { modalidad: "gift_card", moneda: "USD", frecuencia: "mensual" } }, // USD, NO USDT · gift card SAR (R200i)
  hbomax: { id: "hbomax", nombre: "HBO Max", monedas: ["USDT", "USD", "HNL"], modalidades: TODAS_MOD, frecuencias: ["puntual", "mensual"], defecto: { modalidad: "binance", moneda: "USDT", frecuencia: "puntual" } },
  disneyp: { id: "disneyp", nombre: "Disney Premium", monedas: ["USDT", "USD", "HNL"], modalidades: TODAS_MOD, frecuencias: ["mensual", "trimestral", "puntual"], defecto: { modalidad: "link", moneda: "USDT", frecuencia: "mensual" } }, // generalmente por link
  disneys: { id: "disneys", nombre: "Disney Standard", monedas: ["USDT", "USD", "HNL"], modalidades: TODAS_MOD, frecuencias: ["mensual", "trimestral", "puntual"], defecto: { modalidad: "link", moneda: "USDT", frecuencia: "mensual" } },
  viki: { id: "viki", nombre: "Viki Rakuten", monedas: ["USD", "PHP", "HNL", "USDT"] /* R202 · + PHP */, modalidades: TODAS_MOD, frecuencias: ["mensual", "anual", "puntual"], defecto: { modalidad: "tarjeta", moneda: "USD", frecuencia: "mensual" } },
});
const MODALIDADES = Object.freeze({ tarjeta: "Tarjeta bancaria", gift_card: "Saldo / gift card", link: "Link / activación", binance: "Activación USDT · Binance", paypal: "PayPal", otro: "Otro método" });
const FRECUENCIAS = Object.freeze({ mensual: { label: "Mensual", dias: 30 }, trimestral: { label: "Cada 3 meses", dias: 90 }, anual: { label: "Anual", dias: 365 }, puntual: { label: "Por activación / puntual", dias: 0 } });

const norm = (v = "") => String(v || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
// Plataforma de la cuenta de Control Maestro → clave de Finanzas. Netflix VIP (extras) NO es cuenta madre: queda fuera.
function plataformaDe(p) {
  const t = norm(p);
  if (!t || /vip/.test(t)) return "";
  if (/^netflix/.test(t)) return "netflix";
  if (/^paramount/.test(t)) return "paramount";
  if (/^crunchy/.test(t)) return "crunchyroll";
  if (/^(primevideo|prime|amazon)/.test(t)) return "primevideo";
  if (/^(hbo|max$)/.test(t)) return "hbomax";
  if (/^disney/.test(t)) return /^disneys$|sinespn|standard|estandar/.test(t) ? "disneys" : "disneyp"; // R200g
  if (/^(viki|rakuten)/.test(t)) return "viki";
  return "";
}
const ocupadosDe = (d = {}) => Math.max(Number(d.ocupados || 0) || 0, Array.isArray(d.clientes) ? d.clientes.length : 0);
const activa = (d = {}) => String(d.estado || "activa") !== "eliminada" && d.eliminado !== true && d.archivada !== true;
function sumarDias(ymd, dias) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || "")) || !(dias > 0)) return ""; const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + dias, 12)).toISOString().slice(0, 10); }
function planDe(d = {}, plat) {
  if (plat === "hbomax") { const p = String(d.planHbo || "").toLowerCase(); return p === "platinum" ? "Platinum · 5 perfiles" : p === "standard" ? "Standard · 3 perfiles" : "Plan sin definir"; }
  return String(d.plan || d.tipoCuenta || d.nombrePlan || "").slice(0, 40);
}

// Fila de Finanzas para UNA cuenta madre. `lotes` = compras reales ya vinculadas a esa cuenta (más reciente primero).
function filaCuenta(c, cfg = null, lotes = [], tarjeta = null, hoy = "") {
  const plat = plataformaDe(c.plataforma); const P = PLATAFORMAS[plat] || {};
  const ult = lotes[0] || null;
  const frecuencia = (cfg && cfg.frecuencia) || (P.defecto || {}).frecuencia || "mensual";
  const dias = ult && Number(ult.duracionDias) > 0 ? Number(ult.duracionDias) : FRECUENCIAS[frecuencia]?.dias || 0;
  // R201 · La fecha anotada a mano en «Cómo se paga» manda SOLO si se anotó después de la última compra. Si después se
  // registró un pago, manda la compra: su «cubre hasta» o fecha de pago + frecuencia (antes una fecha vieja tapaba el pago nuevo
  // y salía «vencido» con una compra de ayer).
  // R281 · «Por activación / puntual» (link de HBO, Disney…): NO se paga cada mes; se vuelve a pagar cuando vence la activación.
  // Antes el próximo pago quedaba = la fecha de la compra y salía «vencido» al día siguiente. Ahora el próximo pago es: el «cubre hasta»
  // de la compra, la fecha que tenga la cuenta en Control Maestro (vence / renovación) o la anotada a mano; sin ninguna → sin fecha, nunca vencido.
  const puntual = frecuencia === "puntual" && !(ult && Number(ult.duracionDias) > 0);
  const ymd = (v) => { const t = String(v || "").trim(); if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10); const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; };
  const deInventario = puntual ? ymd(c.fechaVencimiento || c.vence || c.vencimiento || c.fechaRenovacion || c.proximaRenovacion || c.fechaPago || "") : "";
  const desdeCompra = ult ? ult.vigenciaHasta || (puntual ? "" : sumarDias(ult.fecha, dias)) : "";
  const manual = (cfg && cfg.proximoPago) || "";
  const manualVigente = !!manual && (!ult || (cfg.proximoPagoAt ? String(cfg.proximoPagoAt) > String(ult.createdAt || "") : manual > String(ult.fecha || "")));
  const proximo = manualVigente ? manual : desdeCompra || deInventario || (puntual && ult && manual && manual <= String(ult.fecha || "") ? "" : manual);
  const en7 = sumarDias(hoy, 7);
  const conCosto = !!ult; // solo una compra real cuenta como costo; la configuración sola no es costo
  return {
    cuentaId: c.id, plataforma: plat, plataformaNombre: P.nombre || plat, correo: String(c.correo || c.email || "").trim().toLowerCase(), plan: planDe(c, plat),
    ocupados: ocupadosDe(c), capacidad: Math.max(1, Number(c.capacidad || c.perfilesTotales || 1) || 1), // solo consulta
    configurada: !!cfg, modalidad: (cfg && cfg.modalidad) || "", moneda: (cfg && cfg.moneda) || "", frecuencia: cfg ? frecuencia : "",
    tarjeta: tarjeta ? { id: tarjeta.id, banco: tarjeta.banco, titular: tarjeta.titular, ultimos4: tarjeta.ultimos4 } : null,
    costo: conCosto ? { fecha: ult.fecha, moneda: ult.moneda, montoMoneda: ult.costoTotalMoneda, costoHnl: ult.costoTotalHnl, tasa: ult.tasa, duracionDias: Number(ult.duracionDias) || 0, loteId: ult.id || ult.compraId } : null,
    estadoCosto: conCosto ? "con_costo" : "pendiente", compras: lotes.length, ultimaCompra: ult ? ult.fecha : "", proximoPago: proximo,
    pronto: !!(proximo && hoy && proximo <= en7), vencido: !!(proximo && hoy && proximo < hoy), porActivacion: puntual, sinFecha: puntual && !proximo,
    ...(plat === "primevideo" ? primeConSaldo(giftcardsDe(cfg, hoy), hoy) : {}), // R200i · gift cards SAR de Prime Video
  };
}
// R225 · Con saldo SAR: la próxima renovación es la que sale del saldo, y «pronto» = el sistema avisa porque el saldo no alcanza.
function primeConSaldo(g, hoy) {
  if (!g.alertaSar && !g.proximaRenovacionSar) return g;
  const out = { ...g };
  if (g.proximaRenovacionSar) out.proximoPago = g.proximaRenovacionSar;
  if (["fallo", "no_alcanza", "ultimo"].includes(g.alertaSar)) { out.pronto = true; out.vencido = g.alertaSar === "fallo"; }
  else if (g.proximaRenovacionSar) { out.pronto = false; out.vencido = false; }
  return out;
}

// R225 · Prime Video con gift card: Amazon DEBITA la cuota (15 SAR al mes por defecto) del saldo en cada renovación.
// El saldo que se ve es el CALCULADO: lo último que se anotó (saldoSar al saldoAl) menos una cuota por cada renovación
// que ya pasó desde entonces. Si el saldo no alcanza para una cuota, esa renovación queda sin pagar y se avisa.
const CUOTA_SAR_MENSUAL = 15;
function ultimoDia(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function sumarMeses(ymd, n, diaAncla) {
  const [y, m] = ymd.split("-").map(Number); const t = (m - 1) + n, yy = y + Math.floor(t / 12), mm = (t % 12 + 12) % 12 + 1;
  const d = Math.min(diaAncla || Number(ymd.slice(8, 10)), ultimoDia(yy, mm));
  return `${yy}-${String(mm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function saldoPrime(cfg, hoy) {
  if (!cfg || cfg.saldoSar == null || !hoy) return null;
  const anual = cfg.planRenovacion === "anual", paso = anual ? 12 : 1;
  const cuota = Number(cfg.cuotaSar) > 0 ? Number(cfg.cuotaSar) : anual ? 0 : CUOTA_SAR_MENSUAL;
  const base = Number(cfg.saldoSar) || 0, al = cfg.saldoAl || hoy, ancla = /^\d{4}-\d{2}-\d{2}$/.test(String(cfg.proximoPago || "")) ? cfg.proximoPago : "";
  const r2 = (v) => Math.round(v * 100) / 100;
  if (!ancla) return { cuotaSar: cuota, saldoEfectivo: r2(base), cobros: 0, proximaRenovacion: "", mesesCubiertos: cuota ? Math.floor(base / cuota + 1e-9) : null, alcanzaHasta: "", alertaSar: "sin_fecha", alertaTexto: "Anote la próxima renovación para que el sistema descuente la cuota sola." };
  if (!cuota) return { cuotaSar: 0, saldoEfectivo: r2(base), cobros: 0, proximaRenovacion: ancla, mesesCubiertos: null, alcanzaHasta: "", alertaSar: "sin_cuota", alertaTexto: "Plan anual: escriba cuánto cobra Amazon por año (SAR)." };
  const dia = Number(cfg.diaRenovacion) || Number(ancla.slice(8, 10));
  let d = ancla, saldo = base, cobros = 0, fallo = "", vueltas = 0;
  while (d <= hoy && vueltas++ < 600) {
    if (d >= al) { if (saldo + 1e-9 >= cuota) { saldo -= cuota; cobros++; } else { fallo = d; break; } }
    d = sumarMeses(d, paso, dia);
  }
  const proxima = fallo || d, meses = Math.floor(saldo / cuota + 1e-9);
  const alcanzaHasta = meses > 0 ? sumarMeses(proxima, paso * (meses - 1), dia) : "";
  const falta = r2(cuota - saldo);
  let alertaSar = "", alertaTexto = "";
  if (fallo) { alertaSar = "fallo"; alertaTexto = `La renovación del ${fallo.split("-").reverse().join("/")} no alcanzó (faltan ${falta} SAR): recargue o la cuenta se suspende.`; }
  else if (meses === 0) { alertaSar = "no_alcanza"; alertaTexto = `No alcanza para la renovación del ${proxima.split("-").reverse().join("/")}: faltan ${falta} SAR.`; }
  else if (meses === 1) { alertaSar = "ultimo"; alertaTexto = `Solo alcanza para la renovación del ${proxima.split("-").reverse().join("/")}. Recargue antes de la siguiente (${sumarMeses(proxima, paso, dia).split("-").reverse().join("/")}).`; }
  return { cuotaSar: cuota, saldoEfectivo: r2(saldo), cobros, proximaRenovacion: proxima, mesesCubiertos: meses, alcanzaHasta, alertaSar, alertaTexto };
}

// R200i · Prime Video con gift card: saldo actual en SAR, plan de renovación (mensual/anual) con su fecha, y cada gift card
// comprada (valor SAR, costo USD en Eneba, cargo real en Lempiras de BAC, fecha de compra y fecha de VENCIMIENTO de la gift card).
function giftcardsDe(cfg, hoy = "") {
  const g = Array.isArray(cfg && cfg.giftcards) ? cfg.giftcards.slice().sort((a, b) => String(b.fechaCompra).localeCompare(String(a.fechaCompra))) : [];
  const vigentes = g.filter((x) => x.vence && (!hoy || x.vence >= hoy)).sort((a, b) => String(a.vence).localeCompare(String(b.vence)));
  const vence = vigentes.length ? vigentes[0].vence : g.length ? g.map((x) => x.vence || "").sort().pop() : "";
  const en30 = sumarDias(hoy, 30);
  const sp = saldoPrime(cfg, hoy); // R225 · saldo calculado (lo anotado menos las cuotas ya debitadas)
  return { saldoSar: sp ? sp.saldoEfectivo : cfg && cfg.saldoSar != null ? Number(cfg.saldoSar) : null, saldoAnotado: cfg && cfg.saldoSar != null ? Number(cfg.saldoSar) : null, saldoAl: (cfg && cfg.saldoAl) || "", planRenovacion: (cfg && cfg.planRenovacion) || "",
    cuotaSar: sp ? sp.cuotaSar : (cfg && Number(cfg.cuotaSar) > 0 ? Number(cfg.cuotaSar) : CUOTA_SAR_MENSUAL), cobrosSar: sp ? sp.cobros : 0, mesesCubiertos: sp ? sp.mesesCubiertos : null, alcanzaHasta: sp ? sp.alcanzaHasta : "",
    proximaRenovacionSar: sp ? sp.proximaRenovacion : "", alertaSar: sp ? sp.alertaSar : "", alertaTexto: sp ? sp.alertaTexto : "", giftcards: g.slice(0, 24),
    giftcardVence: vence || "", giftcardVencePronto: !!(vence && hoy && vence <= en30 && vence >= hoy), giftcardVencida: !!(vence && hoy && vence < hoy) };
}
function limpiarGiftcard(b = {}, hoy = "") {
  const ymd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  const n = (v) => Math.round(Number(v) * 100) / 100;
  const g = { fechaCompra: String(b.fechaCompra || ""), montoSar: n(b.montoSar), costoUsd: n(b.costoUsd), cargoHnl: n(b.cargoHnl), tienda: String(b.tienda || "Eneba").replace(/[<>]/g, "").slice(0, 40), vence: String(b.vence || ""), loteId: String(b.loteId || "").slice(0, 120), nota: String(b.nota || "").replace(/[<>]/g, "").slice(0, 120) };
  if (!ymd(g.fechaCompra) || (hoy && g.fechaCompra > hoy)) return { error: "Fecha de compra de la gift card inválida (no puede ser futura)." };
  if (!(g.montoSar > 0)) return { error: "Escriba el valor de la gift card en SAR." };
  if (!(g.costoUsd > 0)) return { error: "Escriba cuánto costó en USD." };
  if (g.vence && !ymd(g.vence)) return { error: "Fecha de vencimiento de la gift card inválida." };
  if (g.vence && g.vence < g.fechaCompra) return { error: "La gift card no puede vencer antes de comprarse." };
  return { giftcard: g };
}

// Valida y limpia la configuración financiera de UNA cuenta (nunca toca Control Maestro).
function limpiarConfig(plat, b = {}) {
  const P = PLATAFORMAS[plat]; if (!P) return { error: "Plataforma no administrada aquí." };
  const modalidad = P.modalidades.includes(b.modalidad) ? b.modalidad : null;
  const moneda = P.monedas.includes(b.moneda) ? b.moneda : null;
  const frecuencia = P.frecuencias.includes(b.frecuencia) ? b.frecuencia : null;
  if (!modalidad) return { error: `Elija cómo se paga (${P.modalidades.map((m) => MODALIDADES[m]).join(", ")}).` };
  if (!moneda) return { error: plat === "primevideo" && b.moneda === "USDT" ? "Prime Video se paga en USD (no USDT)." : `Moneda no válida para ${P.nombre}: ${P.monedas.join(", ")}.` };
  if (!frecuencia) return { error: `Frecuencia no válida para ${P.nombre}.` };
  const prox = b.proximoPago ? String(b.proximoPago) : "";
  if (prox && !/^\d{4}-\d{2}-\d{2}$/.test(prox)) return { error: "Fecha de próximo pago inválida." };
  const extra = {};
  if (plat === "primevideo") { // R200i · saldo SAR y plan de renovación
    if (b.saldoSar !== undefined && b.saldoSar !== "" && b.saldoSar !== null) { const sv = Math.round(Number(b.saldoSar) * 100) / 100; if (!(sv >= 0 && sv < 100000)) return { error: "Saldo en SAR inválido." }; extra.saldoSar = sv; }
    if (b.planRenovacion) { if (!["mensual", "anual"].includes(b.planRenovacion)) return { error: "Plan de renovación: mensual o anual." }; extra.planRenovacion = b.planRenovacion; }
    if (b.cuotaSar !== undefined && b.cuotaSar !== "" && b.cuotaSar !== null) { const cv = Math.round(Number(b.cuotaSar) * 100) / 100; if (!(cv > 0 && cv < 10000)) return { error: "Cuota de renovación en SAR inválida." }; extra.cuotaSar = cv; }
  }
  return { config: { modalidad, moneda, frecuencia, proximoPago: prox, notas: String(b.notas || "").replace(/[<>]/g, "").slice(0, 200), ...extra } };
}

module.exports = { PLATAFORMAS, MODALIDADES, FRECUENCIAS, plataformaDe, filaCuenta, limpiarConfig, limpiarGiftcard, giftcardsDe, sumarDias, activa, saldoPrime, sumarMeses, CUOTA_SAR_MENSUAL };
