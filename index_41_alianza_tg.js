"use strict";
/* SUBLICUENTAS · Bot · R218 — ETAPA E Publinexthn (alianza 50/50) en Telegram.
   - Diana vincula su Telegram desde su portal (Mi negocio → Conectar Telegram): /start alz_<token>, de un uso, 10 min,
     solo chat privado; se guarda solo la huella del token. Sin vínculo activo, el bot no le muestra nada de la alianza.
   - Diana: cartera, nuevo pedido, mis pedidos (+ reportar problema), renovaciones (vencen y pendientes de cobro, confirmar),
     mi corte (resumen; el cierre se hace en el portal). Sublicuentas (super admin): /alianza → pedidos por atender
     (En proceso / Entregar + venta pendiente de pago Diana / Rechazar), pendientes de pago Diana, corte de Diana.
   - TODO pasa por lib_alianza_api.js = copia fiel de Sublichat HQ api/alianza.js: mismas reglas, mismas colecciones,
     mismo filtro por alianza. El bot no crea ventas paralelas ni guarda nada propio salvo el vínculo de Telegram.
   - Avisos: HQ/bot escriben alianza_avisos en la misma transacción; aquí se envían por telegram_outbox. Nunca claves.
   - Tarea diaria 8:00 a. m.: a Diana, vencimientos de 3 días y, el 15 y el último día, recordatorio de cierre del corte. */
const crypto = require("crypto");
const API = require("./lib_alianza_api");
const ALZ = require("./lib_alianza_sesion");
const M = require("./lib_alianza_motor");

const ALIANZA = "publinexthn";
const PLATS = ["Netflix", "Disney+", "Max", "Spotify", "Prime Video", "Crunchyroll", "YouTube Premium", "IPTV", "Paramount+", "Vix"];
const ESTADO = { SOLICITADO: "🆕 Solicitado", EN_PROCESO: "⏳ En proceso", ENTREGADO: "✅ Entregado", INCIDENCIA: "⚠️ Incidencia", RESUELTO: "✅ Resuelto", RECHAZADO: "❌ Rechazado" };
const ESPERA_MS = 15 * 60 * 1000;
const BOT_PERMITIDO = {
  alianza: ["listar_clientes", "crear_pedido", "listar_pedidos", "reportar_incidencia", "listar_cobros", "confirmar_cobros", "tablero", "ver_corte"],
  sublicuentas: ["listar_pedidos", "actualizar_pedido", "registrar_cobro", "listar_cobros", "confirmar_cobros", "ver_corte", "tablero"],
};
const fechaDMY = (ymd) => { if (!ymd) return "—"; const [y, m, d] = String(ymd).slice(0, 10).split("-"); return `${d}/${m}/${y}`; };
const corteTxt = (id) => { const m = /^(\d{4})-(\d{2})-([AB])$/.exec(id || ""); return m ? `${m[3] === "A" ? "1–15" : "16–fin"} ${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][+m[2] - 1]} ${m[1]}` : id; };
const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });

