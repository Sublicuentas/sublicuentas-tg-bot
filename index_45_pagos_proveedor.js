"use strict";
// index_45_pagos_proveedor.js · R268 — Aviso diario (8:00 AM) de pagos a PROVEEDORES de Sublicuentas.
// Prime Video, extras VIP de Netflix, cuentas madre (Netflix, Paramount, Crunchyroll, HBO, Disney, Viki) y Spotify
// Familiar: 3 días antes, 1 día antes, el mismo día y lo vencido sin pagar. Misma regla que la web y la APK
// (lib_pagos_proveedor.js = copia de api/_pagos-proveedor.js de Sublichat HQ).
// · Telegram: al chat de Sublicuentas, con plataforma, correo de la cuenta, monto y con qué se paga (nunca claves).
// · Push: a los teléfonos de Sublicuentas, solo cantidades (sin correos).
const PP = require("./lib_pagos_proveedor");

async function leerDatos(db) {
  const todos = async (c) => { try { return (await db.collection(c).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })); } catch (_) { return []; } };
  const [inv, cfgs, lotes, tarjetas, hboViejas, vipExtras, spotifyFin, spotifyFam] = await Promise.all(["inventario", "fin_cuentas_costo", "fin_lotes", "fin_tarjetas", "fin_hbo_cuentas", "fin_vip_extras", "fin_spotify_cuentas", "spotify_familias"].map(todos));
  return { inv, cfgs, lotes, tarjetas, hboViejas, vipExtras, spotifyFin, spotifyFam };
}
async function pagosHoy(db, hoy) { return PP.pagosProximos(await leerDatos(db), hoy, { dias: 3 }); }
function mensaje(items, hoy) {
  if (!items.length) return `✅ Pagos a proveedores: nada vence en los próximos 3 días (${hoy.split("-").reverse().join("/")}).`;
  return `⏰ Pagos a proveedores (${hoy.split("-").reverse().join("/")})\n\n${PP.textoAviso(items)}\n\nAl pagar, regístrelo en Finanzas › Compras para que el aviso pase al próximo mes.`; // texto plano: los correos con _ no rompen el mensaje
}
// Tarea del scheduler durable (8:00 AM). Solo manda si hay algo que avisar.
async function tareaDiaria({ db, admin, hoy, enqueue, destinos, push }) {
  const items = await pagosHoy(db, hoy);
  if (!items.length) return { ok: true, items: 0 };
  const chats = await destinos("sublicuentas").catch(() => []);
  for (const ch of chats) await enqueue({ chatId: ch, text: mensaje(items, hoy), source: "pagos_proveedor_8am", reference: hoy });
  const venc = items.filter((i) => i.dias < 0).length, pronto = items.filter((i) => i.dias >= 0 && i.dias <= 1).length;
  try { await push.avisar(db, admin, { usuarios: ["sublicuentas"], titulo: "⏰ Pagos a proveedores", cuerpo: `${venc ? `${venc} vencido${venc === 1 ? "" : "s"} · ` : ""}${pronto ? `${pronto} hoy o mañana · ` : ""}${items.length} en 3 días. Toque para verlos.`, data: { tipo: "pagos_proveedor", ir: "inicio" } }); } catch (_) {}
  return { ok: true, items: items.length, chats: chats.length };
}
module.exports = { leerDatos, pagosHoy, mensaje, tareaDiaria };
