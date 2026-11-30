// lib_alianza_sesion.js · COPIA FIEL de Sublichat HQ api/_alianza-sesion.js (R222).
// --------------------------------------------------------------------------------------------------------------
// · Un usuario de alianza (rol alianza_publinexthn en AUTH_USERS_JSON) NUNCA recibe token de Firebase.
//   Recibe este token firmado por el servidor («alz1.…»). Las demás APIs validan con verifyIdToken de Firebase,
//   así que lo rechazan solas, y las reglas de Firestore (lista cerrada de uids) le niegan todo desde el navegador.
// · El token vence (12 h), se puede revocar (alianza_sesiones/{sid}.revocada) y lleva el allianceId que el
//   servidor usa para filtrar. Lo que mande el navegador como allianceId se ignora.
// · Secreto: variable de entorno ALIANZA_SESSION_SECRET (mínimo 32 caracteres). Sin ella, la alianza no entra.
'use strict';
const crypto = require('crypto');

const VERSION = 'alz1';
const DURACION_MS = 12 * 60 * 60 * 1000;
const COL = 'alianza_sesiones';
// Rol → alianza. Un rol nuevo de alianza se agrega aquí y en ningún otro lado.
const ROLES = Object.freeze({ alianza_publinexthn: 'publinexthn' });
// R228 · inicio: la alianza cuenta desde esa fecha. No hay corte de noviembre 2026; lo que Diana cobró antes ya es suyo.
const MARCAS = Object.freeze({ publinexthn: { nombre: 'Publinexthn', prefijo: 'PUB', inicio: '2026-12-01', telefono: '+50494919946' } });
/** Fecha (AAAA-MM-DD) desde la que cuenta la alianza. ALIANZA_INICIO_<ID> solo existe para las pruebas automáticas. */
function inicioAlianza(id) { const env = process.env['ALIANZA_INICIO_' + String(id || '').toUpperCase()]; return (/^\d{4}-\d{2}-\d{2}$/.test(env || '') ? env : '') || (MARCAS[id] && MARCAS[id].inicio) || '2000-01-01'; }

const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
const esRolAlianza = (rol) => Object.prototype.hasOwnProperty.call(ROLES, norm(rol));
const allianceDeRol = (rol) => (esRolAlianza(rol) ? ROLES[norm(rol)] : null);
const esTokenAlianza = (t) => typeof t === 'string' && t.startsWith(VERSION + '.');

function secreto(env = process.env) {
  const s = String(env.ALIANZA_SESSION_SECRET || '');
  return s.length >= 32 ? s : null;
}
const mac = (cuerpo, sec) => crypto.createHmac('sha256', sec).update(VERSION + '.' + cuerpo).digest('base64url');

function firmar(payload, sec) {
  const cuerpo = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${VERSION}.${cuerpo}.${mac(cuerpo, sec)}`;
}

// Solo revisa firma y vencimiento (sin base de datos). La revocación la revisa verificarSesion.
function leerToken(token, sec, ahora = Date.now()) {
  if (!sec || !esTokenAlianza(token) || token.length > 2000) return { ok: false, motivo: 'formato' };
  const partes = token.split('.');
  if (partes.length !== 3) return { ok: false, motivo: 'formato' };
  const [, cuerpo, firma] = partes;
  const a = Buffer.from(String(firma)), b = Buffer.from(mac(cuerpo, sec));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, motivo: 'firma' };
  let p;
  try { p = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')); } catch (_) { return { ok: false, motivo: 'formato' }; }
  if (!p || typeof p !== 'object' || !p.sid || !p.usuario || !p.allianceId || !p.rol) return { ok: false, motivo: 'formato' };
  if (allianceDeRol(p.rol) !== p.allianceId) return { ok: false, motivo: 'rol' };
  if (!(Number(p.exp) > ahora)) return { ok: false, motivo: 'vencida' };
  return { ok: true, payload: p };
}

async function crearSesion(db, { usuario, rol }, { env = process.env, ahora = Date.now() } = {}) {
  const sec = secreto(env);
  if (!sec) { const e = new Error('Acceso de alianza sin configurar.'); e.status = 503; throw e; }
  const allianceId = allianceDeRol(rol);
  if (!allianceId) { const e = new Error('Rol de alianza desconocido.'); e.status = 403; throw e; }
  const sid = crypto.randomBytes(18).toString('hex');
  const exp = ahora + DURACION_MS;
  await db.collection(COL).doc(sid).set({
    sid, usuario: norm(usuario), allianceId, rol: norm(rol), revocada: false,
    creadaAt: new Date(ahora).toISOString(), venceAt: new Date(exp).toISOString(),
  });
  return { token: firmar({ v: 1, sid, usuario: norm(usuario), allianceId, rol: norm(rol), iat: ahora, exp }, sec), sid, allianceId, venceAt: new Date(exp).toISOString() };
}

// → { ok:true, actor } | { ok:false, status, error }
async function verificarSesion(db, token, { env = process.env, ahora = Date.now() } = {}) {
  const sec = secreto(env);
  if (!sec) return { ok: false, status: 503, error: 'Acceso de alianza sin configurar.' };
  const r = leerToken(token, sec, ahora);
  if (!r.ok) return { ok: false, status: 401, error: r.motivo === 'vencida' ? 'Sesión vencida. Entre de nuevo.' : 'Sesión inválida.' };
  const p = r.payload;
  const snap = await db.collection(COL).doc(String(p.sid)).get();
  const s = snap.exists ? snap.data() : null;
  if (!s || s.revocada || s.allianceId !== p.allianceId || s.usuario !== p.usuario) return { ok: false, status: 401, error: 'Sesión cerrada. Entre de nuevo.' };
  // R222 · Alianza pausada por Sublicuentas (lanzamiento por pasos o reversa rápida): nadie de la alianza entra.
  try { const az = await db.collection('alianzas').doc(String(p.allianceId)).get(); if (az.exists && (az.data() || {}).pausada) return { ok: false, status: 403, error: 'El acceso de la alianza está en pausa. Consulte con Sublicuentas.' }; } catch (_) { /* sin dato: sigue */ }
  // Usuario dado de baja por Sublicuentas (Permisos → Retirar): pierde la sesión al instante.
  try {
    const cfg = await db.collection('config').doc('sublichat_permisos').get();
    const ret = cfg.exists ? ((cfg.data() || {}).retirados || {})[p.usuario] : null;
    if (ret && !ret.reactivadoAt) return { ok: false, status: 403, error: 'Este usuario fue dado de baja.' };
  } catch (_) { /* sin config: sigue */ }
  return { ok: true, actor: { tipo: 'alianza', usuario: p.usuario, allianceId: p.allianceId, rol: p.rol, sid: p.sid } };
}

async function revocarSesion(db, sid, por, { ahora = Date.now() } = {}) {
  const ref = db.collection(COL).doc(String(sid));
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.set({ revocada: true, revocadaAt: new Date(ahora).toISOString(), revocadaPor: String(por || '').slice(0, 60) }, { merge: true });
  return true;
}

module.exports = { VERSION, DURACION_MS, COL, ROLES, MARCAS, esRolAlianza, allianceDeRol, esTokenAlianza, secreto, firmar, leerToken, crearSesion, verificarSesion, revocarSesion, inicioAlianza };
