// lib_pagos_proveedor.js · R268 — COPIA de Sublichat HQ api/_pagos-proveedor.js (misma regla en web, APK y bot).
// Una sola regla para web, APK y bot (el bot usa una copia: lib_pagos_proveedor.js):
//  · Cuentas madre de Finanzas › Compras (Netflix, Prime Video, Paramount, Crunchyroll, HBO, Disney, Viki): próximo pago
//    según la última compra o la fecha anotada en «Cómo se paga» (finCuentas.filaCuenta, la misma de Finanzas).
//  · Extras VIP de Netflix (fin_vip_extras · proximoPagoProveedor).
//  · Spotify Familiar (fin_spotify_cuentas · proximaRenovacion).
// Avisa 3 días antes, 1 día antes y el mismo día; lo vencido sin pagar (hasta 15 días) sigue saliendo. Solo lectura.
"use strict";
const finCuentas = require("./lib_finanzas_cuentas");

const ymdOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const diasEntre = (hoy, f) => Math.round((Date.parse(`${f}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) / 86400000);
const normEmail = (v) => String(v || "").trim().toLowerCase();
const fmt = (n, mon) => (n == null || !isFinite(Number(n)) ? "" : `${mon === "HNL" || !mon ? "L" : `${mon} `}${Math.round(Number(n) * 100) / 100}`);

// datos = { inv, cfgs, lotes, tarjetas, hboViejas, vipExtras, spotifyFin, spotifyFam } (arrays con id) · hoy = YYYY-MM-DD
function pagosProximos(datos = {}, hoy, { dias = 3, atrasoMax = 15 } = {}) {
  const inv = datos.inv || [], cfgs0 = datos.cfgs || [], hboV = datos.hboViejas || [];
  const conCfg = new Set(cfgs0.map((x) => x.id));
  const cfgs = cfgs0.concat(hboV.filter((h) => !conCfg.has(h.id)).map((h) => ({ id: h.id, modalidad: h.modalidad === "tarjeta" ? "tarjeta" : "binance", moneda: h.modalidad === "tarjeta" ? "USD" : "USDT", frecuencia: h.periodicidad === "mensual" ? "mensual" : "puntual", proximoPago: h.proximoCobro || "", proximoPagoAt: h.actualizadoAt || "" })));
  const cuentas = inv.filter((c) => finCuentas.activa(c) && finCuentas.plataformaDe(c.plataforma));
  const ids = new Set(cuentas.map((c) => c.id));
  const porCuenta = new Map();
  (datos.lotes || []).filter((l) => l.estado !== "anulado" && ids.has(String(l.cuentaInventarioId || "")))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .forEach((l) => { const k = l.cuentaInventarioId; (porCuenta.get(k) || porCuenta.set(k, []).get(k)).push(l); });
  const cfgDe = new Map(cfgs.map((x) => [x.id, x])), tDe = new Map((datos.tarjetas || []).map((x) => [x.id, x]));
  const out = [];
  const meter = (it) => { if (!ymdOk(it.fecha)) return; const d = diasEntre(hoy, it.fecha); if (d > dias || d < -atrasoMax) return; out.push({ ...it, dias: d, cuando: d < 0 ? `vencido hace ${-d} día${d === -1 ? "" : "s"}` : d === 0 ? "hoy" : d === 1 ? "mañana" : `en ${d} días` }); };
  for (const c of cuentas) {
    const cfg = cfgDe.get(c.id) || null;
    if (cfg && cfg.frecuencia === "puntual") continue; // por activación: no hay pago fijo que avisar
    const f = finCuentas.filaCuenta(c, cfg, porCuenta.get(c.id) || [], cfg && cfg.tarjetaId ? tDe.get(cfg.tarjetaId) : null, hoy);
    const t = f.tarjeta ? `${f.tarjeta.banco || "tarjeta"} ****${f.tarjeta.ultimos4 || ""}` : "";
    meter({ tipo: "cuenta", id: `c:${c.id}`, plataforma: f.plataformaNombre, correo: f.correo, fecha: f.proximoPago, monto: f.costo ? fmt(f.costo.montoMoneda, f.costo.moneda) : "", pagaCon: t || (f.modalidad ? finCuentas.MODALIDADES[f.modalidad] || f.modalidad : "") });
  }
  for (const x of datos.vipExtras || []) {
    if (String(x.estadoSeguimiento || "activo") !== "activo") continue;
    meter({ tipo: "vip", id: `v:${x.id}`, plataforma: "Netflix VIP (extra)", correo: normEmail(x.correo), fecha: x.proximoPagoProveedor, monto: x.costoMensualUsdt != null ? fmt(x.costoMensualUsdt, "USDT") : x.costoMensualUsd != null ? fmt(x.costoMensualUsd, "USD") : "", pagaCon: x.proveedor || "" });
  }
  const famDe = new Map((datos.spotifyFam || []).map((f) => [f.id, f]));
  for (const x of datos.spotifyFin || []) {
    const fam = famDe.get(x.id) || {}; if (fam.estado === "inactiva") continue;
    meter({ tipo: "spotify", id: `s:${x.id}`, plataforma: "Spotify Familiar", correo: normEmail(fam.madreCorreo || x.correo), fecha: x.proximaRenovacion, monto: x.costoMensualHnl != null ? fmt(x.costoMensualHnl, "HNL") : "", pagaCon: "" });
  }
  return out.sort((a, b) => a.dias - b.dias || String(a.plataforma).localeCompare(String(b.plataforma)) || String(a.correo).localeCompare(String(b.correo)));
}

// Texto corto (Telegram / push). Push: sin correos.
function textoAviso(items = [], { conCorreo = true } = {}) {
  if (!items.length) return "";
  const grupo = (t, xs) => (xs.length ? `${t}\n${xs.map((i) => `• ${i.plataforma}${conCorreo && i.correo ? ` · ${i.correo}` : ""}${i.monto ? ` · ${i.monto}` : ""}${i.pagaCon ? ` · ${i.pagaCon}` : ""}`).join("\n")}` : "");
  return [grupo("⚠️ Vencidos sin pagar:", items.filter((i) => i.dias < 0)), grupo("🔴 Hoy:", items.filter((i) => i.dias === 0)), grupo("🟠 Mañana:", items.filter((i) => i.dias === 1)),
    grupo("🟡 En 2 días:", items.filter((i) => i.dias === 2)), grupo("🟢 En 3 días:", items.filter((i) => i.dias === 3))].filter(Boolean).join("\n\n");
}

module.exports = { pagosProximos, textoAviso, diasEntre };
