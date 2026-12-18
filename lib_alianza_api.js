// lib_alianza_api.js · COPIA FIEL de Sublichat HQ api/alianza.js (R229). Misma lógica en Web, APK y bot: no editar aquí sin copiar allá.
// api/alianza.js · R213 — ETAPA B (Publinexthn): ÚNICA puerta de datos de una alianza. POST { accion, ... }.
// --------------------------------------------------------------------------------------------------------------
// · Diana (rol alianza_publinexthn) entra con el token «alz1.…» de api/_alianza-sesion.js. Ve y escribe SOLO lo de
//   su alianza: el allianceId sale de la sesión, nunca del cuerpo de la petición. Un documento de otra alianza o de
//   Sublicuentas responde «No existe» (404), igual que uno que no existe, para no revelar nada.
// · Sublicuentas (supervisor, token de Firebase) ve TODO de todas las alianzas, en consulta, y puede cerrar sesiones.
//   Ningún otro usuario de Sublichat entra aquí.
// · Colecciones propias: alianza_clientes, alianza_operaciones (idempotencia), alianza_auditoria, alianzas/{id}.
//   No lee ni escribe clientes, finanzas, bancos ni Control Maestro de Sublicuentas.
'use strict';
const admin = require('firebase-admin');
const ALZ = require('./lib_alianza_sesion.js');
const PERMISOS = { esSupervisor: () => false, claveUsuario: () => '' }; // en el bot no hay sesiones web: el actor lo arma index_41
const M = require('./lib_alianza_motor.js'); // R212 · motor del 50/50 (centavos)
const SST = require('./lib_sorteo_temas.js'); // R229 · temas, emojis y premios de todo tipo en los sorteos

function getApp() {
  if (admin.apps.length) return admin.app();
  const projectId = process.env.FIREBASE_PROJECT_ID, clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) throw new Error('Faltan credenciales Firebase.');
  return admin.initializeApp({ credential: admin.credential.cert({ projectId, clientEmail, privateKey }) });
}

const C = { CLI: 'alianza_clientes', OPS: 'alianza_operaciones', AUD: 'alianza_auditoria', ALZ: 'alianzas', SES: ALZ.COL, COB: 'alianza_cobros', COR: 'alianza_cortes', PED: 'alianza_pedidos', COM: 'alianza_combos', CAR: 'alianza_cargos', SOR: 'alianza_sorteos', LOT: 'alianza_lotes', AVI: 'alianza_avisos', TG: 'alianza_telegram', TGT: 'alianza_tg_tokens' };
const txt = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const idSeguro = (v) => /^[A-Za-z0-9_-]{1,80}$/.test(String(v || '')) ? String(v) : '';
// Teléfono con código de país (Honduras y otros). Solo dígitos y un «+» inicial; vacío si no parece teléfono.
function telefono(v) {
  const s = txt(v, 30).replace(/[\s().-]/g, '');
  if (!s) return '';
  return /^\+?\d{7,15}$/.test(s) ? (s.startsWith('+') ? s : (s.length === 8 ? '+504' + s : '+' + s)) : null;
}
const CAMPOS_CLIENTE = ['nombre', 'telefono', 'notas', 'estado'];
const ESTADOS_CLIENTE = ['activo', 'inactivo'];
const vista = (id, d) => ({ id, codigo: d.codigo, allianceId: d.allianceId, nombre: d.nombre, telefono: d.telefono || '', notas: d.notas || '', estado: d.estado || 'activo', creadoAt: d.creadoAt, actualizadoAt: d.actualizadoAt || null });

// ------------------------------------------------------------------ quién llama
async function resolverActor(db, req, { verifyIdToken, env } = {}) {
  const auth = String((req.headers || {}).authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, error: 'Sesión requerida.' };
  if (ALZ.esTokenAlianza(token)) return ALZ.verificarSesion(db, token, { env });
  let user;
  try { user = await verifyIdToken(token); } catch (_) { return { ok: false, status: 401, error: 'Sesión inválida o vencida.' }; }
  // Un token de Firebase con rol de alianza no debería existir (login no los emite); si aparece, se rechaza.
  if (ALZ.esRolAlianza(user.role)) return { ok: false, status: 403, error: 'Use el acceso de la alianza.' };
  if (!PERMISOS.esSupervisor(user)) return { ok: false, status: 403, error: 'Solo Sublicuentas consulta las alianzas.' };
  return { ok: true, actor: { tipo: 'sublicuentas', usuario: PERMISOS.claveUsuario(user), allianceId: null } };
}

// ------------------------------------------------------------------ R229 · Diana ES Publinexthn
// Todo lo que en Sublicuentas está a nombre de la socia (vendedor «Diana») pasa a la cartera de Publinexthn: lo actual
// y lo que entre después. Se COPIA (Sublicuentas no pierde ni borra nada), es idempotente (huella por cliente + compra) y
// no crea cobros: igual que el Excel, son servicios vigentes que solo cuentan en cortes cuando se cobren desde el inicio.
// Teléfonos no se pasan (misma regla del Excel). Correo y clave van SOLO a la ficha del cliente, nunca a avisos ni lotes.
const SOCIAS_ALIANZA = Object.freeze({ publinexthn: ['diana'] });
const normVend = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const huellaSocia = (k) => require('crypto').createHash('sha256').update(String(k)).digest('hex').slice(0, 32);
const ymdDeDmy = (f) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(f || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (/^\d{4}-\d{2}-\d{2}/.test(String(f || '')) ? String(f).slice(0, 10) : ''); };
function esDeSocia(aid, s = {}, c = {}) {
  const socias = SOCIAS_ALIANZA[aid] || [];
  const v = normVend(s.vendedor_norm || s.vendedor || c.vendedor_norm || c.vendedor || (Array.isArray(c.vendedores) ? c.vendedores[0] : ''));
  return socias.some((x) => v === x || v.startsWith(x + ' '));
}
async function planSocia(db, aid) {
  const [subli, propios] = await Promise.all([db.collection('clientes').get(), db.collection(C.CLI).where('allianceId', '==', aid).get()]);
  const cl = propios.docs.map((d) => ({ id: d.id, ref: d.ref || db.collection(C.CLI).doc(d.id), ...(d.data() || {}) })).filter((c) => c.allianceId === aid);
  const ya = new Set(cl.flatMap((c) => (c.servicios || []).map((x) => x.claveImport).filter(Boolean)));
  const dondeEsta = new Map(); cl.forEach((c) => (c.servicios || []).forEach((x, i) => { if (x.claveImport && x.origen === 'sublicuentas') dondeEsta.set(x.claveImport, { c, i }); }));
  const personas = [], cambios = new Map(); // cambios: renovaciones, cuenta o clave nuevas en Sublicuentas → se actualizan en la copia
  for (const d of subli.docs) {
    const c = d.data() || {}; if (c.archivado === true || c.eliminado === true) continue;
    const svs = (Array.isArray(c.servicios) ? c.servicios : []).map((s, i) => ({ s: s || {}, i })).filter(({ s }) => s.archivado !== true && esDeSocia(aid, s, c));
    if (!svs.length) continue;
    const nuevos = svs.map(({ s, i }) => {
      const id = String(s.compraId || i), clave = huellaSocia(`subli:${d.id}:${id}`);
      const p0 = (Array.isArray(s.perfiles) && s.perfiles[0]) || {};
      const vence = ymdDeDmy(s.fechaRenovacion);
      const precio = Number(String(s.precio == null ? '' : s.precio).replace(/[^0-9.]/g, ''));
      return { clave, servicio: { plataforma: String(s.plataforma || '').slice(0, 60), plataformaNombre: String(s.plataformaNombre || s.plataforma || '').slice(0, 60), fechaRenovacion: vence ? `${vence.slice(8, 10)}/${vence.slice(5, 7)}/${vence.slice(0, 4)}` : '', diaPago: vence ? Number(vence.slice(8, 10)) : null,
        correo: String(s.correo || p0.correo || '').slice(0, 120), clave: String(s.clave || s.password || s.contrasena || p0.clave || '').slice(0, 120), perfil: String(p0.nombre || s.perfil || '').slice(0, 60), nombrePerfil: String(p0.nombre || s.perfil || c.nombre || '').slice(0, 60), pinPerfil: String(s.pinPerfil || p0.pin || '').slice(0, 12), dispositivo: String(p0.dispositivo || s.dispositivo || '').slice(0, 10),
        precioReferenciaCentavos: Number.isFinite(precio) && precio > 0 ? Math.round(precio * 100) : null, origen: 'sublicuentas', clienteSubliId: d.id, compraIdSubli: id, claveImport: clave } };
    });
    for (const x of nuevos) {
      const e = dondeEsta.get(x.clave); if (!e) continue;
      const act = e.c.servicios[e.i], campos = ['fechaRenovacion', 'diaPago', 'correo', 'clave', 'perfil', 'pinPerfil', 'dispositivo', 'plataforma', 'plataformaNombre'].filter((k) => String(act[k] == null ? '' : act[k]) !== String(x.servicio[k] == null ? '' : x.servicio[k]) && !(k === 'clave' && !x.servicio.clave));
      if (campos.length) { const lst = cambios.get(e.c.id) || { c: e.c, cambios: [] }; lst.cambios.push({ i: e.i, datos: Object.fromEntries(campos.map((k) => [k, x.servicio[k]])) }); cambios.set(e.c.id, lst); }
    }
    nuevos.splice(0, nuevos.length, ...nuevos.filter((x) => !ya.has(x.clave)));
    if (nuevos.length) personas.push({ clienteSubliId: d.id, nombre: String(c.nombre || 'Cliente').slice(0, 80), codigoSubli: String(c.codigo || c.codigoCliente || '').slice(0, 30), nuevos });
  }
  const loteId = 'subli-' + huellaSocia(personas.flatMap((p) => p.nuevos.map((x) => x.clave)).sort().join('|')).slice(0, 16);
  return { personas, cl, loteId, servicios: personas.reduce((a, p) => a + p.nuevos.length, 0), cambios: [...cambios.values()], actualizados: [...cambios.values()].reduce((a, x) => a + x.cambios.length, 0) };
}
// Vista previa SIN correos ni claves.
const resumenSocia = (p) => ({ loteId: p.loteId, clientes: p.personas.length, servicios: p.servicios, actualizados: p.actualizados || 0, lista: p.personas.slice(0, 300).map((x) => ({ nombre: x.nombre, codigoSubli: x.codigoSubli, servicios: x.nuevos.map((n) => ({ plataforma: n.servicio.plataformaNombre || n.servicio.plataforma, vence: n.servicio.fechaRenovacion, conAcceso: !!(n.servicio.correo || n.servicio.clave) })) })) });
async function aplicarSocia(db, aid, actor, ahora, p) {
  let actualizados = 0;
  for (let i = 0; i < (p.cambios || []).length; i += 150) { // renovaciones y cambios de cuenta hechos en Sublicuentas
    await db.runTransaction(async (tx) => {
      for (const x of p.cambios.slice(i, i + 150)) {
        const svs = (x.c.servicios || []).slice(); x.cambios.forEach((k) => { svs[k.i] = { ...svs[k.i], ...k.datos, sincronizadoAt: ahora }; actualizados++; });
        x.c.servicios = svs; tx.set(x.c.ref, { servicios: svs, actualizadoAt: ahora }, { merge: true });
      }
    });
  }
  if (!p.servicios) return { clientesNuevos: 0, clientesExistentes: 0, servicios: 0, fichas: 0, actualizados };
  const norm = (x) => normVend(x);
  const porSubli = new Map(p.cl.filter((c) => c.clienteSubliId).map((c) => [c.clienteSubliId, c]));
  const porNombre = new Map(p.cl.map((c) => [norm(c.nombre), c]));
  const alzRef = db.collection(C.ALZ).doc(aid);
  let creados = 0, reutilizados = 0, fichas = 0;
  for (let i = 0; i < p.personas.length; i += 150) {
    const tanda = p.personas.slice(i, i + 150);
    await db.runTransaction(async (tx) => {
      const a = await tx.get(alzRef); let n = Number(((a.exists && a.data()) || {}).contadorClientes || 0);
      const prefijo = (ALZ.MARCAS[aid] || {}).prefijo || 'ALZ';
      for (const x of tanda) {
        const ex = porSubli.get(x.clienteSubliId) || porNombre.get(norm(x.nombre)) || null;
        const svs = x.nuevos.map((v) => ({ ...v.servicio, compraId: `subli-${x.clienteSubliId}-${v.servicio.compraIdSubli}`.slice(0, 120), loteId: p.loteId, importadoAt: ahora }));
        const ref = ex ? ex.ref : db.collection(C.CLI).doc();
        let token = ex ? ex.tokenAcceso || '' : '';
        if (svs.some((v) => v.correo || v.clave) && !token) { token = require('crypto').randomBytes(16).toString('base64url'); tx.set(db.collection('enlaces').doc(token), { tipo: 'beneficiario', beneficiarioKey: 'titular', coleccion: C.CLI, allianceId: aid, clienteId: ref.id, activo: true, creadoAt: ahora, creadoPorLote: p.loteId }); fichas++; }
        if (ex) { const todos = [...(ex.servicios || []), ...svs]; ex.servicios = todos; tx.set(ref, { servicios: todos, clienteSubliId: ex.clienteSubliId || x.clienteSubliId, ...(token ? { tokenAcceso: token } : {}), estado: 'activo', actualizadoAt: ahora }, { merge: true }); reutilizados++; }
        else { n += 1; const nuevo = { codigo: `${prefijo}-${String(n).padStart(4, '0')}`, codigoAnterior: x.codigoSubli || '', allianceId: aid, nombre: x.nombre, telefono: '', notas: 'Pasado desde Sublicuentas (vendedor Diana).', estado: 'activo', servicios: svs, clienteSubliId: x.clienteSubliId, ...(token ? { tokenAcceso: token } : {}), creadoAt: ahora, creadoPor: actor.usuario, creadoPorLote: p.loteId };
          tx.set(ref, nuevo); creados++; const reg = { id: ref.id, ref, ...nuevo }; porSubli.set(x.clienteSubliId, reg); porNombre.set(norm(x.nombre), reg); }
      }
      tx.set(alzRef, { contadorClientes: n }, { merge: true });
    });
  }
  const resumen = { clientesNuevos: creados, clientesExistentes: reutilizados, servicios: p.servicios, fichas, actualizados, origen: 'sublicuentas' };
  const loteRef = db.collection(C.LOT).doc(`${aid}_${p.loteId}`);
  await db.runTransaction(async (tx) => {
    tx.set(loteRef, { allianceId: aid, loteId: p.loteId, tipo: 'socia', estado: 'aplicado', resumen, creadoAt: ahora, creadoPor: actor.usuario });
    tx.set(db.collection(C.ALZ).doc(aid), { sociaSync: { at: ahora, por: actor.usuario, auto: true } }, { merge: true });
    auditar(tx, db, actor, { allianceId: aid, accion: 'traer_socia', objetivo: `${C.LOT}/${loteRef.id}`, despues: resumen }, ahora);
  });
  return resumen;
}
// Lo que entre después: al abrir «Mis clientes» (Diana o Sublicuentas) se pasa solo lo nuevo, como máximo cada 10 minutos,
// y solo después de que Sublicuentas confirmó la primera vez (sociaSync.auto).
async function sincronizarSociaAuto(db, aid, actor, ahora) {
  try {
    if (!SOCIAS_ALIANZA[aid]) return null;
    const a = await db.collection(C.ALZ).doc(aid).get(); const st = ((a.exists && a.data()) || {}).sociaSync || {};
    if (!st.auto || (st.revisadoAt && Date.parse(ahora) - Date.parse(st.revisadoAt) < 10 * 60000)) return null;
    await db.collection(C.ALZ).doc(aid).set({ sociaSync: { ...st, revisadoAt: ahora } }, { merge: true });
    const p = await planSocia(db, aid); if (!p.servicios && !p.actualizados) return null;
    return aplicarSocia(db, aid, { ...actor, usuario: `${actor.usuario || 'auto'} (automático)` }, ahora, p);
  } catch (_) { return null; } // nunca bloquea la lista
}

// Documento visible para el actor, o null (no existe / de otra alianza: misma respuesta).
async function leerPropio(db, col, id, actor) {
  const sid = idSeguro(id);
  if (!sid) return null;
  const snap = await db.collection(col).doc(sid).get();
  if (!snap.exists) return null;
  const d = snap.data() || {};
  if (actor.allianceId && d.allianceId !== actor.allianceId) return null; // alianza, o Sublicuentas trabajando en nombre de una alianza
  return { id: sid, ref: db.collection(col).doc(sid), data: d };
}

// R218 · Avisos para Telegram: se guardan en la MISMA transacción; el bot los envía (sublicuentas-tg-bot · index_41).
// Nunca llevan claves ni datos de pago. para: 'sublicuentas' | 'alianza'.
function avisar(tx, db, { para, allianceId, tipo, texto, ref = '' }, ahora) {
  tx.set(db.collection(C.AVI).doc(), { para, allianceId, tipo, texto: String(texto || '').slice(0, 900), ref: String(ref || '').slice(0, 120), estado: 'pendiente', creadoAt: ahora });
}
const L$ = (c) => M.aLempiras(c);

function auditar(tx, db, actor, ev, ahora) {
  tx.set(db.collection(C.AUD).doc(), { allianceId: ev.allianceId || actor.allianceId, actorTipo: actor.tipo, actorUsuario: actor.usuario, sid: actor.sid || null, at: ahora, ...ev });
}