function crearAlianzaTg({ db, bot, enqueue, getDestinoChatIds, env = process.env, reloj = () => new Date(), imap = null }) {
  // R271 · Códigos para Diana: los mismos comandos del bot (código, Hogar de Netflix, Prime, enlace de clave, bandeja),
  // pero SOLO de las cuentas que están en sus fichas o en sus cuentas completas.
  //  · Cuentas suyas: código, Hogar, Prime, enlace de cambio de clave y bandeja.
  //  · Cuentas del Inventario de Sublicuentas que usan sus clientes: solo código, Hogar y Prime (nunca cambio de clave ni bandeja).
  //  · R287: cualquier otro correo también (acceso general): código, Hogar y Prime. Cada consulta queda en la bitácora de la alianza (correo enmascarado).
  const IMAP = () => imap || require("./index_07_imap");
  const COD = { code: ["cmdCode", "🔑 Código de inicio"], hogar: ["cmdHogar", "🏠 Hogar Netflix"], prime: ["cmdPrime", "📦 Prime"], link: ["cmdLink", "🔐 Enlace de clave"], inbox: ["cmdInbox", "📨 Bandeja"] };
  const SOLO_SUYAS = new Set(["link", "inbox"]);
  const enmascararC = (c) => { const [u, d] = String(c || "").split("@"); return d ? `${u.slice(0, 2)}•••@${d}` : "•••"; };
  async function cuentaDiana(aid, correo) {
    const c = String(correo || "").trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return null;
    const [cs, ctas] = await Promise.all([db.collection("alianza_clientes").where("allianceId", "==", aid).get(), db.collection("alianza_cuentas").where("allianceId", "==", aid).get().catch(() => ({ docs: [] }))]);
    let propia = ctas.docs.some((d) => { const x = d.data() || {}; return x.estado === "activa" && String(x.correo || "").toLowerCase() === c; }), nuestra = false, plataforma = "";
    cs.docs.forEach((d) => { const x = d.data() || {}; if (x.allianceId !== aid || x.estado === "inactivo") return;
      (x.servicios || []).forEach((sv) => { if (String(sv.correo || "").trim().toLowerCase() !== c) return; plataforma = plataforma || sv.plataformaNombre || sv.plataforma || ""; if (sv.inventarioId || sv.origenEntrega === "sublicuentas") nuestra = true; else propia = true; }); });
    // R287 · acceso general: cualquier correo puede pedir código, Hogar y Prime (aunque la cuenta se la acaben de dar y aún no esté en su ficha).
    // El enlace de cambio de clave y la bandeja siguen solo para cuentas suyas.
    return { correo: c, propia, plataforma, general: !propia && !nuestra, tipos: Object.keys(COD).filter((t) => propia || !SOLO_SUYAS.has(t)) };
  }
  async function pedirCodigo(chatId, actor, correo, tipo) {
    const cta = await cuentaDiana(actor.allianceId, correo);
    if (!cta) return enviar(chatId, "⛔ Ese correo está mal escrito. Escríbalo completo (ej. cuenta@gmail.com).", kb([[{ text: "🔑 Otro correo", callback_data: "alz:cod" }, { text: "⬅️ Menú", callback_data: "alz:m" }]]));
    if (!cta.tipos.includes(tipo)) return enviar(chatId, "⛔ En esa cuenta solo puede pedir código de inicio, Hogar y Prime (el enlace de clave y la bandeja son solo para sus cuentas).");
    try { await db.collection("alianza_auditoria").add({ allianceId: actor.allianceId, actorTipo: "alianza", actorUsuario: actor.usuario, accion: "codigo_tg", objetivo: enmascararC(cta.correo), tipo, at: reloj().toISOString() }); } catch (_) {}
    await IMAP()[COD[tipo][0]](chatId, cta.correo);
    return enviar(chatId, "¿Algo más con esta cuenta?", kb([...opcionesCodigo(cta), [{ text: "🔑 Otro correo", callback_data: "alz:cod" }, { text: "⬅️ Menú", callback_data: "alz:m" }]]));
  }
  const opcionesCodigo = (cta) => { const bs = cta.tipos.map((t) => ({ text: COD[t][1], callback_data: `alz:cod:${t}` })); return Array.from({ length: Math.ceil(bs.length / 2) }, (_, i) => bs.slice(i * 2, i * 2 + 2)); };

  const estados = new Map(); // chatId → { paso, ..., at }
  const portal = () => String(env.SUBLICHAT_WEB_URL || "https://sublichat.capuchino.lat").split(",")[0].trim().replace(/\/+$/, "") + "/alianza";
  const enviar = (chatId, texto, extra = {}) => bot.sendMessage(chatId, texto, { disable_web_page_preview: true, ...extra }).catch((e) => console.error("alianza_tg_send", e?.message || e));

  async function llamar(actor, body) {
    if (!(BOT_PERMITIDO[actor.tipo] || []).includes(body.accion)) return { status: 403, ok: false, error: "No disponible en el bot." };
    let status = 200, out = {};
    const res = { setHeader() {}, status(s) { status = s; return this; }, json(x) { out = x; return this; }, end() { return this; } };
    await API.handleAlianza(db, actor, actor.tipo === "sublicuentas" ? { allianceId: ALIANZA, ...body } : body, res, { ahora: reloj().toISOString() });
    return { status, ...out };
  }

  const cacheVinculo = new Map(); // userId → { v, at } · 60 s: evita una lectura por cada mensaje de cualquier usuario
  async function actorAlianza(userId) {
    const k = String(userId || ""); const c = cacheVinculo.get(k);
    if (c && Date.now() - c.at < 60000 && !c.v) return null;
    const s = await db.collection("alianza_telegram").doc(k).get().catch(() => null);
    cacheVinculo.set(k, { v: !!(s && s.exists && (s.data() || {}).activo), at: Date.now() });
    const v = s && s.exists ? s.data() || {} : null;
    if (!v || !v.activo || !ALZ.MARCAS[v.allianceId]) return null;
    try { const az = await db.collection("alianzas").doc(v.allianceId).get(); if (az.exists && (az.data() || {}).pausada) return null; } catch (_) {} // R222 · alianza en pausa
    try { // retirado en Permisos → sin acceso también aquí
      const cfg = await db.collection("config").doc("sublichat_permisos").get();
      const r = cfg.exists ? ((cfg.data() || {}).retirados || {})[v.usuario] : null;
      if (r && !r.reactivadoAt) return null;
    } catch (_) {}
    return { tipo: "alianza", allianceId: v.allianceId, usuario: v.usuario, sid: null };
  }
  const actorSub = () => ({ tipo: "sublicuentas", usuario: "sublicuentas", allianceId: null });

  // ---------------------------------------------------------------- vínculo
  async function tryVincular(msg) {
    const m = /^\/start\s+alz_([A-Za-z0-9_-]{16,64})\s*$/.exec(String(msg?.text || "").trim());
    if (!m) return false;
    const chatId = msg.chat?.id, userId = String(msg.from?.id || "");
    if (msg.chat?.type !== "private" || !userId) { await enviar(chatId, "⚠️ La vinculación solo funciona en un chat privado con el bot."); return true; }
    const ref = db.collection("alianza_tg_tokens").doc(crypto.createHash("sha256").update(m[1]).digest("hex"));
    const ahora = reloj().toISOString();
    let error = "";
    try {
      error = await db.runTransaction(async (tx) => {
        const t = await tx.get(ref); const d = t.exists ? t.data() || {} : null;
        if (!d) return "Ese enlace no es válido. Genere uno nuevo desde su portal.";
        if (d.usadoAt) return "Ese enlace ya se usó. Genere uno nuevo desde su portal.";
        if (Date.parse(d.venceAt) < Date.parse(ahora)) return "Ese enlace venció. Genere uno nuevo desde su portal.";
        const vRef = db.collection("alianza_telegram").doc(userId); const prev = await tx.get(vRef);
        if (prev.exists && prev.data().activo && (prev.data().allianceId !== d.allianceId || prev.data().usuario !== d.usuario)) return "Este Telegram ya está vinculado a otro usuario. Pida ayuda a Sublicuentas.";
        tx.set(ref, { usadoAt: ahora, usadoPor: userId }, { merge: true });
        tx.set(vRef, { allianceId: d.allianceId, usuario: d.usuario, chatId: String(chatId), nombreTelegram: String(msg.from?.first_name || "").slice(0, 40), activo: true, desde: ahora });
        tx.set(db.collection("alianza_auditoria").doc(), { allianceId: d.allianceId, actorTipo: "alianza", actorUsuario: d.usuario, accion: "vincular_telegram", objetivo: `alianza_telegram/${userId}`, at: ahora });
        return "";
      });
    } catch (e) { console.error("alianza_tg_vincular", e?.message || e); error = "No se pudo vincular. Intente de nuevo."; }
    if (error) { await enviar(chatId, `⚠️ ${error}`); return true; }
    cacheVinculo.delete(userId);
    await enviar(chatId, "✅ Telegram conectado a Publinexthn.\nAquí recibirá avisos de pedidos, vencimientos y cortes.");
    await menuAlianza(chatId);
    return true;
  }

  // ---------------------------------------------------------------- menús
  function menuAlianza(chatId, texto = "Publinexthn · ¿qué necesita?") {
    return enviar(chatId, texto, kb([
      [{ text: "📋 Cartera", callback_data: "alz:car" }, { text: "🛒 Nuevo pedido", callback_data: "alz:np" }],
      [{ text: "📦 Mis pedidos", callback_data: "alz:ped" }, { text: "🔁 Renovaciones", callback_data: "alz:ren" }],
      [{ text: "🧾 Mi corte", callback_data: "alz:cor" }, { text: "🔑 Códigos", callback_data: "alz:cod" }],
      [{ text: "🌐 Abrir portal", url: portal() }],
    ]));
  }
  function menuSub(chatId) {
    return enviar(chatId, "🤝 Alianza Publinexthn", kb([
      [{ text: "📥 Pedidos por atender", callback_data: "alz:s:ped" }],
      [{ text: "💳 Pendiente de pago Diana", callback_data: "alz:s:pen" }, { text: "🧾 Corte de Diana", callback_data: "alz:s:cor" }],
    ]));
  }

  async function cartera(chatId, actor, q = "") {
    const r = await llamar(actor, { accion: "listar_clientes" });
    const qq = q.trim().toLowerCase();
    const xs = (r.clientes || []).filter((c) => !qq || `${c.codigo} ${c.nombre}`.toLowerCase().includes(qq));
    const lineas = xs.slice(0, 25).map((c) => `${c.codigo} · ${c.nombre}${c.estado === "activo" ? "" : " (inactivo)"}`);
    estados.set(String(chatId), { paso: "buscar", at: Date.now() });
    await enviar(chatId, `📋 ${qq ? `Resultados para «${q.trim()}»` : "Su cartera"}: ${xs.length} cliente(s)\n\n${lineas.join("\n") || "Sin resultados."}${xs.length > 25 ? `\n… y ${xs.length - 25} más (vea todo en el portal)` : ""}\n\nEscriba un código o nombre para buscar.`, kb([[{ text: "⬅️ Menú", callback_data: "alz:m" }]]));
  }

  async function pedidos(chatId, actor) {
    const r = await llamar(actor, { accion: "listar_pedidos" });
    const xs = (r.pedidos || []).slice(0, 10);
    const botones = xs.filter((p) => ["ENTREGADO", "RESUELTO"].includes(p.estado)).slice(0, 5).map((p) => [{ text: `⚠️ Problema con ${p.codigo}`, callback_data: `alz:inc:${p.id}` }]);
    await enviar(chatId, `📦 Sus pedidos\n\n${xs.map((p) => `${p.codigo} · ${ESTADO[p.estado] || p.estado}\n   ${p.clienteCodigo} ${p.clienteNombre} · ${p.plataforma}${p.cuentaRef ? `\n   Cuenta: ${p.cuentaRef}` : ""}`).join("\n") || "Aún no tiene pedidos."}`, kb([...botones, [{ text: "🛒 Nuevo pedido", callback_data: "alz:np" }, { text: "⬅️ Menú", callback_data: "alz:m" }]]));
  }

  async function renovaciones(chatId, actor) {
    const [t, p] = await Promise.all([llamar(actor, { accion: "tablero" }), llamar(actor, { accion: "listar_cobros", pendientes: true })]);
    const vence = (t.vencenPronto || []).slice(0, 10).map((v) => `• ${fechaDMY(v.vence)} · ${v.codigo} ${v.nombre} · ${v.plataforma}`);
    const riesgo = (t.enRiesgo || []).slice(0, 5).map((v) => `• venció ${fechaDMY(v.vence)} · ${v.codigo} ${v.nombre} · ${v.plataforma}`);
    const pend = (p.cobros || []).slice(0, 8);
    await enviar(chatId, `🔁 Renovaciones\n\nVencen en 7 días:\n${vence.join("\n") || "Nada vence esta semana."}${riesgo.length ? `\n\nVencidos sin renovar:\n${riesgo.join("\n")}` : ""}\n\nPendientes de cobro: ${pend.length}${pend.length ? "\nToque el que ya le pagaron (fecha de hoy):" : ""}`,
      kb([...pend.map((x) => [{ text: `✅ ${x.clienteCodigo} · ${x.plataforma} · ${x.precio}${x.origen === "sublicuentas" ? " (Sublicuentas)" : ""}`.slice(0, 60), callback_data: `alz:cob:${x.id}` }]), [{ text: "⬅️ Menú", callback_data: "alz:m" }]]));
  }

  async function corte(chatId, actor, paraSub = false) {
    const c = await llamar(actor, { accion: "ver_corte" });
    const r = c.resumen || {};
    const txt = c.estado === "ABIERTO"
      ? `🧾 Corte ${corteTxt(c.periodoId || M.periodoCorte(M.hoyHN(reloj())).id)}\nCobrado: ${r.ingresos} (${r.incluidos} cobros)\nCosto de cuentas: ${r.costos}\nGanancia: ${r.utilidad}\n${paraSub ? "50 % Diana" : "Mi 50 %"}: ${r.parteDiana}\n50 % Sublicuentas: ${r.parteSublicuentas}\n${paraSub ? "Diana paga" : "A pagar a Sublicuentas"}: ${r.aPagar}${r.porVerificarCosto ? `\n⚠️ ${r.porVerificarCosto} cobro(s) sin costo` : ""}${c.sePuedeCerrar && !paraSub ? "\n\nHoy ya puede cerrarlo en su portal." : ""}`
      : `🧾 Corte ${c.estado}`;
    await enviar(chatId, txt, kb(paraSub ? [[{ text: "⬅️ Alianza", callback_data: "alz:s:m" }]] : [[{ text: "🌐 Cerrar en el portal", url: portal() }], [{ text: "⬅️ Menú", callback_data: "alz:m" }]]));
  }

  // Nuevo pedido (Diana): cliente → servicio → tipo → nota opcional → enviar
  async function pasoPedido(chatId, actor, st) {
    if (st.paso === "np_cli") return enviar(chatId, "🛒 Nuevo pedido\nEscriba el código del cliente (ej. PUB-0001) o parte del nombre.\n\n¿Quiere una cuenta completa para usted (para vender perfiles)? Toque el botón.", kb([[{ text: "🗂️ Cuenta completa para mí", callback_data: "alz:np:yo" }], [{ text: "Cancelar", callback_data: "alz:m" }]]));
    if (st.paso === "np_plat") return enviar(chatId, `Cliente: ${st.cli.codigo} ${st.cli.nombre}\n¿Qué servicio necesita?`, kb([...Array.from({ length: Math.ceil(PLATS.length / 2) }, (_, i) => PLATS.slice(i * 2, i * 2 + 2).map((p) => ({ text: p, callback_data: `alz:np:p:${PLATS.indexOf(p)}` }))), [{ text: "Otro (escribirlo)", callback_data: "alz:np:p:x" }], [{ text: "Cancelar", callback_data: "alz:m" }]]));
    if (st.paso === "np_tipo") return enviar(chatId, `${st.cli.codigo} · ${st.plat}\n¿Es perfil nuevo, renovación o cuenta completa?`, kb([[{ text: "Nueva", callback_data: "alz:np:t:n" }, { text: "Renovación", callback_data: "alz:np:t:r" }], [{ text: "🗂️ Cuenta completa", callback_data: "alz:np:t:c" }], [{ text: "Cancelar", callback_data: "alz:m" }]]));
    if (st.paso === "np_nota") return enviar(chatId, `Pedido: ${st.cli.codigo} ${st.cli.nombre}\n${st.plat} · ${st.tipo === "completa" ? "cuenta completa" : st.tipo === "renovacion" ? "renovación" : "nueva"}${st.nota ? `\nNota: ${st.nota}` : ""}\n\nEscriba una nota si quiere (ej. 1 pantalla) o toque Enviar.`, kb([[{ text: "📨 Enviar pedido", callback_data: "alz:np:ok" }], [{ text: "Cancelar", callback_data: "alz:m" }]]));
  }

  // ---------------------------------------------------------------- mensajes de texto
  async function tryMensaje(msg, { esSuper = async () => false } = {}) {
    const chatId = msg.chat?.id, userId = msg.from?.id;
    if (!chatId || msg.chat?.type !== "private") return false;
    const texto = String(msg.text || "").trim();
    const st = estados.get(String(chatId));
    const vivo = st && Date.now() - st.at < ESPERA_MS;
    const actor = await actorAlianza(userId);
    if (actor) { // Diana: todo lo que escriba lo atiende la alianza (no tiene otros menús en el bot)
      const mc = /^\/(code|hogar|prime|link|inbox)\s+(\S+)/i.exec(texto); // R271 · los mismos comandos de siempre, solo con sus cuentas
      if (mc) { estados.set(String(chatId), { paso: "cod_ok", correo: mc[2].toLowerCase(), at: Date.now() }); await pedirCodigo(chatId, actor, mc[2], mc[1].toLowerCase()); return true; }
      if (vivo && st.paso === "cod") {
        const cta = await cuentaDiana(actor.allianceId, texto);
        if (!cta) { await enviar(chatId, "⛔ Ese correo está mal escrito. Escríbalo completo (ej. cuenta@gmail.com):", kb([[{ text: "⬅️ Menú", callback_data: "alz:m" }]])); return true; }
        Object.assign(st, { paso: "cod_ok", correo: cta.correo, at: Date.now() });
        await enviar(chatId, `🔑 ${cta.correo}${cta.plataforma ? ` · ${cta.plataforma}` : ""}${cta.propia ? "" : "\n(solo código, Hogar y Prime)"}\n¿Qué necesita?`, kb([...opcionesCodigo(cta), [{ text: "⬅️ Menú", callback_data: "alz:m" }]])); return true;
      }
      if (/^\/(start|menu|alianza|cancelar)\b/i.test(texto) || !vivo) { estados.delete(String(chatId)); await menuAlianza(chatId); return true; }
      if (st.paso === "buscar") { await cartera(chatId, actor, texto); return true; }
      if (st.paso === "np_cli") {
        const cl = ((await llamar(actor, { accion: "listar_clientes" })).clientes || []).filter((c) => c.estado === "activo");
        const q = texto.toLowerCase();
        const xs = cl.filter((c) => c.codigo.toLowerCase() === q || `${c.codigo} ${c.nombre}`.toLowerCase().includes(q));
        if (xs.length === 1) { Object.assign(st, { paso: "np_plat", cli: xs[0], at: Date.now() }); await pasoPedido(chatId, actor, st); return true; }
        if (xs.length > 1) { await enviar(chatId, `Hay ${xs.length} coincidencias, elija:`, kb([...xs.slice(0, 8).map((c) => [{ text: `${c.codigo} · ${c.nombre}`.slice(0, 60), callback_data: `alz:np:c:${c.id}` }]), [{ text: "Cancelar", callback_data: "alz:m" }]])); return true; }
        await enviar(chatId, "No encontré ese cliente. Escriba el código (PUB-0001) o agréguelo primero en el portal."); return true;
      }
      if (st.paso === "np_plat_txt") { Object.assign(st, { paso: st.completa ? "np_nota" : "np_tipo", plat: texto.slice(0, 60), at: Date.now(), ...(st.completa ? { tipo: "completa" } : {}) }); await pasoPedido(chatId, actor, st); return true; }
      if (st.paso === "np_nota") { st.nota = texto.slice(0, 300); st.at = Date.now(); await pasoPedido(chatId, actor, st); return true; }
      if (st.paso === "inc") {
        const r = await llamar(actor, { accion: "reportar_incidencia", id: st.id, detalle: texto });
        estados.delete(String(chatId));
        await enviar(chatId, r.ok ? "✅ Problema reportado. Sublicuentas ya fue avisada." : `⚠️ ${r.error}`); await menuAlianza(chatId); return true;
      }
      return true;
    }
    if (!(await esSuper())) return false;
    if (/^\/alianza\b/i.test(texto)) { estados.delete(String(chatId)); await menuSub(chatId); return true; }
    if (!vivo || !String(st.paso).startsWith("s_")) return false;
    const sub = actorSub();
    if (st.paso === "s_ref") {
      if (/contrase|clave|password|\bpin\b/i.test(texto)) { await enviar(chatId, "⛔ No escriba claves aquí. Solo la referencia (ej. Netflix #12 · perfil 3)."); return true; }
      Object.assign(st, { paso: "s_precio", ref: texto.slice(0, 120), at: Date.now() });
      await enviar(chatId, "¿Registrar también la venta (pendiente de pago Diana)? Escriba el precio al cliente (ej. 150) o toque No.", kb([[{ text: "No, solo entregar", callback_data: "alz:s:sinventa" }]]));
      return true;
    }
    if (st.paso === "s_precio") {
      const pre = texto.replace(/[L,\s]/gi, "");
      if (!/^\d+(\.\d{1,2})?$/.test(pre)) { await enviar(chatId, "Escriba solo el número, por ejemplo 150 o 150.50."); return true; }
      await entregar(chatId, sub, st, pre); return true;
    }
    if (st.paso === "s_motivo") {
      const r = await llamar(sub, { accion: "actualizar_pedido", id: st.id, estado: st.estado, respuesta: texto.slice(0, 300) });
      estados.delete(String(chatId)); await enviar(chatId, r.ok ? `✅ Pedido ${st.estado === "RECHAZADO" ? "rechazado" : "resuelto"}. Diana fue avisada.` : `⚠️ ${r.error}`); return true;
    }
    return false;
  }

  async function entregar(chatId, sub, st, precio) {
    const r = await llamar(sub, { accion: "actualizar_pedido", id: st.id, estado: "ENTREGADO", cuentaRef: st.ref });
    estados.delete(String(chatId));
    if (!r.ok) { await enviar(chatId, `⚠️ ${r.error}`); return; }
    let extra = "";
    if (precio) {
      const v = await llamar(sub, { accion: "registrar_cobro", clienteId: st.pedido.clienteId, pedidoId: st.id, plataforma: st.pedido.plataforma, tipo: st.pedido.tipo, precio, cuentaRef: st.ref, operationId: `tgp-${st.id}` });
      extra = v.ok ? `\n🧾 Venta registrada: pendiente de pago Diana (L${Number(precio).toFixed(2)}).` : `\n⚠️ La venta no se registró: ${v.error}`;
    }
    await enviar(chatId, `✅ ${st.pedido.codigo} entregado. Diana fue avisada.${extra}`);
  }

  // ---------------------------------------------------------------- botones
  async function tryCallback(q, { esSuper = async () => false } = {}) {
    const data = String(q?.data || "");
    if (!data.startsWith("alz:")) return false;
    try { await bot.answerCallbackQuery(q.id).catch(() => {}); } catch (_) {}
    const chatId = q.message?.chat?.id, userId = q.from?.id;
    if (!chatId) return true;
    if (data.startsWith("alz:s:")) { // Sublicuentas
      if (!(await esSuper())) { await enviar(chatId, "⛔ Solo Sublicuentas."); return true; }
      const sub = actorSub(), [, , cmd, id, est] = data.split(":");
      if (cmd === "m") return menuSub(chatId), true;
      if (cmd === "cor") return corte(chatId, sub, true), true;
      if (cmd === "ped") {
        const r = await llamar(sub, { accion: "listar_pedidos" });
        const xs = (r.pedidos || []).filter((p) => ["SOLICITADO", "EN_PROCESO", "INCIDENCIA"].includes(p.estado)).slice(0, 8);
        if (!xs.length) { await enviar(chatId, "📥 No hay pedidos por atender.", kb([[{ text: "⬅️ Alianza", callback_data: "alz:s:m" }]])); return true; }
        for (const p of xs) {
          const bt = p.estado === "INCIDENCIA" ? [{ text: "⏳ Atender", callback_data: `alz:s:est:${p.id}:EN_PROCESO` }, { text: "✅ Resuelto", callback_data: `alz:s:est:${p.id}:RESUELTO` }]
            : [...(p.estado === "SOLICITADO" ? [{ text: "⏳ En proceso", callback_data: `alz:s:est:${p.id}:EN_PROCESO` }] : []), { text: "✅ Entregar", callback_data: `alz:s:ent:${p.id}` }, { text: "❌ Rechazar", callback_data: `alz:s:est:${p.id}:RECHAZADO` }];
          await enviar(chatId, `${p.codigo} · ${ESTADO[p.estado]}\n${p.clienteCodigo} ${p.clienteNombre}\n${p.plataforma} · ${p.tipo === "renovacion" ? "renovación" : "nueva"}${p.nota ? `\nNota: ${p.nota}` : ""}${p.incidencia ? `\nProblema: ${p.incidencia}` : ""}`, kb([bt]));
        }
        return true;
      }
      if (cmd === "ent" || cmd === "est") {
        const r = await llamar(sub, { accion: "listar_pedidos" }); const p = (r.pedidos || []).find((x) => x.id === id);
        if (!p) { await enviar(chatId, "Ese pedido ya no existe."); return true; }
        if (cmd === "ent" && p.cuentaCompleta) { await enviar(chatId, `🗂️ ${p.codigo} es una cuenta completa: entréguela en Sublichat HQ → Alianzas → Pedidos → Entregar (ahí pone correo, perfiles, precio al mes y fecha de pago para que entre al corte).`); return true; } // R272
        if (cmd === "ent") { estados.set(String(chatId), { paso: "s_ref", id, pedido: p, at: Date.now() }); await enviar(chatId, `✅ Entregar ${p.codigo}\nEscriba la referencia de la cuenta (sin claves), ej. Netflix #12 · perfil 3.`); return true; }
        if (est === "RECHAZADO" || est === "RESUELTO") { estados.set(String(chatId), { paso: "s_motivo", id, estado: est, at: Date.now() }); await enviar(chatId, est === "RECHAZADO" ? "Escriba el motivo del rechazo:" : "¿Qué se hizo para resolverlo?"); return true; }
        const u = await llamar(sub, { accion: "actualizar_pedido", id, estado: est });
        await enviar(chatId, u.ok ? `✅ ${p.codigo} ${ESTADO[est]}. Diana fue avisada.` : `⚠️ ${u.error}`); return true;
      }
      if (cmd === "sinventa") { const st = estados.get(String(chatId)); if (st && st.paso === "s_precio") await entregar(chatId, sub, st, null); return true; }
      if (cmd === "pen") {
        const r = await llamar(sub, { accion: "listar_cobros", pendientes: true }); const xs = (r.cobros || []).slice(0, 10);
        await enviar(chatId, `💳 Pendiente de pago Diana: ${xs.length}${xs.length ? "\nToque el que Diana ya pagó (fecha de hoy):" : ""}`, kb([...xs.map((x) => [{ text: `💵 ${x.clienteCodigo} · ${x.plataforma} · ${x.precio}`.slice(0, 60), callback_data: `alz:s:pag:${x.id}` }]), [{ text: "⬅️ Alianza", callback_data: "alz:s:m" }]]));
        return true;
      }
      if (cmd === "pag") { const r = await llamar(sub, { accion: "confirmar_cobros", ids: [id], fechaCobro: M.hoyHN(reloj()) }); await enviar(chatId, r.ok && r.confirmados ? "✅ Marcado como pagado. Entra al corte de Diana." : "Ya estaba marcado o no existe."); return true; }
      return true;
    }
    const actor = await actorAlianza(userId);
    if (!actor) { await enviar(chatId, "⛔ Este Telegram no está vinculado a la alianza. Conéctelo desde su portal (Mi negocio)."); return true; }
    const [, cmd, a, b] = data.split(":");
    if (cmd === "m") { estados.delete(String(chatId)); await menuAlianza(chatId); return true; }
    if (cmd === "car") { await cartera(chatId, actor); return true; }
    if (cmd === "cod") { // R271
      if (!a) { estados.set(String(chatId), { paso: "cod", at: Date.now() }); await enviar(chatId, "🔑 Códigos\nEscriba el correo de la cuenta (el de la ficha de su cliente):", kb([[{ text: "⬅️ Menú", callback_data: "alz:m" }]])); return true; }
      const st = estados.get(String(chatId));
      if (!st || !st.correo || !COD[a]) { estados.set(String(chatId), { paso: "cod", at: Date.now() }); await enviar(chatId, "Escriba otra vez el correo de la cuenta:"); return true; }
      st.at = Date.now(); await pedirCodigo(chatId, actor, st.correo, a); return true;
    }
    if (cmd === "ped") { await pedidos(chatId, actor); return true; }
    if (cmd === "ren") { await renovaciones(chatId, actor); return true; }
    if (cmd === "cor") { await corte(chatId, actor); return true; }
    if (cmd === "inc") { estados.set(String(chatId), { paso: "inc", id: a, at: Date.now() }); await enviar(chatId, "⚠️ Escriba qué pasó con la entrega:"); return true; }
    if (cmd === "cob") { const r = await llamar(actor, { accion: "confirmar_cobros", ids: [a], fechaCobro: M.hoyHN(reloj()) }); await enviar(chatId, r.ok && r.confirmados ? "✅ Cobro confirmado con fecha de hoy. Ya cuenta en su corte." : "Ese cobro ya estaba confirmado."); await renovaciones(chatId, actor); return true; }
    if (cmd === "np") {
      let st = estados.get(String(chatId));
      if (!a) { st = { paso: "np_cli", op: `tg-${crypto.randomBytes(8).toString("hex")}`, at: Date.now() }; estados.set(String(chatId), st); await pasoPedido(chatId, actor, st); return true; }
      if (!st || !String(st.paso).startsWith("np_")) { await menuAlianza(chatId, "Ese pedido venció. Empiece de nuevo."); return true; }
      st.at = Date.now();
      if (a === "yo") { Object.assign(st, { paso: "np_plat", cli: { id: "", codigo: "🗂️", nombre: "Para mí (cuenta completa)" }, completa: true }); await pasoPedido(chatId, actor, st); return true; } // R272
      if (a === "c") { const cl = ((await llamar(actor, { accion: "listar_clientes" })).clientes || []).find((c) => c.id === b); if (!cl) return true; Object.assign(st, { paso: "np_plat", cli: cl }); await pasoPedido(chatId, actor, st); return true; }
      if (a === "p") { if (b === "x") { st.paso = "np_plat_txt"; await enviar(chatId, "Escriba el servicio:"); return true; } Object.assign(st, { paso: st.completa ? "np_nota" : "np_tipo", plat: PLATS[Number(b)] || "Otro", ...(st.completa ? { tipo: "completa" } : {}) }); await pasoPedido(chatId, actor, st); return true; }
      if (a === "t") { Object.assign(st, { paso: "np_nota", tipo: b === "r" ? "renovacion" : b === "c" ? "completa" : "nueva", completa: b === "c" }); await pasoPedido(chatId, actor, st); return true; }
      if (a === "ok" && st.cli && st.plat) {
        const cc = st.completa || st.tipo === "completa";
        const r = await llamar(actor, { accion: "crear_pedido", clienteId: st.cli.id, plataforma: cc ? `${st.plat} (cuenta completa)` : st.plat, tipo: cc ? "nueva" : st.tipo, cuentaCompleta: cc, nota: st.nota || "", operationId: st.op });
        estados.delete(String(chatId));
        await enviar(chatId, r.ok ? `✅ Pedido ${r.codigo} enviado a Sublicuentas. Le avisaremos cuando esté listo.` : `⚠️ ${r.error}`);
        await menuAlianza(chatId); return true;
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- avisos (alianza_avisos → telegram_outbox)
  async function procesarAvisos(limite = 20) {
    const snap = await db.collection("alianza_avisos").where("estado", "==", "pendiente").limit(limite).get();
    let enviados = 0;
    for (const d of snap.docs) {
      const a = d.data() || {};
      let chats = [];
      try {
        if (a.para === "sublicuentas") chats = await getDestinoChatIds("sublicuentas");
        else chats = (await db.collection("alianza_telegram").where("allianceId", "==", a.allianceId).get()).docs.map((x) => x.data() || {}).filter((x) => x.activo && x.chatId).map((x) => x.chatId);
      } catch (e) { console.error("alianza_aviso_destino", e?.message || e); }
      const tomado = await db.runTransaction(async (tx) => { const s = await tx.get(d.ref); if (!s.exists || s.data().estado !== "pendiente") return false; tx.set(d.ref, { estado: chats.length ? "enviado" : "sin_destino", procesadoAt: reloj().toISOString(), destinos: chats.length }, { merge: true }); return true; });
      if (!tomado) continue;
      for (const chatId of chats) {
        const replyMarkup = a.para === "sublicuentas" && ["pedido_nuevo", "incidencia"].includes(a.tipo) ? { inline_keyboard: [[{ text: "📥 Ver pedidos por atender", callback_data: "alz:s:ped" }]] } : a.para === "alianza" ? { inline_keyboard: [[{ text: "📦 Mis pedidos", callback_data: "alz:ped" }, { text: "⬅️ Menú", callback_data: "alz:m" }]] } : null;
        await enqueue({ chatId, text: a.texto, replyMarkup, source: "alianza", reference: `alianza_avisos/${d.id}` }).catch((e) => console.error("alianza_aviso_enqueue", e?.message || e));
        enviados++;
      }
    }
    return { revisados: snap.size, enviados };
  }

  let unsub = null;
  function iniciarAvisos() {
    if (unsub) return;
    try { unsub = db.collection("alianza_avisos").where("estado", "==", "pendiente").onSnapshot(() => { procesarAvisos().catch((e) => console.error("alianza_avisos", e?.message || e)); }, (e) => console.error("alianza_avisos_snapshot", e?.message || e)); } catch (e) { console.error("alianza_avisos_init", e?.message || e); }
  }

  // ---------------------------------------------------------------- tarea diaria 8:00 a. m.
  async function tareaDiaria() {
    // R228 · antes del inicio de la alianza (Publinexthn: 01/12/2026) no hay corte que cerrar ni aviso de cierre.
    const inicio = ALZ.inicioAlianza(ALIANZA);
    const hoy = M.hoyHN(reloj()), per = M.periodoCorte(hoy), diaCierre = hoy === per.fin && per.fin >= inicio;
    const vinculos = (await db.collection("alianza_telegram").where("allianceId", "==", ALIANZA).get()).docs.map((x) => x.data() || {}).filter((x) => x.activo && x.chatId);
    const diana = { tipo: "alianza", allianceId: ALIANZA, usuario: (vinculos[0] || {}).usuario || "", sid: null };
    const t = await llamar(diana, { accion: "tablero" });
    const tres = new Date(hoy + "T12:00:00Z"); tres.setUTCDate(tres.getUTCDate() + 3); const lim = tres.toISOString().slice(0, 10);
    const vencen = (t.vencenPronto || []).filter((v) => v.vence <= lim);
    let enviados = 0;
    let txt = vencen.length ? `🔔 Vencen en 3 días:\n${vencen.map((v) => `• ${fechaDMY(v.vence)} · ${v.codigo} ${v.nombre} · ${v.plataforma}`).join("\n")}` : "";
    if (diaCierre) { const c = await llamar(diana, { accion: "ver_corte" }); if (c.estado === "ABIERTO") txt = `🧾 Hoy cierra su corte ${corteTxt(per.id)}.\nA pagar a Sublicuentas: ${(c.resumen || {}).aPagar}${(c.resumen || {}).porVerificarCosto ? `\n⚠️ ${c.resumen.porVerificarCosto} cobro(s) sin costo: avise a Sublicuentas.` : ""}\nCiérrelo en su portal.${txt ? "\n\n" + txt : ""}`; }
    if (txt) for (const v of vinculos) { await enqueue({ chatId: v.chatId, text: txt, replyMarkup: { inline_keyboard: [[{ text: "🌐 Abrir portal", url: portal() }], [{ text: "🔁 Renovaciones", callback_data: "alz:ren" }]] }, source: "alianza", reference: `alianza_diaria/${hoy}` }); enviados++; }
    if (diaCierre) { const c = await llamar(actorSub(), { accion: "ver_corte" }); const chats = await getDestinoChatIds("sublicuentas").catch(() => []); for (const ch of chats) { await enqueue({ chatId: ch, text: `🧾 Hoy cierra el corte de Publinexthn (${corteTxt(per.id)}).\nVa en: ${(c.resumen || {}).aPagar} a pagar${(c.resumen || {}).porVerificarCosto ? `\n⚠️ ${c.resumen.porVerificarCosto} cobro(s) sin costo: póngales costo para que Diana pueda cerrar.` : ""}`, source: "alianza", reference: `alianza_diaria_sub/${hoy}` }); enviados++; } }
    return { ok: true, enviados, diaCierre };
  }

  return { tryVincular, tryMensaje, tryCallback, procesarAvisos, iniciarAvisos, tareaDiaria, _estados: estados };
}

let instancia = null;
function porDefecto() {
  if (instancia) return instancia;
  const { db, bot } = require("./index_01_core");
  const { enqueueTelegramJob } = require("./index_22_telegram_outbox");
  const { getDestinoChatIds } = require("./lib_destinos_tg");
  instancia = crearAlianzaTg({ db, bot, enqueue: enqueueTelegramJob, getDestinoChatIds });
  return instancia;
}

module.exports = {
  crearAlianzaTg,
  tryVincular: (msg) => porDefecto().tryVincular(msg),
  tryMensaje: (msg, o) => porDefecto().tryMensaje(msg, o),
  tryCallback: (q, o) => porDefecto().tryCallback(q, o),
  iniciarAvisos: () => porDefecto().iniciarAvisos(),
  tareaDiaria: () => porDefecto().tareaDiaria(),
};