// R214 · Asienta un corte CERRADO en el libro de Sublicuentas (cuenta por cobrar a la alianza). Idempotente y reintentable.
async function asentarEnLibro(db, corteRef, ahora) {
  const d = ((await corteRef.get()).data()) || {};
  if (d.libro && d.libro.estado === 'asentado') return d.libro;
  let l;
  if (!(d.aPagarCentavos > 0)) l = { estado: 'sin_monto', at: ahora };
  else {
    try {
      const { registrarCorteAlianzaEnLibro } = await import('./finanzas.js');
      const out = await registrarCorteAlianzaEnLibro(db, { corteId: corteRef.id, allianceId: d.allianceId, nombre: (ALZ.MARCAS[d.allianceId] || {}).nombre || d.allianceId,
        montoLempiras: Number((d.aPagarCentavos / 100).toFixed(2)), fecha: M.hoyHN(new Date(d.cerradoAt || ahora)) });
      l = out && out.ok ? { estado: 'asentado', operacionId: out.operacionId, cuentaPorCobrarId: out.cuentaId || '', at: ahora } : { estado: 'error', error: txt(out && out.error, 200), at: ahora };
    } catch (e) { l = { estado: 'error', error: txt(e && e.message, 200), at: ahora }; }
  }
  await corteRef.set({ libro: l }, { merge: true });
  return l;
}

// ------------------------------------------------------------------ núcleo (sin red; las pruebas lo llaman directo)
async function handleAlianza(db, actor, b, res, { ahora = new Date().toISOString() } = {}) {
  const accion = txt(b.accion, 40);
  // R217 · Sublicuentas también puede crear clientes y ventas PARA Diana (quedan «pendiente de pago Diana»),
  // confirmar sus pagos y anular ventas pendientes. Trabaja «en nombre» de la alianza indicada; todo queda en bitácora.
  const COMPARTIDAS = ['crear_cliente', 'registrar_cobro', 'confirmar_cobros', 'anular_cobro', 'guardar_sorteo', 'publicar_sorteo', 'realizar_sorteo']; // R222 · sorteos también
  if (actor.tipo === 'sublicuentas' && COMPARTIDAS.includes(accion)) {
    const aid = idSeguro(b.allianceId);
    if (!ALZ.MARCAS[aid]) return res.status(400).json({ ok: false, error: 'Falta alianza.' });
    actor = { ...actor, allianceId: aid };
  }
  const ok = (d) => res.status(200).json({ ok: true, ...d });
  const no = (status, error) => res.status(status).json({ ok: false, error });
  const esAlianza = actor.tipo === 'alianza';
  const soloAlianza = () => (esAlianza ? null : no(403, 'Solo la alianza modifica sus datos.'));
  const soloSub = () => (!esAlianza ? null : no(403, 'Acción solo para Sublicuentas.'));

  if (accion === 'sesion') {
    const marca = esAlianza ? (ALZ.MARCAS[actor.allianceId] || { nombre: actor.allianceId }) : null;
    return ok({ tipo: actor.tipo, usuario: actor.usuario, allianceId: actor.allianceId, marca: marca && marca.nombre });
  }

  if (accion === 'salir') {
    if (!esAlianza) return ok({ cerrada: false });
    await ALZ.revocarSesion(db, actor.sid, actor.usuario);
    return ok({ cerrada: true });
  }

  if (accion === 'listar_clientes') {
    // Alianza: SIEMPRE su allianceId (b.allianceId se ignora). Sublicuentas: todas, o una si la pide.
    const filtro = esAlianza ? actor.allianceId : (b.allianceId ? idSeguro(b.allianceId) : null);
    if (filtro && ALZ.MARCAS[filtro]) await sincronizarSociaAuto(db, filtro, actor, ahora); // R229 · lo nuevo de Diana en Sublicuentas
    const q = filtro ? db.collection(C.CLI).where('allianceId', '==', filtro) : db.collection(C.CLI);
    const snap = await q.get();
    const clientes = snap.docs.map((d) => vista(d.id, d.data() || {}))
      .filter((c) => !esAlianza || c.allianceId === actor.allianceId) // doble candado
      .sort((a, b2) => String(a.codigo).localeCompare(String(b2.codigo)));
    return ok({ clientes, total: clientes.length });
  }

  if (accion === 'ver_cliente') {
    const doc = await leerPropio(db, C.CLI, b.id, actor);
    if (!doc) return no(404, 'No existe.');
    return ok({ cliente: vista(doc.id, doc.data) });
  }

  if (accion === 'crear_cliente') {
    const operationId = idSeguro(b.operationId);
    if (!operationId || operationId.length < 8) return no(400, 'Falta operationId.');
    const nombre = txt(b.nombre, 80);
    if (!nombre) return no(400, 'Escriba el nombre del cliente.');
    const tel = telefono(b.telefono);
    if (tel === null) return no(400, 'Teléfono no válido. Use solo números, con código de país si no es de Honduras.');
    const opRef = db.collection(C.OPS).doc(`${actor.allianceId}_${operationId}`);
    const alzRef = db.collection(C.ALZ).doc(actor.allianceId);
    const r = await db.runTransaction(async (tx) => {
      const op = await tx.get(opRef);
      if (op.exists) return { duplicado: true, ...(op.data() || {}) };
      const alz = await tx.get(alzRef);
      const n = Number(((alz.exists && alz.data()) || {}).contadorClientes || 0) + 1;
      const prefijo = (ALZ.MARCAS[actor.allianceId] || {}).prefijo || 'ALZ';
      const codigo = `${prefijo}-${String(n).padStart(4, '0')}`;
      const ref = db.collection(C.CLI).doc();
      const datos = { codigo, allianceId: actor.allianceId, nombre, telefono: tel, notas: txt(b.notas, 500), estado: 'activo', creadoAt: ahora, creadoPor: actor.usuario };
      tx.set(ref, datos);
      tx.set(alzRef, { contadorClientes: n, actualizadoAt: ahora }, { merge: true });
      tx.set(opRef, { clienteId: ref.id, codigo, accion: 'crear_cliente', at: ahora });
      auditar(tx, db, actor, { accion: 'crear_cliente', objetivo: `${C.CLI}/${ref.id}`, antes: null, despues: datos, operationId }, ahora);
      return { duplicado: false, clienteId: ref.id, codigo };
    });
    return ok(r);
  }

  if (accion === 'actualizar_cliente') {
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    const operationId = idSeguro(b.operationId);
    if (!operationId || operationId.length < 8) return no(400, 'Falta operationId.');
    const doc = await leerPropio(db, C.CLI, b.id, actor);
    if (!doc) return no(404, 'No existe.');
    const cambios = {};
    for (const k of CAMPOS_CLIENTE) {
      if (!(k in (b.cambios || {}))) continue;
      const v = b.cambios[k];
      if (k === 'nombre') { const n = txt(v, 80); if (!n) return no(400, 'El nombre no puede quedar vacío.'); cambios.nombre = n; }
      if (k === 'telefono') { const t = telefono(v); if (t === null) return no(400, 'Teléfono no válido.'); cambios.telefono = t; }
      if (k === 'notas') cambios.notas = txt(v, 500);
      if (k === 'estado') { if (!ESTADOS_CLIENTE.includes(v)) return no(400, 'Estado no válido.'); cambios.estado = v; } // nunca se borra un cliente
    }
    if (!Object.keys(cambios).length) return no(400, 'Nada que cambiar.');
    const opRef = db.collection(C.OPS).doc(`${actor.allianceId}_${operationId}`);
    const r = await db.runTransaction(async (tx) => {
      const op = await tx.get(opRef);
      if (op.exists) return { duplicado: true };
      const antes = {}; for (const k of Object.keys(cambios)) antes[k] = doc.data[k] ?? null;
      tx.set(doc.ref, { ...cambios, actualizadoAt: ahora, actualizadoPor: actor.usuario }, { merge: true });
      tx.set(opRef, { clienteId: doc.id, accion: 'actualizar_cliente', at: ahora });
      auditar(tx, db, actor, { accion: 'actualizar_cliente', objetivo: `${C.CLI}/${doc.id}`, antes, despues: cambios, operationId }, ahora);
      return { duplicado: false };
    });
    return ok({ ...r, clienteId: doc.id });
  }

  if (accion === 'listar_sesiones') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const snap = await db.collection(C.SES).get();
    const sesiones = snap.docs.map((d) => { const s = d.data() || {}; return { sid: d.id, usuario: s.usuario, allianceId: s.allianceId, creadaAt: s.creadaAt, venceAt: s.venceAt, revocada: !!s.revocada }; })
      .filter((s) => !s.revocada && s.venceAt > ahora);
    return ok({ sesiones });
  }

  if (accion === 'revocar_sesion') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const sid = idSeguro(b.sid);
    if (!sid) return no(400, 'Falta la sesión.');
    const hecho = await ALZ.revocarSesion(db, sid, actor.usuario);
    if (!hecho) return no(404, 'No existe.');
    await db.runTransaction(async (tx) => auditar(tx, db, actor, { allianceId: null, accion: 'revocar_sesion', objetivo: `${C.SES}/${sid}` }, ahora));
    return ok({ revocada: true });
  }


  // ================================================================ R214 · ETAPA C — cobros, costos y cortes
  // Montos en centavos enteros (motor). Diana registra y confirma sus cobros; el costo de cada cuenta lo pone y
  // corrige Sublicuentas (tabla por plataforma, editable); Diana cierra su corte el 15 y el último día del mes y en
  // ese momento, y no antes, el monto a pagar entra al libro de Sublicuentas como cuenta por cobrar a la alianza.
  const hoy = M.hoyHN(new Date(ahora));
  const alianzaDe = () => (esAlianza ? actor.allianceId : idSeguro(b.allianceId));
  const L = (c) => (c == null ? null : M.aLempiras(c));
  const claveP = (p) => txt(p, 60).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const centavos = (v, campo) => { try { const c = M.aCentavos(v); if (c < 0) throw new Error(); return c; } catch (_) { const e = new Error(`${campo} no válido.`); e.publico = e.message; throw e; } };
  const fechaOk = (f) => { const s = txt(f, 10) || hoy; try { M.periodoCorte(s); } catch (_) { return null; } return s > hoy ? null : s; };
  // R228 · la alianza empieza en MARCAS[id].inicio (Publinexthn: 01/12/2026). Antes no hay corte, y un cobro de antes no entra:
  // ese dinero ya era de Diana. El corte «actual» antes del inicio es el primero (01–15 de diciembre).
  const inicioDe = (aid) => ALZ.inicioAlianza(aid);
  const perActual = (aid) => M.periodoCorte(hoy < inicioDe(aid) ? inicioDe(aid) : hoy);
  const antesDelInicio = (aid, per) => per.fin < inicioDe(aid);
  const fmtIni = (aid) => inicioDe(aid).split('-').reverse().join('/');
  const vistaCobro = (id, d) => ({ id, clienteId: d.clienteId, clienteCodigo: d.clienteCodigo || '', clienteNombre: d.clienteNombre || '', plataforma: d.plataforma, tipo: d.tipo || 'nueva', vence: d.vence || null, canal: d.canal || '', comboId: d.comboId || null, origen: d.origen || 'alianza', pedidoId: d.pedidoId || null, anulado: !!d.anulado, cuentaRef: d.cuentaRef || '',
    precio: L(d.ingresoCentavos), costo: L(d.costoCentavos), costoVerificado: !!d.costoVerificado, cobrado: !!d.cobroConfirmado, fechaCobro: d.fechaCobro || null, periodoId: d.periodoId || null, corteId: d.corteId || null });
  const leerCobros = async (allianceId) => (await db.collection(C.COB).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((x) => x.allianceId === allianceId);
  // R220 · Cargos del corte: costos fijos (Diana los paga completos, venda o no venda; p. ej. Netflix VIP) vigentes en el
  // período + cupos vacíos de cuentas compartidas que Sublicuentas registra en ese corte (se reparten 50/50).
  const cargosDelCorte = async (allianceId, periodoId) => {
    const per = M.periodoPorId(periodoId);
    const sn = await db.collection(C.ALZ).doc(allianceId).get(); const fijos = (((sn.exists && sn.data()) || {}).fijos) || [];
    const out = fijos.filter((f) => f.desde <= per.fin && (!f.hasta || f.hasta >= per.inicio)).map((f) => ({ id: `fijo:${f.id}:${periodoId}`, tipo: 'fijo', reparto: 'diana', descripcion: `${f.plataforma}${f.cuentaRef ? ' · ' + f.cuentaRef : ''} (costo fijo)`, costoCentavos: f.costoCentavos }));
    const cs = (await db.collection(C.CAR).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((c) => c.allianceId === allianceId && c.periodoId === periodoId && !c.anulado);
    return out.concat(cs.map((c) => ({ id: `cargo:${c.id}`, tipo: c.tipo, reparto: c.reparto, descripcion: c.descripcion, costoCentavos: c.costoCentavos })));
  };
  const calcular = async (allianceId, periodoId) => {
    const cobros = (await leerCobros(allianceId)).filter((x) => x.periodoId === periodoId && !x.anulado);
    const movimientos = cobros.map((x) => ({ id: x.id, clienteId: x.clienteId, ingresoCentavos: x.ingresoCentavos, costoCentavos: x.costoCentavos == null ? null : x.costoCentavos, cobroConfirmado: !!x.cobroConfirmado, costoVerificado: !!x.costoVerificado, fechaCobro: x.fechaCobro || '' }));
    const yaLiquidados = new Set(cobros.filter((x) => x.corteId).map((x) => x.id));
    const cargos = await cargosDelCorte(allianceId, periodoId);
    return { cobros, corte: M.calcularCorte({ periodoId, movimientos, yaLiquidados, cargos }) };
  };
  const vistaCorte = (k, cobros) => ({ periodo: k.periodo, ingresos: L(k.ingresosCentavos), costos: L(k.costosCentavos), utilidad: L(k.utilidadCentavos), parteDiana: L(k.dianaCentavos), parteSublicuentas: L(k.sublicuentasCentavos), aPagar: L(k.saldoCentavos), conPerdida: k.conPerdida,
    incluidos: k.incluidos.length, porVerificarCosto: k.bloqueados.length,
    cargos: (k.cargos || []).map((c) => ({ id: c.id, tipo: c.tipo, descripcion: c.descripcion, reparto: c.reparto, costo: L(c.costoCentavos) })), costosFijosDiana: L(k.cargosDianaCentavos || 0), cuposVacios: L(k.cargosCompartidosCentavos || 0),
    rechazados: k.rechazados.map((r) => ({ ...r, cobro: vistaCobro(r.id, cobros.find((x) => x.id === r.id) || {}) })) });

  // R223 · Costo POR CUENTA (Sublicuentas lo registra para cada cuenta que sube Diana). Llave = huella de plataforma + correo:
  // el correo no se guarda en la tabla de costos ni en la bitácora. Una venta/renovación toma primero el costo de SU cuenta y, si no hay, el de la plataforma.
  const platKey = (x) => M.plataformaDeHoja(x || '').clave;
  const huellaCuenta = (plat, correo) => require('crypto').createHash('sha256').update(`${claveP(plat)}|${String(correo || '').trim().toLowerCase()}`).digest('hex').slice(0, 24);
  const enmascarar = (c) => { const [u, d] = String(c || '').split('@'); return d ? `${u.slice(0, 2)}•••@${d}` : (c ? '••' + String(c).slice(-4) : ''); };
  const cuentaDelCliente = (cliData, plataforma) => { const sv = (cliData.servicios || []).filter((x) => x.correo); const k = claveP(plataforma);
    return sv.find((x) => claveP(x.plataformaNombre || x.plataforma) === k) || (sv.filter((x) => platKey(x.plataformaNombre || x.plataforma) === platKey(plataforma)).length === 1 ? sv.find((x) => platKey(x.plataformaNombre || x.plataforma) === platKey(plataforma)) : null); };

  if (accion === 'listar_cuentas') { // Sublicuentas: las cuentas que tiene Diana (de lo que subió o se le entregó), con su costo
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const [cs, as] = await Promise.all([db.collection(C.CLI).where('allianceId', '==', allianceId).get(), db.collection(C.ALZ).doc(allianceId).get()]);
    const tabla = ((as.exists && as.data()) || {}).costos || {}, porCuenta = ((as.exists && as.data()) || {}).costosCuenta || {};
    const mapa = new Map();
    for (const d of cs.docs) { const c = d.data() || {}; if (c.allianceId !== allianceId || c.estado === 'inactivo') continue;
      for (const x of c.servicios || []) { if (!x.correo) continue; const plat = x.plataformaNombre || x.plataforma, id = huellaCuenta(plat, x.correo);
        if (!mapa.has(id)) mapa.set(id, { id, plataforma: plat, correo: x.correo, clientes: [] });
        mapa.get(id).clientes.push({ codigo: c.codigo, nombre: c.nombre, vence: x.fechaRenovacion || '' }); } }
    const cuentas = [...mapa.values()].map((x) => { const pc = porCuenta[x.id], pt = tabla[claveP(x.plataforma)];
      return { ...x, costo: pc ? L(pc.costoCentavos) : null, costoValor: pc ? pc.costoCentavos / 100 : null, costoPlataforma: pt ? L(pt.costoCentavos) : null }; })
      .sort((a, c) => String(a.plataforma).localeCompare(String(c.plataforma)) || String(a.correo).localeCompare(String(c.correo)));
    return ok({ cuentas, sinCosto: cuentas.filter((x) => !x.costo).length });
  }

  if (accion === 'fijar_costo_cuenta') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); const plat = txt(b.plataforma, 60), correo = txt(b.correo, 120);
    if (!ALZ.MARCAS[allianceId] || !claveP(plat) || !correo) return no(400, 'Falta alianza, plataforma o cuenta.');
    let c; try { c = centavos(b.costo, 'Costo'); } catch (e) { return no(400, e.publico); }
    const id = huellaCuenta(plat, correo), ref = db.collection(C.ALZ).doc(allianceId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref); const actual = ((snap.exists && snap.data()) || {}).costosCuenta || {};
      tx.set(ref, { costosCuenta: { ...actual, [id]: { costoCentavos: c, plataforma: plat, cuenta: enmascarar(correo), por: actor.usuario, at: ahora } } }, { merge: true });
      auditar(tx, db, actor, { allianceId, accion: 'fijar_costo_cuenta', objetivo: `${C.ALZ}/${allianceId}`, antes: actual[id] ? { costoCentavos: actual[id].costoCentavos } : null, despues: { plataforma: plat, cuenta: enmascarar(correo), costoCentavos: c } }, ahora);
    });
    return ok({ id, costo: L(c) });
  }

  if (accion === 'fijar_costo_plataforma') { // Sublicuentas: costo por cupo/mes de cada plataforma (editable, con historial en bitácora)
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); const k = claveP(b.plataforma);
    if (!ALZ.MARCAS[allianceId] || !k) return no(400, 'Falta alianza o plataforma.');
    let c; try { c = centavos(b.costo, 'Costo'); } catch (e) { return no(400, e.publico); }
    const ref = db.collection(C.ALZ).doc(allianceId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref); const costos = ((snap.exists && snap.data()) || {}).costos || {};
      tx.set(ref, { costos: { ...costos, [k]: { costoCentavos: c, plataforma: txt(b.plataforma, 60), por: actor.usuario, at: ahora } } }, { merge: true });
      auditar(tx, db, actor, { allianceId, accion: 'fijar_costo_plataforma', objetivo: `${C.ALZ}/${allianceId}`, antes: costos[k] || null, despues: { plataforma: k, costoCentavos: c } }, ahora);
    });
    return ok({ plataforma: k, costo: L(c) });
  }

  if (accion === 'guardar_fijo' || accion === 'quitar_fijo') { // Sublicuentas: costos fijos de la alianza (Diana los paga completos)
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const ref = db.collection(C.ALZ).doc(allianceId);
    const r = await db.runTransaction(async (tx) => {
      const sn = await tx.get(ref); const fijos = (((sn.exists && sn.data()) || {}).fijos) || [];
      if (accion === 'quitar_fijo') {
        const i = fijos.findIndex((f) => f.id === idSeguro(b.id) && !f.hasta); if (i < 0) return { error: 'No existe.' };
        const antes = fijos[i]; fijos[i] = { ...antes, hasta: hoy }; // deja de cobrarse desde hoy; los cortes pasados no cambian
        tx.set(ref, { fijos }, { merge: true }); auditar(tx, db, actor, { allianceId, accion, objetivo: `${C.ALZ}/${allianceId}`, antes, despues: fijos[i] }, ahora);
        return { id: antes.id };
      }
      const plataforma = txt(b.plataforma, 60); if (!claveP(plataforma)) return { error: 'Escriba la plataforma.' };
      let c; try { c = centavos(b.costo, 'Costo'); } catch (e) { return { error: e.publico }; }
      if (!(c > 0)) return { error: 'Escriba el costo por corte.' };
      const nuevo = { id: require('crypto').randomBytes(6).toString('hex'), plataforma, cuentaRef: txt(b.cuentaRef, 120), costoCentavos: c, desde: fechaOk(b.desde) || hoy, hasta: null, por: actor.usuario, at: ahora };
      tx.set(ref, { fijos: [...fijos, nuevo] }, { merge: true }); auditar(tx, db, actor, { allianceId, accion, objetivo: `${C.ALZ}/${allianceId}`, despues: nuevo }, ahora);
      return { id: nuevo.id };
    });
    if (r.error) return no(400, r.error);
    return ok(r);
  }

  if (accion === 'agregar_cupos_vacios' || accion === 'quitar_cargo') { // Sublicuentas: cupos vacíos de cuentas compartidas → 50/50
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    let per; try { per = M.periodoPorId(b.periodoId); } catch (_) { return no(400, 'Corte no válido.'); } if (antesDelInicio(alianzaDe(), per)) return no(400, `La alianza empieza el ${fmtIni(alianzaDe())}: no hay corte antes.`);
    if ((await db.collection(C.COR).doc(`${allianceId}_${per.id}`).get()).exists) return no(409, 'Ese corte ya está cerrado. Corrija con un ajuste.');
    if (accion === 'quitar_cargo') {
      const sn = await db.collection(C.CAR).doc(idSeguro(b.id)).get(); const d = sn.exists ? sn.data() || {} : null;
      if (!d || d.allianceId !== allianceId || d.periodoId !== per.id || d.anulado) return no(404, 'No existe.');
      await db.runTransaction(async (tx) => { tx.set(sn.ref || db.collection(C.CAR).doc(idSeguro(b.id)), { anulado: true, anuladoAt: ahora }, { merge: true }); auditar(tx, db, actor, { allianceId, accion, objetivo: `${C.CAR}/${idSeguro(b.id)}`, antes: d }, ahora); });
      return ok({ id: idSeguro(b.id) });
    }
    const cupos = Math.trunc(Number(b.cupos)); if (!(cupos > 0 && cupos <= 50)) return no(400, 'Cupos no válidos.');
    let cc; try { cc = centavos(b.costoCupo, 'Costo del cupo'); } catch (e) { return no(400, e.publico); }
    if (!(cc > 0)) return no(400, 'Escriba el costo del cupo.');
    const plataforma = txt(b.plataforma, 60); if (!claveP(plataforma)) return no(400, 'Escriba la plataforma.');
    const ref = db.collection(C.CAR).doc();
    const datos = { allianceId, periodoId: per.id, tipo: 'cupos_vacios', reparto: '50/50', costoCentavos: cupos * cc, cupos, costoCupoCentavos: cc, descripcion: `${plataforma}${b.cuentaRef ? ' · ' + txt(b.cuentaRef, 80) : ''}: ${cupos} cupo(s) vacío(s)`, creadoAt: ahora, creadoPor: actor.usuario };
    await db.runTransaction(async (tx) => { tx.set(ref, datos); auditar(tx, db, actor, { allianceId, accion, objetivo: `${C.CAR}/${ref.id}`, despues: datos }, ahora); });
    return ok({ id: ref.id, costo: L(datos.costoCentavos), parteDiana: L(datos.costoCentavos - Math.trunc(datos.costoCentavos / 2)) });
  }

  if (accion === 'listar_cargos') {
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const sn = await db.collection(C.ALZ).doc(allianceId).get(); const fijos = (((sn.exists && sn.data()) || {}).fijos) || [];
    let per = null; try { per = M.periodoPorId(b.periodoId || perActual(allianceId).id); } catch (_) { return no(400, 'Corte no válido.'); }
    if (antesDelInicio(allianceId, per)) return no(400, `La alianza empieza el ${fmtIni(allianceId)}: no hay corte antes.`);
    const cs = (await db.collection(C.CAR).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((c) => c.allianceId === allianceId && c.periodoId === per.id && !c.anulado);
    return ok({ periodoId: per.id, fijos: fijos.filter((f) => !f.hasta).map((f) => ({ id: f.id, plataforma: f.plataforma, cuentaRef: f.cuentaRef, costo: L(f.costoCentavos), desde: f.desde })),
      cuposVacios: cs.map((c) => ({ id: c.id, descripcion: c.descripcion, costo: L(c.costoCentavos) })) });
  }

  if (accion === 'registrar_cobro') { // Diana, o Sublicuentas en su nombre (queda pendiente de pago Diana)
    const operationId = idSeguro(b.operationId);
    if (!operationId || operationId.length < 8) return no(400, 'Falta operationId.');
    const cli = await leerPropio(db, C.CLI, b.clienteId, actor);
    if (!cli) return no(404, 'Cliente no existe.');
    let combo = null;
    if (b.comboId) { const cd = await leerPropio(db, C.COM, b.comboId, actor); if (!cd || cd.data.archivado) return no(404, 'Combo no existe.'); combo = { id: cd.id, ...cd.data }; }
    const plataforma = combo ? combo.nombre : txt(b.plataforma, 60); if (!claveP(plataforma)) return no(400, 'Escriba la plataforma.');
    const CANALES = ['whatsapp', 'facebook', 'instagram', 'tiktok', 'referido', 'otro'];
    const canal = CANALES.includes(b.canal) ? b.canal : null;
    let precio; try { precio = centavos(b.precio, 'Precio'); } catch (e) { return no(400, e.publico); }
    if (!(precio > 0)) return no(400, 'Escriba el precio.');
    const cobrado = esAlianza ? b.cobrado !== false : b.cobrado === true; // Sublicuentas: por defecto «pendiente de pago Diana»
    let pedido = null;
    if (b.pedidoId) { pedido = await leerPropio(db, C.PED, b.pedidoId, actor); if (!pedido) return no(404, 'Pedido no existe.'); }
    const tipo = b.tipo === 'renovacion' ? 'renovacion' : 'nueva';
    const vence = b.vence ? txt(b.vence, 10) : null;
    if (vence) { try { M.periodoCorte(vence); } catch (_) { return no(400, 'Fecha de vencimiento no válida.'); } }
    const fecha = cobrado ? fechaOk(b.fechaCobro) : null;
    if (cobrado && !fecha) return no(400, 'Fecha de cobro no válida (no puede ser futura).');
    if (cobrado && fecha < inicioDe(actor.allianceId)) return no(400, `La alianza cuenta desde el ${fmtIni(actor.allianceId)}: un cobro de antes no entra al corte (ese dinero ya era de Diana). Déjelo pendiente o use la fecha en que se cobró desde el inicio.`); // R228
    const opRef = db.collection(C.OPS).doc(`${actor.allianceId}_${operationId}`);
    const alzRef = db.collection(C.ALZ).doc(actor.allianceId);
    const r = await db.runTransaction(async (tx) => {
      const op = await tx.get(opRef); if (op.exists) return { duplicado: true, ...(op.data() || {}) };
      const alz = await tx.get(alzRef); const tabla = (((alz.exists && alz.data()) || {}).costos) || {};
      // Combo: costo = suma de los costos de sus servicios; solo «verificado» si todos tienen costo.
      const porCuenta = (((alz.exists && alz.data()) || {}).costosCuenta) || {};
      const cuentaCli = combo ? null : cuentaDelCliente(cli.data, plataforma), cCta = cuentaCli ? porCuenta[huellaCuenta(cuentaCli.plataformaNombre || cuentaCli.plataforma, cuentaCli.correo)] : null; // R223
      const cst = combo ? (combo.items.every((p) => tabla[claveP(p)]) ? { costoCentavos: combo.items.reduce((a2, p) => a2 + tabla[claveP(p)].costoCentavos, 0) } : null) : (cCta || tabla[claveP(plataforma)]);
      const ref = db.collection(C.COB).doc();
      const datos = { allianceId: actor.allianceId, clienteId: cli.id, clienteCodigo: cli.data.codigo, clienteNombre: cli.data.nombre, plataforma, tipo, vence, canal, comboId: combo ? combo.id : null, pedidoId: pedido ? pedido.id : null, origen: esAlianza ? 'alianza' : 'sublicuentas', cuentaRef: txt(b.cuentaRef, 120), ingresoCentavos: precio,
        costoCentavos: cst ? cst.costoCentavos : null, costoVerificado: !!cst, costoOrigen: cst ? (combo ? 'combo' : cCta ? 'cuenta' : 'tabla') : 'pendiente', cobroConfirmado: cobrado, fechaCobro: fecha, periodoId: fecha ? M.periodoCorte(fecha).id : null,
        corteId: null, creadoAt: ahora, creadoPor: actor.usuario };
      tx.set(ref, datos); tx.set(opRef, { cobroId: ref.id, accion: 'registrar_cobro', at: ahora });
      if (vence && Array.isArray(cli.data.servicios)) { // la ficha del cliente muestra la nueva fecha (misma URL)
        const k = claveP(plataforma).replace(/-/g, ''); const sv = cli.data.servicios.map((x) => (claveP(x.plataformaNombre || x.plataforma).replace(/-/g, '') === k ? { ...x, fechaRenovacion: vence.split('-').reverse().join('/') } : x));
        if (JSON.stringify(sv) !== JSON.stringify(cli.data.servicios)) tx.set(cli.ref, { servicios: sv }, { merge: true });
      }
      auditar(tx, db, actor, { accion: 'registrar_cobro', objetivo: `${C.COB}/${ref.id}`, antes: null, despues: datos, operationId }, ahora);
      if (!esAlianza) avisar(tx, db, { para: 'alianza', allianceId: actor.allianceId, tipo: 'venta_sublicuentas', ref: ref.id, texto: `🧾 Sublicuentas registró una venta para usted\n${datos.clienteCodigo} ${datos.clienteNombre} · ${plataforma}\nPrecio al cliente: ${L$(precio)}\n${cobrado ? 'Ya está marcada como pagada.' : 'Queda pendiente de pago.'}` }, ahora);
      return { duplicado: false, cobroId: ref.id };
    });
    return ok(r);
  }

  if (accion === 'confirmar_cobros') { // lote de cobros pendientes que ya entraron (doble clic no duplica)
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(idSeguro).filter(Boolean))].slice(0, 200);
    if (!ids.length) return no(400, 'Elija los cobros.');
    const fecha = fechaOk(b.fechaCobro); if (!fecha) return no(400, 'Fecha de cobro no válida (no puede ser futura).');
    if (fecha < inicioDe(actor.allianceId)) return no(400, `La alianza cuenta desde el ${fmtIni(actor.allianceId)}: un cobro de antes no entra al corte (ese dinero ya era de Diana). Déjelo pendiente o use la fecha en que se cobró desde el inicio.`); // R228
    const opRef = db.collection(C.OPS).doc(`${actor.allianceId}_lote_${M.claveLote('confirmar_cobros', ids, actor.allianceId)}`);
    const r = await db.runTransaction(async (tx) => {
      const op = await tx.get(opRef); if (op.exists) return { duplicado: true, confirmados: 0 };
      const snaps = await Promise.all(ids.map((id) => tx.get(db.collection(C.COB).doc(id))));
      const nuevos = [];
      snaps.forEach((sn, i) => { const d = sn.exists ? sn.data() : null; if (d && d.allianceId === actor.allianceId && !d.cobroConfirmado && !d.corteId && !d.anulado) nuevos.push(ids[i]); });
      for (const id of nuevos) tx.set(db.collection(C.COB).doc(id), { cobroConfirmado: true, fechaCobro: fecha, periodoId: M.periodoCorte(fecha).id, confirmadoAt: ahora, confirmadoPor: actor.usuario }, { merge: true });
      tx.set(opRef, { accion: 'confirmar_cobros', ids: nuevos, at: ahora });
      auditar(tx, db, actor, { accion: 'confirmar_cobros', objetivo: C.COB, despues: { ids: nuevos, fechaCobro: fecha } }, ahora);
      return { duplicado: false, confirmados: nuevos.length, ignorados: ids.length - nuevos.length };
    });
    return ok(r);
  }

  if (accion === 'anular_cobro') { // venta/cobro registrado por error: se anula con motivo, nunca se borra
    const doc = await leerPropio(db, C.COB, b.cobroId, actor); if (!doc) return no(404, 'No existe.');
    if (doc.data.corteId) return no(409, 'Ese cobro ya está en un corte cerrado. Corrija con un ajuste.');
    if (doc.data.anulado) return ok({ cobroId: doc.id, duplicado: true });
    const motivo = txt(b.motivo, 200); if (!motivo) return no(400, 'Escriba el motivo.');
    await db.runTransaction(async (tx) => {
      tx.set(doc.ref, { anulado: true, anuladoPor: actor.usuario, anuladoPorTipo: actor.tipo, anuladoAt: ahora, motivoAnulacion: motivo }, { merge: true });
      auditar(tx, db, actor, { allianceId: doc.data.allianceId, accion: 'anular_cobro', objetivo: `${C.COB}/${doc.id}`, antes: { cobroConfirmado: !!doc.data.cobroConfirmado }, despues: { anulado: true }, motivo }, ahora);
    });
    return ok({ cobroId: doc.id, anulado: true });
  }

  if (accion === 'editar_costo') { // Sublicuentas corrige el costo de un cobro (antes del cierre), con motivo
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const doc = await leerPropio(db, C.COB, b.cobroId, actor); if (!doc) return no(404, 'No existe.');
    if (doc.data.corteId) return no(409, 'Ese cobro ya está en un corte cerrado. Corrija con un ajuste.');
    const motivo = txt(b.motivo, 200); if (!motivo) return no(400, 'Escriba el motivo.');
    let c; try { c = centavos(b.costo, 'Costo'); } catch (e) { return no(400, e.publico); }
    await db.runTransaction(async (tx) => {
      tx.set(doc.ref, { costoCentavos: c, costoVerificado: true, costoOrigen: 'editado', costoEditadoPor: actor.usuario, costoEditadoAt: ahora }, { merge: true });
      auditar(tx, db, actor, { allianceId: doc.data.allianceId, accion: 'editar_costo', objetivo: `${C.COB}/${doc.id}`, antes: { costoCentavos: doc.data.costoCentavos ?? null }, despues: { costoCentavos: c }, motivo }, ahora);
    });
    return ok({ cobroId: doc.id, costo: L(c) });
  }

  if (accion === 'listar_cobros') {
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    let cobros = (await leerCobros(allianceId)).filter((x) => b.incluirAnulados === true || !x.anulado);
    if (b.periodoId) cobros = cobros.filter((x) => x.periodoId === txt(b.periodoId, 12));
    if (b.pendientes === true) cobros = cobros.filter((x) => !x.cobroConfirmado);
    if (b.clienteId) cobros = cobros.filter((x) => x.clienteId === idSeguro(b.clienteId));
    return ok({ cobros: cobros.map((x) => vistaCobro(x.id, x)).sort((a, c) => String(c.fechaCobro || '9').localeCompare(String(a.fechaCobro || '9'))) });
  }

  if (accion === 'ver_corte') { // vista en vivo del corte (o la instantánea si ya se cerró)
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    let per; try { per = b.periodoId ? M.periodoPorId(b.periodoId) : perActual(allianceId); } catch (_) { return no(400, 'Corte no válido.'); }
    if (antesDelInicio(allianceId, per)) return ok({ estado: 'ANTES_DEL_INICIO', periodoId: per.id, inicioAlianza: inicioDe(allianceId), resumen: null, mensaje: `La alianza empieza el ${fmtIni(allianceId)}: no hay corte antes.` }); // R228 · las pantallas lo saltan
    const cerrado = await db.collection(C.COR).doc(`${allianceId}_${per.id}`).get();
    if (cerrado.exists) { const d = cerrado.data(); return ok({ estado: d.estado, cerradoAt: d.cerradoAt, resumen: d.resumen, instantanea: d.instantanea, integra: M.verificarInstantanea(d.instantanea), libro: d.libro || null }); }
    const { cobros, corte } = await calcular(allianceId, per.id);
    return ok({ estado: 'ABIERTO', periodoId: per.id, inicioAlianza: inicioDe(allianceId), sePuedeCerrar: hoy >= per.fin, resumen: vistaCorte(corte, cobros) });
  }

  if (accion === 'revisar_perdida') { // Sublicuentas autoriza cerrar un corte con utilidad negativa
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); let per; try { per = M.periodoPorId(b.periodoId); } catch (_) { return no(400, 'Corte no válido.'); } if (antesDelInicio(alianzaDe(), per)) return no(400, `La alianza empieza el ${fmtIni(alianzaDe())}: no hay corte antes.`);
    if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const nota = txt(b.nota, 300); if (!nota) return no(400, 'Escriba la nota de revisión.');
    await db.runTransaction(async (tx) => {
      tx.set(db.collection(C.ALZ).doc(allianceId), { perdidasRevisadas: { [per.id]: { por: actor.usuario, at: ahora, nota } } }, { merge: true });
      auditar(tx, db, actor, { allianceId, accion: 'revisar_perdida', objetivo: per.id, motivo: nota }, ahora);
    });
    return ok({ periodoId: per.id });
  }

  if (accion === 'cerrar_corte') { // Diana cierra el 15 o el último día; desde aquí cuenta como ingreso de Sublicuentas
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    let per; try { per = M.periodoPorId(b.periodoId); } catch (_) { return no(400, 'Corte no válido.'); } if (antesDelInicio(alianzaDe(), per)) return no(400, `La alianza empieza el ${fmtIni(alianzaDe())}: no hay corte antes.`);
    if (hoy < per.fin) return no(409, `Este corte se cierra el ${per.fin}.`);
    const allianceId = actor.allianceId, corteRef = db.collection(C.COR).doc(`${allianceId}_${per.id}`);
    const previo = await corteRef.get();
    if (previo.exists) { const p0 = previo.data() || {}; return ok({ duplicado: true, corteId: corteRef.id, aPagar: L(p0.aPagarCentavos), libro: p0.libro || null }); }
    const { cobros, corte } = await calcular(allianceId, per.id);
    if (corte.bloqueados.length) return res.status(409).json({ ok: false, error: `Hay ${corte.bloqueados.length} cobro(s) sin costo. Sublicuentas debe ponerles costo antes del cierre.`, resumen: vistaCorte(corte, cobros) });
    if (!corte.incluidos.length && !(corte.cargos || []).length) return no(409, 'No hay cobros confirmados en este corte.');
    const alz = await db.collection(C.ALZ).doc(allianceId).get();
    const revision = ((((alz.exists && alz.data()) || {}).perdidasRevisadas) || {})[per.id];
    if (corte.conPerdida && !revision) return res.status(409).json({ ok: false, error: 'El corte sale con pérdida. Sublicuentas debe revisarlo antes del cierre.', resumen: vistaCorte(corte, cobros) });
    const inst = M.instantanea({ ...corte, perdidaRevisada: !!revision }, { aprobadoPor: actor.usuario, aprobadoAt: ahora });
    const r = await db.runTransaction(async (tx) => {
      const ya = await tx.get(corteRef); if (ya.exists) return { duplicado: true };
      const snaps = await Promise.all(corte.incluidos.map((id) => tx.get(db.collection(C.COB).doc(id))));
      if (snaps.some((sn) => !sn.exists || sn.data().corteId)) return { error: 'Algún cobro cambió mientras cerraba. Intente de nuevo.' };
      for (const id of corte.incluidos) tx.set(db.collection(C.COB).doc(id), { corteId: corteRef.id }, { merge: true });
      tx.set(corteRef, { allianceId, periodoId: per.id, estado: 'CERRADO', cerradoAt: ahora, cerradoPor: actor.usuario, resumen: vistaCorte(corte, cobros), instantanea: inst, aPagarCentavos: corte.saldoCentavos, libro: { estado: 'pendiente' } });
      avisar(tx, db, { para: 'sublicuentas', allianceId, tipo: 'corte_cerrado', ref: corteRef.id, texto: `🧾 ${(ALZ.MARCAS[allianceId] || {}).nombre || allianceId} cerró su corte ${per.id}\nCobrado: ${L$(corte.ingresosCentavos)} · Costo: ${L$(corte.costosCentavos)}\nA pagar a Sublicuentas: ${L$(corte.saldoCentavos)}\nYa está en Finanzas › Pendientes.` }, ahora);
      auditar(tx, db, actor, { accion: 'cerrar_corte', objetivo: `${C.COR}/${corteRef.id}`, despues: { periodoId: per.id, aPagarCentavos: corte.saldoCentavos, huella: inst.huella } }, ahora);
      return { duplicado: false };
    });
    if (r.error) return no(409, r.error);
    const libro = await asentarEnLibro(db, corteRef, ahora);
    return ok({ ...r, corteId: corteRef.id, aPagar: L(corte.saldoCentavos), libro });
  }

  if (accion === 'reintentar_libro') { // Sublicuentas: si el libro falló al cerrar, se reintenta (no duplica)
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); let per; try { per = M.periodoPorId(b.periodoId); } catch (_) { return no(400, 'Corte no válido.'); } if (antesDelInicio(alianzaDe(), per)) return no(400, `La alianza empieza el ${fmtIni(alianzaDe())}: no hay corte antes.`);
    const ref = db.collection(C.COR).doc(`${allianceId}_${per.id}`);
    if (!(await ref.get()).exists) return no(404, 'No existe.');
    return ok({ libro: await asentarEnLibro(db, ref, ahora) });
  }

  if (accion === 'reportar_pago') { // Diana avisa que pagó; el dinero lo registra Sublicuentas en Pendientes con el banco real
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    let per; try { per = M.periodoPorId(b.periodoId); } catch (_) { return no(400, 'Corte no válido.'); } if (antesDelInicio(alianzaDe(), per)) return no(400, `La alianza empieza el ${fmtIni(alianzaDe())}: no hay corte antes.`);
    const ref = db.collection(C.COR).doc(`${actor.allianceId}_${per.id}`); const sn = await ref.get();
    if (!sn.exists) return no(404, 'Ese corte no está cerrado.');
    let monto; try { monto = centavos(b.monto, 'Monto'); } catch (e) { return no(400, e.publico); }
    const fecha = fechaOk(b.fecha); if (!fecha) return no(400, 'Fecha no válida.');
    const aviso = { montoCentavos: monto, fecha, referencia: txt(b.referencia, 80), por: actor.usuario, at: ahora };
    await db.runTransaction(async (tx) => {
      tx.set(ref, { pagosReportados: [...((sn.data() || {}).pagosReportados || []), aviso] }, { merge: true });
      auditar(tx, db, actor, { accion: 'reportar_pago', objetivo: `${C.COR}/${ref.id}`, despues: aviso }, ahora);
      avisar(tx, db, { para: 'sublicuentas', allianceId: actor.allianceId, tipo: 'pago_avisado', ref: ref.id, texto: `💸 Publinexthn avisa pago del corte ${per.id}: ${L$(monto)} (${fecha})${aviso.referencia ? '\nReferencia: ' + aviso.referencia : ''}\nConfírmelo en Pendientes cuando lo vea en el banco.` }, ahora);
    });
    return ok({ reportado: L(monto) });
  }

  if (accion === 'listar_cortes') {
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    const snap = await db.collection(C.COR).where('allianceId', '==', allianceId).get();
    const cortes = snap.docs.map((d) => { const x = d.data() || {}; return { id: d.id, periodoId: x.periodoId, estado: x.estado, cerradoAt: x.cerradoAt, aPagar: L(x.aPagarCentavos), reportado: L((x.pagosReportados || []).reduce((a, p) => a + p.montoCentavos, 0)), libro: (x.libro || {}).estado || null }; })
      .filter((x) => x.id.startsWith(allianceId + '_')).sort((a, c) => String(c.periodoId).localeCompare(String(a.periodoId)));
    return ok({ cortes });
  }


  // ================================================================ R215 · ETAPA D — tablero y Mi negocio
  // Todas las cuentas salen del servidor (la Web y la APK solo pintan). Ganancia de Diana = 50 % de (precio − costo)
  // de cada cobro confirmado con costo; «Cuota de liquidación» = costo + parte de Sublicuentas (lo que paga en el corte).
  if (accion === 'tablero') {
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    const todos = (await leerCobros(allianceId)).filter((x) => !x.anulado);
    const cli = (await db.collection(C.CLI).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((c) => c.allianceId === allianceId);
    const cobrados = todos.filter((x) => x.cobroConfirmado && x.fechaCobro);
    const sumarDias = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const diaSemana = new Date(hoy + 'T12:00:00Z').getUTCDay(); // lunes = inicio de semana
    const quincena = M.periodoCorte(hoy);
    const rangos = { hoy: [hoy, hoy], semana: [sumarDias(hoy, -((diaSemana + 6) % 7)), hoy], quincena: [quincena.inicio, quincena.fin], mes: [hoy.slice(0, 7) + '-01', hoy], anio: [hoy.slice(0, 4) + '-01-01', hoy] };
    const partes = (x) => { if (x.costoCentavos == null || !x.costoVerificado) return null; const u = x.ingresoCentavos - x.costoCentavos; const r = M.repartir(u); return { u, d: r.dianaCentavos, s: r.sublicuentasCentavos, c: x.costoCentavos }; };
    const kpi = ([a, z]) => {
      const xs = cobrados.filter((x) => x.fechaCobro >= a && x.fechaCobro <= z);
      let cobrado = 0, ganancia = 0, cuota = 0, sinCosto = 0;
      for (const x of xs) { cobrado += x.ingresoCentavos; const p = partes(x); if (!p) { sinCosto++; continue; } ganancia += p.d; cuota += p.c + p.s; }
      return { ventas: xs.filter((x) => x.tipo !== 'renovacion').length, renovaciones: xs.filter((x) => x.tipo === 'renovacion').length, cobrado: L(cobrado), ganancia: L(ganancia), cuota: L(cuota), sinCosto, ticket: xs.length ? L(Math.round(cobrado / xs.length)) : L(0) };
    };
    const periodos = {}; for (const k of Object.keys(rangos)) periodos[k] = { desde: rangos[k][0], hasta: rangos[k][1], ...kpi(rangos[k]) };
    // Por cliente (ranking y riesgo) y por plataforma (Mis ganancias)
    const porCli = new Map(), porPlat = new Map();
    for (const x of cobrados) {
      const p = partes(x);
      const c = porCli.get(x.clienteId) || { clienteId: x.clienteId, codigo: x.clienteCodigo, nombre: x.clienteNombre, ingreso: 0, ganancia: 0, compras: 0, primera: x.fechaCobro, ultima: x.fechaCobro };
      c.ingreso += x.ingresoCentavos; c.ganancia += p ? p.d : 0; c.compras++; if (x.fechaCobro < c.primera) c.primera = x.fechaCobro; if (x.fechaCobro > c.ultima) c.ultima = x.fechaCobro; porCli.set(x.clienteId, c);
      const k = claveP(x.plataforma);
      const q = porPlat.get(k) || { plataforma: x.plataforma, cobros: 0, ingreso: 0, costo: 0, utilidad: 0, diana: 0, sublicuentas: 0, sinCosto: 0 };
      q.cobros++; q.ingreso += x.ingresoCentavos; if (p) { q.costo += p.c; q.utilidad += p.u; q.diana += p.d; q.sublicuentas += p.s; } else q.sinCosto++; porPlat.set(k, q);
    }
    const vigente = new Set(todos.filter((x) => x.vence && x.vence >= hoy).map((x) => x.clienteId));
    // R221 · servicios de la ficha (entregados o importados del Excel) también cuentan para vencimientos
    const aYmd = (f) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(f || '')); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
    const deFicha = cli.flatMap((c) => (c.estado === 'inactivo' ? [] : (c.servicios || []).map((sv) => ({ id: sv.compraId || '', clienteId: c.id, clienteCodigo: c.codigo, clienteNombre: c.nombre, plataforma: sv.plataformaNombre || sv.plataforma, vence: aYmd(sv.fechaRenovacion), ingresoCentavos: sv.precioReferenciaCentavos || 0 })))).filter((x) => x.vence);
    for (const x of deFicha) if (x.vence >= hoy) vigente.add(x.clienteId);
    const limite = sumarDias(hoy, 7);
    // Último servicio por cliente+plataforma: vence pronto, o venció y no se renovó (en riesgo).
    const ultimo = new Map();
    for (const x of [...todos.filter((y) => !y.anulado), ...deFicha]) { if (!x.vence) continue; const k = `${x.clienteId}|${claveP(x.plataforma)}`; const u = ultimo.get(k); if (!u || x.vence > u.vence) ultimo.set(k, x); }
    const venc = [...ultimo.values()].map((x) => ({ cobroId: x.id, clienteId: x.clienteId, codigo: x.clienteCodigo, nombre: x.clienteNombre, plataforma: x.plataforma, vence: x.vence, precio: L(x.ingresoCentavos) }));
    const ranking = [...porCli.values()].map((c) => ({ ...c, ingreso: L(c.ingreso), ganancia: L(c.ganancia), _i: c.ingreso, _g: c.ganancia }));
    const top = (k) => ranking.slice().sort((a, b2) => (b2[k] - a[k]) || String(a.codigo).localeCompare(String(b2.codigo))).slice(0, 10).map(({ _i, _g, ...r }) => r);
    const pend = todos.filter((x) => !x.cobroConfirmado);
    return ok({
      hoy, periodos,
      clientes: { total: cli.length, activos: cli.filter((c) => (c.estado || 'activo') === 'activo').length, conServicioVigente: vigente.size },
      pendientesCobro: { cantidad: pend.length, monto: L(pend.reduce((a, x) => a + x.ingresoCentavos, 0)) },
      vencenPronto: venc.filter((v) => v.vence >= hoy && v.vence <= limite).sort((a, b2) => a.vence.localeCompare(b2.vence)),
      enRiesgo: venc.filter((v) => v.vence < hoy && v.vence >= sumarDias(hoy, -30)).sort((a, b2) => b2.vence.localeCompare(a.vence)),
      mejores: { porIngreso: top('_i'), porGanancia: top('_g'), porFrecuencia: top('compras'), masAntiguos: ranking.slice().sort((a, b2) => String(a.primera).localeCompare(String(b2.primera))).slice(0, 10).map(({ _i, _g, ...r }) => r) },
      porPlataforma: [...porPlat.values()].sort((a, b2) => b2.ingreso - a.ingreso).map((q) => ({ ...q, ingreso: L(q.ingreso), costo: L(q.costo), utilidad: L(q.utilidad), diana: L(q.diana), sublicuentas: L(q.sublicuentas) })),
    });
  }

  if (accion === 'mi_negocio') {
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const sn = await db.collection(C.ALZ).doc(allianceId).get(); const d = (sn.exists && sn.data()) || {};
    const costos = Object.values(d.costos || {}).map((c) => ({ plataforma: c.plataforma, costo: L(c.costoCentavos) })).sort((a, b2) => String(a.plataforma).localeCompare(String(b2.plataforma)));
    return ok({ marca: ALZ.MARCAS[allianceId].nombre, perfil: { lema: 'Tu pantalla, tu mundo', contacto: ALZ.MARCAS[allianceId].telefono || '', horario: '', correo: '', ...(d.perfil || {}) }, costos, mediosPago: d.mediosPago || { lista: [], autorizado: false } });
  }

  // R232 · Logo y personaje propios de la alianza: Diana (o Sublicuentas por ella) los cambia en «Mi negocio».
  // Se guardan aparte (alianza_marcas/{id}), se sirven por URL con versión y salen en el portal, la APK y las fichas.
  if (accion === 'ver_marca') {
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.');
    const sn = await db.collection('alianza_marcas').doc(aid).get(); const d = (sn.exists && sn.data()) || {};
    const v = encodeURIComponent(String(d.actualizadoAt || ''));
    return ok({ logo: d.logo ? `/api/alianza?marca=${aid}&img=logo&v=${v}` : '', personaje: d.personaje ? `/api/alianza?marca=${aid}&img=personaje&v=${v}` : '' });
  }
  if (accion === 'guardar_marca') {
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.');
    const cambios = {};
    for (const k of ['logo', 'personaje']) {
      if (b[k] === undefined) continue;
      if (b[k] === null || b[k] === '') { cambios[k] = null; continue; } // volver a la imagen original
      const t = String(b[k]);
      if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(t)) return no(400, 'La imagen debe ser PNG, JPG o WEBP.');
      if (t.length > 420000) return no(400, 'La imagen es muy pesada (máximo ≈300 KB).');
      cambios[k] = t;
    }
    if (!Object.keys(cambios).length) return no(400, 'Elija una imagen.');
    const ref = db.collection('alianza_marcas').doc(aid);
    await db.runTransaction(async (tx) => {
      tx.set(ref, { ...cambios, allianceId: aid, actualizadoAt: ahora, por: actor.usuario }, { merge: true });
      auditar(tx, db, actor, { allianceId: aid, accion: 'guardar_marca', objetivo: `alianza_marcas/${aid}`, despues: Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, v ? 'imagen nueva' : 'original'])) }, ahora);
    });
    return ok({ guardado: Object.keys(cambios) });
  }

  if (accion === 'guardar_negocio') { // Diana: contacto, horario, correo y lema de su marca (los medios de cobro esperan autorización)
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    const p = b.perfil || {};
    const tel = telefono(p.contacto); if (tel === null) return no(400, 'WhatsApp no válido.');
    const correo = txt(p.correo, 120); if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return no(400, 'Correo no válido.');
    const perfil = { lema: txt(p.lema, 80) || 'Tu pantalla, tu mundo', contacto: tel, horario: txt(p.horario, 120), correo };
    const ref = db.collection(C.ALZ).doc(actor.allianceId);
    await db.runTransaction(async (tx) => {
      const sn = await tx.get(ref); const antes = ((sn.exists && sn.data()) || {}).perfil || null;
      tx.set(ref, { perfil, actualizadoAt: ahora }, { merge: true });
      auditar(tx, db, actor, { accion: 'guardar_negocio', objetivo: `${C.ALZ}/${actor.allianceId}`, antes, despues: perfil }, ahora);
    });
    return ok({ perfil });
  }


  // ================================================================ R216 · ETAPA D completa — pedidos/entregas, combos, analítica, reportes
  const ESTADOS_PEDIDO = ['SOLICITADO', 'EN_PROCESO', 'ENTREGADO', 'INCIDENCIA', 'RESUELTO', 'RECHAZADO'];
  const vistaPedido = (id, d) => ({ id, codigo: d.codigo, clienteId: d.clienteId, clienteCodigo: d.clienteCodigo, clienteNombre: d.clienteNombre, plataforma: d.plataforma, tipo: d.tipo, nota: d.nota || '', cuentaCompleta: !!d.cuentaCompleta,
    estado: d.estado, cuentaRef: d.cuentaRef || '', respuesta: d.respuesta || '', incidencia: d.incidencia || '', creadoAt: d.creadoAt, actualizadoAt: d.actualizadoAt || d.creadoAt, historial: d.historial || [] });

  if (accion === 'crear_pedido') { // Diana pide a Sublicuentas una cuenta/perfil para su cliente
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    const operationId = idSeguro(b.operationId); if (!operationId || operationId.length < 8) return no(400, 'Falta operationId.');
    const plataforma = txt(b.plataforma, 60); if (!claveP(plataforma)) return no(400, 'Escriba el servicio.');
    const completa = b.cuentaCompleta === true || /\(cuenta completa\)\s*$/i.test(plataforma); // R272 · igual que Sublichat HQ
    const paraMi = completa && !b.clienteId;
    const cli = paraMi ? { id: '', data: { codigo: '', nombre: 'Para Diana (vender perfiles)' } } : await leerPropio(db, C.CLI, b.clienteId, actor); if (!cli) return no(404, 'Cliente no existe.');
    const opRef = db.collection(C.OPS).doc(`${actor.allianceId}_${operationId}`), alzRef = db.collection(C.ALZ).doc(actor.allianceId);
    const r = await db.runTransaction(async (tx) => {
      const op = await tx.get(opRef); if (op.exists) return { duplicado: true, ...(op.data() || {}) };
      const alz = await tx.get(alzRef); const n = Number(((alz.exists && alz.data()) || {}).contadorPedidos || 0) + 1;
      const ref = db.collection(C.PED).doc(); const codigo = `PED-${String(n).padStart(4, '0')}`;
      const datos = { allianceId: actor.allianceId, codigo, clienteId: cli.id, clienteCodigo: cli.data.codigo, clienteNombre: cli.data.nombre, plataforma, tipo: b.tipo === 'renovacion' ? 'renovacion' : 'nueva',
        ...(completa ? { cuentaCompleta: true } : {}),
        nota: txt(b.nota, 300), estado: 'SOLICITADO', creadoAt: ahora, creadoPor: actor.usuario, historial: [{ estado: 'SOLICITADO', at: ahora, por: actor.usuario }] };
      tx.set(ref, datos); tx.set(alzRef, { contadorPedidos: n }, { merge: true }); tx.set(opRef, { pedidoId: ref.id, codigo, accion: 'crear_pedido', at: ahora });
      auditar(tx, db, actor, { accion: 'crear_pedido', objetivo: `${C.PED}/${ref.id}`, despues: datos, operationId }, ahora);
      avisar(tx, db, { para: 'sublicuentas', allianceId: actor.allianceId, tipo: 'pedido_nuevo', ref: ref.id, texto: `🛒 Pedido ${codigo} de Publinexthn\n${datos.clienteCodigo} ${datos.clienteNombre}\n${plataforma} · ${datos.tipo === 'renovacion' ? 'renovación' : 'nueva'}${datos.nota ? '\nNota: ' + datos.nota : ''}` }, ahora);
      return { duplicado: false, pedidoId: ref.id, codigo };
    });
    return ok(r);
  }

  if (accion === 'listar_pedidos') {
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    let xs = (await db.collection(C.PED).where('allianceId', '==', allianceId).get()).docs.map((d) => vistaPedido(d.id, d.data() || {}));
    if (b.estado) xs = xs.filter((x) => x.estado === txt(b.estado, 20));
    xs.sort((a, c) => String(c.actualizadoAt).localeCompare(String(a.actualizadoAt)));
    const conteo = {}; for (const e of ESTADOS_PEDIDO) conteo[e] = 0; for (const x of xs) conteo[x.estado] = (conteo[x.estado] || 0) + 1;
    return ok({ pedidos: xs, conteo });
  }

  if (accion === 'actualizar_pedido' || accion === 'reportar_incidencia') {
    const doc = await leerPropio(db, C.PED, b.id, actor); if (!doc) return no(404, 'No existe.');
    const d = doc.data; let cambio;
    if (accion === 'reportar_incidencia') { // Diana: algo falló con lo entregado
      const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
      if (!['ENTREGADO', 'RESUELTO'].includes(d.estado)) return no(409, 'Solo se reporta una incidencia de un pedido entregado.');
      const detalle = txt(b.detalle, 300); if (!detalle) return no(400, 'Explique qué pasó.');
      cambio = { estado: 'INCIDENCIA', incidencia: detalle };
    } else { // Sublicuentas atiende el pedido (sin claves: la cuenta va como referencia; la ficha sale por el motor de fichas)
      const bloqueo = soloSub(); if (bloqueo) return bloqueo;
      const estado = txt(b.estado, 20);
      const PASOS = { SOLICITADO: ['EN_PROCESO', 'ENTREGADO', 'RECHAZADO'], EN_PROCESO: ['ENTREGADO', 'RECHAZADO'], INCIDENCIA: ['EN_PROCESO', 'RESUELTO'], ENTREGADO: [], RESUELTO: [], RECHAZADO: [] };
      if (!(PASOS[d.estado] || []).includes(estado)) return no(409, `No se puede pasar de ${d.estado} a ${estado || '—'}.`);
      const cuentaRef = txt(b.cuentaRef, 120), respuesta = txt(b.respuesta, 300);
      if (estado === 'ENTREGADO' && !cuentaRef) return no(400, 'Indique la cuenta entregada (referencia, sin claves).');
      if (estado === 'RECHAZADO' && !respuesta) return no(400, 'Explique por qué se rechaza.');
      if (/contrase|clave|password|pin\b/i.test(cuentaRef)) return no(400, 'No escriba claves aquí: la ficha las entrega de forma segura.');
      cambio = { estado, ...(cuentaRef ? { cuentaRef } : {}), ...(respuesta ? { respuesta } : {}) };
    }
    await db.runTransaction(async (tx) => {
      tx.set(doc.ref, { ...cambio, actualizadoAt: ahora, historial: [...(d.historial || []), { estado: cambio.estado, at: ahora, por: actor.usuario }] }, { merge: true });
      auditar(tx, db, actor, { allianceId: d.allianceId, accion, objetivo: `${C.PED}/${doc.id}`, antes: { estado: d.estado }, despues: cambio }, ahora);
      const ET = { EN_PROCESO: '⏳ en proceso', ENTREGADO: '✅ entregado', RESUELTO: '✅ resuelto', RECHAZADO: '❌ rechazado', INCIDENCIA: '⚠️ con problema' };
      if (accion === 'reportar_incidencia') avisar(tx, db, { para: 'sublicuentas', allianceId: d.allianceId, tipo: 'incidencia', ref: doc.id, texto: `⚠️ Problema en el pedido ${d.codigo} (Publinexthn)\n${d.clienteCodigo} ${d.clienteNombre} · ${d.plataforma}\n${cambio.incidencia}` }, ahora);
      else avisar(tx, db, { para: 'alianza', allianceId: d.allianceId, tipo: 'pedido_estado', ref: doc.id, texto: `Pedido ${d.codigo} ${ET[cambio.estado] || cambio.estado}\n${d.clienteCodigo} ${d.clienteNombre} · ${d.plataforma}${cambio.cuentaRef ? '\nCuenta: ' + cambio.cuentaRef : ''}${cambio.respuesta ? '\nSublicuentas: ' + cambio.respuesta : ''}` }, ahora);
    });
    return ok({ id: doc.id, estado: cambio.estado });
  }

  const costosTabla = async (allianceId) => { const sn = await db.collection(C.ALZ).doc(allianceId).get(); return ((sn.exists && sn.data()) || {}).costos || {}; };
  const evaluarCombo = (d, tabla) => {
    const items = (d.items || []).map((p) => { const c = tabla[claveP(p)]; return { plataforma: p, costoCentavos: c ? c.costoCentavos : null }; });
    const completo = items.length > 0 && items.every((i) => i.costoCentavos != null);
    const costo = completo ? items.reduce((a, i) => a + i.costoCentavos, 0) : null;
    const r = completo ? M.repartir(d.precioCentavos - costo) : null;
    return { items: items.map((i) => ({ plataforma: i.plataforma, costo: L(i.costoCentavos) })), costoValidado: completo, costoCentavos: costo, costo: L(costo), ganancia: completo ? L(d.precioCentavos - costo) : null, parteDiana: r ? L(r.dianaCentavos) : null, parteSublicuentas: r ? L(r.sublicuentasCentavos) : null };
  };

  if (accion === 'listar_combos') {
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    const tabla = await costosTabla(allianceId);
    const combos = (await db.collection(C.COM).where('allianceId', '==', allianceId).get()).docs.map((x) => ({ id: x.id, ...(x.data() || {}) }))
      .filter((c) => !c.archivado || b.todos === true).map((c) => ({ id: c.id, nombre: c.nombre, precio: L(c.precioCentavos), campana: c.campana || '', hasta: c.hasta || null, archivado: !!c.archivado, ...evaluarCombo(c, tabla) }))
      .sort((a, c) => String(a.nombre).localeCompare(String(c.nombre)));
    return ok({ combos });
  }

  if (accion === 'guardar_combo' || accion === 'archivar_combo') {
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    if (accion === 'archivar_combo') {
      const doc = await leerPropio(db, C.COM, b.id, actor); if (!doc) return no(404, 'No existe.');
      await db.runTransaction(async (tx) => { tx.set(doc.ref, { archivado: true, actualizadoAt: ahora }, { merge: true }); auditar(tx, db, actor, { accion, objetivo: `${C.COM}/${doc.id}` }, ahora); });
      return ok({ id: doc.id });
    }
    const nombre = txt(b.nombre, 60); if (!nombre) return no(400, 'Escriba el nombre del combo.');
    const items = [...new Set((Array.isArray(b.items) ? b.items : []).map((p) => txt(p, 60)).filter((p) => claveP(p)))].slice(0, 8);
    if (items.length < 2) return no(400, 'Un combo lleva al menos 2 servicios.');
    let precio; try { precio = centavos(b.precio, 'Precio'); } catch (e) { return no(400, e.publico); }
    if (!(precio > 0)) return no(400, 'Escriba el precio.');
    const hasta = b.hasta ? txt(b.hasta, 10) : null; if (hasta) { try { M.periodoCorte(hasta); } catch (_) { return no(400, 'Fecha no válida.'); } }
    const datos = { allianceId: actor.allianceId, nombre, items, precioCentavos: precio, campana: txt(b.campana, 60), hasta, archivado: false, actualizadoAt: ahora };
    let ref, antes = null;
    if (b.id) { const doc = await leerPropio(db, C.COM, b.id, actor); if (!doc) return no(404, 'No existe.'); ref = doc.ref; antes = doc.data; } else ref = db.collection(C.COM).doc();
    await db.runTransaction(async (tx) => { tx.set(ref, antes ? datos : { ...datos, creadoAt: ahora }, { merge: true }); auditar(tx, db, actor, { accion, objetivo: `${C.COM}/${ref.id}`, antes, despues: datos }, ahora); });
    return ok({ id: ref.id, ...evaluarCombo(datos, await costosTabla(actor.allianceId)) });
  }

  if (accion === 'analitica') { // tendencias por mes, canales, ticket, nuevas vs renovaciones y comparación de períodos
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    const cob = (await leerCobros(allianceId)).filter((x) => !x.anulado && x.cobroConfirmado && x.fechaCobro);
    const meses = []; { const [y, m] = hoy.split('-').map(Number); for (let i = 5; i >= 0; i--) { const d = new Date(Date.UTC(y, m - 1 - i, 1)); meses.push(d.toISOString().slice(0, 7)); } }
    const agregar = (xs) => { let c = 0, g = 0, n = 0, r = 0; for (const x of xs) { c += x.ingresoCentavos; if (x.costoCentavos != null && x.costoVerificado) g += M.repartir(x.ingresoCentavos - x.costoCentavos).dianaCentavos; if (x.tipo === 'renovacion') r++; else n++; } return { cobradoC: c, gananciaC: g, nuevas: n, renovaciones: r, cobros: xs.length, ticketC: xs.length ? Math.round(c / xs.length) : 0 }; };
    const fmt = (a) => ({ cobrado: L(a.cobradoC), ganancia: L(a.gananciaC), nuevas: a.nuevas, renovaciones: a.renovaciones, cobros: a.cobros, ticket: L(a.ticketC), cobradoNum: a.cobradoC / 100, gananciaNum: a.gananciaC / 100 });
    const porMes = meses.map((mm) => ({ mes: mm, ...fmt(agregar(cob.filter((x) => x.fechaCobro.startsWith(mm)))) }));
    const mesAct = hoy.slice(0, 7), diaHoy = +hoy.slice(8, 10), mesAnt = meses[4];
    // Comparación justa: mes actual hasta hoy contra el mismo tramo del mes anterior.
    const act = agregar(cob.filter((x) => x.fechaCobro.startsWith(mesAct))), ant = agregar(cob.filter((x) => x.fechaCobro.startsWith(mesAnt) && +x.fechaCobro.slice(8, 10) <= diaHoy));
    const varPct = (a, z) => (z ? Math.round(((a - z) / z) * 1000) / 10 : null);
    const canales = {}; for (const x of cob.filter((y) => y.fechaCobro.startsWith(mesAct))) { const k = x.canal || 'sin dato'; canales[k] = canales[k] || []; canales[k].push(x); }
    return ok({ porMes, comparacion: { actual: fmt(act), anterior: fmt(ant), hastaDia: diaHoy, variacionCobrado: varPct(act.cobradoC, ant.cobradoC), variacionGanancia: varPct(act.gananciaC, ant.gananciaC) },
      canales: Object.entries(canales).map(([k, xs]) => ({ canal: k, ...fmt(agregar(xs)) })).sort((a, c) => c.cobradoNum - a.cobradoNum) });
  }

  if (accion === 'reporte') { // filas listas para Excel/PDF; el navegador solo las da formato
    const allianceId = alianzaDe(); if (!allianceId) return no(400, 'Falta alianza.');
    const tipo = txt(b.tipo, 20), desde = txt(b.desde, 10) || '0000-00-00', hasta = txt(b.hasta, 10) || '9999-99-99';
    const plat = b.plataforma ? claveP(b.plataforma) : '', cliId = b.clienteId ? idSeguro(b.clienteId) : '';
    if (tipo === 'cobros' || tipo === 'costos') {
      const xs = (await leerCobros(allianceId)).filter((x) => !x.anulado && x.cobroConfirmado && x.fechaCobro >= desde && x.fechaCobro <= hasta && (!plat || claveP(x.plataforma) === plat) && (!cliId || x.clienteId === cliId))
        .sort((a, c) => a.fechaCobro.localeCompare(c.fechaCobro));
      const filas = xs.map((x) => { const ok2 = x.costoCentavos != null && x.costoVerificado; const r = ok2 ? M.repartir(x.ingresoCentavos - x.costoCentavos) : null;
        return { fecha: x.fechaCobro, cliente: `${x.clienteCodigo} ${x.clienteNombre}`, servicio: x.plataforma, tipo: x.tipo === 'renovacion' ? 'Renovación' : 'Nueva', canal: x.canal || '', vence: x.vence || '', precio: x.ingresoCentavos / 100,
          costo: ok2 ? x.costoCentavos / 100 : null, ganancia: ok2 ? (x.ingresoCentavos - x.costoCentavos) / 100 : null, diana: r ? r.dianaCentavos / 100 : null, sublicuentas: r ? r.sublicuentasCentavos / 100 : null, corte: x.periodoId || '', cerrado: x.corteId ? 'Sí' : 'No' }; });
      const sum = (k) => Math.round(filas.reduce((a, f) => a + (f[k] || 0) * 100, 0)) / 100;
      return ok({ tipo, filas, totales: { precio: sum('precio'), costo: sum('costo'), ganancia: sum('ganancia'), diana: sum('diana'), sublicuentas: sum('sublicuentas'), sinCosto: filas.filter((f) => f.costo == null).length } });
    }
    if (tipo === 'cortes') {
      const xs = (await db.collection(C.COR).where('allianceId', '==', allianceId).get()).docs.map((d) => d.data() || {}).filter((x) => x.allianceId === allianceId && x.periodoId >= desde.slice(0, 7) && x.periodoId.slice(0, 7) <= hasta.slice(0, 7));
      return ok({ tipo, filas: xs.sort((a, c) => a.periodoId.localeCompare(c.periodoId)).map((x) => { const t = (x.instantanea || {}).totales || {}; return { corte: x.periodoId, cerrado: M.hoyHN(new Date(x.cerradoAt)), cobrado: (t.ingresosCentavos || 0) / 100, costo: (t.costosCentavos || 0) / 100, ganancia: (t.utilidadCentavos || 0) / 100, diana: (t.dianaCentavos || 0) / 100, sublicuentas: (t.sublicuentasCentavos || 0) / 100, aPagar: (x.aPagarCentavos || 0) / 100, avisado: (x.pagosReportados || []).reduce((a, p) => a + p.montoCentavos, 0) / 100, huella: String((x.instantanea || {}).huella || '').slice(0, 12) }; }) });
    }
    if (tipo === 'clientes') {
      const cl = (await db.collection(C.CLI).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((c) => c.allianceId === allianceId);
      const cob = (await leerCobros(allianceId)).filter((x) => !x.anulado && x.cobroConfirmado);
      return ok({ tipo, filas: cl.sort((a, c) => String(a.codigo).localeCompare(String(c.codigo))).map((c) => { const xs = cob.filter((x) => x.clienteId === c.id); const venc = xs.map((x) => x.vence).filter(Boolean).sort();
        return { codigo: c.codigo, nombre: c.nombre, estado: c.estado === 'inactivo' ? 'Inactivo' : 'Activo', compras: xs.length, total: xs.reduce((a, x) => a + x.ingresoCentavos, 0) / 100, ultimoCobro: xs.map((x) => x.fechaCobro).sort().pop() || '', proximoVence: venc.filter((v) => v >= hoy)[0] || '' }; }) });
    }
    return no(400, 'Reporte desconocido.');
  }

  // ================================================================ R220 · ETAPA G — medios de pago y fichas con la marca
  const canonPlat = (p) => claveP(p).replace(/-/g, '').replace(/^max$/, 'hbomax').replace(/^disney$/, 'disneyp').replace(/^prime$/, 'primevideo').replace(/^youtubepremium$/, 'youtube').replace(/^paramount$/, 'paramount');
  const dmy = (ymd) => { const [y, m, d] = String(ymd).split('-'); return `${d}/${m}/${y}`; };
  const RE_IDENTIDAD = /\b\d{4}[-\s]?\d{4}[-\s]?\d{5}\b/; // número de identidad hondureño: nunca se guarda

  // R229 · los mismos logos de bancos y billeteras que usa Sublicuentas (biblioteca /assets/metodos-pago-sprite.jpg)
  function logoBanco(k, nombre) {
    const LOGOS = ['tigo', 'atlantida', 'bac', 'ficohsa', 'davivienda', 'banpais', 'tengo', 'occidente'];
    if (LOGOS.includes(String(k || ''))) return String(k);
    const n = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return (n.includes('tigo') && 'tigo') || (n.includes('atlantida') && 'atlantida') || ((/\bbac\b|credomatic/.test(n)) && 'bac') || (n.includes('ficohsa') && 'ficohsa') || (n.includes('davivienda') && 'davivienda') || (n.includes('banpais') && 'banpais') || (/\btengo\b/.test(n) && 'tengo') || (n.includes('occidente') && 'occidente') || 'custom';
  }
  if (accion === 'guardar_medios_pago') { // Diana: SUS cuentas para que sus clientes le paguen; se muestran solo con su autorización
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    const lista = [];
    for (const m of (Array.isArray(b.medios) ? b.medios : []).slice(0, 8)) {
      const nombre = txt(m.nombre, 60), titular = txt(m.titular, 80), cuenta = txt(m.cuenta, 40);
      if (!nombre && !cuenta) continue;
      if (!nombre || !cuenta) return no(400, 'Cada medio lleva banco o billetera y número.');
      if (!/^[0-9 -]{4,40}$/.test(cuenta)) return no(400, 'El número de cuenta solo lleva números y guiones.');
      if (RE_IDENTIDAD.test(`${cuenta} ${titular} ${m.nota || ''}`)) return no(400, 'No escriba números de identidad: no se guardan.');
      lista.push({ nombre, titular: titular || 'Publinexthn', cuenta, terceros: m.terceros === true, nota: txt(m.nota, 120), logoKey: logoBanco(m.logoKey, nombre) });
    }
    if (lista.length && b.autorizo !== true) return no(400, 'Marque la autorización para mostrar estas cuentas en sus fichas.');
    const ref = db.collection(C.ALZ).doc(actor.allianceId);
    const datos = { lista, autorizado: lista.length > 0, autorizadoAt: lista.length ? ahora : null, autorizadoPor: lista.length ? actor.usuario : null };
    await db.runTransaction(async (tx) => {
      tx.set(ref, { mediosPago: datos }, { merge: true });
      // En la bitácora no van números completos.
      auditar(tx, db, actor, { accion: 'guardar_medios_pago', objetivo: `${C.ALZ}/${actor.allianceId}`, despues: { medios: lista.map((x) => `${x.nombre} ••••${x.cuenta.replace(/\D/g, '').slice(-4)}${x.terceros ? ' (tercero)' : ''}`), autorizado: datos.autorizado } }, ahora);
    });
    return ok({ medios: lista.length, autorizado: datos.autorizado });
  }

  if (accion === 'entregar_servicio') { // Sublicuentas entrega el pedido CON el acceso: va a la ficha del cliente, nunca al pedido ni a avisos
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const ped = await leerPropio(db, C.PED, b.pedidoId, actor); if (!ped) return no(404, 'Pedido no existe.');
    if (!['SOLICITADO', 'EN_PROCESO'].includes(ped.data.estado)) return no(409, 'Ese pedido ya no está por entregar.');
    const correo = txt(b.correo, 120), clave = String(b.clave == null ? '' : b.clave).slice(0, 120), perfil = txt(b.perfil, 60), pin = txt(b.pin, 12);
    const venceYmd = txt(b.vence, 10); try { M.periodoCorte(venceYmd); } catch (_) { return no(400, 'Fecha de vencimiento no válida.'); }
    if (!correo && !perfil) return no(400, 'Escriba al menos el correo o el perfil.');
    const cuentaRef = txt(b.cuentaRef, 120) || `${ped.data.plataforma}${perfil ? ' · perfil ' + perfil : ''}`;
    if (/contrase|clave|password|\bpin\b/i.test(cuentaRef)) return no(400, 'La referencia no lleva claves.');
    const cliRef = db.collection(C.CLI).doc(ped.data.clienteId);
    const r = await db.runTransaction(async (tx) => {
      const cs = await tx.get(cliRef); const pd = await tx.get(ped.ref);
      if (!cs.exists || (cs.data() || {}).allianceId !== ped.data.allianceId) return { error: 'Cliente no existe.' };
      if (!['SOLICITADO', 'EN_PROCESO'].includes((pd.data() || {}).estado)) return { error: 'Ese pedido ya fue atendido.' };
      const cd = cs.data() || {};
      const servicios = Array.isArray(cd.servicios) ? cd.servicios.slice() : [];
      const nuevo = { compraId: ped.id, plataforma: canonPlat(ped.data.plataforma) || ped.data.plataforma, plataformaNombre: ped.data.plataforma, fechaRenovacion: dmy(venceYmd), correo, clave, perfil, nombrePerfil: perfil || cd.nombre, pinPerfil: pin, dispositivo: txt(b.dispositivo, 10), entregadoAt: ahora };
      // Renovación del mismo servicio: se actualiza la misma ficha (no se duplica).
      const i = servicios.findIndex((s) => s.plataforma === nuevo.plataforma && (ped.data.tipo === 'renovacion' || s.compraId === ped.id));
      if (i >= 0) servicios[i] = { ...servicios[i], ...nuevo, compraId: servicios[i].compraId }; else servicios.push(nuevo);
      let token = cd.tokenAcceso;
      if (!token) { token = require('crypto').randomBytes(16).toString('base64url'); tx.set(db.collection('enlaces').doc(token), { tipo: 'beneficiario', beneficiarioKey: 'titular', coleccion: C.CLI, allianceId: ped.data.allianceId, clienteId: cliRef.id, activo: true, creadoAt: ahora }); }
      tx.set(cliRef, { servicios, tokenAcceso: token, actualizadoAt: ahora }, { merge: true });
      tx.set(ped.ref, { estado: 'ENTREGADO', cuentaRef, actualizadoAt: ahora, historial: [...((pd.data() || {}).historial || []), { estado: 'ENTREGADO', at: ahora, por: actor.usuario }] }, { merge: true });
      // Bitácora y aviso SIN correo ni clave.
      auditar(tx, db, actor, { allianceId: ped.data.allianceId, accion: 'entregar_servicio', objetivo: `${C.PED}/${ped.id}`, antes: { estado: (pd.data() || {}).estado }, despues: { estado: 'ENTREGADO', cuentaRef, vence: venceYmd, conCorreo: !!correo, conClave: !!clave } }, ahora);
      avisar(tx, db, { para: 'alianza', allianceId: ped.data.allianceId, tipo: 'pedido_estado', ref: ped.id, texto: `Pedido ${ped.data.codigo} ✅ entregado\n${ped.data.clienteCodigo} ${ped.data.clienteNombre} · ${ped.data.plataforma}\nVence: ${dmy(venceYmd)}\nLa ficha con su marca ya está lista: envíela desde Mis clientes.` }, ahora);
      return { token };
    });
    if (r.error) return no(409, r.error);
    return ok({ entregado: true, token: r.token });
  }

  if (accion === 'ficha_cliente') { // enlace de la ficha + servicios SIN claves (Diana la comparte por WhatsApp)
    const doc = await leerPropio(db, C.CLI, b.id, actor); if (!doc) return no(404, 'No existe.');
    const d = doc.data;
    const enl = d.tokenAcceso ? await db.collection('enlaces').doc(d.tokenAcceso).get() : null;
    const activo = !!(enl && enl.exists && (enl.data() || {}).activo !== false);
    return ok({ token: activo ? d.tokenAcceso : null, servicios: (d.servicios || []).map((s) => ({ plataforma: s.plataformaNombre || s.plataforma, vence: s.fechaRenovacion, conAcceso: !!(s.correo || s.clave) })) });
  }

  if (accion === 'revocar_ficha') { // cambia el enlace: el anterior deja de abrir
    const doc = await leerPropio(db, C.CLI, b.id, actor); if (!doc) return no(404, 'No existe.');
    if (!doc.data.tokenAcceso) return no(404, 'Ese cliente no tiene ficha.');
    const nuevo = require('crypto').randomBytes(16).toString('base64url');
    await db.runTransaction(async (tx) => {
      tx.set(db.collection('enlaces').doc(doc.data.tokenAcceso), { activo: false, revocadoAt: ahora }, { merge: true });
      tx.set(db.collection('enlaces').doc(nuevo), { tipo: 'beneficiario', beneficiarioKey: 'titular', coleccion: C.CLI, allianceId: doc.data.allianceId, clienteId: doc.id, activo: true, creadoAt: ahora });
      tx.set(doc.ref, { tokenAcceso: nuevo }, { merge: true });
      auditar(tx, db, actor, { allianceId: doc.data.allianceId, accion: 'revocar_ficha', objetivo: `${C.CLI}/${doc.id}` }, ahora);
    });
    return ok({ token: nuevo });
  }


  // ================================================================ R221 · ETAPA H — sorteos de Publinexthn (solo sus clientes)
  // Boletos calculados desde los cobros CONFIRMADOS de la alianza (no se guardan aparte): un cobro = N boletos, sin duplicar.
  // Antes de publicar un sorteo ligado a compras, Sublicuentas revisa y aprueba las condiciones. El sorteo usa azar
  // criptográfico y deja huella (lista de boletos + número elegido) para auditarlo; no se repite.
  const reglasSorteo = M.reglasSorteo, boletosDe = M.boletosSorteo; // R221 · misma regla en la ficha pública (api/sorteos.js)
  const vistaSorteo = (id, s, bol, completo) => ({ id, codigo: s.codigo, titulo: s.titulo, descripcion: s.descripcion || '', condiciones: s.condiciones || '', premio: SST.premio(s.premio || {}), ...SST.estilo(s), fechaInicio: s.fechaInicio, fechaFin: s.fechaFin, editado: s.editado || null,
    reglas: { ...reglasSorteo(s.reglas), montoMinimo: L(reglasSorteo(s.reglas).montoMinimoCentavos) }, estado: s.estado, aprobacion: s.aprobacion || null, totalBoletos: bol.length, participantes: new Set(bol.map((x) => x.clienteId)).size,
    ganador: s.ganador ? (completo ? s.ganador : { nombre: String(s.ganador.clienteNombre || '').split(' ')[0], codigo: s.ganador.codigo }) : null, auditoria: completo && s.auditoria ? s.auditoria : null, anulado: s.anulado || null });

  if (accion === 'guardar_sorteo') { // Diana arma su sorteo (borrador hasta que Sublicuentas lo apruebe). R222 · Sublicuentas
    // también lo crea o lo edita: lo suyo queda aprobado de una vez y puede editar aun publicado (no después de sortear).
    const titulo = txt(b.titulo, 100); if (!titulo) return no(400, 'Escriba el título.');
    const condiciones = txt(b.condiciones, 2000); if (condiciones.length < 30) return no(400, 'Escriba las condiciones completas (quién participa, cómo se gana boletos, fechas, premio y cómo se entrega).');
    // R229 · premio de cualquier tipo (cuenta o perfil de cualquier plataforma, descuento %, descuento fijo, días extra, combo, personalizado)
    const premio = SST.premio(b.premio || {}); if (!premio.nombre) return no(400, 'Escriba el premio.');
    const tp = SST.TIPOS_PREMIO[premio.tipo]; if (tp.valor && !premio.valor) return no(400, `Escriba ${tp.valor.toLowerCase()} del premio.`);
    if (tp.usaPlataforma && premio.tipo !== 'dias_extra' && !premio.plataforma) return no(400, 'Escriba la plataforma o cuenta del premio.');
    let look = SST.estilo(b); // tema + emoji (si no vienen, se conservan los de antes)
    const fi = txt(b.fechaInicio, 10), ff = txt(b.fechaFin, 10);
    try { M.periodoCorte(fi); M.periodoCorte(ff); } catch (_) { return no(400, 'Fechas no válidas.'); }
    if (ff < fi) return no(400, 'La fecha final es anterior a la inicial.');
    let minimo = 0; try { minimo = b.montoMinimo ? centavos(b.montoMinimo, 'Monto mínimo') : 0; } catch (e) { return no(400, e.publico); }
    const datos = { allianceId: actor.allianceId, titulo, descripcion: txt(b.descripcion, 600), condiciones, premio, ...look, fechaInicio: fi, fechaFin: ff, reglas: reglasSorteo({ ...(b.reglas || {}), montoMinimoCentavos: minimo }), actualizadoAt: ahora };
    let ref, antes = null, deFondo = false;
    if (b.id) {
      const doc = await leerPropio(db, C.SOR, b.id, actor); if (!doc) return no(404, 'No existe.');
      if (['sorteado', 'anulado'].includes(doc.data.estado)) return no(409, 'Un sorteo realizado o anulado ya no se cambia.');
      ref = doc.ref; antes = doc.data;
      look = SST.estilo({ tema: b.tema != null ? b.tema : antes.tema, emoji: b.emoji != null ? b.emoji : antes.emoji }); Object.assign(datos, look);
      // R229 · Siempre editable. Título, descripción, tema y emoji se cambian sin más. Si cambian premio, condiciones,
      // reglas o fechas, lo de Diana vuelve a revisión de Sublicuentas. Con boletos ya emitidos no se cambian reglas ni el inicio.
      const pA = SST.premio(antes.premio || {});
      deFondo = condiciones !== String(antes.condiciones || '') || fi !== antes.fechaInicio || ff !== antes.fechaFin
        || JSON.stringify(datos.reglas) !== JSON.stringify(reglasSorteo(antes.reglas)) || ['tipo', 'valor', 'plataforma', 'nombre', 'descripcion'].some((k) => String(premio[k]) !== String(pA[k]));
      if (antes.estado === 'activo' && deFondo && antes.fechaFin < hoy) return no(409, 'Ese sorteo ya terminó: solo se cambian título, emoji, tema o descripción. Realícelo o anúlelo.');
      if (antes.estado === 'activo' && ff !== antes.fechaFin && ff < hoy) return no(400, 'La fecha final no puede quedar antes de hoy en un sorteo publicado.');
      if (antes.estado === 'activo' && (fi !== antes.fechaInicio || JSON.stringify(datos.reglas) !== JSON.stringify(reglasSorteo(antes.reglas)))) {
        const hay = boletosDe(antes, await leerCobros(actor.allianceId)).length;
        if (hay) return no(409, `Ya hay ${hay} boleto${hay === 1 ? '' : 's'}: para ser justos no se cambian las reglas ni la fecha de inicio. Puede cambiar lo demás.`);
      }
    } else ref = db.collection(C.SOR).doc();
    const alzRef = db.collection(C.ALZ).doc(actor.allianceId);
    const r = await db.runTransaction(async (tx) => {
      let codigo = antes && antes.codigo;
      if (!codigo) { const a = await tx.get(alzRef); const n = Number(((a.exists && a.data()) || {}).contadorSorteos || 0) + 1; codigo = `S${n}`; tx.set(alzRef, { contadorSorteos: n }, { merge: true }); }
      // Diana: lo nuevo o un cambio de fondo va a revisión; un cambio de forma (título, tema, emoji, descripción) deja el estado igual.
      // Sublicuentas: lo nuevo queda aprobado; si edita uno publicado, sigue publicado.
      const soloForma = !!antes && !deFondo;
      const estado = esAlianza ? (soloForma ? antes.estado : 'borrador') : (antes && antes.estado === 'activo' ? 'activo' : (antes && soloForma && antes.estado === 'borrador' ? 'borrador' : 'aprobado'));
      const aprobacion = esAlianza ? (soloForma ? antes.aprobacion || null : null) : (soloForma && antes.estado === 'borrador' ? null : { aprobado: true, nota: antes ? 'Editado por Sublicuentas' : 'Creado por Sublicuentas', por: actor.usuario, at: ahora });
      const d = { ...datos, codigo, estado, aprobacion, ...(antes ? { editado: { por: actor.tipo === 'alianza' ? 'Publinexthn' : 'Sublicuentas', at: ahora, deFondo } } : { creadoAt: ahora, creadoPorTipo: actor.tipo }) };
      tx.set(ref, d, { merge: true });
      auditar(tx, db, actor, { accion: 'guardar_sorteo', objetivo: `${C.SOR}/${ref.id}`, antes: antes ? { titulo: antes.titulo, estado: antes.estado, reglas: antes.reglas, fechaInicio: antes.fechaInicio, fechaFin: antes.fechaFin } : null, despues: { titulo, estado, reglas: datos.reglas, fechaInicio: fi, fechaFin: ff } }, ahora);
      if (esAlianza && soloForma) return { id: ref.id, codigo, estado, soloForma: true };
      if (!esAlianza) { avisar(tx, db, { para: 'alianza', allianceId: actor.allianceId, tipo: 'sorteo_revision', ref: ref.id, texto: `🎟️ Sublicuentas ${antes ? 'editó' : 'creó'} el sorteo «${titulo}» para Publinexthn (${dmy(fi)} – ${dmy(ff)}).${estado === 'activo' ? ' Ya está publicado.' : ' Está listo para publicar.'}` }, ahora); return { id: ref.id, codigo, estado }; }
      avisar(tx, db, { para: 'sublicuentas', allianceId: actor.allianceId, tipo: 'sorteo_revision', ref: ref.id, texto: `${look.emoji} Publinexthn pide revisar ${antes ? 'el cambio del' : 'el'} sorteo «${titulo}» (${dmy(fi)} – ${dmy(ff)})\nPremio: ${premio.nombre}${antes && antes.estado === 'activo' ? '\nEstaba publicado: queda oculto hasta que lo apruebe.' : ''}\nRevíselo en Finanzas › Alianzas › Sorteos antes de publicarlo.` }, ahora);
      return { id: ref.id, codigo, estado };
    });
    return ok(r);
  }

  if (accion === 'revisar_sorteo') { // Sublicuentas aprueba o rechaza las condiciones (revisión legal antes de sorteos ligados a compras)
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const doc = await leerPropio(db, C.SOR, b.id, actor); if (!doc) return no(404, 'No existe.');
    if (doc.data.estado !== 'borrador') return no(409, 'Ese sorteo no está esperando revisión.');
    const aprobar = b.aprobar === true, nota = txt(b.nota, 300); if (!aprobar && !nota) return no(400, 'Explique qué hay que corregir.');
    const estado = aprobar ? 'aprobado' : 'rechazado';
    await db.runTransaction(async (tx) => {
      tx.set(doc.ref, { estado, aprobacion: { aprobado: aprobar, nota, por: actor.usuario, at: ahora } }, { merge: true });
      auditar(tx, db, actor, { allianceId: doc.data.allianceId, accion: 'revisar_sorteo', objetivo: `${C.SOR}/${doc.id}`, antes: { estado: 'borrador' }, despues: { estado }, motivo: nota }, ahora);
      avisar(tx, db, { para: 'alianza', allianceId: doc.data.allianceId, tipo: 'sorteo_revision', ref: doc.id, texto: aprobar ? `✅ Sublicuentas aprobó su sorteo «${doc.data.titulo}». Ya puede publicarlo.` : `✏️ Su sorteo «${doc.data.titulo}» necesita cambios:\n${nota}` }, ahora);
    });
    return ok({ estado });
  }

  if (accion === 'publicar_sorteo') { // Diana o Sublicuentas: solo si está aprobado; desde aquí los clientes lo ven en su ficha
    const doc = await leerPropio(db, C.SOR, b.id, actor); if (!doc) return no(404, 'No existe.');
    if (doc.data.estado !== 'aprobado') return no(409, 'Primero Sublicuentas debe aprobar las condiciones.');
    await db.runTransaction(async (tx) => { tx.set(doc.ref, { estado: 'activo', publicadoAt: ahora }, { merge: true }); auditar(tx, db, actor, { accion: 'publicar_sorteo', objetivo: `${C.SOR}/${doc.id}` }, ahora); });
    return ok({ estado: 'activo' });
  }

  if (accion === 'listar_sorteos') {
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const cobros = await leerCobros(allianceId);
    const xs = (await db.collection(C.SOR).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((s) => s.allianceId === allianceId)
      .map((s) => ({ ...vistaSorteo(s.id, s, boletosDe(s, cobros), true), boletos: b.id === s.id ? boletosDe(s, cobros) : undefined }))
      .sort((a, c) => String(c.fechaInicio).localeCompare(String(a.fechaInicio)));
    return ok({ sorteos: xs });
  }

  if (accion === 'realizar_sorteo') { // Diana o Sublicuentas, después de la fecha final; azar criptográfico, una sola vez, con huella
    const doc = await leerPropio(db, C.SOR, b.id, actor); if (!doc) return no(404, 'No existe.');
    if (doc.data.estado !== 'activo') return no(409, doc.data.estado === 'sorteado' ? 'Ese sorteo ya se realizó.' : 'El sorteo no está publicado.');
    if (hoy <= doc.data.fechaFin) return no(409, `Se sortea después del ${dmy(doc.data.fechaFin)}.`);
    const bol = boletosDe(doc.data, await leerCobros(actor.allianceId));
    if (!bol.length) return no(409, 'No hay boletos: nadie cumplió las condiciones.');
    const crypto = require('crypto');
    const lista = bol.map((x) => x.codigo).sort();
    const huellaLista = crypto.createHash('sha256').update(lista.join('\n')).digest('hex');
    const azar = crypto.randomInt(0, lista.length);
    const elegido = bol.find((x) => x.codigo === lista[azar]);
    const r = await db.runTransaction(async (tx) => {
      const s = await tx.get(doc.ref); if (((s.data && s.data()) || {}).estado !== 'activo') return { error: 'Ese sorteo ya se realizó.' };
      const ganador = { clienteId: elegido.clienteId, clienteCodigo: elegido.clienteCodigo, clienteNombre: elegido.clienteNombre, codigo: elegido.codigo, cobroId: elegido.cobroId };
      const auditoria = { totalBoletos: lista.length, huellaLista, posicion: azar, metodo: 'crypto.randomInt sobre la lista ordenada', at: ahora, por: actor.usuario };
      tx.set(doc.ref, { estado: 'sorteado', ganador, auditoria }, { merge: true });
      auditar(tx, db, actor, { accion: 'realizar_sorteo', objetivo: `${C.SOR}/${doc.id}`, despues: { ganador: elegido.codigo, ...auditoria } }, ahora);
      avisar(tx, db, { para: esAlianza ? 'sublicuentas' : 'alianza', allianceId: actor.allianceId, tipo: 'sorteo_ganador', ref: doc.id, texto: `🏆 ${esAlianza ? 'Publinexthn' : 'Sublicuentas'} realizó el sorteo «${doc.data.titulo}»: ganó el boleto ${elegido.codigo} (${elegido.clienteCodigo}).` }, ahora);
      return { ganador, auditoria };
    });
    if (r.error) return no(409, r.error);
    return ok(r);
  }

  if (accion === 'anular_sorteo') { // nunca se borra: queda anulado con motivo
    const doc = await leerPropio(db, C.SOR, b.id, actor); if (!doc) return no(404, 'No existe.');
    if (esAlianza && doc.data.estado === 'sorteado') return no(409, 'Un sorteo realizado solo lo anula Sublicuentas.');
    if (doc.data.estado === 'anulado') return ok({ estado: 'anulado' });
    const motivo = txt(b.motivo, 300); if (!motivo) return no(400, 'Escriba el motivo.');
    await db.runTransaction(async (tx) => { tx.set(doc.ref, { estado: 'anulado', anulado: { motivo, por: actor.usuario, at: ahora } }, { merge: true }); auditar(tx, db, actor, { allianceId: doc.data.allianceId, accion: 'anular_sorteo', objetivo: `${C.SOR}/${doc.id}`, antes: { estado: doc.data.estado }, motivo }, ahora); });
    return ok({ estado: 'anulado' });
  }

  // ================================================================ R221 · ETAPA I — importar el Excel de Diana
  // Vista previa (no escribe) → confirmar (mismo cálculo en el servidor, idempotente por lote) → revertir (nunca borra:
  // los servicios del lote salen de la ficha y los clientes creados por el lote quedan inactivos, con motivo).
  // No se importan teléfonos, claves ni filas de ejemplo. Lo importado NO crea cobros ni entra a cortes: son servicios vigentes.
  const huellaImport = (k) => require('crypto').createHash('sha256').update(String(k)).digest('hex').slice(0, 32);
  const refCuenta = (c) => (!c ? '' : String(c).includes('@') ? 'correo registrado' : '••' + String(c).slice(-4)); // nunca el correo completo
  const filasOk = (f) => Array.isArray(f) && f.length <= 2001 && f.every((r) => Array.isArray(r) && r.length <= 40);
  const existentesImport = async (allianceId) => {
    const cl = (await db.collection(C.CLI).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ref: d.ref || db.collection(C.CLI).doc(d.id), ...(d.data() || {}) })).filter((c) => c.allianceId === allianceId);
    const h = new Set(cl.flatMap((c) => (c.servicios || []).map((s) => s.claveImport).filter(Boolean)));
    return { cl, claves: { has: (k) => h.has(huellaImport(k)) } }; // se guarda solo la huella (la clave lleva el correo de la cuenta)
  };
  // R223 · formato por plataforma (una hoja por cuenta). La vista previa NUNCA devuelve claves ni correos completos.
  const hojasOk = (h) => Array.isArray(h) && h.length >= 1 && h.length <= 40 && h.reduce((n, x) => n + ((x && Array.isArray(x.filas)) ? x.filas.length : 1e9), 0) <= 3000
    && h.every((x) => x && typeof x.nombre === 'string' && x.nombre.length <= 60 && x.filas.every((r) => Array.isArray(r) && r.length <= 40));
  const calcularPrevia = (aid, ex) => (b.hojas ? M.previaPlataformas(b.hojas, { allianceId: aid, existentes: ex.claves, hoy: M.hoyHN() }) : M.previaImportacion(b.filas, { allianceId: aid, existentes: ex.claves }));
  const entradaOk = () => (b.hojas ? hojasOk(b.hojas) : filasOk(b.filas));
  const resumenPrevia = (p) => ({ personas: p.personas.length, servicios: p.servicios.length, omitidas: p.omitidas || 0, errores: p.errores || 0, listo: !!p.listo, loteId: p.loteId || null,
    libres: (p.libres || []).length, conAcceso: p.servicios.filter((x) => x.correo || x.claveAcceso).length,
    cruzados: (p.cruzados || []).slice(0, 100).map((x) => ({ nombre: x.nombre, plataformas: x.plataformas })),
    avisos: (p.avisos || []).filter((x) => !/^Sin costo real/.test(x.texto)).slice(0, 300), /* el costo lo pone Sublicuentas: lo importado no se liquida */
    muestra: p.servicios.slice(0, 30).map((s) => ({ hoja: s.hoja || '', fila: s.fila, cliente: (p.personas.find((x) => x.clave === s.persona) || {}).nombre, servicio: s.servicio, precio: s.precioCentavos == null ? null : L(s.precioCentavos), vence: s.vence, dia: s.diaPago || null, cuenta: refCuenta(s.cuenta || s.correo), conClave: !!s.claveAcceso })) });
  const servicioImportado = (s, p, nombreCliente, ahora) => (s.claveAcceso !== undefined || s.correo !== undefined
    ? { compraId: `imp-${p.loteId}-${(s.hoja || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}-${s.fila}`, plataforma: s.plataforma || canonPlat(s.servicio) || s.servicio, plataformaNombre: s.servicio, fechaRenovacion: s.vence ? dmy(s.vence) : '', fechaInicio: s.inicio || '', diaPago: s.diaPago != null ? s.diaPago : (s.vence ? Number(String(s.vence).slice(8, 10)) : null), correo: s.correo || '', clave: s.claveAcceso || '', perfil: s.perfil || '', nombrePerfil: s.perfil || nombreCliente, pinPerfil: s.pin || '', dispositivo: s.dispositivo || '', cuentaRef: refCuenta(s.correo), diaPagoProveedor: s.diaPagoProveedor != null ? s.diaPagoProveedor : null, notas: s.notas || '', precioReferenciaCentavos: s.precioCentavos == null ? null : s.precioCentavos, loteId: p.loteId, claveImport: huellaImport(s.clave), importadoAt: ahora }
    : { compraId: `imp-${p.loteId}-${s.fila}`, plataforma: canonPlat(s.servicio) || s.servicio, plataformaNombre: s.servicio, fechaRenovacion: s.vence ? dmy(s.vence) : '', cuentaRef: refCuenta(s.cuenta), perfil: s.perfil || '', precioReferenciaCentavos: s.precioCentavos, loteId: p.loteId, claveImport: huellaImport(s.clave), importadoAt: ahora });

  if (accion === 'importar_previa') {
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.'); // R223 · Diana o Sublicuentas (por ella)
    if (!entradaOk()) return no(400, 'Archivo no válido o muy grande (máximo 40 hojas y 3,000 filas).');
    const ex = await existentesImport(aid);
    return ok(resumenPrevia(calcularPrevia(aid, ex)));
  }

  if (accion === 'importar_confirmar') {
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.'); // R223 · Diana o Sublicuentas (por ella)
    if (!entradaOk()) return no(400, 'Archivo no válido.');
    const ex = await existentesImport(aid);
    const p = calcularPrevia(aid, ex);
    const loteRef = db.collection(C.LOT).doc(`${aid}_${idSeguro(b.loteId) || 'x'}`);
    const previo = await loteRef.get();
    if (previo.exists) return ok({ duplicado: true, ...(previo.data() || {}).resumen });
    if (!p.listo) return no(409, `Corrija los errores antes de importar (${p.errores}).`);
    if (p.loteId !== b.loteId) return no(409, 'El archivo cambió desde la vista previa. Vuelva a revisarlo.');
    const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const porNombre = new Map(ex.cl.map((c) => [norm(c.nombre), c]));
    const alzRef = db.collection(C.ALZ).doc(aid);
    let creados = 0, reutilizados = 0, fichas = 0;
    const plan = p.personas.map((per) => ({ per, existente: porNombre.get(norm(per.nombre)) || null, servicios: p.servicios.filter((s) => s.persona === per.clave) }));
    for (let i = 0; i < plan.length; i += 150) { // por tandas (límite de escrituras por transacción)
      const tanda = plan.slice(i, i + 150);
      await db.runTransaction(async (tx) => {
        const a = await tx.get(alzRef); let n = Number(((a.exists && a.data()) || {}).contadorClientes || 0);
        const prefijo = (ALZ.MARCAS[aid] || {}).prefijo || 'ALZ';
        for (const x of tanda) {
          const svs = x.servicios.map((s) => servicioImportado(s, p, x.existente ? x.existente.nombre : x.per.nombre, ahora));
          // R223 · si trae acceso, el cliente queda con su ficha lista (mismo enlace que usa «Entregar servicio»).
          const conAcceso = svs.some((v) => v.correo || v.clave);
          const ref = x.existente ? x.existente.ref : db.collection(C.CLI).doc();
          let token = x.existente ? x.existente.tokenAcceso || '' : '';
          if (conAcceso && !token) { token = require('crypto').randomBytes(16).toString('base64url'); tx.set(db.collection('enlaces').doc(token), { tipo: 'beneficiario', beneficiarioKey: 'titular', coleccion: C.CLI, allianceId: aid, clienteId: ref.id, activo: true, creadoAt: ahora, creadoPorLote: p.loteId }); fichas++; }
          if (x.existente) { tx.set(ref, { servicios: [...(x.existente.servicios || []), ...svs], ...(token ? { tokenAcceso: token } : {}), estado: 'activo', actualizadoAt: ahora }, { merge: true }); reutilizados++; }
          else { n += 1; tx.set(ref, { codigo: `${prefijo}-${String(n).padStart(4, '0')}`, codigoAnterior: x.per.codigo || '', allianceId: aid, nombre: x.per.nombre, telefono: '', notas: '', estado: 'activo', servicios: svs, ...(token ? { tokenAcceso: token } : {}), creadoAt: ahora, creadoPor: actor.usuario, creadoPorLote: p.loteId }); creados++; }
        }
        tx.set(alzRef, { contadorClientes: n }, { merge: true });
      });
    }
    const resumen = { clientesNuevos: creados, clientesExistentes: reutilizados, servicios: p.servicios.length, omitidas: p.omitidas || 0, fichas, libres: (p.libres || []).length, cruzados: (p.cruzados || []).length }; // sin correos ni claves
    await db.runTransaction(async (tx) => { tx.set(loteRef, { allianceId: aid, loteId: p.loteId, estado: 'aplicado', resumen, creadoAt: ahora, creadoPor: actor.usuario }); auditar(tx, db, actor, { allianceId: aid, accion: 'importar_confirmar', objetivo: loteRef.path || `${C.LOT}/${loteRef.id}`, despues: resumen }, ahora); });
    return ok({ duplicado: false, loteId: p.loteId, ...resumen });
  }

  if (accion === 'listar_lotes') {
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const xs = (await db.collection(C.LOT).where('allianceId', '==', allianceId).get()).docs.map((d) => d.data() || {}).filter((x) => x.allianceId === allianceId)
      .map((x) => ({ loteId: x.loteId, estado: x.estado, resumen: x.resumen, creadoAt: x.creadoAt, revertido: x.revertido || null })).sort((a, c) => String(c.creadoAt).localeCompare(String(a.creadoAt)));
    return ok({ lotes: xs });
  }

  if (accion === 'importar_revertir') {
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.'); // R223 · Diana o Sublicuentas (por ella)
    const loteRef = db.collection(C.LOT).doc(`${aid}_${idSeguro(b.loteId) || 'x'}`); const ls = await loteRef.get();
    if (!ls.exists) return no(404, 'No existe.');
    if ((ls.data() || {}).estado === 'revertido') return ok({ duplicado: true });
    const motivo = txt(b.motivo, 200); if (!motivo) return no(400, 'Escriba el motivo.');
    const lote = (ls.data() || {}).loteId;
    const ex = await existentesImport(aid);
    const cobros = await leerCobros(aid);
    let quitados = 0, inactivos = 0;
    const tocar = ex.cl.filter((c) => (c.servicios || []).some((s) => s.loteId === lote));
    for (let i = 0; i < tocar.length; i += 150) {
      await db.runTransaction(async (tx) => {
        for (const c of tocar.slice(i, i + 150)) {
          const quedan = (c.servicios || []).filter((s) => s.loteId !== lote); quitados += (c.servicios || []).length - quedan.length;
          const sinUso = c.creadoPorLote === lote && !quedan.length && !cobros.some((x) => x.clienteId === c.id);
          tx.set(c.ref, { servicios: quedan, ...(sinUso ? { estado: 'inactivo', notas: `Importación revertida: ${motivo}`.slice(0, 500) } : {}), actualizadoAt: ahora }, { merge: true });
          if (sinUso) { inactivos++; if (c.tokenAcceso) tx.set(db.collection('enlaces').doc(c.tokenAcceso), { activo: false, desactivadoAt: ahora, motivo: 'importacion_revertida' }, { merge: true }); }
        }
      });
    }
    await db.runTransaction(async (tx) => { tx.set(loteRef, { estado: 'revertido', revertido: { motivo, por: actor.usuario, at: ahora, serviciosQuitados: quitados, clientesInactivos: inactivos } }, { merge: true });
      if ((ls.data() || {}).tipo === 'socia') tx.set(db.collection(C.ALZ).doc(aid), { sociaSync: { auto: false, pausadoAt: ahora, por: actor.usuario } }, { merge: true }); /* R229 · no se vuelve a pasar solo */ auditar(tx, db, actor, { allianceId: aid, accion: 'importar_revertir', objetivo: `${C.LOT}/${loteRef.id}`, motivo, despues: { serviciosQuitados: quitados, clientesInactivos: inactivos } }, ahora); });
    return ok({ serviciosQuitados: quitados, clientesInactivos: inactivos });
  }

  // ================================================================ R229 · traer a Publinexthn lo de Diana en Sublicuentas
  if (accion === 'traer_socia_previa' || accion === 'traer_socia_confirmar') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const aid = alianzaDe(); if (!SOCIAS_ALIANZA[aid]) return no(400, 'Falta alianza.');
    const p = await planSocia(db, aid);
    if (accion === 'traer_socia_previa') return ok(resumenSocia(p));
    if (!p.servicios && !p.actualizados) { await db.collection(C.ALZ).doc(aid).set({ sociaSync: { at: ahora, por: actor.usuario, auto: true } }, { merge: true }); return ok({ duplicado: true, clientesNuevos: 0, clientesExistentes: 0, servicios: 0, fichas: 0, actualizados: 0 }); }
    if (b.loteId !== p.loteId) return no(409, 'Hubo cambios desde la vista previa. Vuelva a revisarla.');
    return ok({ duplicado: false, loteId: p.loteId, ...(await aplicarSocia(db, aid, actor, ahora, p)) });
  }

  // ================================================================ R230 · ¿el usuario de la alianza puede entrar? (sin mostrar secretos)
  // Revisa ALIANZA_USERS_JSON: que se lea, que el rol sea de alianza, que la huella tenga el formato correcto y que el
  // nombre NO choque con un usuario de AUTH_USERS_JSON (si choca, el login usa ese otro usuario y la clave «no sirve»).
  if (accion === 'estado_usuario_alianza') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.');
    let az = null, auth = {}; const crudo = String(process.env.ALIANZA_USERS_JSON || '').trim();
    try { auth = JSON.parse(process.env.AUTH_USERS_JSON || '{}') || {}; } catch (_) { auth = {}; }
    let variable = 'ok';
    if (!crudo) { variable = 'falta'; az = {}; } else { try { az = JSON.parse(crudo); } catch (_) { variable = 'mal_formada'; az = {}; } }
    const authMin = new Set(Object.keys(auth).map((k) => k.trim().toLowerCase()));
    const usuarios = Object.entries(az || {}).map(([u, r]) => {
      const rol = String((r || {}).role || ''), h = String((r || {}).passwordHash || '');
      const huellaOk = /^pbkdf2\$\d{4,7}\$[^$]+\$[0-9a-f]{64}$/.test(h);
      const choca = authMin.has(u.trim().toLowerCase());
      const alianzaDeRol = ALZ.esRolAlianza(rol) ? rol.replace(/^alianza_/, '') : '';
      return { usuario: u, origen: 'Vercel (ALIANZA_USERS_JSON)', minusculas: u === u.trim().toLowerCase(), rolOk: ALZ.esRolAlianza(rol), alianza: alianzaDeRol, huellaOk, chocaConAuth: choca,
        listo: ALZ.esRolAlianza(rol) && huellaOk && !choca && u === u.trim().toLowerCase() && alianzaDeRol === aid };
    });
    try { // R230 · los creados desde Sublichat (alianza_usuarios)
      const fs = await db.collection('alianza_usuarios').where('allianceId', '==', aid).get();
      for (const d of fs.docs) { const r = d.data() || {}; if (r.allianceId !== aid) continue; const huellaOk = /^pbkdf2\$\d{4,7}\$[^$]+\$[0-9a-f]{64}$/.test(String(r.passwordHash || '')), choca = authMin.has(d.id);
        usuarios.push({ usuario: d.id, origen: 'Sublichat', minusculas: true, rolOk: ALZ.esRolAlianza(r.role), alianza: aid, huellaOk, chocaConAuth: choca, activo: r.activo !== false, actualizadoAt: r.actualizadoAt || '', listo: ALZ.esRolAlianza(r.role) && huellaOk && !choca && r.activo !== false }); }
    } catch (_) {}
    const st = await db.collection(C.ALZ).doc(aid).get(); const pausada = !!((st.exists && st.data()) || {}).pausada;
    const listo = usuarios.find((x) => x.listo);
    return ok({ variable, usuarios, pausada, consejo: listo ? (pausada ? `El usuario «${listo.usuario}» está bien, pero la alianza está EN PAUSA: reanúdela para que pueda entrar.` : `Listo: Diana entra con el usuario «${listo.usuario}» y su clave.`) : (usuarios.length ? 'Ningún usuario está listo: revise la fila marcada o cree la clave aquí abajo.' : 'Aún no hay usuario para la alianza: créelo aquí abajo con el usuario «publinexthn».') });
  }

  // ================================================================ R230 · crear o cambiar el usuario de la alianza desde Sublichat
  // Sublicuentas escribe la clave en su propio panel; se guarda SOLO la huella (pbkdf2) en alianza_usuarios/{usuario}.
  // La clave nunca se guarda, nunca se devuelve y nunca va a la bitácora. Al cambiarla se cierran las sesiones abiertas
  // y se limpia el bloqueo por intentos fallidos de ese usuario.
  if (accion === 'fijar_clave_alianza') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const aid = alianzaDe(); if (!ALZ.MARCAS[aid]) return no(400, 'Falta alianza.');
    const usuario = String(b.usuario || aid).trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) return no(400, 'Usuario no válido (minúsculas, sin espacios).');
    let auth = {}; try { auth = JSON.parse(process.env.AUTH_USERS_JSON || '{}') || {}; } catch (_) {}
    if (Object.keys(auth).some((k) => k.trim().toLowerCase() === usuario)) return no(409, `«${usuario}» ya es un usuario de Sublicuentas: use otro nombre (por ejemplo «${aid}»).`);
    const clave = String(b.clave == null ? '' : b.clave);
    if (clave.length < 10 || !/[A-Za-z]/.test(clave) || !/\d/.test(clave)) return no(400, 'La clave debe tener al menos 10 caracteres, con letras y números.');
    const crypto = require('crypto'), salt = crypto.randomBytes(16).toString('hex'), iter = 120000;
    const passwordHash = `pbkdf2$${iter}$${salt}$${crypto.pbkdf2Sync(clave, salt, iter, 32, 'sha256').toString('hex')}`;
    const ref = db.collection('alianza_usuarios').doc(usuario);
    const antes = await ref.get();
    if (antes.exists && ((antes.data() || {}).allianceId || aid) !== aid) return no(409, 'Ese usuario es de otra alianza.');
    await db.runTransaction(async (tx) => {
      tx.set(ref, { role: `alianza_${aid}`, allianceId: aid, passwordHash, activo: true, actualizadoAt: ahora, por: actor.usuario, ...(antes.exists ? {} : { creadoAt: ahora }) }, { merge: true });
      tx.set(db.collection('login_attempts').doc('sublichat_' + usuario), { fallos: 0, bloqueadoHasta: 0, limpiadoAt: ahora }, { merge: true });
      auditar(tx, db, actor, { allianceId: aid, accion: 'fijar_clave_alianza', objetivo: `alianza_usuarios/${usuario}`, despues: { usuario, nuevo: !antes.exists } }, ahora);
    });
    // Sesiones abiertas de ese usuario: se cierran (debe entrar con la clave nueva)
    let cerradas = 0;
    try { const ses = await db.collection(C.SES).where('allianceId', '==', aid).get(); for (const d of ses.docs) { const x = d.data() || {}; if (x.usuario === usuario && !x.revocada) { await db.collection(C.SES).doc(d.id).set({ revocada: true, revocadaAt: ahora, motivo: 'clave_cambiada' }, { merge: true }); cerradas++; } } } catch (_) {}
    return ok({ usuario, nuevo: !antes.exists, sesionesCerradas: cerradas });
  }

  // ================================================================ R222 · ETAPA J — interruptor de la alianza
  // Pausada: Diana no entra (ni Web, ni APK, ni bot); sus datos quedan intactos. Sirve para activar por pasos y como reversa rápida.
  if (accion === 'estado_alianza' || accion === 'pausar_alianza' || accion === 'reanudar_alianza') {
    const bloqueo = soloSub(); if (bloqueo) return bloqueo;
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const ref = db.collection(C.ALZ).doc(allianceId);
    if (accion !== 'estado_alianza') {
      const pausada = accion === 'pausar_alianza', motivo = txt(b.motivo, 200);
      if (pausada && !motivo) return no(400, 'Escriba el motivo.');
      await db.runTransaction(async (tx) => { tx.set(ref, { pausada, pausa: pausada ? { motivo, por: actor.usuario, at: ahora } : null }, { merge: true }); auditar(tx, db, actor, { allianceId, accion, objetivo: `${C.ALZ}/${allianceId}`, motivo }, ahora); });
    }
    const sn = await ref.get(); const d = (sn.exists && sn.data()) || {};
    return ok({ pausada: !!d.pausada, pausa: d.pausa || null });
  }

  // ================================================================ R218 · Telegram de la alianza
  if (accion === 'telegram_estado') {
    const allianceId = alianzaDe(); if (!ALZ.MARCAS[allianceId]) return no(400, 'Falta alianza.');
    const xs = (await db.collection(C.TG).where('allianceId', '==', allianceId).get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).filter((x) => x.activo && x.allianceId === allianceId && (!esAlianza || x.usuario === actor.usuario));
    const cfg = await db.collection('sala_config').doc('telegram').get().catch(() => null);
    return ok({ vinculos: xs.map((x) => ({ id: x.id, usuario: x.usuario, nombre: x.nombreTelegram || '', desde: x.desde })), botUsername: (cfg && cfg.exists && (cfg.data() || {}).botUsername) || '' });
  }
  if (accion === 'telegram_token') { // Diana: enlace de un uso, 10 min, solo se guarda su huella
    const bloqueo = soloAlianza(); if (bloqueo) return bloqueo;
    const crypto = require('crypto');
    const token = crypto.randomBytes(18).toString('base64url');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    await db.collection(C.TGT).doc(hash).set({ allianceId: actor.allianceId, usuario: actor.usuario, venceAt: new Date(Date.parse(ahora) + 10 * 60 * 1000).toISOString(), usadoAt: null, creadoAt: ahora });
    const cfg = await db.collection('sala_config').doc('telegram').get().catch(() => null);
    const bot = (cfg && cfg.exists && (cfg.data() || {}).botUsername) || '';
    return ok({ start: `alz_${token}`, enlace: bot ? `https://t.me/${bot}?start=alz_${token}` : '', venceEnMin: 10 });
  }
  if (accion === 'desvincular_telegram') {
    const id = String(b.id || '').replace(/[^0-9]/g, '').slice(0, 20); if (!id) return no(400, 'Falta el vínculo.');
    const ref = db.collection(C.TG).doc(id); const sn = await ref.get();
    const v = sn.exists ? sn.data() || {} : null;
    if (!v || !v.activo || (esAlianza && (v.allianceId !== actor.allianceId || v.usuario !== actor.usuario))) return no(404, 'No existe.');
    await db.runTransaction(async (tx) => { tx.set(ref, { activo: false, desvinculadoAt: ahora, desvinculadoPor: actor.usuario }, { merge: true }); auditar(tx, db, actor, { allianceId: v.allianceId, accion: 'desvincular_telegram', objetivo: `${C.TG}/${id}` }, ahora); });
    return ok({ desvinculado: true });
  }

  return no(400, 'Acción desconocida.');
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method === 'GET' && req.query && req.query.marca) return servirMarca(req, res); // R232 · logo y personaje propios (públicos: salen en la ficha)
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST.' });
  let db;
  try { db = getApp().firestore(); } catch (_) { return res.status(500).json({ ok: false, error: 'Servidor sin configurar.' }); }
  try {
    const quien = await resolverActor(db, req, { verifyIdToken: (t) => admin.auth().verifyIdToken(t) });
    if (!quien.ok) return res.status(quien.status).json({ ok: false, error: quien.error });
    return await handleAlianza(db, quien.actor, req.body || {}, res);
  } catch (e) {
    console.error('ALIANZA_ERROR', e && e.message || e);
    return res.status(500).json({ ok: false, error: 'No se pudo completar. Intente de nuevo.' });
  }
};
// R232 · Imagen de la marca de la alianza (logo o personaje) que Diana subió en «Mi negocio». Sin datos privados.
async function servirMarca(req, res) {
  const aid = idSeguro(req.query.marca), img = String(req.query.img || '');
  if (!ALZ.MARCAS[aid] || !['logo', 'personaje'].includes(img)) return res.status(404).end();
  let db; try { db = getApp().firestore(); } catch (_) { return res.status(500).end(); }
  const sn = await db.collection('alianza_marcas').doc(aid).get(); const d = (sn.exists && sn.data()) || {};
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(d[img] || ''));
  if (!m) return res.status(404).end();
  res.setHeader('Content-Type', m[1]); res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).end(Buffer.from(m[2], 'base64'));
}
module.exports.servirMarca = servirMarca;
module.exports.handleAlianza = handleAlianza;
module.exports.resolverActor = resolverActor;
module.exports._telefono = telefono;
