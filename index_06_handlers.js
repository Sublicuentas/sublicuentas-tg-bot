/* ✅ SUBLICUENTAS TG BOT — PARTE 6/6 FINAL OPTIMIZADA
   HANDLERS / COMANDOS / CALLBACKS / MESSAGE / AUTOTXT / HARDEN
   -------------------------------------------------------------------
   ✅ MEJORAS INCLUIDAS:
   - BÚSQUEDA: texto libre activa búsqueda directa para admins
   - BÚSQUEDA: búsqueda parcial por nombre/vendedor/teléfono
   - ALERTAS: bug vencidos corregido (comparación yyyy-mm-dd)
   - ALERTAS: paginación 10 en 10 con ⬅️ Anterior / Siguiente ➡️
   - DASHBOARD: /dashboard y botón en menú principal
   - CACHÉ: roles y revendedores con invalidación tras cambios
   - invalidarCacheAdmins() / invalidarCacheRevendedores() en admin cmds
   - HISTORIAL REAL: uso de enviarHistorialClienteTXTReal
   - COMANDOS SIN SLASH: Atajos de texto directo
*/


const {
  bot,
  admin,
  db,
  ExcelJS,
  TZ,
  PLATAFORMAS,
  FINANZAS_COLLECTION,
  CORE_STATE,
  SUPER_ADMIN,
  hardStopBot,
  releaseRuntimeLock,
  cacheInvalidatePrefix,
} = require("./index_01_core");

// ✅ PIN de configuración inicial para /addvendedor y /resetpin (cierra el
// hueco de "auto-claim" del panel de revendedores — ver index_09_api_auth.js)
const { generarPinSetup } = require("./index_09_api_auth");
const accessControl = require("./index_23_access_control");
const finLibro = require("./index_31_finanzas_libro");
// R111 · ids cortos para botones de Finanzas (límite de 64 bytes de Telegram) + protección del libro.
const FIN_IDS_CORTOS = new Map();
function idCortoFinanzas(id = "") {
  const s = String(id || "");
  if (Buffer.byteLength(`fin:del:pick:${s}`) <= 60) return s;
  const k = "~" + require("crypto").createHash("sha1").update(s).digest("hex").slice(0, 16);
  FIN_IDS_CORTOS.set(k, s); if (FIN_IDS_CORTOS.size > 2000) FIN_IDS_CORTOS.delete(FIN_IDS_CORTOS.keys().next().value);
  return k;
}
function idLargoFinanzas(k = "") { return String(k).startsWith("~") ? (FIN_IDS_CORTOS.get(k) || "") : String(k); }
function movimientoLigadoFinanzas(m = {}) {
  const id = String(m.id || "");
  return /_(cobro|venta|rev|in)$/.test(id) || !!(m.cuentaId || m.planillaPagoId || m.reversaDe || m.operacionId || m.transferenciaId || m.estadoFinanciero || ["venta", "transferencia", "saldo_inicial"].includes(String(m.tipo || "")));
} // R104 · Finanzas: ciclo, planilla multi-banco y pago real al renovar
// La renovación con pago real reutiliza las MISMAS funciones de renovación del bot (una sola vez por confirmación).
// R106: añadir un perfil a una compra existente ES una compra nueva → pide el pago (total, recibido, banco/responsable).
async function addPerfilConPagoR106(chatId, userId, clientId, idx, perfil = {}, compraId = "") {
  const r = await addPerfilTx(clientId, idx, perfil, compraId);
  try {
    if (await finLibro.esLibroUser(userId)) {
      const c = await getCliente(clientId);
      const s = (Array.isArray(c?.servicios) ? c.servicios : [])[idx] || {};
      setTimeout(() => { finLibro.iniciarPagoCompra(chatId, userId, { clientId: String(clientId), compraId: String(compraId || s.compraId || ""), plataforma: `${s.plataforma || "servicio"} · perfil adicional (${perfil.nombre || ""})`, cliente: c?.nombrePerfil || c?.nombre || "Cliente" }).catch(() => {}); }, 900);
    }
  } catch (e) { logErr("R106 pago perfil adicional", e); }
  return r;
}
finLibro.configurar({
  ejecutarRenovacion: async (chatId, userId, a, { ajuste = false, motivo = "", pagoExtra = null } = {}) => {
    const c = await getCliente(a.clientId);
    const servicios = Array.isArray(c?.servicios) ? c.servicios : [];
    let fechaNueva = "", plataforma = "", fechaAnterior = "", pagoOperacion = null;
    if (a.tipo === "uno") {
      let idx = a.compraId ? servicios.findIndex((s) => String(s?.compraId || "") === String(a.compraId)) : Number(a.idx);
      if (idx < 0) idx = Number(a.idx);
      if (!servicios[idx]) throw new Error("Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
      fechaAnterior = servicios[idx]?.fechaRenovacion || ""; plataforma = servicios[idx]?.plataforma || "";
      const r = await renovarServicioTx(a.clientId, idx, { dias: a.dias || 0, meses: a.meses || 0, fechaExacta: a.fechaExacta || "", compraId: a.compraId || "", pagoExtra });
      fechaNueva = r?.fechaNueva || r?.servicio?.fechaRenovacion || ""; pagoOperacion = r?.pagoOperacion || null;
    } else {
      const rt = await renovarTodosServiciosTx(a.clientId, a.fechaExacta ? { fechaExacta: a.fechaExacta, pagoExtra } : a.meses ? { meses: a.meses, pagoExtra } : { dias: a.dias || 31, pagoExtra }); pagoOperacion = rt?.pagoOperacion || null;
      plataforma = servicios.map((s) => s?.plataforma).filter(Boolean).join(", "); fechaNueva = a.fechaExacta || "";
    }
    try { await registrarActividadTelegramLocal(userId, chatId, a.tipo === "uno" ? "renovar_servicio" : "renovar_todos", { clienteId: a.clientId, cliente: c?.nombrePerfil || c?.nombre || "", telefono: c?.telefono || "", campo: "renovación", cambio: `${ajuste ? `ajuste sin pago (${motivo})` : "con pago real"} · ${fechaNueva || a.etiqueta || ""}` }, `Renovó ${a.etiqueta || "servicio"}${c?.nombrePerfil ? ` de ${c.nombrePerfil}` : ""}`); } catch (e) { logErr("R104 actividad renovar", e); }
    setTimeout(() => { Promise.resolve(enviarFichaCliente(chatId, a.clientId)).catch(() => {}); }, 500);
    return { nombre: c?.nombrePerfil || c?.nombre || "", telefono: c?.telefono || "", plataforma, fechaAnterior, fechaNueva, pagoOperacion };
  },
});
const integrity = require("./index_26_integrity_guard");
const { callbackPermission, permissionGranted } = require("./lib_hardening");
const { obtenerCatalogoSocio, tarifaIdParaSocio } = require("./index_15_catalogo_socios");
const { canonicalVendedor, normVendedor, clientePerteneceAVendedor, vendedorEfectivoServicio } = require("./index_17_vendedores_servicio");

const {
  isAdmin,
  premiumIcons,
  isSuperAdmin,
  isVendedor,
  getRevendedorPorTelegramId,
  setTelegramIdToRevendedor,
  normalizeRevendedorDoc,
  panelMsgId,
  bindPanelFromCallback,
  upsertPanel: upsertPanelBase,
  wizard,
  pending,
  limpiarQuery,
  normTxt,
  normalizarPlataforma,
  esPlataformaValida,
  isEmailLike,
  onlyDigits,
  normalizarTelefonoCliente,
  logErr,
  escMD,
  isFechaDMY,
  parseMontoNumber,
  parseMonthInputToKey,
  parseFechaFinanceInput,
  getMonthKeyFromDMY,
  parseDMYtoTS,
  moneyLps,
  hoyDMY,
  enviarTxtComoArchivo,
  invalidarCacheAdmins,
  invalidarCacheRevendedores,
} = require("./index_02_utils_roles");

const {
  // 🐛 FIX (ago-2026): faltaban estas dos — ver comentario en el
  // module.exports de index_03_clientes_crm.js.
  iconPlataforma,
  humanPlataforma,
  dedupeClientes,
  buscarPorTelefonoTodos,
  buscarClienteRobusto,
  getClientesBusquedaSnapshot,
  enviarFichaCliente, enviarFichaClienteVendedor, renderFichaClienteMarkdown,
  enviarListaResultadosClientes,
  reporteClientesTXTGeneral,
  reporteClientesSplitPorVendedorTXT,
  obtenerRenovacionesPorFecha,
  renovacionesTexto,
  enviarTXT,
  enviarTXTATodosHoy,
  wizardStart,
  wizardNext,
  getCliente,
  clienteResumenTXT,
  enviarHistorialClienteTXT,
  enviarHistorialClienteTXTReal,
  kbPlataformasWiz,
  kbTvDigitalMarcasWiz,
  kbTvDigitalPlanesWiz,
  menuEditarCliente,
  menuListaServicios,
  menuServicio,
  menuListaPerfilesServicio,
  menuPerfilServicio,
  patchServicio,
  addServicioTx,
  addPerfilTx,
  patchPerfilTx,
  eliminarPerfilTx,
  eliminarServicioTx,
  renovarServicioTx,
  renovarTodosServiciosTx,
  duracionDesdeCodigoLocal, sumarDuracionRenovacionLocal,
  eliminarServiciosTx,
  eliminarClienteConPapelera,
  restaurarClienteDesdePapelera,
  restaurarServiciosDesdePapelera,
  sincronizarCuentaEnComprasTx,
  menuListaRenovacion,
  menuRenovacionServicio,
  enviarPanelRenovacionesConAcciones,
  serviciosConIndiceOriginal,
  clienteDuplicado,
  perfilesServicioLocal,
  cantidadPerfilesServicioLocal,
  nombrePerfilRealServicioLocal,
  compraSelectorLocal, perfilSelectorLocal, resolverIndiceCompraSelectorLocal, resolverIndicePerfilSelectorLocal,
} = require("./index_03_clientes_crm");

const {
  buscarInventarioPorCorreo,
  enviarInventarioPlataforma,
  enviarInventarioPlataformaEstado,
  mostrarStockGeneral,
  enviarSubmenuInventario,
  buscarCorreoInventarioPorPlatCorreo,
  mostrarMenuClientesCorreo,
  mostrarListaCorreosPlataforma,
  mostrarPanelCorreo,
  responderMenuCodigosNetflix,
  responderCodigoNetflix,
  getCapacidadCorreo,
  aplicarAutoLleno,
  getMailPanelContext,
  getInventoryMoveToken,
  buscarCuentaInventarioPorMoveToken,
  moverCuentaInventarioPlataforma,
  actualizarCapacidadCuenta,
} = require("./index_04_inventario_correos");

const {
  menuPrincipal,
  menuVendedor,
  menuInventario,
  menuInventarioVideo,
  menuInventarioMusica,
  menuInventarioIptv,
  menuInventarioTvDigitalMarca,
  menuInventarioDisenoIA,
  menuClientes,
  menuPagos,
  menuAlertas,
  menuRenovaciones,
  menuFinRegistro,
  menuFinEliminarTipo,
  menuFinReportes,
  kbBancosFinanzas,
  kbBancosFinanzasEgreso,
  kbMotivosFinanzas,
  registrarIngresoTx,
  registrarEgresoTx,
  getMovimientosPorFecha,
  getMovimientosPorMes,
  getMovimientosPorRango,
  resumenFinanzasTextoPorFecha,
  resumenFinanzasTextoPorRango,
  resumenBancosMesTexto,
  resumenBancosFechaTexto,
  resumenBancosRangoTexto,
  detalleBancoRangoTexto,
  resumenTopPlataformasTexto,
  resumenTopPlataformasRangoTexto,
  resumenTopCombosRangoTexto,
  cierreCajaTexto,
  cierreCajaTextoRango,
  textoConfirmarEliminacionMovimiento,
  exportarFinanzasRangoExcel,
  eliminarMovimientoFinanzas,
  generarDashboard,
} = require("./index_05_finanzas_menus");

// ===============================
// HELPERS LOCALES / FALLBACKS
// ===============================
function hasRuntimeLock() {
  return CORE_STATE?.HAS_RUNTIME_LOCK === true || CORE_STATE?.runtimeLock === true;
}

function escapeRegex(txt = "") {
  return String(txt).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function limpiarComandoTexto(texto = "") {
  return String(texto || "").trim().replace(/^\/+/, "").toLowerCase();
}

function parseFechaFlexible(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.toLowerCase() === "hoy") return hoyDMY();
  return parseFechaFinanceInput(s) || null;
}
function fechaDMYCompatLocal(v = "") {
  const raw = String(v || "").trim();
  if (!raw) return "";
  return parseFechaFinanceInput(raw) || raw;
}

// ✅ Valida que una fecha de finanzas no sea de un mes futuro
// Permite el mes actual y meses pasados, bloquea meses futuros
function validarFechaFinanzas(fecha) {
  if (!isFechaDMY(fecha)) return { ok: false, msg: "Fecha inválida. Use dd/mm/yyyy o escriba hoy." };
  const [dd, mm, yyyy] = fecha.split("/").map(Number);
  const hoy = new Date();
  const añoHoy = hoy.getFullYear();
  const mesHoy = hoy.getMonth() + 1;
  // Bloquear si el año es futuro, o si es el año actual pero mes futuro
  if (yyyy > añoHoy || (yyyy === añoHoy && mm > mesHoy)) {
    const meses = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
    return {
      ok: false,
      msg: `⚠️ *Fecha futura detectada*\n\nEscribiste: *${fecha}*\nHoy estamos en: *${String(mesHoy).padStart(2,"0")}/${añoHoy}* (${meses[mesHoy-1]})\n\n¿Pusiste el mes equivocado? Corrígela y reenvía.`
    };
  }
  return { ok: true };
}

function addDaysDMY(baseDmy = "", days = 0) {
  if (!isFechaDMY(baseDmy)) return hoyDMY();
  const [dd, mm, yyyy] = String(baseDmy).split("/").map(Number);
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
  const d = String(dt.getUTCDate()).padStart(2, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const y = String(dt.getUTCFullYear());
  return `${d}/${m}/${y}`;
}

function safeBtnLabelLocal(txt = "", max = 60) {
  const s = String(txt || "").replace(/\s+/g, " ").trim();
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return chars.slice(0, 55).join("") + "...";
}

function platMetaLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  if (Array.isArray(PLATAFORMAS)) return {};
  return PLATAFORMAS[p] || {};
}

function esPlataformaUsuarioLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  return [
    "stellatv1", "stellatv2", "stellatv3",
    "oleadatv1", "oleadatv3",
    "latintv1", "latintv2", "latintv3", "latintv4",
    "liontv1", "liontv2", "liontv3", "liontv5",
    "evoutouch1", "evoutouch2", "evoutouch3",
    "icomplay1", "icomplay2", "icomplay3", "icomplay5", "icomplay7",
    "iptv1", "iptv3", "iptv4",
  ].includes(p);
}

function getIdentLabelLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  if (esPlataformaUsuarioLocal(p)) return "Usuario";
  return "Correo";
}

function requiereClaveLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  const cfg = platMetaLocal(p);
  if (Object.prototype.hasOwnProperty.call(cfg, "requiereClave")) return cfg.requiereClave === true;
  return !["canva", "gemini", "chatgpt", "duolingo"].includes(p);
}

function requiereCorreoLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  const cfg = platMetaLocal(p);
  // En plataformas con usuario, el identificador se almacena en el mismo
  // campo que el correo y también debe solicitarse antes de la clave.
  if (cfg.permiteUsuario === true) return true;
  if (Object.prototype.hasOwnProperty.call(cfg, "requiereCorreo")) return cfg.requiereCorreo === true;
  return true;
}

function requierePinLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  const cfg = platMetaLocal(p);
  if (Object.prototype.hasOwnProperty.call(cfg, "requierePin")) return cfg.requierePin === true;
  return ["netflix", "disneyp", "disneys", "hbomax", "primevideo", "crunchyroll", "universal"].includes(p);
}

function esSoloCorreoLocal(plataforma = "") {
  return requiereCorreoLocal(plataforma) && !requiereClaveLocal(plataforma) && !requierePinLocal(plataforma);
}

function getAccessTypeLabelLocal(plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  if (!requiereCorreoLocal(p) && !requiereClaveLocal(p) && requierePinLocal(p)) return "Solo PIN";
  if (esSoloCorreoLocal(p)) return "Solo correo";
  if (esPlataformaUsuarioLocal(p)) return "Usuario + clave";
  if (requiereClaveLocal(p) && requierePinLocal(p)) return "Correo + clave + PIN";
  if (requiereClaveLocal(p)) return "Correo + clave";
  if (requierePinLocal(p)) return requiereCorreoLocal(p) ? "Correo + PIN" : "Solo PIN";
  return "Correo";
}

function validateIdentByPlatformLocal(plataforma = "", ident = "") {
  const p = normalizarPlataforma(plataforma);
  const v = String(ident || "").trim();
  if (!v) return false;
  if (esPlataformaUsuarioLocal(p)) {
    return v.length >= 3 && !/\s/.test(v);
  }
  return isEmailLike(v);
}

function normalizeIdentByPlatformLocal(plataforma = "", ident = "") {
  const p = normalizarPlataforma(plataforma);
  const v = String(ident || "").trim();
  if (esPlataformaUsuarioLocal(p)) {
    return v;
  }
  return v.toLowerCase();
}



// R199e · Perfiles que la FICHA (CRM) dice que viven en esta cuenta, por compra: clienteId|compraId → [{ perfilId, nombre, pin }].
async function perfilesPorCompraCuentaLocal(filas = [], plataforma = "", acceso = "") {
  const plat = normalizarPlataforma(plataforma);
  const fam = invCanon.familiaPlataforma(plat);
  const acc = invCanon.normAcceso(normalizeIdentByPlatformLocal(plat, acceso));
  const mapa = new Map();
  const ids = [...new Set((Array.isArray(filas) ? filas : []).map((f) => String(f?.clienteId || "").trim()).filter(Boolean))];
  for (const id of ids) {
    let cli = null;
    try { cli = await getCliente(id); } catch (_) { cli = null; }
    if (!cli) continue;
    const m = perfilesInv.perfilesPorCompraDeCliente(cli, {
      clienteId: id, familia: fam, acceso: acc, perfilesDe: perfilesServicioLocal,
      familiaDe: (p) => invCanon.familiaPlataforma(normalizarPlataforma(p || "")),
      accesoDe: (c) => invCanon.normAcceso(normalizeIdentByPlatformLocal(plat, c || "")),
    });
    for (const [k, v] of m) mapa.set(k, v);
  }
  return mapa;
}

async function resolverVistaClienteInventarioCRM(clienteInv = {}, plataforma = "", acceso = "") {
  const fallback = {
    nombre: String(clienteInv?.nombre || "Sin nombre").trim() || "Sin nombre",
    pagadoPor: String(clienteInv?.pagadoPor || "").trim(),
    clienteId: String(clienteInv?.clienteId || "").trim(),
    compraId: String(clienteInv?.compraId || "").trim(),
    perfilId: String(clienteInv?.perfilId || "").trim(),
  };
  try {
    const plat = normalizarPlataforma(plataforma);
    const accesoNorm = normalizeIdentByPlatformLocal(plat, acceso);
    const pinNorm = String(clienteInv?.pin || "").trim();
    let clientesCRM = [];

    if (fallback.clienteId) {
      const directo = await getCliente(fallback.clienteId);
      if (directo) clientesCRM = [{ id: fallback.clienteId, ...directo }];
    }
    if (!clientesCRM.length) clientesCRM = await getClientesBusquedaSnapshot();

    const matches = [];
    for (const cli of clientesCRM) {
      const titular = String(cli?.nombrePerfil || cli?.nombre || "").trim();
      const servicios = Array.isArray(cli?.servicios) ? cli.servicios : [];
      for (const s of servicios) {
        if (normalizarPlataforma(s?.plataforma || "") !== plat) continue;
        if (fallback.compraId && String(s?.compraId || "").trim() !== fallback.compraId) continue;
        const perfiles = perfilesServicioLocal(s, titular);
        for (const perfil of perfiles) {
          const perfilId = String(perfil?.perfilId || "").trim();
          if (fallback.perfilId && perfilId && perfilId !== fallback.perfilId) continue;
          const perfilAcceso = normalizeIdentByPlatformLocal(plat, perfil?.correo || s?.correo || "");
          if (accesoNorm && perfilAcceso !== accesoNorm) continue;
          const perfilPin = String(perfil?.pin || "").trim();
          if (pinNorm && perfilPin && perfilPin !== pinNorm) continue;
          // R199e · nunca por PIN solo: la fila debe ser de ese perfil (ID) o llevar su nombre / el del pagador.
          // Antes cualquier fila con PIN 0000 tomaba el nombre e IDs de «Leyda Blanco» y quedaba guardada así.
          const nombrePerfilCRM = String(perfil?.nombre || perfil?.perfil || nombrePerfilRealServicioLocal(s, titular) || titular || "").trim();
          if (!perfilesInv.filaCoincidePerfil(
            { nombre: clienteInv?.nombre, pin: pinNorm, perfilId: fallback.perfilId, compraId: fallback.compraId, clienteId: fallback.clienteId },
            { nombre: nombrePerfilCRM, pin: perfilPin, perfilId, compraId: String(s?.compraId || "").trim(), clienteId: String(cli?.id || "").trim() },
            { nombresAlternos: [titular] })) continue;
          matches.push({
            nombre: String(perfil?.nombre || perfil?.perfil || nombrePerfilRealServicioLocal(s, titular) || titular || "Sin nombre").trim(),
            pagadoPor: titular,
            clienteId: String(cli?.id || fallback.clienteId || "").trim(),
            compraId: String(s?.compraId || fallback.compraId || "").trim(),
            perfilId: perfilId || fallback.perfilId,
          });
        }
      }
    }

    if (!matches.length) return fallback;
    let elegido = matches[0];
    if (matches.length > 1) {
      const exactoId = matches.find((x) => fallback.perfilId && x.perfilId === fallback.perfilId)
        || matches.find((x) => fallback.compraId && x.compraId === fallback.compraId)
        || matches.find((x) => fallback.clienteId && x.clienteId === fallback.clienteId && normTxt(x.pagadoPor) === normTxt(fallback.nombre));
      if (exactoId) elegido = exactoId;
      else return fallback;
    }
    return elegido;
  } catch (_) {
    return fallback;
  }
}


// ==========================================================
// CONTROL MAESTRO · SINCRONIZACIÓN AUTOMÁTICA DESDE TELEGRAM
// ==========================================================
// Cuando se quita un cliente desde la cuenta de Bodega en Telegram, también
// se limpia su fila del Excel privado que usa Control Maestro. Se conserva el
// correo/usuario y la clave de la cuenta; solo se borran las columnas del
// cliente, exactamente igual que la acción manual "Borrar del Excel".
const CM_AUTO_ARCHIVOS = "control_maestro_archivos";
const CM_AUTO_CONFIG = "control_maestro_config";
const CM_AUTO_CONFIG_DOC = "principal";
const CM_AUTO_CHUNK_SIZE = 450000;
let cmAutoSyncChain = Promise.resolve();

function cmAutoNorm(value = "") {
  return String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9@.+\s_-]/g, " ").replace(/\s+/g, " ").trim();
}
function cmAutoPerson(value = "") {
  return cmAutoNorm(value).replace(/^(?:(?:perfil|cliente|titular|usuario)\s+)+/, "").trim();
}
function cmAutoCellText(value) {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (value.result != null) return cmAutoCellText(value.result);
    if (value.text != null) return String(value.text);
    if (Array.isArray(value.richText)) return value.richText.map((part) => String(part?.text || "")).join("");
    if (value.hyperlink && value.text) return String(value.text);
  }
  return String(value).trim();
}
function cmAutoHeaderKey(value) {
  return cmAutoNorm(cmAutoCellText(value)).replace(/[^a-z0-9]/g, "").toUpperCase();
}
function cmAutoFirstCol(map, names) {
  for (const name of names) if (map[name]?.length) return map[name][0];
  return 0;
}
function cmAutoFindHeader(ws) {
  let best = null;
  const max = Math.min(Math.max(ws.actualRowCount || ws.rowCount || 20, 20), 80);
  for (let r = 1; r <= max; r += 1) {
    const map = {};
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const key = cmAutoHeaderKey(cell.value);
      if (key) (map[key] || (map[key] = [])).push(col);
    });
    const has = (names) => names.some((name) => map[name]?.length);
    const score =
      (has(["NOMBRE","CLIENTE","NOMBRECLIENTE","NOMBREDELCLIENTE","CLIENTENOMBRE"]) ? 3 : 0) +
      (has(["CELULAR","TELEFONO","TELEFONOCLIENTE","TELEFONOWHATSAPP","WHATSAPP","NUMERO","NUMEROTELEFONO","NUMERODETELEFONO"]) ? 3 : 0) +
      (has(["CORREO","EMAIL","CORREOELECTRONICO","EMAILCUENTA","EMAILDECUENTA","CORREOCUENTA","CORREODECUENTA","CUENTA","USUARIO"]) ? 4 : 0) +
      (has(["CLAVE","CONTRASENA","PASSWORD","CLAVEDECUENTA","CLAVEDELACUENTA"]) ? 2 : 0) +
      (has(["PERFIL","PERFILES","NOMBREDEPERFIL","SLOT","CUPO"]) ? 1 : 0) +
      (has(["EXPIRACION","RENOVACION","VENCIMIENTO","FECHAVENCIMIENTO","FECHADEVENCIMIENTO","FECHARENOVACION","FECHADERENOVACION"]) ? 1 : 0) +
      (has(["PLATAFORMA","SERVICIO","APLICACION","APP","PRODUCTO"]) ? 2 : 0);
    if (!best || score > best.score) best = { row: r, map, score };
  }
  if (!best || best.score < 3) return null;
  const m = best.map;
  return {
    row: best.row,
    name: cmAutoFirstCol(m,["NOMBRE","CLIENTE","NOMBRECLIENTE","NOMBREDELCLIENTE","CLIENTENOMBRE"]),
    seller: cmAutoFirstCol(m,["VENDEDOR","ASESOR"]),
    phone: cmAutoFirstCol(m,["CELULAR","TELEFONO","TELEFONOCLIENTE","TELEFONOWHATSAPP","WHATSAPP","NUMEROTELEFONO","NUMERODETELEFONO","NUMERO"]),
    profile: cmAutoFirstCol(m,["PERFIL","PERFILES","NOMBREDEPERFIL","SLOT","CUPO"]),
    pin: cmAutoFirstCol(m,["PIN","PINPERFIL"]),
    email: cmAutoFirstCol(m,["CORREO","EMAIL","CORREOELECTRONICO","EMAILCUENTA","EMAILDECUENTA","CORREOCUENTA","CORREODECUENTA","CUENTA","USUARIO"]),
    password: cmAutoFirstCol(m,["CLAVE","CONTRASENA","PASSWORD","CLAVEDECUENTA","CLAVEDELACUENTA"]),
    price: cmAutoFirstCol(m,["PRECIO","VALOR","MONTO"]),
    expiry: cmAutoFirstCol(m,["RENOVACION","EXPIRACION","VENCIMIENTO","FECHAVENCIMIENTO","FECHADEVENCIMIENTO","FECHARENOVACION","FECHADERENOVACION"]),
    alert: cmAutoFirstCol(m,["ALERTA","ESTADO"]),
    days: cmAutoFirstCol(m,["DIAS","DIASRESTANTES"]),
    platform: cmAutoFirstCol(m,["PLATAFORMA","SERVICIO","APLICACION","APP","PRODUCTO"]),
  };
}
function cmAutoFamily(platform = "") {
  const p = normalizarPlataforma(platform);
  if (["disneyp","disneys","disney"].includes(p)) return "disney";
  if (/^stellatv[123]$/.test(p) || p === "stellatv") return "stella";
  if (/^oleadatv[13]$/.test(p) || p === "oleada") return "oleada";
  if (/^latintv[1234]$/.test(p) || p === "latintv") return "latintv";
  if (/^liontv[1235]$/.test(p) || p === "liontv") return "liontv";
  if (/^evoutouch[1-4]?$/.test(p) || /^nanotech[1-3]?$/.test(p)) return "evoutouch";
  if (/^icomplay(max)?[12357]?$/.test(p)) return "icomplay";
  if (/^iptv[134]$/.test(p) || p === "iptv") return "iptv";
  return p;
}
function cmAutoPlatformsForSheet(name = "") {
  const n = cmAutoNorm(name);
  if (n.includes("netflix") && n.includes("vip")) return ["vipnetflix"];
  if (n.includes("extra")) return ["vipnetflix"];
  if (n.includes("netflix")) return ["netflix"];
  if (n.includes("disney")) return ["disney"];
  if (n.includes("hbo") || /^max$/.test(n)) return ["hbomax"];
  if (n.includes("prime")) return ["primevideo"];
  if (n.includes("paramount")) return ["paramount"];
  if (n.includes("crunch")) return ["crunchyroll"];
  if (/\bvix\b/.test(n)) return ["vix"];
  if (n.includes("viki")) return ["viki"];
  if (n.includes("universal")) return ["universal"];
  if (n.includes("spotify")) return ["spotify"];
  if (n.includes("youtube")) return ["youtube"];
  if (n.includes("deezer")) return ["deezer"];
  if (n.includes("eleven")) return ["elevenreader"]; // R196u
  if (n.includes("autocad") || n.includes("autodesk")) return ["autocad"]; // R196u
  if (n.includes("canva")) return ["canva"];
  if (n.includes("gemini")) return ["gemini"];
  if (n.includes("chatgpt") || n.includes("openai")) return ["chatgpt"];
  if (n.includes("duolingo")) return ["duolingo"];
  if (n.includes("apple")) return ["appletv"];
  if (/\bstar\b/.test(n)) return ["star"];
  if (n.includes("office 2021")) return ["office2021"];
  if (n.includes("office") || n.includes("microsoft")) return ["office"];
  if (n.includes("windows 10") || n.includes("win 10")) return ["windows10"];
  if (n.includes("windows 11") || n.includes("win 11")) return ["windows11"];
  if (n.includes("adobe")) return ["adobeexpress"];
  if (n.includes("eset") || n.includes("nod32")) return ["eset"];
  if (n.includes("stella")) return ["stella"];
  if (n.includes("oleada")) return ["oleada"];
  if (n.includes("latin tv") || n.includes("latintv")) return ["latintv"];
  if (n.includes("lion tv") || n.includes("liontv")) return ["liontv"];
  if (n.includes("evoutouch") || n.includes("evou touch")) return ["evoutouch"];
  if (n.includes("icomplay")) return ["icomplay"];
  if (n.includes("iptv")) return ["iptv"];
  return [];
}
async function cmAutoReadTemplate() {
  const cfg = await db.collection(CM_AUTO_CONFIG).doc(CM_AUTO_CONFIG_DOC).get();
  const cfgData = cfg.exists ? (cfg.data() || {}) : {};
  const templateId = String(cfgData.plantillaId || "").trim();
  if (!templateId) return null;
  const doc = await db.collection(CM_AUTO_ARCHIVOS).doc(templateId).get();
  if (!doc.exists) return null;
  const meta = doc.data() || {};
  if (meta.estado && meta.estado !== "listo") throw new Error("La plantilla de Control Maestro todavía no está lista.");
  const snap = await doc.ref.collection("archivo").orderBy("index", "asc").get();
  if (!snap.size) throw new Error("La plantilla de Control Maestro no tiene bloques.");
  const base64 = snap.docs.map((d) => String((d.data() || {}).base64 || "")).join("");
  if (!base64) throw new Error("La plantilla de Control Maestro está vacía.");
  return { id: templateId, meta, base64 };
}
async function cmAutoSaveTemplate(buffer, previous, audit = {}) {
  const base64 = Buffer.from(buffer).toString("base64");
  const chunks = [];
  for (let i = 0; i < base64.length; i += CM_AUTO_CHUNK_SIZE) chunks.push(base64.slice(i, i + CM_AUTO_CHUNK_SIZE));
  const now = new Date().toISOString();
  const ref = db.collection(CM_AUTO_ARCHIVOS).doc();
  const filename = String(previous?.meta?.filename || "Sublicuentas.xlsx").slice(0, 180);
  await ref.set({
    version: "control-maestro-v1-20260804", clase: "plantilla", filename,
    size: Buffer.byteLength(buffer), mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    chunks: chunks.length, base64Length: base64.length, dateKey: now.slice(0, 10), createdAt: now,
    createdBy: "telegram", motivo: "telegram_quitar_cliente", estado: "guardando", privado: true,
    owner: "sublicuentas", reemplaza: previous?.id || "", telegramSync: audit,
  });
  let batch = db.batch(); let ops = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    batch.set(ref.collection("archivo").doc(String(i + 1).padStart(4, "0")), { index: i + 1, totalChunks: chunks.length, base64: chunks[i], createdAt: now });
    ops += 1;
    if (ops >= 350) { await batch.commit(); batch = db.batch(); ops = 0; }
  }
  if (ops) await batch.commit();
  await ref.update({ estado: "listo", updatedAt: new Date().toISOString() });
  await db.collection(CM_AUTO_CONFIG).doc(CM_AUTO_CONFIG_DOC).set({
    plantillaId: ref.id, plantillaFilename: filename, plantillaUpdatedAt: now,
    updatedBy: "telegram", version: "control-maestro-v1",
  }, { merge: true });
  try {
    await db.collection("auditoria_eventos").add({
      tipo: "control_maestro_cliente_borrado_desde_telegram", archivoId: ref.id,
      archivoAnteriorId: previous?.id || "", filename, usuario: "telegram", rol: "sublicuentas",
      ...audit, createdAt: now,
    });
  } catch (_) {}
  return ref.id;
}
async function cmAutoRemoveClientOnce({ plataforma = "", acceso = "", cliente = {} } = {}) {
  if (!ExcelJS) return { ok: false, code: "no_exceljs", message: "ExcelJS no disponible." };
  const previous = await cmAutoReadTemplate();
  if (!previous) return { ok: false, code: "no_template", message: "No hay plantilla de Control Maestro configurada." };
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(previous.base64, "base64"));
  const targetAccount = normalizeIdentByPlatformLocal(plataforma, acceso);
  const targetName = cmAutoPerson(cliente?.nombre || "");
  const targetPin = cmAutoNorm(cliente?.pin || "");
  const targetPhone = normalizarTelefonoCliente(cliente?.telefono || cliente?.celular || "");
  const targetFamily = cmAutoFamily(plataforma);
  const candidates = [];

  for (const ws of workbook.worksheets) {
    const sheetKey = cmAutoNorm(ws.name).replace(/[^a-z0-9_]/g, "");
    if (["revision","__sublichat_ids","resumen","dashboard","portada","instrucciones","configuracion"].includes(sheetKey)) continue;
    const h = cmAutoFindHeader(ws); if (!h) continue;
    const sheetFamilies = cmAutoPlatformsForSheet(ws.name).map(cmAutoFamily);
    let currentAccount = "";
    let currentFamily = sheetFamilies[0] || "";
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (_row, rowNumber) => { if (rowNumber > h.row) rows.push(rowNumber); });
    for (const rowNumber of rows) {
      const row = ws.getRow(rowNumber);
      const directAccount = h.email ? normalizeIdentByPlatformLocal(plataforma, cmAutoCellText(row.getCell(h.email).value)) : "";
      if (directAccount) currentAccount = directAccount;
      if (h.platform) {
        const rawPlatform = cmAutoCellText(row.getCell(h.platform).value);
        if (rawPlatform) currentFamily = cmAutoFamily(rawPlatform);
      }
      if (!currentAccount || currentAccount !== targetAccount) continue;
      if (currentFamily && targetFamily && currentFamily !== targetFamily) continue;
      const rowName = h.name ? cmAutoPerson(cmAutoCellText(row.getCell(h.name).value)) : "";
      const rowPin = h.pin ? cmAutoNorm(cmAutoCellText(row.getCell(h.pin).value)) : "";
      const rowPhone = h.phone ? normalizarTelefonoCliente(cmAutoCellText(row.getCell(h.phone).value)) : "";
      const nameMatch = !!targetName && !!rowName && rowName === targetName;
      const pinMatch = !!targetPin && !!rowPin && rowPin === targetPin;
      const phoneMatch = !!targetPhone && !!rowPhone && rowPhone === targetPhone;
      if (!nameMatch && !pinMatch && !phoneMatch) continue;
      let score = 100;
      if (nameMatch) score += 70;
      if (pinMatch) score += 45;
      if (phoneMatch) score += 35;
      if (currentFamily === targetFamily) score += 20;
      candidates.push({ ws, row, rowNumber, h, score, nameMatch, pinMatch, phoneMatch });
    }
  }

  if (!candidates.length) return { ok: false, code: "not_found", message: "No encontré una fila exacta de ese cliente en el Excel." };
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const tied = candidates.filter((c) => c.score === best.score);
  if (tied.length > 1 && !(best.nameMatch && best.pinMatch)) {
    return { ok: false, code: "ambiguous", message: "Encontré más de una fila posible y no borré ninguna para evitar un error." };
  }
  const columns = [best.h.name,best.h.seller,best.h.phone,best.h.profile,best.h.pin,best.h.price,best.h.expiry,best.h.alert,best.h.days].filter((v, i, arr) => v && arr.indexOf(v) === i);
  for (const col of columns) {
    const cell = best.row.getCell(col);
    cell.value = null;
    try { cell.note = undefined; } catch (_) {}
  }
  const out = await workbook.xlsx.writeBuffer();
  const newId = await cmAutoSaveTemplate(out, previous, {
    plataforma: normalizarPlataforma(plataforma), cuenta: targetAccount,
    cliente: String(cliente?.nombre || "").slice(0, 160), pin: String(cliente?.pin || "").slice(0, 40),
    hoja: best.ws.name, fila: best.rowNumber,
  });
  return { ok: true, code: "deleted", hoja: best.ws.name, fila: best.rowNumber, archivoId: newId };
}
function cmAutoRemoveClient(payload) {
  const run = () => cmAutoRemoveClientOnce(payload);
  const result = cmAutoSyncChain.then(run, run);
  cmAutoSyncChain = result.catch(() => null);
  return result;
}

// Sublichat tiene vendedores operativos que no necesariamente poseen una
// cuenta en la colección `revendedores` del Panel de Socios. La validación
// anterior consultaba solo esa colección y rechazaba nombres reales como
// Abner, Yami, Jimena, Heber, Manuel, Elizabeth o Lucy.
const vendedoresReg = require("./lib_vendedores"); // Oct-2026 · registro único de vendedores/socios
// Respaldo solo si el registro no se puede leer.
const VENDEDORES_OPERATIVOS_LOCAL = new Map([
  ["sublicuentas", { nombre: "Sublicuentas", telefono: "89464277" }],
  ["relojes", { nombre: "Relojes", telefono: "32126332" }],
  ["libni", { nombre: "Relojes", telefono: "32126332" }],
  ["yami", { nombre: "Yami", telefono: "96877246" }],
  ["jimena", { nombre: "Jimena", telefono: "88501036" }],
  ["heber", { nombre: "Heber", telefono: "32174922" }],
  ["abner", { nombre: "Abner", telefono: "94306551" }],
  ["manuel", { nombre: "Manuel", telefono: "87989267" }],
  ["geisell", { nombre: "Geisell", telefono: "" }],
  ["geissel", { nombre: "Geisell", telefono: "" }],
  ["elizabeth", { nombre: "Elizabeth", telefono: "" }],
  ["lucy", { nombre: "Lucy", telefono: "" }],
]);
let vendedoresDescubiertosCache = { expiresAt: 0, items: new Map() };

function vendedorNormCanonicoLocal(value = "") {
  const n = normVendedor(value);
  return n === "geissel" ? "geisell" : n;
}

async function cargarVendedoresDescubiertosLocal() {
  if (Date.now() < vendedoresDescubiertosCache.expiresAt) return vendedoresDescubiertosCache.items;
  const items = new Map();
  try {
    const [revSnap, cliSnap] = await Promise.all([
      db.collection("revendedores").get(),
      require("./index_30_espejo_firestore").getColeccion("clientes"),
    ]);
    revSnap.forEach((doc) => {
      const data = doc.data() || {};
      if (data.activo === false) return;
      const nombre = canonicalVendedor(data.nombre || data.usuario || doc.id);
      const telefono = String(data.telefono || data.whatsapp || "").trim();
      [doc.id, data.nombre_norm, data.nombre, data.usuario].forEach((alias) => {
        const key = vendedorNormCanonicoLocal(alias);
        if (key) items.set(key, { nombre, telefono, source: "revendedores" });
      });
    });
    cliSnap.forEach((doc) => {
      const data = doc.data() || {};
      const candidatos = [{
        nombre: data.vendedor, norm: data.vendedor_norm,
        telefono: data.vendedorTelefono,
      }];
      (Array.isArray(data.servicios) ? data.servicios : []).forEach((s) => candidatos.push({
        nombre: s?.vendedor || s?.vendedorNombre,
        norm: s?.vendedor_norm || s?.vendedorNorm,
        telefono: s?.vendedorTelefono || s?.vendedor_telefono,
      }));
      candidatos.forEach((v) => {
        const nombre = canonicalVendedor(v.nombre || v.norm || "");
        const key = vendedorNormCanonicoLocal(v.norm || nombre);
        if (!key || items.has(key)) return;
        items.set(key, { nombre, telefono: String(v.telefono || "").trim(), source: "clientes" });
      });
    });
  } catch (error) {
    logErr("cargarVendedoresDescubiertosLocal", error);
  }
  vendedoresDescubiertosCache = { expiresAt: Date.now() + 5 * 60 * 1000, items };
  return items;
}

async function resolverVendedorRegistradoLocal(value = "") {
  const entrada = canonicalVendedor(value);
  const key = vendedorNormCanonicoLocal(entrada);
  if (!key) return null;
  // Oct-2026 · registro único (lib_vendedores.js): lo guardado desde Web o Bot manda sobre la lista fija.
  try {
    const reg = await vendedoresReg.leerRegistro(db);
    const v = vendedoresReg.buscar(reg, entrada);
    if (v) return { nombre: v.nombre, telefono: v.telefono || "", nombre_norm: v.clave, source: "registro" };
    if (reg.eliminados.includes(key)) return null; // eliminado: no se vuelve a aceptar
  } catch (e) { logErr("resolverVendedorRegistradoLocal registro", e); }
  const operativo = VENDEDORES_OPERATIVOS_LOCAL.get(key);
  if (operativo) return { ...operativo, nombre_norm: vendedorNormCanonicoLocal(operativo.nombre), source: "sublichat" };
  const descubiertos = await cargarVendedoresDescubiertosLocal();
  const found = descubiertos.get(key);
  return found ? { ...found, nombre_norm: key } : null;
}

function docIdInventarioLocal(ident = "", plataforma = "") {
  const p = normalizarPlataforma(plataforma);
  const i = normalizeIdentByPlatformLocal(p, ident)
    .toLowerCase()
    .replace(/[.#$/\[\]\s]+/g, "_");
  return `${p}__${i}`;
}

// Oct-2026 · accountId inmutable. El ID calculado solo sirve para CREAR cuentas nuevas en el bot;
// para encontrar una cuenta existente se usa el resolvedor (ID → ID calculado → plataforma+correo),
// así se encuentran también las creadas desde la Web (ID aleatorio) o con el correo cambiado.
const invCanon = require("./lib_inventario_canonico");
const perfilesInv = require("./lib_perfiles_inventario"); // R199e · un perfil = una fila (sin duplicados)
// R198j · Después de mover un perfil de cuenta: se avisa si salió de otra cuenta o si algo quedó por revisar (nunca en silencio).
async function avisoSyncInventarioLocal(chatId, sync) {
  try {
    if (!sync) return;
    const otras = Array.isArray(sync.retiradosDeOtras) ? sync.retiradosDeOtras : [];
    if (otras.length) await bot.sendMessage(chatId, `🧹 También lo saqué de ${otras.map((x) => x.cuenta).join(", ")}: un perfil vive en una sola cuenta.`);
    if (sync.ok === false || sync.warning) await bot.sendMessage(chatId, `⚠️ Bodega: ${sync.warning || "no se pudo sincronizar la cuenta."} Revise la cuenta anterior en Inventario.`);
  } catch (_) {}
}
async function cuentaInvLocal(plataforma = "", acceso = "", docId = "") {
  const plat = normalizarPlataforma(plataforma);
  const ident = normalizeIdentByPlatformLocal(plat, acceso);
  return invCanon.resolverCuentaInventario(db, { docId, plataforma: plat, acceso: ident, docIdCalculado: docIdInventarioLocal(ident, plat) });
}

function dmyToKeyLocal(dmy = "") {
  const s = String(dmy || "").trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return 0;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  if (!Number.isFinite(dd) || !Number.isFinite(mm) || !Number.isFinite(yyyy)) return 0;
  const dt = new Date(yyyy, mm - 1, dd, 12, 0, 0, 0);
  if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return 0;
  return yyyy * 10000 + mm * 100 + dd;
}

function normEstadoSyncLocal(v = "") {
  return String(v || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function servicioVigenteParaSyncLocal(servicio = {}) {
  const estado = normEstadoSyncLocal(servicio.estado || servicio.status || "");
  if (["cancelado", "inactivo", "eliminado", "no renovo", "no renovo.", "vencido"].includes(estado)) return false;

  const fecha = String(servicio.fechaRenovacion || servicio.renovacion || servicio.fecha || "").trim();
  const fechaKey = dmyToKeyLocal(fecha);
  if (!fechaKey) return estado === "activo" || estado === "vigente";

  return fechaKey >= dmyToKeyLocal(hoyDMY());
}

// Oct-2026 · Regla ÚNICA (igual que Sublichat HQ y la APK): un perfil ocupa su cupo mientras su
// servicio exista en la ficha, aunque la fecha ya haya pasado. El cupo se libera con "No renovó"
// o al eliminar el servicio. Antes /sincronizar_todo quitaba vencidos y la Web/APK los volvía a
// poner: los cupos cambiaban según quién sincronizó por última vez.
function servicioOcupaBodegaLocal(servicio = {}) {
  const estado = normEstadoSyncLocal(servicio.estado || servicio.status || "");
  return !["cancelado", "inactivo", "eliminado", "no renovo", "no renovo."].includes(estado);
}

function getIdentServicioSyncLocal(servicio = {}) {
  return String(servicio.correo || servicio.usuario || servicio.ident || servicio.email || "").trim();
}

function extraerClaveInventarioLocal(data = {}) {
  const valores = [
    data.clave,
    data.password,
    data.pass,
    data.contrasena,
    data["contraseña"],
    data.key,
  ];

  for (const v of valores) {
    const s = String(v || "").trim();
    if (!s) continue;
    const n = normEstadoSyncLocal(s);
    if (["-", "sin clave", "sin password", "n/a", "na", "null", "undefined"].includes(n)) continue;
    return s;
  }
  return "";
}

function extraerPinInventarioLocal(data = {}) {
  const valores = [
    data.pin,
    data.pinPerfil,
    data.pin_perfil,
    data.perfilPin,
    data.perfil_pin,
    data.profilePin,
    data.profile_pin,
    data.pinCliente,
    data.pin_cliente,
    data.pinServicio,
    data.pin_servicio,
  ];

  for (const v of valores) {
    const s = String(v || "").trim();
    if (!s) continue;
    const n = normEstadoSyncLocal(s);
    if (["-", "sin pin", "n/a", "na", "null", "undefined"].includes(n)) continue;
    return s;
  }
  return "";
}

function extraerPinServicioLocal(servicio = {}) {
  return extraerPinInventarioLocal(servicio || {});
}

function getIdentInventarioSyncLocal(data = {}) {
  return String(data.correo || data.usuario || data.ident || data.email || "").trim();
}

function syncIdentKeyLocal(value = "") {
  return String(value || "").trim().toLowerCase();
}

function pickInventarioMatchLocal(rows = [], plataformaPreferida = "") {
  const prefer = normalizarPlataforma(plataformaPreferida);
  const arr = Array.isArray(rows) ? rows.slice() : [];
  if (!arr.length) return null;

  arr.sort((a, b) => {
    const aPrefer = normalizarPlataforma(a.plataforma || "") === prefer ? 1 : 0;
    const bPrefer = normalizarPlataforma(b.plataforma || "") === prefer ? 1 : 0;
    if (bPrefer !== aPrefer) return bPrefer - aPrefer;

    const aClave = extraerClaveInventarioLocal(a.data || {}) ? 1 : 0;
    const bClave = extraerClaveInventarioLocal(b.data || {}) ? 1 : 0;
    if (bClave !== aClave) return bClave - aClave;

    return String(a.id || "").localeCompare(String(b.id || ""), "es", { sensitivity: "base" });
  });

  return arr[0] || null;
}

async function buildInventarioClaveIndexLocal() {
  const byPlatIdent = new Map();
  const byIdent = new Map();

  try {
    const snapInv = await require("./index_30_espejo_firestore").getColeccion("inventario");
    snapInv.forEach((docInv) => {
      const data = docInv.data() || {};
      const plataforma = normalizarPlataforma(data.plataforma || "");
      const identRaw = getIdentInventarioSyncLocal(data);
      if (!plataforma || !identRaw) return;

      const identNorm = syncIdentKeyLocal(normalizeIdentByPlatformLocal(plataforma, identRaw));
      if (!identNorm) return;

      const row = { id: docInv.id, ref: docInv.ref, data, plataforma, ident: identNorm };
      const key = `${plataforma}__${identNorm}`;
      const prev = byPlatIdent.get(key);
      byPlatIdent.set(key, pickInventarioMatchLocal([prev, row].filter(Boolean), plataforma));

      const arr = byIdent.get(identNorm) || [];
      arr.push(row);
      byIdent.set(identNorm, arr);
    });
  } catch (e) {
    logErr("buildInventarioClaveIndexLocal", e);
  }

  return {
    byPlatIdent,
    byIdent,
    findByPlatIdent(plataforma = "", ident = "") {
      const plat = normalizarPlataforma(plataforma);
      const key = `${plat}__${syncIdentKeyLocal(normalizeIdentByPlatformLocal(plat, ident))}`;
      return byPlatIdent.get(key) || null;
    },
    findByAnyIdent(ident = "", plataformaPreferida = "") {
      const key = syncIdentKeyLocal(ident);
      const rows = byIdent.get(key) || [];
      return pickInventarioMatchLocal(rows, plataformaPreferida);
    },
  };
}

async function buscarInventarioFlexiblePorServicioLocal(servicio = {}, plataformaObjetivo = "", inventarioIndex = null) {
  const plat = normalizarPlataforma(plataformaObjetivo || servicio.plataforma || "");
  const identOriginal = getIdentServicioSyncLocal(servicio);
  if (!plat || !identOriginal) return null;

  // IMPORTANTE: nunca emparejar únicamente por correo/usuario.
  // El mismo acceso puede existir en plataformas distintas (por ejemplo,
  // cocacola@... en Disney y Prime Video). El fallback antiguo por "solo correo"
  // podía cambiar la plataforma de un servicio o traer la clave/PIN de otra
  // cuenta. La identidad real de inventario es SIEMPRE plataforma + acceso.
  const index = inventarioIndex || await buildInventarioClaveIndexLocal();
  const inv = index.findByPlatIdent(plat, identOriginal);
  if (!inv) return null;
  return { ...inv, plataformaCoincidente: plat, match: "plataforma_correo" };
}

async function sincronizarUnServicioDesdeInventarioLocal(clientId, idx) {
  const c = await getCliente(clientId);
  if (!c) throw new Error("Cliente no encontrado.");

  const servicios = Array.isArray(c.servicios) ? c.servicios : [];
  if (idx < 0 || idx >= servicios.length) throw new Error("Servicio inválido.");

  const actual = servicios[idx] || {};
  const platActual = normalizarPlataforma(actual.plataforma || "");
  const ident = getIdentServicioSyncLocal(actual);
  if (!ident) throw new Error("Este servicio no tiene correo/usuario.");

  const inv = await buscarInventarioFlexiblePorServicioLocal(actual, platActual);
  if (!inv) throw new Error("No encontré ese correo/usuario en inventario.");

  const platInv = normalizarPlataforma(inv.plataformaCoincidente || inv.plataforma || platActual);
  const claveInv = extraerClaveInventarioLocal(inv.data || {});
  const pinInv = extraerPinInventarioLocal(inv.data || {});
  const patch = { plataforma: platInv };

  if (requiereClaveLocal(platInv)) {
    if (!claveInv) throw new Error("La cuenta existe en inventario, pero no tiene clave guardada.");
    patch.clave = claveInv;
  } else {
    patch.clave = "";
  }

  if (requierePinLocal(platInv)) {
    patch.pin = extraerPinServicioLocal(actual) || pinInv || "";
  } else {
    patch.pin = "";
  }

  await patchServicio(clientId, idx, patch, actual.compraId || "");
  return {
    ok: true,
    plataformaAnterior: platActual,
    plataformaNueva: platInv,
    correo: ident,
    claveActualizada: !!patch.clave,
    pinConservado: !!patch.pin,
    match: inv.match || "",
  };
}

async function sincronizarClavesClientesVigentes(chatId) {
  const lockKey = String(chatId || "global");
  if (!global.__SUBLICUENTAS_SYNC_CLAVES_RUNNING__) global.__SUBLICUENTAS_SYNC_CLAVES_RUNNING__ = new Set();
  const running = global.__SUBLICUENTAS_SYNC_CLAVES_RUNNING__;
  if (running.has(lockKey)) {
    return bot.sendMessage(chatId, "⏳ Ya hay una sincronización de claves en proceso. Espere que termine.");
  }

  running.add(lockKey);
  let clientesRevisados = 0;
  let clientesActualizados = 0;
  let serviciosRevisados = 0;
  let serviciosActualizados = 0;
  let omitidosNoVigentes = 0;
  let omitidosSoloCorreo = 0;
  let sinInventario = 0;
  let sinClaveInventario = 0;
  let sinCorreo = 0;
  let plataformasCorregidas = 0;
  const plataformasActualizadas = new Map();

  try {
    const snapClientes = await db.collection("clientes").get();
    const inventarioIndex = await buildInventarioClaveIndexLocal();

    for (const docCli of snapClientes.docs) {
      clientesRevisados++;
      const resultado = await db.runTransaction(async (tx) => {
        const docActual = await tx.get(docCli.ref);
        if (!docActual.exists) return { changed: false, stats: {}, plataformas: [] };
        const cliente = docActual.data() || {};
        const servicios = Array.isArray(cliente.servicios) ? cliente.servicios : [];
        const stats = {
          serviciosRevisados: 0,
          serviciosActualizados: 0,
          omitidosNoVigentes: 0,
          omitidosSoloCorreo: 0,
          sinInventario: 0,
          sinClaveInventario: 0,
          sinCorreo: 0,
          plataformasCorregidas: 0,
        };
        const plataformas = [];
        let changed = false;
        const nuevosServicios = [];

        for (const servicioRaw of servicios) {
          const servicio = { ...(servicioRaw || {}) };
          let plat = normalizarPlataforma(servicio.plataforma || "");
          stats.serviciosRevisados++;

          if (!servicioVigenteParaSyncLocal(servicio)) {
            stats.omitidosNoVigentes++;
            nuevosServicios.push(servicio);
            continue;
          }
          if (!requiereClaveLocal(plat)) {
            stats.omitidosSoloCorreo++;
            nuevosServicios.push(servicio);
            continue;
          }
          const identOriginal = getIdentServicioSyncLocal(servicio);
          if (!identOriginal) {
            stats.sinCorreo++;
            nuevosServicios.push(servicio);
            continue;
          }

          const inv = await buscarInventarioFlexiblePorServicioLocal(servicio, plat, inventarioIndex);
          if (!inv) {
            stats.sinInventario++;
            nuevosServicios.push(servicio);
            continue;
          }

          const platInv = normalizarPlataforma(inv.plataformaCoincidente || inv.plataforma || plat);
          if (platInv && platInv !== plat && requiereClaveLocal(platInv)) {
            servicio.plataforma = platInv;
            plat = platInv;
            changed = true;
            stats.plataformasCorregidas++;
          }

          const claveInv = extraerClaveInventarioLocal(inv.data || {});
          if (!claveInv) {
            stats.sinClaveInventario++;
            nuevosServicios.push(servicio);
            continue;
          }

          const pinInv = extraerPinInventarioLocal(inv.data || {});
          if (requierePinLocal(plat) && !String(servicio.pin || "").trim() && pinInv) {
            servicio.pin = pinInv;
            changed = true;
          }

          const claveActual = String(servicio.clave || servicio.password || servicio.pass || "").trim();
          if (claveActual !== claveInv) {
            servicio.clave = claveInv;
            delete servicio.password;
            delete servicio.pass;
            changed = true;
            stats.serviciosActualizados++;
            plataformas.push(plat);
          }
          nuevosServicios.push(servicio);
        }

        if (changed) {
          tx.set(docCli.ref, {
            servicios: nuevosServicios,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          }, { merge: true });
        }
        return { changed, stats, plataformas };
      });

      const stats = resultado.stats || {};
      serviciosRevisados += Number(stats.serviciosRevisados || 0);
      serviciosActualizados += Number(stats.serviciosActualizados || 0);
      omitidosNoVigentes += Number(stats.omitidosNoVigentes || 0);
      omitidosSoloCorreo += Number(stats.omitidosSoloCorreo || 0);
      sinInventario += Number(stats.sinInventario || 0);
      sinClaveInventario += Number(stats.sinClaveInventario || 0);
      sinCorreo += Number(stats.sinCorreo || 0);
      plataformasCorregidas += Number(stats.plataformasCorregidas || 0);
      (resultado.plataformas || []).forEach((plat) => {
        plataformasActualizadas.set(plat, (plataformasActualizadas.get(plat) || 0) + 1);
      });
      if (resultado.changed) {
        clientesActualizados++;
        try { cacheInvalidatePrefix(`clientes:doc:${docCli.id}`); } catch (_) {}
      }
    }

    const topPlats = Array.from(plataformasActualizadas.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([plat, total]) => `• ${humanPlatLabelSyncLocal(plat)}: ${total}`)
      .join("\n");

    let txt = `✅ *Claves sincronizadas*\n\n`;
    txt += `👥 Clientes revisados: *${clientesRevisados}*\n`;
    txt += `📝 Clientes actualizados: *${clientesActualizados}*\n`;
    txt += `🧩 Servicios revisados: *${serviciosRevisados}*\n`;
    txt += `🔑 Claves colocadas/actualizadas: *${serviciosActualizados}*\n\n`;
    txt += `ℹ️ No tocados:\n`;
    txt += `• Vencidos/no vigentes: ${omitidosNoVigentes}\n`;
    txt += `• Solo correo: ${omitidosSoloCorreo}\n`;
    txt += `• Sin correo/usuario: ${sinCorreo}\n`;
    txt += `• No encontrados en inventario: ${sinInventario}\n`;
    txt += `• Inventario sin clave: ${sinClaveInventario}`;
    if (topPlats) txt += `\n\n📌 *Por plataforma:*\n${escMD(topPlats)}`;

    return bot.sendMessage(chatId, txt, { parse_mode: "Markdown" });
  } catch (e) {
    logErr("sincronizarClavesClientesVigentes", e);
    return bot.sendMessage(chatId, "⚠️ No se pudo sincronizar claves. Revise los logs del servidor.");
  } finally {
    running.delete(lockKey);
  }
}

function humanPlatLabelSyncLocal(key = "") {
  const p = normalizarPlataforma(key);
  const labels = {
    netflix: "Netflix Premium",
    vipnetflix: "Netflix VIP",
    disneyp: "Disney Premium",
    disneys: "Disney Premium sin ESPN",
    hbomax: "HBO Max",
    primevideo: "Prime Video",
    paramount: "Paramount+",
    crunchyroll: "Crunchyroll",
    vix: "Vix",
    appletv: "Apple TV",
    universal: "Universal+",
    spotify: "Spotify", spotifyfamiliar: "Spotify Familiar",
    youtube: "YouTube",
    deezer: "Deezer",
    elevenreader: "Eleven Reader", autocad: "Autodesk AutoCAD", // R196u
    stellatv1: "Stella TV (1 dispositivo)",
    stellatv2: "Stella TV (2 dispositivos)",
    stellatv3: "Stella TV (3 dispositivos)",
    oleadatv1: "Oleada TV (1)",
    oleadatv3: "Oleada TV (3)",
    latintv1: "LatinTV (1 dispositivo)",
    latintv2: "LatinTV (2 dispositivos)",
    latintv3: "LatinTV (3 dispositivos)",
    latintv4: "LatinTV (4 dispositivos)",
    liontv1: "LionTV (1 dispositivo)",
    liontv2: "LionTV (2 dispositivos)",
    liontv3: "LionTV (3 dispositivos)",
    liontv5: "LionTV (5 dispositivos)",
    evoutouch1: "Nanotech (1 dispositivo)", evoutouch2: "Nanotech (2 dispositivos)", evoutouch3: "Nanotech (3 dispositivos)", evoutouch4: "Nanotech (1 dispositivo)", icomplay1: "ICOMPLAY (1)", icomplay2: "ICOMPLAY (2)", icomplay3: "ICOMPLAY (3)", icomplay5: "ICOMPLAY (5)", icomplay7: "ICOMPLAY (7)",
    iptv1: "IPTV anterior (1)",
    iptv3: "IPTV anterior (3)",
    iptv4: "IPTV anterior (4)",
    canva: "Canva",
    gemini: "Gemini Pro",
    chatgpt: "ChatGPT",
    duolingo: "Duolingo",
    office: "Microsoft 365",
    office2021: "Office 2021",
  };
  return labels[p] || String(key || "");
}

function getTotalPorPlataformaLocal(plat = "") {
  const p = normalizarPlataforma(plat);
  const map = {
    netflix: 5,
    vipnetflix: 1,
    disneyp: 6,
    disneys: 3,
    hbomax: 5,
    primevideo: 5,
    paramount: 5,
    crunchyroll: 5,
    vix: 4,
    appletv: 4,
    universal: 4,
    spotify: 1,
    youtube: 1,
    deezer: 1,
    elevenreader: 1, autocad: 1, // R196u
    stellatv1: 1,
    stellatv2: 2,
    stellatv3: 3,
    oleadatv1: 1,
    oleadatv3: 3,
    latintv1: 1,
    latintv2: 2,
    latintv3: 3,
    latintv4: 4,
    liontv1: 1,
    liontv2: 2,
    liontv3: 3,
    liontv5: 5,
    evoutouch1: 1, evoutouch2: 2, evoutouch3: 3, evoutouch4: 1, icomplay1: 1, icomplay2: 2, icomplay3: 3, icomplay5: 5, icomplay7: 7,
    iptv1: 1,
    iptv3: 3,
    iptv4: 4,
    canva: 1,
    gemini: 1,
    chatgpt: 1,
    duolingo: 1,
    office: 1,
    office2021: 1,
  };
  return map[p] || 1;
}

function identIcon(plataforma = "") {
  return getIdentLabelLocal(plataforma) === "Usuario" ? "👤" : "📧";
}

const PLATFORM_KEYS = Array.isArray(PLATAFORMAS)
  ? PLATAFORMAS
  : Object.keys(PLATAFORMAS || {});

function normalizeTelegramIdLocal(value = "") {
  return String(value == null ? "" : value).trim();
}

function getSuperAdminIdsLocal() {
  const raw = String(SUPER_ADMIN || "").trim();
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,\s]+/)
        .map((x) => normalizeTelegramIdLocal(x))
        .filter(Boolean)
    )
  );
}

// Autorización centralizada. No se mantienen listas paralelas de permisos en
// handlers: todas las decisiones pasan por index_23_access_control.js a través
// de isAdmin / isSuperAdmin / isVendedor.
async function safeIsSuperAdminLocal(userId) {
  try { return await isSuperAdmin(userId); }
  catch (e) { logErr("safeIsSuperAdminLocal", e?.message || e); return false; }
}

async function safeIsAdminLocal(userId) {
  try { return await isAdmin(userId); }
  catch (e) { logErr("safeIsAdminLocal", e?.message || e); return false; }
}

async function safeGetRevendedorLocal(userId) {
  try {
    const rev = await getRevendedorPorTelegramId(userId);
    if (!rev || typeof rev !== "object") return null;
    return typeof normalizeRevendedorDoc === "function" ? normalizeRevendedorDoc(rev) : rev;
  } catch (e) {
    logErr("safeGetRevendedorLocal", e?.stack || e?.message || e);
    return null;
  }
}

async function safeIsVendedorLocal(userId) {
  try { return await isVendedor(userId); }
  catch (e) { logErr("safeIsVendedorLocal", e?.message || e); return false; }
}

async function safeAccessContextLocal(userId) {
  try { return await accessControl.getAccessContext(userId); }
  catch (e) { logErr("safeAccessContextLocal", e?.message || e); return { active:false, role:"none", profile:"none", permissions:new Set() }; }
}

async function safeHasPermissionLocal(userId, permission) {
  try { return await accessControl.hasPermission(userId, permission); }
  catch (e) { logErr(`safeHasPermissionLocal:${permission}`, e?.message || e); return false; }
}

async function requirePermissionLocal(chatId, userId, permission, message = "⛔ No tiene permiso para esta función.") {
  if (await safeHasPermissionLocal(userId, permission)) return true;
  try { await bot.sendMessage(chatId, message); } catch (_) {}
  return false;
}

async function getActiveAdminIdsLocal() {
  const ids = new Set(getSuperAdminIdsLocal());

  try {
    const snap = await db.collection("admins").get();
    snap.forEach((d) => {
      const data = d.data() || {};
      if (data.activo === false) return;

      ids.add(normalizeTelegramIdLocal(d.id));

      const tg = normalizeTelegramIdLocal(data.telegramId || data.telegramID || data.userId || "");
      if (tg) ids.add(tg);
    });
  } catch (e) {
    logErr("getActiveAdminIdsLocal", e?.stack || e?.message || e);
  }

  // Solo IDs numéricos de Telegram. Un documento placeholder en "admins"
  // (ej. id "user_id") hacía fallar el AutoTXT 7AM con "chat not found".
  return Array.from(ids).filter((id) => /^-?\d{5,}$/.test(id));
}

async function getActiveRevendedoresLocal() {
  const out = [];
  try {
    const snap = await db.collection("revendedores").get();
    snap.forEach((d) => {
      const data = d.data() || {};
      const telegramId = normalizeTelegramIdLocal(data.telegramId || data.telegramID || data.userId || "");
      if (!data.activo || !data.nombre || !telegramId) return;
      out.push({ id: d.id, ...data, telegramId });
    });
  } catch (e) {
    logErr("getActiveRevendedoresLocal", e?.stack || e?.message || e);
  }
  return out;
}

async function answerCallbackSilentlySafe(q) {
  try {
    if (q?.id) await bot.answerCallbackQuery(q.id);
  } catch (_) {}
}

function resetChatState(chatId) {
  try { pending?.delete?.(String(chatId)); } catch (_) {}
  try { panelMsgId?.delete?.(String(chatId)); } catch (_) {}
  // ✅ NO borrar wizard aquí — se borra solo en go:inicio o al finalizar
}

function resetChatStateFull(chatId) {
  try { pending?.delete?.(String(chatId)); } catch (_) {}
  try { wizard?.delete?.(String(chatId)); } catch (_) {}
  try { panelMsgId?.delete?.(String(chatId)); } catch (_) {}
}

function clearFlowStateKeepPanel(chatId) {
  try { pending?.delete?.(String(chatId)); } catch (_) {}
  try { wizard?.delete?.(String(chatId)); } catch (_) {}
  // Modo app: no borrar panelMsgId para que el menú edite la misma pantalla.
}

// ✅ DEBOUNCE: evita procesar múltiples "menu" rápidos del mismo chat
const menuDebounce = global.__SUBLICUENTAS_MENU_DEBOUNCE__ =
  global.__SUBLICUENTAS_MENU_DEBOUNCE__ || new Map();

function isMenuDebounced(chatId) {
  const key = String(chatId);
  const last = menuDebounce.get(key) || 0;
  const now = Date.now();
  if (now - last < 2000) return true; // bloqueado si < 2 segundos
  menuDebounce.set(key, now);
  return false;
}

function forceNextPanelAtBottom(chatId) {
  try { panelMsgId?.delete?.(String(chatId)); } catch (_) {}
}



async function sendBottomMainMenu(chatId, userId, fromText = false) {
  if (fromText && isMenuDebounced(chatId)) return null;
  try {
    if (fromText) forceNextPanelAtBottom(chatId);
    clearFlowStateKeepPanel(chatId);

    const ctx = await safeAccessContextLocal(userId);
    if (!ctx.active) return bot.sendMessage(chatId, "⛔ Acceso denegado");

    if (ctx.role === "vendedor") {
      return upsertPanel(chatId, "👤 *MENÚ VENDEDOR*\n\nSeleccione una opción:", [
        [{ text: "📅 Mis renovaciones hoy", callback_data: "ren:mis:hoy", style: "primary" }, { text: "⏳ Próximos 3 días", callback_data: "ren:mis:prox3", style: "primary" }],
        [{ text: "📄 TXT renovaciones", callback_data: "txt:mis", style: "primary" }, { text: "👥 Mis clientes", callback_data: "vend:clientes", style: "primary" }],
        [{ text: "🧾 TXT mis clientes", callback_data: "vend:clientes:txt", style: "primary" }, { text: "💰 Mi resumen del mes", callback_data: "vend:resumen", style: "success" }],
        [{ text: "🔴 Mis vencidos", callback_data: "vend:vencidos", style: "danger" }],
        [{ text: "🔍 Buscar cliente", callback_data: "vend:buscar", style: "primary" }],
      ], "Markdown");
    }

    const can = (permission) => permissionGranted(ctx.permissions, permission);
    const buttons = [];
    if (can("inventario.read")) buttons.push({ text: "🎯 Control cuentas", callback_data: "menu:inventario", style: "primary" });
    if (can("clientes.read")) buttons.push({ text: "👥 Clientes", callback_data: "menu:clientes", style: "primary" });
    if (can("finanzas.read")) buttons.push({ text: "💰 Control financiero", callback_data: "menu:pagos", style: "success" });
    if (ctx.role === "superadmin" || ["sublicuentas", "relojes"].includes(String(ctx.profile || ""))) buttons.push({ text: "💼 Ciclo y planilla", callback_data: "fl:menu", style: "success" }); // R104 · solo Sublicuentas y Relojes
    if (can("reportes.read")) buttons.push({ text: "🚨 Riesgos", callback_data: "menu:alertas", style: "danger" });
    if (can("reportes.read")) buttons.push({ text: "📊 Análisis", callback_data: "menu:dashboard", style: "primary" });
    if (can("equipo.manage")) buttons.push({ text: "👤 Revendedores", callback_data: "menu:revendedores", style: "primary" });

    const rows = [];
    for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
    const profileLabel = ({ sublicuentas:"Sublicuentas", relojes:"Relojes", geisell:"Geisell", magdiel:"Magdiel" })[ctx.profile] || ctx.name || "Administrador";
    const texto = `📊 *CENTRO DE OPERACIONES*\n\n👤 ${escMD(profileLabel)}\n\nSeleccione una opción:`;
    if (!rows.length) rows.push([{ text:"🏠 Inicio", callback_data:"go:inicio" }]);
    return upsertPanel(chatId, texto, rows, "Markdown");
  } catch (err) {
    logErr("sendBottomMainMenu", err?.stack || err?.message || err);
    return bot.sendMessage(chatId, "⚠️ Error interno al abrir el menú.");
  }
}

function normalizeLooseText(txt = "") {
  return String(txt || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normVendorText(v = "") {
  return String(v || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function safeFileNameLocal(v = "", fallback = "archivo") {
  const s = String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return s || fallback;
}


async function enviarExcelClientesGeneralBot(chatId) {
  try {
    await bot.sendMessage(chatId, "⏳ Generando Excel profesional de clientes...");
    const { generarExcelClientesGeneral } = require("./index_11_clientes_excel");
    const rawBuffer = await generarExcelClientesGeneral();
    const buffer = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer);

    if (!buffer || !buffer.length) {
      return bot.sendMessage(chatId, "❌ Error al generar el archivo de clientes.");
    }

    const fecha = hoyDMY().replace(/\//g, "-");
    await bot.sendDocument(chatId, buffer,
      {
        caption:
          "📊 Excel CRM Clientes — Nivel Saiyajin\n" +
          "✅ Resumen\n" +
          "✅ Clientes vigentes\n" +
          "✅ Recuperar clientes (no vigentes)\n" +
          "✅ Clientes top\n" +
          "✅ Pagos y servicios\n" +
          "✅ Vendedores"
      },
      {
        filename: `clientes_sublicuentas_${fecha}.xlsx`,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }
    );

    return bot.sendMessage(chatId, "✅ Excel de clientes generado correctamente.");
  } catch (e) {
    logErr("enviarExcelClientesGeneralBot", e?.stack || e?.message || e);
    return bot.sendMessage(chatId, `❌ Error generando Excel de clientes: ${e?.message || "desconocido"}`);
  }
}

function formatearBloqueRenovaciones(rows = [], titulo = "") {
  const items = Array.isArray(rows) ? rows : [];
  let txt = "";
  txt += "==============================\n";
  txt += `${titulo}\n`;
  txt += "==============================\n";

  if (!items.length) {
    txt += "Sin registros.\n\n";
    return txt;
  }

  items.forEach((x, i) => {
    txt += `${i + 1}) ${x.nombrePerfil || "Sin nombre"}\n`;
    txt += `Telefono: ${x.telefono || "-"}\n`;
    txt += `Plataforma: ${x.plataforma || "-"}\n`;
    if (requiereCorreoLocal(x.plataforma || "")) txt += `${getIdentLabelLocal(x.plataforma || "")}: ${x.correo || "-"}\n`;
    if (requierePinLocal(x.plataforma || "")) txt += `PIN: ${x.pin || "-"}\n`;
    txt += `Precio: L${Number(x.precio || 0).toFixed(2)}\n`;
    txt += `Fecha: ${x.fechaRenovacion || "-"}\n`;
    txt += `\n`;
  });

  return txt;
}

function generarTxtRenovacionesPro(vendedorNombre = "", fechaHoy = "", fechaMas3 = "", rowsHoy = [], rowsMas3 = []) {
  let txt = "";
  txt += `RENOVACIONES - ${vendedorNombre}\n`;
  txt += `FECHA DE ENVIO: ${fechaHoy}\n\n`;

  if (rowsMas3.length) {
    txt += formatearBloqueRenovaciones(rowsMas3, `⏳ VENCEN EN 3 DIAS (${fechaMas3})`);
  }

  if (rowsHoy.length) {
    txt += formatearBloqueRenovaciones(rowsHoy, `📅 VENCEN HOY (${fechaHoy})`);
  }

  return txt.trim() + "\n";
}

async function enviarTxtRenovacionesVendedorPro(chatId, vendedorNombre = "") {
  const fechaHoy = hoyDMY();
  const fechaMas3 = addDaysDMY(fechaHoy, 3);

  const rowsHoy = await obtenerRenovacionesPorFecha(fechaHoy, vendedorNombre);
  const rowsMas3 = await obtenerRenovacionesPorFecha(fechaMas3, vendedorNombre);

  if (!rowsHoy.length && !rowsMas3.length) {
    return false;
  }

  const contenido = generarTxtRenovacionesPro(vendedorNombre, fechaHoy, fechaMas3, rowsHoy, rowsMas3);
  const nombre = `renovaciones_${safeFileNameLocal(vendedorNombre, "vendedor")}_${fechaHoy.replace(/\//g, "-")}.txt`;
  await enviarTxtComoArchivo(chatId, contenido, nombre);
  return true;
}

async function enviarTxtRenovacionesAdminPro(chatId) {
  const fechaHoy = hoyDMY();
  const fechaMas3 = addDaysDMY(fechaHoy, 3);

  const rowsHoy = await obtenerRenovacionesPorFecha(fechaHoy, null);
  const rowsMas3 = await obtenerRenovacionesPorFecha(fechaMas3, null);

  if (!rowsHoy.length && !rowsMas3.length) {
    return false;
  }

  const contenido = generarTxtRenovacionesPro("GENERAL", fechaHoy, fechaMas3, rowsHoy, rowsMas3);
  const nombre = `renovaciones_general_${fechaHoy.replace(/\//g, "-")}.txt`;
  await enviarTxtComoArchivo(chatId, contenido, nombre);
  return true;
}

async function enviarResumenVendedorPro(chatId, vendedorNombre = "") {
  const fechaHoy = hoyDMY();
  const fechaMas3 = addDaysDMY(fechaHoy, 3);
  const hoyTs = parseDMYtoTS(fechaHoy);

  const snap = await require("./index_30_espejo_firestore").getColeccion("clientes");

  let clientesActivos = 0;
  let renovacionesHoy = 0;
  let renovacionesMas3 = 0;
  let vencidas = 0;
  let totalMensual = 0;

  snap.forEach((d) => {
    const c = d.data() || {};
    const vendedorNorm = normVendedor(vendedorNombre || "");
    const servicios = (Array.isArray(c.servicios) ? c.servicios : [])
      .filter((s) => vendedorEfectivoServicio(s, c).vendedor_norm === vendedorNorm);
    if (servicios.length) clientesActivos++;

    servicios.forEach((s) => {
      const fecha = fechaDMYCompatLocal(s.fechaRenovacion || "");
      const ts = parseDMYtoTS(fecha);

      totalMensual += Number(s.precio || 0);

      if (fecha === fechaHoy) renovacionesHoy++;
      if (fecha === fechaMas3) renovacionesMas3++;
      if (ts && ts < hoyTs) vencidas++;
    });
  });

  let txt = "💰 *MI RESUMEN*\n\n";
  txt += `👤 *Vendedor:* ${escMD(vendedorNombre || "-")}\n`;
  txt += `👥 *Clientes activos:* ${clientesActivos}\n`;
  txt += `📅 *Renovaciones hoy:* ${renovacionesHoy}\n`;
  txt += `⏳ *Renovaciones en 3 días:* ${renovacionesMas3}\n`;
  txt += `🔴 *Vencidas:* ${vencidas}\n`;
  txt += `💵 *Total mensual estimado:* L${escMD(Number(totalMensual || 0).toFixed(2))}`;

  return upsertPanel(chatId, txt, [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]);
}

function getClienteEstadoCRM(c = {}) {
  const servicios = Array.isArray(c.servicios) ? c.servicios : [];
  const hoyTs = parseDMYtoTS(hoyDMY());

  for (const s of servicios) {
    const fecha = fechaDMYCompatLocal(s.fechaRenovacion || "");
    const ts = parseDMYtoTS(fecha);
    if (ts && ts >= hoyTs) return "vigente";
  }

  return "no_vigente";
}

async function getClientesRowsLocal() {
  const snap = await require("./index_30_espejo_firestore").getColeccion("clientes");
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() || {}) }))
    .filter((cliente) => !String(cliente.consolidadoEn || "").trim())
    .map((cliente) => ({ ...cliente, telefono: normalizarTelefonoCliente(cliente.telefono_norm || cliente.telefono || "") || cliente.telefono || "" }));
}

async function enviarAgendaSimpleClientesTXT(chatId) {
  const rows = await getClientesRowsLocal();
  rows.sort((a, b) => normVendorText(a.nombrePerfil || "").localeCompare(normVendorText(b.nombrePerfil || ""), "es"));

  let vigentes = 0;
  let noVigentes = 0;
  let txt = "CLIENTES - AGENDA SIMPLE\n\n";

  rows.forEach((c, i) => {
    const estado = getClienteEstadoCRM(c);
    const etiqueta = estado === "vigente" ? "Vigente" : "No vigente";
    if (estado === "vigente") vigentes++;
    else noVigentes++;
    txt += `${i + 1}) ${c.nombrePerfil || "Sin nombre"} | ${c.telefono || "-"} | ${etiqueta}\n`;
  });

  txt += `\nTotal clientes: ${rows.length}\n`;
  txt += `Vigentes: ${vigentes}\n`;
  txt += `No vigentes: ${noVigentes}\n`;

  return enviarTxtComoArchivo(chatId, txt, `clientes_agenda_simple_${hoyDMY().replace(/\//g, "-")}.txt`);
}

async function enviarClientesPorEstadoTXT(chatId, targetState = "vigente") {
  const rows = await getClientesRowsLocal();
  const filtered = rows
    .filter((c) => getClienteEstadoCRM(c) === targetState)
    .sort((a, b) => normVendorText(a.nombrePerfil || "").localeCompare(normVendorText(b.nombrePerfil || ""), "es"));

  const titulo = targetState === "vigente" ? "CLIENTES VIGENTES" : "CLIENTES NO VIGENTES";
  let txt = `${titulo}\n\n`;

  if (!filtered.length) {
    txt += "Sin registros.\n";
  } else {
    filtered.forEach((c, i) => {
      txt += `${i + 1}) ${c.nombrePerfil || "Sin nombre"} | ${c.telefono || "-"} | ${c.vendedor || "-"}\n`;
    });
  }

  txt += `\nTotal: ${filtered.length}\n`;

  const nombre = targetState === "vigente"
    ? `clientes_vigentes_${hoyDMY().replace(/\//g, "-")}.txt`
    : `clientes_no_vigentes_${hoyDMY().replace(/\//g, "-")}.txt`;

  return enviarTxtComoArchivo(chatId, txt, nombre);
}

async function enviarResumenCRMLocal(chatId) {
  const rows = await getClientesRowsLocal();

  let vigentes = 0;
  let noVigentes = 0;
  let totalMensual = 0;
  let conTelefono = 0;

  for (const c of rows) {
    if (String(c.telefono || "").trim()) conTelefono++;
    const estado = getClienteEstadoCRM(c);
    if (estado === "vigente") vigentes++;
    else noVigentes++;

    const servicios = Array.isArray(c.servicios) ? c.servicios : [];
    for (const s of servicios) totalMensual += Number(s.precio || 0);
  }

  let txt = "📊 *RESUMEN CRM*\n\n";
  txt += `👥 *Total clientes:* ${rows.length}\n`;
  txt += `📱 *Con teléfono:* ${conTelefono}\n`;
  txt += `🟢 *Vigentes:* ${vigentes}\n`;
  txt += `🔴 *No vigentes:* ${noVigentes}\n`;
  txt += `💰 *Total mensual estimado:* L${escMD(Number(totalMensual || 0).toFixed(2))}`;

  return upsertPanel(chatId, txt, [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]);
}

// ===============================
// ✅ FIX: buscarClientesFallbackLocal con búsqueda parcial
// ===============================
async function buscarClientesFallbackLocal(query = "") {
  const qRaw = String(query || "").trim();
  const qNorm = normalizeLooseText(qRaw);
  const qDigits = normalizarTelefonoCliente(qRaw);

  if (!qNorm && !qDigits) return [];
  if (isEmailLike(qRaw)) return [];

  const out = new Map();
  try {
    // Reutiliza el snapshot de buscarClienteRobusto: NO vuelve a leer Firestore.
    const rows = await getClientesBusquedaSnapshot();
    for (const x of rows) {
      const nombres = [x.nombrePerfil, x.nombre, x.cliente, x.nombre_norm]
        .map((v) => normalizeLooseText(v || ""));
      const vendedores = [x.vendedor, x.vendedor_norm]
        .map((v) => normalizeLooseText(v || ""));
      const telefonos = [x.telefono, x.telefono_norm, x.whatsapp, x.numero]
        .map((v) => normalizarTelefonoCliente(v || ""));

      let match = false;
      if (qDigits && qDigits.length >= 4 && telefonos.some((v) => v.includes(qDigits))) match = true;
      if (!match && qNorm && qNorm.length >= 2) {
        if (nombres.some((v) => v.includes(qNorm))) match = true;
        if (!match && vendedores.some((v) => v.includes(qNorm))) match = true;
      }

      if (match) out.set(x.id, x);
      if (out.size >= 30) break;
    }
  } catch (e) {
    logErr("buscarClientesFallbackLocal:cache", e?.stack || e?.message || e);
  }
  return Array.from(out.values()).slice(0, 30);
}

// ===============================
// ✅ FIX: resolverBusquedaAdmin sin return prematuro
// ===============================

function isNavigationTextLocal(text = "") {
  const s = String(text || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  return new Set([
    "menu",
    "menú",
    "/menu",
    "inicio",
    "/inicio",
    "start",
    "/start",
    "volver",
    "atras",
    "atrás",
    "cancelar",
    "cancel",

    // etiquetas del menú principal: no deben disparar búsqueda
    "alertas",
    "riesgos",
    "clientes",
    "cliente",
    "clientes crm",
    "crm",
    "finanzas",
    "control financiero",
    "inventario",
    "control cuentas",
    "dashboard",
    "analisis",
    "análisis",
  ]).has(s);
}

// Modos que REALMENTE esperan que el usuario escriba una respuesta.
// Cualquier otro pending es un selector por botones y jamás debe bloquear
// una nueva búsqueda escrita (correo, teléfono o nombre).
const PENDING_TEXT_INPUT_MODES_LOCAL = new Set([
  "cliAddServClave",
  "cliAddServFecha",
  "cliAddServMail",
  "cliAddServPin",
  "cliAddServPrecio",
  "cliAddServVendedor",
  "cliEditNombre",
  "cliEditTel",
  "cliEditVendedor",
  "cliProfAddKey",
  "cliProfAddMail",
  "cliProfAddName",
  "cliProfAddPin",
  "cliProfEdit",
  "cliRenovarFechaManual",
  "cliRenovarFechaManualAll",
  "cliServEditClave",
  "cliServEditFecha",
  "cliServEditMail",
  "cliServEditPin",
  "cliServEditPrecio",
  "cliServEditVendedor",
  "cliServSetPlatPin",
  "finBancosFechaAsk",
  "finBancosRangoFin",
  "finBancosRangoInicio",
  "finCierreCajaAsk",
  "finCierreCajaRangoFin",
  "finCierreCajaRangoInicio",
  "finDetalleBancoFin",
  "finDetalleBancoInicio",
  "finDetalleBancoNombreAsk",
  "finEditBanco",
  "finEditDetalle",
  "finEditFecha",
  "finEditMonto",
  "finEditMotivo",
  "finEditPlataforma",
  "finEgresoDetalle",
  "finEgresoFecha",
  "finEgresoMonto",
  "finEliminarFechaAsk",
  "finFechaR133",
  "finExcelRangoFin",
  "finExcelRangoInicio",
  "finIngresoDetalle",
  "finIngresoFecha",
  "finIngresoMonto",
  "finIngresoPlataformaManual",
  "finResumenBancoMesAsk",
  "finResumenFechaAsk",
  "finResumenRangoFin",
  "finResumenRangoInicio",
  "finTopCombosRangoFin",
  "finTopCombosRangoInicio",
  "finTopPlataformasMesAsk",
  "finTopPlataformasRangoFin",
  "finTopPlataformasRangoInicio",
  "invEditClave",
  "invNewClave",
  "invNewCorreo",
  "invNewPerfiles",
  "invRestarQty",
  "invSumarQty",
  "mailAddClienteNombre",
  "mailAddClientePin",
  "mailEditClaveCorreo",
  "mailEditCapacidad",
  "mailEditCorreoCuenta",
  "mailEditPin",
  "revAddNombre",
  "revAddTelegramId",
  "vendBuscarCliente",
]);

function interactiveStateAgeMsLocal(state) {
  const ts = Number(state?._ts || state?.updatedAt || 0);
  return ts > 0 ? Math.max(0, Date.now() - ts) : 0;
}

function cleanupStaleInteractiveStateLocal(chatId) {
  const key = String(chatId);
  const maxAge = 15 * 60 * 1000;
  try {
    const p = pending.get(key);
    if (p && interactiveStateAgeMsLocal(p) > maxAge) pending.delete(key);
  } catch (_) {}
  try {
    const w = wizard.get(key);
    if (w && interactiveStateAgeMsLocal(w) > maxAge) wizard.delete(key);
  } catch (_) {}
}

// Estados que son SOLO de navegación/confirmación por botones.
// Es importante que esta sea una lista de exclusión: cualquier pending nuevo
// o desconocido se trata por defecto como flujo que espera texto. Así una
// fecha, precio, correo, clave, PIN, vendedor, nombre, etc. jamás cae por
// accidente en el buscador general y termina mostrando “Sin resultados”.
const PENDING_BUTTON_ONLY_MODES_LOCAL = new Set([
  "bajaMasiva",
  "cliProfDelete",
  "cliRenNoRenovo",
  "cliServDelete",
  "cliServSelectPlat",
  "finEgresoBancoPick",
  "finEgresoMotivoPick",
  "finIngresoBancoPick",
  "invSubmenuCtx",
  "mailDelClientePickCtx",
  "mailEditPinPickCtx",
]);

function pendingReallyExpectsTextLocal(state) {
  if (!state) return false;
  const mode = String(state.mode || "").trim();
  if (!mode) return true;
  if (PENDING_BUTTON_ONLY_MODES_LOCAL.has(mode)) return false;
  if (PENDING_TEXT_INPUT_MODES_LOCAL.has(mode)) return true;

  // Fallback seguro: si mañana se agrega un nuevo modo y se olvida añadirlo
  // a la lista de texto, NO permitir que el buscador se robe la respuesta.
  return true;
}

// ==========================================================
// CAMBIO DE PLATAFORMA DIRECTO Y SEGURO
// ==========================================================
// El flujo anterior necesitaba un segundo callback para mostrar una
// confirmación. En algunos despliegues ese segundo callback quedaba sin
// procesar y la pantalla parecía congelada. Ahora tocar la plataforma
// ejecuta el movimiento inmediatamente contra Firestore. Los callbacks
// antiguos mail_move_to siguen funcionando y se enrutan aquí también.
async function moverCuentaPorTokenYDestinoLocal(chatId, token = "", nuevaRaw = "") {
  const moveToken = String(token || "").trim();
  const nuevaPlat = normalizarPlataforma(nuevaRaw || "");

  if (!moveToken) throw new Error("No pude identificar la cuenta. Abra la cuenta nuevamente.");
  if (!esPlataformaValida(nuevaPlat)) throw new Error("Plataforma destino inválida.");

  const found = await buscarCuentaInventarioPorMoveToken(moveToken);
  if (!found) throw new Error("La cuenta ya no existe en Bodega.");

  const src = found.data || {};
  const oldPlat = normalizarPlataforma(src.plataforma || "");
  const acceso = String(src.correo || src.usuario || src.ident || "").trim();
  if (!oldPlat || !acceso) throw new Error("La cuenta no tiene plataforma o correo/usuario válido.");
  if (oldPlat === nuevaPlat) {
    return { sinCambios: true, anterior: oldPlat, nueva: nuevaPlat, ident: acceso, found };
  }

  const r = await moverCuentaInventarioPlataforma(found.id, nuevaPlat);
  pending.delete(String(chatId));
  forceNextPanelAtBottom(chatId);

  await bot.sendMessage(
    chatId,
    `✅ *Cuenta movida correctamente*\n\n${escMD(humanPlataforma(r.anterior))} ➜ *${escMD(humanPlataforma(r.nueva))}*\n${identIcon(r.nueva)} ${escMD(r.ident)}\n👥 Cupos actuales: ${r.ocupados}/${r.capacidad}\n\nAhora ejecute /sincronizar_todo para reconciliar los perfiles vigentes del CRM con Bodega.`,
    { parse_mode: "Markdown" }
  );
  await mostrarPanelCorreo(chatId, r.nueva, r.ident);
  return r;
}

async function moverCuentaPorAccesoLocal(chatId, accesoRaw = "", nuevaRaw = "", origenRaw = "") {
  const acceso = String(accesoRaw || "").trim();
  const nuevaPlat = normalizarPlataforma(nuevaRaw || "");
  const origenPlat = origenRaw ? normalizarPlataforma(origenRaw) : "";
  if (!acceso) throw new Error("Falta el correo/usuario de la cuenta.");
  if (!esPlataformaValida(nuevaPlat)) throw new Error("Plataforma destino inválida.");
  if (origenPlat && !esPlataformaValida(origenPlat)) throw new Error("Plataforma origen inválida.");

  const hits = await buscarInventarioPorCorreo(acceso);
  const exactos = (Array.isArray(hits) ? hits : []).filter((x) => {
    const p = normalizarPlataforma(x?.plataforma || "");
    if (origenPlat && p !== origenPlat) return false;
    const stored = String(x?.correo || x?.usuario || x?.ident || "").trim();
    return normalizeIdentByPlatformLocal(p, stored) === normalizeIdentByPlatformLocal(p, acceso);
  });

  if (!exactos.length) throw new Error(`No encontré esa cuenta${origenPlat ? ` en ${humanPlataforma(origenPlat)}` : ""}.`);
  if (exactos.length > 1) {
    const plats = [...new Set(exactos.map((x) => humanPlataforma(x.plataforma || "")))].join(", ");
    throw new Error(`Hay más de una cuenta exacta con ese acceso (${plats}). Use: /movercuenta PLATAFORMA_ORIGEN acceso PLATAFORMA_DESTINO`);
  }

  const row = exactos[0];
  const oldPlat = normalizarPlataforma(row.plataforma || "");
  if (oldPlat === nuevaPlat) throw new Error(`La cuenta ya está en ${humanPlataforma(nuevaPlat)}.`);

  const r = await moverCuentaInventarioPlataforma(row.id, nuevaPlat);
  pending.delete(String(chatId));
  forceNextPanelAtBottom(chatId);
  await bot.sendMessage(
    chatId,
    `✅ *Cuenta movida correctamente*\n\n${escMD(humanPlataforma(r.anterior))} ➜ *${escMD(humanPlataforma(r.nueva))}*\n${identIcon(r.nueva)} ${escMD(r.ident)}\n👥 Cupos actuales: ${r.ocupados}/${r.capacidad}`,
    { parse_mode: "Markdown" }
  );
  return mostrarPanelCorreo(chatId, r.nueva, r.ident);
}

// R267 · También busca clientes de Diana (Publinexthn). Solo admin; nunca claves ni PIN. Devuelve true si mostró algo.
async function mostrarClientesAlianza(chatId, q, { solo = false } = {}) {
  try {
    const AB = require("./lib_alianza_buscar");
    const xs = await AB.buscar(db, q);
    if (!xs.length) return false;
    const { alz } = await AB.cargar(db, "publinexthn");
    if (!solo) await bot.sendMessage(chatId, `🚀 También ${xs.length === 1 ? "hay un cliente" : `hay ${xs.length} clientes`} de Diana (Publinexthn) con «${String(q).slice(0, 40)}»:`);
    for (const c of xs.slice(0, 5)) await bot.sendMessage(chatId, AB.fichaTexto(c, alz, { esc: escMD }), { parse_mode: "Markdown" });
    if (xs.length > 5) await bot.sendMessage(chatId, `… y ${xs.length - 5} más. Escriba el nombre completo o el código PUB-.`);
    return true;
  } catch (e) { try { logErr("busqueda.alianza", e); } catch (_) {} return false; }
}

async function resolverBusquedaAdmin(chatId, query = "") {
  const q = String(query || "").trim().replace(/^\/+/, "").trim();
  if (!q) return bot.sendMessage(chatId, "⚠️ Escriba algo para buscar.");
  if (isNavigationTextLocal(q)) return;

  // ✅ Cada búsqueda por texto debe aparecer como mensaje nuevo abajo,
  // no editar el panel anterior que quedó más arriba en el chat
  forceNextPanelAtBottom(chatId);

  const qDigits = normalizarTelefonoCliente(q);
  const qNorm = normalizeLooseText(q);
  const isMail = isEmailLike(q);

  if ((!qNorm || qNorm.length < 2) && (!qDigits || qDigits.length < 7) && !isMail) {
    return bot.sendMessage(chatId, "⚠️ Escriba al menos 2 letras o 7 dígitos para buscar.");
  }

  // 1) Buscar en inventario por correo/usuario (solo si parece email o es muy corto sin dígitos)
  if (isMail || (!qDigits.length && qNorm.includes("@"))) {
    let hits = [];
    try {
      hits = await buscarInventarioPorCorreo(q);
    } catch (_) {}

    if (hits.length === 1) {
      pending.set(String(chatId), {
        mode: "invSubmenuCtx",
        plat: normalizarPlataforma(hits[0].plataforma),
        correo: q,
      });
      return enviarSubmenuInventario(chatId, hits[0].plataforma, q);
    }

    if (hits.length > 1) {
      const kb = require("./index_34_anomalias_tg").tecladoCoincidencias(hits, q); // R141: duplicados → panel para unir/borrar

      return bot.sendMessage(chatId, `🔎 *Coincidencias de inventario*\n\nAcceso: ${escMD(q)}\nSeleccione plataforma:`, {
        parse_mode: "Markdown",
        reply_markup: { inline_keyboard: kb },
      });
    }

    // Email no encontrado en inventario → ¿es de un cliente de Diana? (R267)
    if (await mostrarClientesAlianza(chatId, q, { solo: true })) return;
    return bot.sendMessage(chatId, "⚠️ Sin resultados.");
  }

  // 2) Buscar por teléfono (sólo dígitos largos)
  if (qDigits.length >= 7) {
    const resultados = await buscarPorTelefonoTodos(q);
    const dedup = dedupeClientes(resultados);
    if (dedup.length === 1) return enviarFichaCliente(chatId, dedup[0].id);
    if (dedup.length > 1) return enviarListaResultadosClientes(chatId, dedup);
    // No encontrado por teléfono → continuar a búsqueda por texto
  }

  // 3) Buscar clientes por texto (nombre, vendedor, plataforma, etc.)
  let resultados = [];
  try {
    resultados = await buscarClienteRobusto(q);
  } catch (_) {
    resultados = [];
  }

  if (!Array.isArray(resultados)) resultados = [];

  // 4) Fallback parcial si buscarClienteRobusto no encontró nada
  let extra = [];
  if (!resultados.length) {
    extra = await buscarClientesFallbackLocal(q);
  }

  const dedup = dedupeClientes([...resultados, ...extra]);

  if (!dedup.length) {
    // 5) Último intento: buscar en inventario (por si es usuario IPTV o correo parcial)
    let invHits = [];
    try {
      invHits = await buscarInventarioPorCorreo(q);
    } catch (_) {}

    if (invHits.length === 1) {
      pending.set(String(chatId), {
        mode: "invSubmenuCtx",
        plat: normalizarPlataforma(invHits[0].plataforma),
        correo: q,
      });
      return enviarSubmenuInventario(chatId, invHits[0].plataforma, q);
    }

    if (invHits.length > 1) {
      const kb = require("./index_34_anomalias_tg").tecladoCoincidencias(invHits, q); // R141
      return bot.sendMessage(chatId, `🔎 *Coincidencias de inventario*\n\nAcceso: ${escMD(q)}\nSeleccione plataforma:`, {
        parse_mode: "Markdown",
        reply_markup: { inline_keyboard: kb },
      });
    }

    if (await mostrarClientesAlianza(chatId, q, { solo: true })) return; // R267 · clientes de Diana
    return bot.sendMessage(chatId, "⚠️ Sin resultados.");
  }

  const out = dedup.length === 1 ? await enviarFichaCliente(chatId, dedup[0].id) : await enviarListaResultadosClientes(chatId, dedup);
  await mostrarClientesAlianza(chatId, q); // R267 · si también hay clientes de Diana con ese nombre, salen abajo
  return out;
}

async function upsertPanel(chatId, text, keyboardArg = [], parseMode = "Markdown") {
  try {
    let keyboard = [];

    if (Array.isArray(keyboardArg)) {
      keyboard = keyboardArg;
    } else if (keyboardArg && Array.isArray(keyboardArg.inline_keyboard)) {
      keyboard = keyboardArg.inline_keyboard;
    } else if (keyboardArg && keyboardArg.reply_markup && Array.isArray(keyboardArg.reply_markup.inline_keyboard)) {
      keyboard = keyboardArg.reply_markup.inline_keyboard;
    }

    return await upsertPanelBase(chatId, text, keyboard, parseMode);
  } catch (e) {
    logErr("upsertPanel.wrapper", e);
    throw e;
  }
}

async function userHasAccessFromMessage(msg) {
  const userId = msg?.from?.id;
  const chatId = msg?.chat?.id;
  if (!chatId || !userId) return false;

  if (await safeIsAdminLocal(userId)) return true;
  if (await safeIsVendedorLocal(userId)) return true;

  try {
    await bot.sendMessage(chatId, "⛔ Acceso denegado");
  } catch (_) {}
  return false;
}

async function userHasAccessById(chatId, userId) {
  if (!chatId || !userId) return false;
  if (await safeIsAdminLocal(userId)) return true;
  if (await safeIsVendedorLocal(userId)) return true;
  try {
    await bot.sendMessage(chatId, "⛔ Acceso denegado");
  } catch (_) {}
  return false;
}

async function linkRevendedorByNombre(nombre = "", telegramId = "") {
  const nombreNorm = String(nombre || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ");

  if (!nombreNorm || !String(telegramId || "").trim()) {
    return { ok: false, msg: "⚠️ Falta vendedor o Telegram ID." };
  }

  let foundId = null;
  try {
    const direct = await db.collection("revendedores").doc(nombreNorm).get();
    if (direct.exists) foundId = direct.id;
  } catch (_) {}
  if (!foundId) {
    try {
      const byNorm = await db.collection("revendedores").where("nombre_norm", "==", nombreNorm).limit(1).get();
      if (!byNorm.empty) foundId = byNorm.docs[0].id;
    } catch (_) {}
  }
  if (!foundId) {
    try {
      const byName = await db.collection("revendedores").where("nombre", "==", String(nombre || "").trim()).limit(1).get();
      if (!byName.empty) foundId = byName.docs[0].id;
    } catch (_) {}
  }

  if (!foundId) return { ok: false, msg: "⚠️ No encontré ese vendedor para vincular." };

  const ok = await setTelegramIdToRevendedor(foundId, telegramId);
  return ok
    ? { ok: true, msg: `✅ ${String(nombre || foundId).trim()} quedó vinculado al Telegram ID ${String(telegramId)}.` }
    : { ok: false, msg: "⚠️ No se pudo vincular el vendedor." };
}

// R122 · Borrar ingresos por fecha: cada botón lleva el NOMBRE del cliente (antes solo plataforma y banco: con
// varios vouchers iguales no se sabía cuál era). La fecha ya va en el título, por eso no se repite en el botón.
function nombreMovimientoFinanzas(m = {}) {
  const directo = String(m.clienteNombre || m.cliente || m.nombrePerfil || m.nombre || m.deudorNombre || m.beneficiario || m.socioNombre || "").replace(/\s+/g, " ").trim();
  if (directo) return directo;
  // R124: los ingresos manuales (bot/APK) guardan el cliente en "detalle"; si el detalle es solo una fecha, no es un nombre.
  const det = String(m.detalle || "").replace(/\s+/g, " ").trim();
  return /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(det) ? "" : det;
}
// R124: "María  García" = "maria garcia" (mayúsculas, tildes y espacios no cuentan) para encontrar el mismo cliente.
function claveNombreR124(m = {}) { return nombreMovimientoFinanzas(m).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ ]/g, " ").replace(/\s+/g, " ").trim(); }
function estadoMovimientoFinanzas(m = {}) {
  if (m.reversaDe) return "↩️ reversa";
  if (String(m.estadoFinanciero || "") === "anulado") return "🚫 anulado";
  if (String(m.estadoFinanciero || "") === "corregido") return "✏️ corregido";
  return "";
}
function textoBtnEliminarMovimiento(m = {}, repetido = false) {
  const tipo = String(m.tipo || "").toLowerCase();
  const monto = R122_montoCorto(m.monto);
  const banco = String(m.banco || "").trim();
  if (tipo === "egreso") {
    const partes = [String(m.fecha || "-"), moneyLps(m.monto || 0), String(m.motivo || m.descripcion || "Egreso").trim()];
    if (String(m.detalle || "").trim()) partes.push(String(m.detalle).trim());
    return safeBtnLabelLocal(partes.join(" • "), 60);
  }
  const nombre = nombreMovimientoFinanzas(m) || String(m.detalle || "").trim() || "Sin nombre";
  const plataforma = String(m.plataforma || m.descripcion || "").replace(/[\u2B50\u2605\u2606\u2728]|\uD83C[\uDF1F\uDF20]|\uFE0F/g, "").replace(/\s+/g, " ").trim(); // R126: sin ⭐
  const estado = estadoMovimientoFinanzas(m);
  const partes = [`${repetido ? "⚠️ " : ""}${estado ? `${estado} ` : ""}${monto}`, nombre, plataforma, banco].filter(Boolean);
  return safeBtnLabelLocal(partes.join(" · "), 60);
}
function R122_montoCorto(n) { const v = Number(n || 0); return `L${Number.isInteger(v) ? v : v.toFixed(2)}`; }
// R129: "posible repetido" = mismo cliente + MISMO servicio (compraId; si no hay, la plataforma) + mismo monto el mismo día.
// Antes bastaba con el mismo cliente, y un cliente que paga 2 perfiles juntos (Juan de Dios + su tercero Martha, 80 + 80)
// salía marcado como repetido: así se anuló por error la mitad de un pago real.
function servicioClaveR129(m = {}) { return String(m.compraId || "").trim() || String(m.plataforma || m.descripcion || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, ""); }
function R122_clavesRepetidas(list = []) {
  const k = (m) => `${claveNombreR124(m)}|${servicioClaveR129(m)}|${Number(m.monto || 0)}`, cuenta = new Map();
  for (const m of list) if (claveNombreR124(m) && !estadoMovimientoFinanzas(m)) cuenta.set(k(m), (cuenta.get(k(m)) || 0) + 1);
  return (m) => !estadoMovimientoFinanzas(m) && (cuenta.get(k(m)) || 0) > 1;
}
// R129: un cliente paga UNA vez. Los cobros vigentes del mismo cliente al mismo banco el mismo día son UN pago
// (ej. Juan de Dios L160 = sus 2 perfiles), aunque se hayan registrado en momentos distintos. Igual que la APK/web.
function clavePagoR129(m = {}) { const q = String(m.clienteId || "").trim() || claveNombreR124(m); return q ? `${q}|${String(m.bancoId || m.banco || "").toLowerCase()}` : ""; }
function itemsListaR129(todos = []) {
  const items = [], grupos = new Map();
  for (const m of todos) {
    const k = estadoMovimientoFinanzas(m) || String(m.tipo || "").toLowerCase() !== "ingreso" ? "" : clavePagoR129(m);
    if (k && grupos.has(k)) { grupos.get(k).ms.push(m); continue; }
    const it = { ms: [m] }; items.push(it); if (k) grupos.set(k, it);
  }
  return items;
}
function textoBtnGrupoR129(ms = []) {
  const total = ms.reduce((a, m) => a + Number(m.monto || 0), 0), m = ms[0];
  const banco = String(m.banco || "").trim();
  return safeBtnLabelLocal([`${R122_montoCorto(total)}`, nombreMovimientoFinanzas(m) || "Sin nombre", `${ms.length} servicios`, banco].filter(Boolean).join(" · "), 60);
}

// R128 · Pasos finales de "Corregir monto o banco". Movimientos del centro financiero → corrección con reversa y motivo
// (igual que la APK/web). Ingresos/egresos manuales sueltos → se actualizan directo (bancoId + banco), sin texto libre.
async function pasoMotivoCorreccionR128(chatId, userId, p) {
  if (!p.ligado) return ejecutarCorreccionR128(chatId, userId, p);
  p.mode = "finCorrMotivo"; pending.set(String(chatId), p);
  return bot.sendMessage(chatId, "✍️ Escriba el *motivo* de la corrección (ej. no es Ficohsa, es Tigo Money):", { parse_mode: "Markdown" });
}
// R133 · EDITAR MOVIMIENTO (antes "Eliminar"): un solo panel con 💵 Monto · 🏦 Banco · 📅 Fecha · 🚫 Anular, como en la APK.
// Como en las finanzas de una empresa grande, en el centro financiero nada se borra: se corrige o se anula con reversa,
// motivo y auditoría. Solo un movimiento manual de alguien sin acceso al libro se puede eliminar.
const RR133 = require("./lib_finanzas_reglas");
const hoyYmdR133 = () => new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10);
const dmyR133 = (ymd) => { const [y, m, d] = String(ymd).split("-"); return `${d}/${m}/${y}`; };
function volverListaR133(m = {}) {
  const eg = String(m.tipo || "").toLowerCase() === "egreso";
  return [[{ text: eg ? "⬅️ Buscar egresos por fecha" : "⬅️ Buscar ingresos por fecha", callback_data: eg ? "fin:menu:eliminar:egreso" : "fin:menu:eliminar:ingreso" }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]];
}
function resumenCortoR133(m = {}) { return `${escMD(String(nombreMovimientoFinanzas(m) || m.detalle || m.motivo || "Movimiento"))} · ${escMD(moneyLps(m.monto || 0))} · ${escMD(String(m.banco || "Sin banco"))} · ${escMD(String(m.fecha || "-"))}`; }
async function panelEditarMovimientoR133(chatId, userId, m) {
  const s = idCortoFinanzas(String(m.id)), volver = volverListaR133(m);
  const esLibro = await finLibro.esLibroUser(userId), ligado = movimientoLigadoFinanzas(m), bloqueo = finLibro.motivoBloqueoAnular(m);
  const base = textoConfirmarEliminacionMovimiento(m).replace("🗑️ CONFIRMAR ELIMINACIÓN", "✏️ EDITAR MOVIMIENTO").replace("\n¿Desea eliminar este movimiento?", "");
  if (ligado && !esLibro) return upsertPanel(chatId, `${base}\n⚠️ Editar este movimiento es exclusivo de Sublicuentas y Relojes.`, volver);
  if (ligado && bloqueo) return upsertPanel(chatId, `${base}\n⚠️ ${bloqueo}`, volver);
  const cuarto = esLibro && !bloqueo ? { text: "🚫 Anular", callback_data: `fin:anul:ask:${s}` } : { text: "🗑️ Eliminar", callback_data: `fin:del:conf:${s}` };
  return upsertPanel(chatId, `${base}\n¿Qué desea cambiar?`, [
    [{ text: "💵 Monto", callback_data: `fin:corr:m:${s}` }, { text: "🏦 Banco", callback_data: `fin:corr:b:${s}` }],
    [{ text: "📅 Fecha", callback_data: `fin:fecha:ask:${s}` }, cuarto],
    ...volver,
  ]);
}
async function iniciarCorreccionR133(chatId, userId, id, modo) {
  if (!id) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
  const m = await require("./index_05_finanzas_menus").getMovimientoFinanzaById(id);
  if (!m) return bot.sendMessage(chatId, "⚠️ Movimiento no encontrado.");
  const ligado = movimientoLigadoFinanzas(m);
  if (ligado && !(await finLibro.esLibroUser(userId))) return bot.sendMessage(chatId, "⛔ Corregir es exclusivo de Sublicuentas y Relojes.");
  const bloqueo = ligado ? finLibro.motivoBloqueoAnular(m) : "";
  if (bloqueo) return bot.sendMessage(chatId, `⚠️ ${bloqueo.replace("anular", "corregir")}`);
  const bancos = await finLibro.loadMethods();
  const bancoActual = bancos.some((b) => b.id === m.bancoId) ? m.bancoId : RR133.movementBankId(m, bancos);
  const p = { mode: "finCorrBanco", movimientoId: id, ligado, opId: finLibro.newOpId(), bancos: bancos.map((b) => b.id), montoActual: Number(m.monto || 0), bancoActual, soloBanco: modo === "b" };
  const cancelar = [{ text: "❌ Cancelar", callback_data: "fin:corr:cancel" }];
  if (modo === "m" && bancos.some((b) => b.id === bancoActual)) {
    p.bancoId = bancoActual; p.mode = "finCorrMonto"; pending.set(String(chatId), p);
    return upsertPanel(chatId, `💵 *CORREGIR MONTO*\n\n${resumenCortoR133(m)}\n\nEscriba el *monto correcto* (ej. 130):`, [cancelar]);
  }
  pending.set(String(chatId), p);
  const kb = []; for (let i = 0; i < bancos.length; i += 2) kb.push(bancos.slice(i, i + 2).map((b, j) => ({ text: `${b.id === bancoActual ? "✅ " : ""}${b.nombre}`, callback_data: `fin:corr:bk:${i + j}` })));
  kb.push(cancelar);
  return upsertPanel(chatId, `${modo === "b" ? "🏦 *CAMBIAR BANCO*" : "✏️ *CORREGIR MOVIMIENTO*"}\n\n${resumenCortoR133(m)}\n\n¿A qué banco entró *de verdad*?`, kb);
}
async function panelFechaR133(chatId, userId, id) {
  if (!id) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
  const m = await require("./index_05_finanzas_menus").getMovimientoFinanzaById(id);
  if (!m) return bot.sendMessage(chatId, "⚠️ Movimiento no encontrado.");
  if (movimientoLigadoFinanzas(m) && !(await finLibro.esLibroUser(userId))) return bot.sendMessage(chatId, "⛔ Cambiar la fecha es exclusivo de Sublicuentas y Relojes.");
  const bloqueo = finLibro.motivoBloqueoAnular(m);
  if (bloqueo && movimientoLigadoFinanzas(m)) return bot.sendMessage(chatId, `⚠️ ${bloqueo.replace("anular", "cambiar la fecha de")}`);
  pending.set(String(chatId), { mode: "finFechaR133", movimientoId: id });
  const hoy = hoyYmdR133(), dias = [0, 1, 2, 3].map((k) => new Date(Date.parse(`${hoy}T12:00:00Z`) - k * 86400000).toISOString().slice(0, 10));
  return upsertPanel(chatId, `📅 *CAMBIAR FECHA*\n\n${resumenCortoR133(m)}\n\nToque el día real del pago o escriba la fecha (dd/mm/yyyy):`, [
    [{ text: `Hoy ${dmyR133(dias[0])}`, callback_data: `fin:fecha:set:${dias[0]}` }, { text: `Ayer ${dmyR133(dias[1])}`, callback_data: `fin:fecha:set:${dias[1]}` }],
    [{ text: dmyR133(dias[2]), callback_data: `fin:fecha:set:${dias[2]}` }, { text: dmyR133(dias[3]), callback_data: `fin:fecha:set:${dias[3]}` }],
    [{ text: "❌ Cancelar", callback_data: "fin:corr:cancel" }],
  ]);
}
async function aplicarFechaR133(chatId, userId, ymd) {
  const p = pending.get(String(chatId)) || {};
  if (p.mode !== "finFechaR133") return bot.sendMessage(chatId, "⚠️ El cambio de fecha venció. Ábralo otra vez.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy.");
  if (ymd > hoyYmdR133()) return bot.sendMessage(chatId, "⚠️ La fecha del pago no puede ser futura.");
  const m = await require("./index_05_finanzas_menus").getMovimientoFinanzaById(p.movimientoId);
  if (!m) { pending.delete(String(chatId)); return bot.sendMessage(chatId, "⚠️ Movimiento no encontrado."); }
  try {
    let antes = String(m.fecha || "-");
    if (String(m._source || "finanzas_movimientos") === "finanzas_movimientos" && (await finLibro.esLibroUser(userId)) && !finLibro.motivoBloqueoAnular(m)) {
      const r = await finLibro.ajustarFechaMovimiento({ movimientoId: String(m.id), nuevaFecha: ymd, actor: await finLibro.actorDe(userId), motivo: "Cambio de fecha desde Telegram (Editar movimiento)" });
      if (r.antes) antes = dmyR133(r.antes);
    } else {
      const [y, mo, d] = ymd.split("-").map(Number);
      await db.collection(String(m._source || FINANZAS_COLLECTION)).doc(String(m.id)).set({ fecha: dmyR133(ymd), fechaPago: ymd, fechaTS: admin.firestore.Timestamp.fromDate(new Date(Date.UTC(y, mo - 1, d, 12))), mesKey: ymd.slice(0, 7), monthKey: ymd.slice(0, 7), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      await registrarActividadTelegramLocal(userId, chatId, "editar_movimiento_finanzas", { id: String(m.id), campo: "fecha", cambio: `${antes} → ${dmyR133(ymd)}` }, `Cambió la fecha de un movimiento: ${antes} → ${dmyR133(ymd)}`, "Finanzas");
    }
    pending.delete(String(chatId));
    return upsertPanel(chatId, `✅ *Fecha cambiada*\n${resumenCortoR133(m)}\nAntes: ${escMD(antes)} → Ahora: *${escMD(dmyR133(ymd))}*\nQuedó en auditoría.`, volverListaR133(m));
  } catch (e) { pending.delete(String(chatId)); return bot.sendMessage(chatId, `⚠️ ${String(e?.message || e).slice(0, 220)}`); }
}
async function ejecutarCorreccionR128(chatId, userId, p) {
  const volver = [[{ text: "⬅️ Buscar ingresos por fecha", callback_data: "fin:menu:eliminar:ingreso" }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]];
  try {
    if (p.ligado) {
      const r = await finLibro.corregirMovimientoTg({ movimientoId: p.movimientoId, monto: p.monto, bancoId: p.bancoId, motivo: p.motivo, opId: p.opId, actor: await finLibro.actorDe(userId) });
      pending.delete(String(chatId));
      return upsertPanel(chatId, r.duplicado ? "ℹ️ Esa corrección ya estaba hecha." : `✅ *Corregido*${r.cliente ? ` · ${escMD(String(r.cliente))}` : ""}\nAntes: ${escMD(moneyLps(r.antes.monto))} · ${escMD(r.antes.banco || "Sin banco")}\nAhora: ${escMD(moneyLps(r.despues.monto))} · ${escMD(r.despues.banco)}\nEl original queda en el historial.`, volver);
    }
    const banco = (await finLibro.loadMethods()).find((b) => b.id === p.bancoId);
    if (!banco) throw Object.assign(new Error("Banco no válido."), { userError: true });
    const ref = db.collection(FINANZAS_COLLECTION).doc(String(p.movimientoId));
    const prev = (await ref.get()).data() || {};
    await ref.set({ monto: Number(p.monto), bancoId: banco.id, banco: banco.nombre, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    await registrarActividadTelegramLocal(userId, chatId, "editar_movimiento_finanzas", { id: String(p.movimientoId), campo: "banco/monto", cambio: `${prev.banco || "-"} L${prev.monto || 0} → ${banco.nombre} L${p.monto}` }, "Corrigió banco/monto de un movimiento manual");
    pending.delete(String(chatId));
    return upsertPanel(chatId, `✅ *Corregido*\nAhora: ${escMD(moneyLps(p.monto))} · ${escMD(banco.nombre)}`, volver);
  } catch (e) { pending.delete(String(chatId)); return bot.sendMessage(chatId, `⚠️ ${String(e?.message || e).slice(0, 220)}`); }
}

// R124 · Lista para borrar/anular por fecha: vigentes por nombre (los repetidos juntos y marcados ⚠️), anulados al final,
// de 30 en 30 con "Ver más" (antes se cortaba en 40 y los demás no se podían ver) y un filtro "Solo posibles repetidos".
const R124_POR_PAGINA = 30;
async function leerListaFechaR129(userId, tipo, fecha) {
  const isSuper = await safeIsSuperAdminLocal(userId);
  const listFecha = await getMovimientosPorFecha(fecha, userId, isSuper, { todos: true }); // R125: aquí sí se ven los anulados (al final)
  const todos = (Array.isArray(listFecha) ? listFecha : []).filter((x) => String(x.tipo || "").toLowerCase() === tipo);
  todos.sort((a, b) => (estadoMovimientoFinanzas(a) ? 1 : 0) - (estadoMovimientoFinanzas(b) ? 1 : 0) || claveNombreR124(a).localeCompare(claveNombreR124(b), "es") || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  return todos;
}
async function panelEliminarPorFechaR124(chatId, userId, tipo, fecha, page = 0, soloRep = false) {
  const todos = await leerListaFechaR129(userId, tipo, fecha);
  const otraFecha = [{ text: tipo === "egreso" ? "➖ Buscar otra fecha" : "➕ Buscar otra fecha", callback_data: tipo === "egreso" ? "fin:menu:eliminar:egreso" : "fin:menu:eliminar:ingreso" }];
  const pie = [otraFecha, [{ text: "⬅️ Volver a editar", callback_data: "fin:menu:eliminar" }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]];
  if (!todos.length) return upsertPanel(chatId, `⚠️ No encontré *${tipo === "egreso" ? "egresos" : "ingresos"}* en la fecha *${escMD(fecha)}*.`, pie);
  const esRepetido = R122_clavesRepetidas(todos);
  const vigentes = todos.filter((m) => !estadoMovimientoFinanzas(m));
  const repetidos = todos.filter(esRepetido);
  const items = soloRep ? repetidos.map((m) => ({ ms: [m] })) : itemsListaR129(todos);
  const pagos = itemsListaR129(vigentes).length;
  const paginas = Math.max(1, Math.ceil(items.length / R124_POR_PAGINA)), pg = Math.min(Math.max(0, Number(page) || 0), paginas - 1);
  const desde = pg * R124_POR_PAGINA, trozo = items.slice(desde, desde + R124_POR_PAGINA);
  const dd = fecha.replace(/\//g, ""), modo = soloRep ? "r" : "t";
  // R111: Telegram rechaza TODO el teclado si un botón pasa de 64 bytes; los ids nuevos de Finanzas son largos.
  const kb = trozo.map((it, i) => it.ms.length > 1
    ? [{ text: `${it.ms.some(esRepetido) ? "⚠️ " : ""}${textoBtnGrupoR129(it.ms)}`, callback_data: `fin:del:grp:${tipo[0]}:${dd}:${desde + i}` }]
    : [{ text: textoBtnEliminarMovimiento(it.ms[0], esRepetido(it.ms[0])), callback_data: `fin:del:pick:${idCortoFinanzas(it.ms[0].id)}` }]);
  const nav = [];
  if (pg > 0) nav.push({ text: "⬅️ Anteriores", callback_data: `fin:del:pg:${tipo[0]}:${dd}:${pg - 1}:${modo}` });
  if (pg < paginas - 1) nav.push({ text: `Ver más ➡️ (${desde + trozo.length + 1}–${Math.min(items.length, desde + 2 * R124_POR_PAGINA)})`, callback_data: `fin:del:pg:${tipo[0]}:${dd}:${pg + 1}:${modo}` });
  if (nav.length) kb.push(nav);
  if (tipo === "ingreso" && repetidos.length) kb.push([soloRep ? { text: "📋 Ver todos", callback_data: `fin:del:pg:i:${dd}:0:t` } : { text: `🔎 Solo posibles repetidos (${repetidos.length})`, callback_data: `fin:del:pg:i:${dd}:0:r` }]);
  kb.push(...pie);
  const total = vigentes.reduce((a, m) => a + Number(m.monto || 0), 0);
  const resumen = tipo === "egreso" ? "" : `\n${pagos} pago${pagos === 1 ? "" : "s"} (${vigentes.length} servicio${vigentes.length === 1 ? "" : "s"}) · total ${escMD(moneyLps(total))}${todos.length > vigentes.length ? `\n🚫 anulados y ↩️ reversas no suman (van al final)` : ""}${repetidos.length ? `\n⚠️ = mismo cliente, mismo servicio y mismo monto (posible repetido)` : ""}${paginas > 1 ? `\nPágina ${pg + 1} de ${paginas}` : ""}\n`;
  return upsertPanel(chatId, `✏️ *${tipo === "egreso" ? "EGRESOS" : "INGRESOS"} DEL ${escMD(fecha)}*${soloRep ? " · *posibles repetidos*" : ""}\n${resumen}\nToque el pago que quiere editar:`, kb);
}
// R129 · Detalle de un pago con varios servicios: total y cada parte (para corregir/anular solo la que esté mal).
async function panelGrupoR129(chatId, userId, tipo, fecha, idx) {
  const todos = await leerListaFechaR129(userId, tipo, fecha);
  const it = itemsListaR129(todos)[Number(idx)];
  const volver = [[{ text: "⬅️ Volver a la lista", callback_data: `fin:del:pg:${tipo[0]}:${fecha.replace(/\//g, "")}:0:t` }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]];
  if (!it || it.ms.length < 2) return upsertPanel(chatId, "⚠️ La lista cambió. Vuelva a abrirla.", volver);
  const m = it.ms[0], total = it.ms.reduce((a, x) => a + Number(x.monto || 0), 0);
  const txt = `💵 *UN SOLO PAGO · ${escMD(nombreMovimientoFinanzas(m) || "Cliente")}*\n${escMD(fecha)} · ${escMD(String(m.banco || ""))}\nTotal: *${escMD(moneyLps(total))}* · ${it.ms.length} servicios\n\nEs UN pago del cliente. Toque una parte solo si esa parte está mal:`;
  return upsertPanel(chatId, txt, [...it.ms.map((x) => [{ text: textoBtnEliminarMovimiento(x), callback_data: `fin:del:pick:${idCortoFinanzas(x.id)}` }]), ...volver]);
}

async function listarRevendedores(chatId) {
  const snap = await db.collection("revendedores").get();
  if (snap.empty) return bot.sendMessage(chatId, "⚠️ No hay revendedores.");

  const all = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  all.sort((a, b) =>
    String(a.nombre || "").localeCompare(String(b.nombre || ""), "es", { sensitivity: "base" })
  );

  let t = "👤 *REVENDEDORES*\n\n";
  all.forEach((x) => {
    t += `• ${escMD(x.nombre || x.id)} — ${x.activo ? "✅ activo" : "⛔ inactivo"}${
      x.telegramId ? ` | 🆔 ${escMD(String(x.telegramId))}` : ""
    }\n`;
  });

  if (t.length > 3800) {
    try {
      const { enviarTxtComoArchivo } = require("./index_02_utils_roles");
      return enviarTxtComoArchivo(chatId, t, `revendedores_${Date.now()}.txt`);
    } catch (_) {}
  }

  return bot.sendMessage(chatId, t, { parse_mode: "Markdown" });
}

// ✅ GESTIÓN VENDEDORES Y SOCIOS POR BOTONES (Oct-2026 · registro único: lo mismo que ve la Web y la APK)
const VREG_LISTA_CHAT = new Map(); // chatId → claves en el orden mostrado (para botones cortos)
async function menuGestionRevendedores(chatId) {
  const reg = await vendedoresReg.leerRegistro(db, { fresco: true });
  const lista = reg.lista;
  VREG_LISTA_CHAT.set(String(chatId), lista.map((v) => v.clave));
  let txt = "👤 *VENDEDORES Y SOCIOS*\n_Se reflejan en Web, APK, Bot, cobros, renovación y fichas._\n\n";
  if (!lista.length) txt += "_No hay vendedores registrados._";
  lista.forEach((v, i) => {
    txt += `*${i + 1}.* ${escMD(v.nombre)} — ${v.tipo === "socio" ? "🤝 socio" : "🧑‍💼 equipo"} · 📱 ${escMD(v.telefono || "sin número")}\n`;
  });
  const kb = [];
  lista.forEach((v, i) => {
    const corto = v.nombre.slice(0, 16);
    kb.push([
      { text: `✏️ ${corto}`, callback_data: `vreg:e:${i}` },
      { text: `🗑️ ${corto}`, callback_data: v.socioId ? `rev:del:ask:${v.socioId}` : `vreg:d:${i}` },
    ]);
  });
  kb.push([{ text: "➕ Agregar vendedor o socio", callback_data: "rev:add:start" }]);
  kb.push([{ text: "🏠 Inicio", callback_data: "go:inicio" }]);
  return upsertPanel(chatId, txt, kb);
}
async function vregDesdeIndice(chatId, n) {
  const clave = (VREG_LISTA_CHAT.get(String(chatId)) || [])[Number(n)];
  if (!clave) return null;
  return vendedoresReg.buscar(await vendedoresReg.leerRegistro(db, { fresco: true }), clave);
}

function humanPlatAlertLocal(key = "") {
  const k = normalizarPlataforma(key);
  const map = {
    netflix: "Netflix",
    vipnetflix: "VIP Netflix",
    disneyp: "Disney Premium",
    disneys: "Disney Premium sin ESPN",
    hbomax: "HBO Max",
    primevideo: "Prime Video",
    paramount: "Paramount+",
    crunchyroll: "Crunchyroll",
    vix: "Vix",
    appletv: "Apple TV",
    universal: "Universal",
    spotify: "Spotify", spotifyfamiliar: "Spotify Familiar",
    youtube: "YouTube",
    deezer: "Deezer",
    elevenreader: "Eleven Reader", autocad: "Autodesk AutoCAD", // R196u
    stellatv1: "Stella TV 1",
    stellatv2: "Stella TV 2",
    stellatv3: "Stella TV 3",
    oleadatv1: "Oleada 1",
    oleadatv3: "Oleada 3",
    latintv1: "LatinTV 1",
    latintv2: "LatinTV 2",
    latintv3: "LatinTV 3",
    latintv4: "LatinTV 4",
    liontv1: "LionTV 1",
    liontv2: "LionTV 2",
    liontv3: "LionTV 3",
    liontv5: "LionTV 5",
    iptv1: "IPTV anterior 1",
    iptv3: "IPTV anterior 3",
    iptv4: "IPTV anterior 4",
    canva: "Canva",
    gemini: "Gemini Pro",
    chatgpt: "ChatGPT",
    duolingo: "Duolingo",
    office: "Microsoft 365",
    office2021: "Office 2021",
  };
  return map[k] || String(key || "");
}

function diffDaysFromTodayLocal(fechaDMY = "") {
  const hoyTs = Number(parseDMYtoTS(hoyDMY()) || 0);
  const fechaTs = Number(parseDMYtoTS(fechaDMY) || 0);
  if (!hoyTs || !fechaTs) return 0;
  return Math.floor((hoyTs - fechaTs) / 86400000);
}

// ✅ FIX VENCIDOS: comparación por string DMY es más confiable que timestamps
// parseDMYtoTS usa Date.UTC con hora 12:00 y puede fallar en comparaciones exactas.
// Comparar strings dd/mm/yyyy directamente es seguro porque el formato es fijo.
function dmyToSortKey(dmy = "") {
  // Convierte "dd/mm/yyyy" a "yyyy-mm-dd" para comparación lexicográfica correcta
  const s = fechaDMYCompatLocal(dmy);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return "";
  return `${m[3]}-${m[2]}-${m[1]}`;
}

async function getAlertaClientesLocal(tipo = "hoy") {
  try {
    const snap = await require("./index_30_espejo_firestore").getColeccion("clientes");
    const hoy = hoyDMY();
    const fecha3 = addDaysDMY(hoy, 3);
    const hoyKey = dmyToSortKey(hoy); // "yyyy-mm-dd" de hoy para comparar
    const rows = [];

    snap.forEach((doc) => {
      const c = doc.data() || {};
      const servicios = Array.isArray(c.servicios) ? c.servicios : [];

      servicios.forEach((s) => {
        const fecha = fechaDMYCompatLocal(s?.fechaRenovacion || "");
        if (!isFechaDMY(fecha)) return;

        const fechaKey = dmyToSortKey(fecha);
        let ok = false;

        // ✅ FIX: vencidos = fechaKey < hoyKey (comparación de strings yyyy-mm-dd)
        if (tipo === "vencidos") ok = fechaKey < hoyKey && fechaKey !== "";
        else if (tipo === "hoy") ok = fecha === hoy;
        else if (tipo === "3dias") ok = fecha === fecha3;

        if (!ok) return;

        rows.push({
          clientId: doc.id,
          nombrePerfil: String(c.nombrePerfil || "Sin nombre").trim(),
          telefono: String(c.telefono || "-").trim(),
          vendedor: vendedorEfectivoServicio(s, c).vendedor || "-",
          plataforma: normalizarPlataforma(s?.plataforma || ""),
          correo: String(s?.correo || "-").trim(),
          pin: String(s?.pin || "-").trim(),
          precio: Number(s?.precio || 0),
          fechaRenovacion: fecha,
          atrasoDias: tipo === "vencidos" ? Math.max(1, diffDaysFromTodayLocal(fecha)) : 0,
        });
      });
    });

    rows.sort((a, b) => {
      const fa = dmyToSortKey(a.fechaRenovacion || "");
      const fb = dmyToSortKey(b.fechaRenovacion || "");
      if (fa !== fb) return fa.localeCompare(fb);
      const va = String(a.vendedor || "");
      const vb = String(b.vendedor || "");
      if (va !== vb) return va.localeCompare(vb, "es", { sensitivity: "base" });
      return String(a.nombrePerfil || "").localeCompare(String(b.nombrePerfil || ""), "es", { sensitivity: "base" });
    });

    return rows;
  } catch (e) {
    logErr(`getAlertaClientesLocal:${tipo}`, e?.stack || e?.message || e);
    return [];
  }
}

// ✅ PAGINACIÓN: renderiza solo la página indicada (10 registros por página)
const ALERT_PAGE_SIZE = 10;

function renderAlertaClientesMarkdown(rows = [], titulo = "", emptyText = "Sin resultados.", page = 0) {
  const items = Array.isArray(rows) ? rows : [];
  const totalPages = Math.max(1, Math.ceil(items.length / ALERT_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(Number(page || 0), totalPages - 1));
  const start = safePage * ALERT_PAGE_SIZE;
  const slice = items.slice(start, start + ALERT_PAGE_SIZE);

  let txt = `${titulo}`;
  if (items.length > ALERT_PAGE_SIZE) {
    txt += ` — Página *${safePage + 1}/${totalPages}*`;
  }
  txt += `\n\n`;

  if (!items.length) {
    txt += `_${emptyText}_`;
    return txt;
  }

  slice.forEach((x, i) => {
    const numGlobal = start + i + 1;
    txt += `*${numGlobal})* ${escMD(x.nombrePerfil || "Sin nombre")}\n`;
    txt += `📱 ${escMD(x.telefono || "-")}\n`;
    txt += `🧾 ${escMD(x.vendedor || "-")}\n`;
    txt += `📦 ${escMD(humanPlatAlertLocal(x.plataforma || ""))}\n`;
    txt += `${getIdentLabelLocal(x.plataforma || "") === "Usuario" ? "👤" : "📧"} ${escMD(x.correo || "-")}\n`;
    txt += `💰 ${escMD(moneyLps(x.precio || 0))}\n`;
    txt += `📅 ${escMD(x.fechaRenovacion || "-")}`;
    if (Number(x.atrasoDias || 0) > 0) {
      txt += ` • ⏰ ${escMD(String(x.atrasoDias))} día(s)`;
    }
    txt += `\n\n`;
  });

  txt += `*Total:* ${escMD(String(items.length))}`;
  return txt.trim();
}

// ✅ Construye los botones de navegación para alertas paginadas
function buildAlertNavKeyboard(tipo = "", page = 0, totalRows = 0) {
  const totalPages = Math.max(1, Math.ceil(totalRows / ALERT_PAGE_SIZE));
  const nav = [];

  if (page > 0) nav.push({ text: "⬅️ Anterior", callback_data: `alert:pg:${tipo}:${page - 1}` });
  if (page < totalPages - 1) nav.push({ text: "Siguiente ➡️", callback_data: `alert:pg:${tipo}:${page + 1}` });

  const kb = [];
  if (nav.length) kb.push(nav);
  kb.push([{ text: "⬅️ Volver alertas", callback_data: "menu:alertas" }]);
  kb.push([{ text: "🏠 Inicio", callback_data: "go:inicio" }]);
  return kb;
}

async function getInventarioCriticoLocal() {
  try {
    const snap = await require("./index_30_espejo_firestore").getColeccion("inventario");
    const rows = [];

    snap.forEach((doc) => {
      const d = doc.data() || {};
      const plataforma = normalizarPlataforma(d.plataforma || "");
      const capacidad = Number(d.capacidad || d.total || getCapacidadCorreo(d, plataforma) || 1);
      const clientes = Array.isArray(d.clientes) ? d.clientes : [];
      const ocupados = Number.isFinite(Number(d.ocupados)) ? Number(d.ocupados) : clientes.length;
      const disponiblesRaw = d.disponibles ?? d.disp;
      const disponibles = Number.isFinite(Number(disponiblesRaw))
        ? Number(disponiblesRaw)
        : Math.max(0, capacidad - ocupados);
      const acceso = String(d.correo || d.usuario || "").trim();

      if (ocupados > capacidad || disponibles <= 0) {
        rows.push({
          id: doc.id,
          plataforma,
          acceso,
          ocupados,
          capacidad,
          disponibles,
          estado: ocupados > capacidad ? "SOBREOCUPADA" : "LLENA",
        });
      }
    });

    rows.sort((a, b) => {
      if ((b.ocupados - b.capacidad) !== (a.ocupados - a.capacidad)) {
        return (b.ocupados - b.capacidad) - (a.ocupados - a.capacidad);
      }
      return String(a.plataforma || "").localeCompare(String(b.plataforma || ""), "es", { sensitivity: "base" });
    });

    return rows;
  } catch (e) {
    logErr("getInventarioCriticoLocal", e?.stack || e?.message || e);
    return [];
  }
}

function renderInventarioCriticoMarkdown(rows = [], page = 0) {
  const items = Array.isArray(rows) ? rows : [];
  const totalPages = Math.max(1, Math.ceil(items.length / ALERT_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(Number(page || 0), totalPages - 1));
  const start = safePage * ALERT_PAGE_SIZE;
  const slice = items.slice(start, start + ALERT_PAGE_SIZE);

  let txt = `📦 *INVENTARIO CRÍTICO*`;
  if (items.length > ALERT_PAGE_SIZE) {
    txt += ` — Página *${safePage + 1}/${totalPages}*`;
  }
  txt += `\n\n`;

  if (!items.length) {
    txt += `_Sin cuentas críticas._`;
    return txt;
  }

  slice.forEach((x, i) => {
    const numGlobal = start + i + 1;
    txt += `*${numGlobal})* ${escMD(humanPlatAlertLocal(x.plataforma || ""))}\n`;
    txt += `${getIdentLabelLocal(x.plataforma || "") === "Usuario" ? "👤" : "📧"} ${escMD(x.acceso || "-")}\n`;
    txt += `👥 ${escMD(String(x.ocupados))}/${escMD(String(x.capacidad))}\n`;
    txt += `✅ Disp: ${escMD(String(x.disponibles))}\n`;
    txt += `📊 ${escMD(x.estado || "-")}\n\n`;
  });

  txt += `*Total:* ${escMD(String(items.length))}`;
  return txt.trim();
}

async function enviarTxtAlertasDiaLocal(chatId) {
  const hoy = hoyDMY();
  const fecha3 = addDaysDMY(hoy, 3);

  const [vencidos, hoyRows, dias3, inventario] = await Promise.all([
    getAlertaClientesLocal("vencidos"),
    getAlertaClientesLocal("hoy"),
    getAlertaClientesLocal("3dias"),
    getInventarioCriticoLocal(),
  ]);

  let txt = "";
  txt += `ALERTAS DEL DÍA\nFecha: ${hoy}\n\n`;

  txt += "==============================\n";
  txt += "🔴 CLIENTES VENCIDOS\n";
  txt += "==============================\n";
  if (!vencidos.length) {
    txt += "Sin clientes vencidos.\n\n";
  } else {
    vencidos.forEach((x, i) => {
      txt += `${i + 1}) ${x.nombrePerfil}\nTeléfono: ${x.telefono}\nVendedor: ${x.vendedor}\n`;
      txt += `Plataforma: ${humanPlatAlertLocal(x.plataforma)}\n`;
      txt += `${getIdentLabelLocal(x.plataforma) === "Usuario" ? "Usuario" : "Correo"}: ${x.correo}\n`;
      txt += `Fecha: ${x.fechaRenovacion}\nAtraso: ${x.atrasoDias} día(s)\nMonto: L${Number(x.precio || 0).toFixed(2)}\n\n`;
    });
  }

  txt += "==============================\n";
  txt += "🟠 VENCEN HOY\n";
  txt += "==============================\n";
  if (!hoyRows.length) {
    txt += "Sin renovaciones para hoy.\n\n";
  } else {
    hoyRows.forEach((x, i) => {
      txt += `${i + 1}) ${x.nombrePerfil}\nTeléfono: ${x.telefono}\nVendedor: ${x.vendedor}\n`;
      txt += `Plataforma: ${humanPlatAlertLocal(x.plataforma)}\n`;
      txt += `${getIdentLabelLocal(x.plataforma) === "Usuario" ? "Usuario" : "Correo"}: ${x.correo}\n`;
      txt += `Fecha: ${x.fechaRenovacion}\nMonto: L${Number(x.precio || 0).toFixed(2)}\n\n`;
    });
  }

  txt += "==============================\n";
  txt += `⏳ VENCEN EN 3 DÍAS (${fecha3})\n`;
  txt += "==============================\n";
  if (!dias3.length) {
    txt += "Sin renovaciones en 3 días.\n\n";
  } else {
    dias3.forEach((x, i) => {
      txt += `${i + 1}) ${x.nombrePerfil}\nTeléfono: ${x.telefono}\nVendedor: ${x.vendedor}\n`;
      txt += `Plataforma: ${humanPlatAlertLocal(x.plataforma)}\n`;
      txt += `${getIdentLabelLocal(x.plataforma) === "Usuario" ? "Usuario" : "Correo"}: ${x.correo}\n`;
      txt += `Fecha: ${x.fechaRenovacion}\nMonto: L${Number(x.precio || 0).toFixed(2)}\n\n`;
    });
  }

  txt += "==============================\n";
  txt += "📦 INVENTARIO CRÍTICO\n";
  txt += "==============================\n";
  if (!inventario.length) {
    txt += "Sin cuentas críticas.\n";
  } else {
    inventario.forEach((x, i) => {
      txt += `${i + 1}) ${humanPlatAlertLocal(x.plataforma)}\n`;
      txt += `${getIdentLabelLocal(x.plataforma) === "Usuario" ? "Usuario" : "Correo"}: ${x.acceso}\n`;
      txt += `Ocupados: ${x.ocupados}/${x.capacidad}\nDisponibles: ${x.disponibles}\nEstado: ${x.estado}\n\n`;
    });
  }

  try {
    return await enviarTxtComoArchivo(chatId, txt, `alertas_${hoy.replace(/\//g, "-")}.txt`);
  } catch (e) {
    logErr("enviarTxtAlertasDiaLocal", e);
    return bot.sendMessage(chatId, txt);
  }
}

// ===============================
// ✅ PAGINACIÓN ALERTAS: mostrarPanelAlertaSeguro recibe page y muestra 10 en 10

// ===============================
// ✅ RENOVACIÓN MASIVA VENCIDOS
// ===============================
const MASIVO_PAGE_SIZE = 10;
function masivoKey(chatId) { return `masivo:${chatId}`; }

function renderMasivoPanel(rows = [], selSet = new Set(), page = 0, tipo = "vencidos") {
  const totalPages = Math.max(1, Math.ceil(rows.length / MASIVO_PAGE_SIZE));
  const safePage   = Math.max(0, Math.min(page, totalPages - 1));
  const start      = safePage * MASIVO_PAGE_SIZE;
  const slice      = rows.slice(start, start + MASIVO_PAGE_SIZE);
  const titulo     = tipo === "hoy" ? "RENOV. MASIVA — HOY" : "RENOVACION MASIVA";
  const labelRows  = tipo === "hoy" ? "vencen hoy" : "vencidos";
  let txt = `*${titulo}*\n`;
  txt += `${rows.length} ${labelRows} — Pag *${safePage + 1}/${totalPages}* — *${selSet.size}* sel.\n\n`;
  slice.forEach((x, i) => {
    const sel = selSet.has(x.clientId) ? "✅" : "⬜";
    const dias = tipo === "hoy" ? "" : ` · ${x.atrasoDias}d`;
    txt += `${sel} ${start + i + 1}. ${escMD((x.nombrePerfil || "Sin nombre").slice(0, 20))}${dias}\n`;
  });
  return { txt, safePage, totalPages, slice };
}
// alias para compatibilidad
const renderMasivoVencidos = renderMasivoPanel;

function buildMasivoKb(rows = [], selSet = new Set(), page = 0, tipo = "vencidos") {
  const { safePage, totalPages, slice } = renderMasivoPanel(rows, selSet, page, tipo);
  const start = safePage * MASIVO_PAGE_SIZE;
  const kb = [];
  slice.forEach((x, i) => {
    const sel = selSet.has(x.clientId);
    kb.push([
      { text: `${sel ? "✅" : "⬜"} ${start + i + 1}. ${(x.nombrePerfil || "Sin nombre").slice(0, 18)}`, callback_data: `masivo:toggle:${x.clientId}:${safePage}` },
      { text: "👁 Ver", callback_data: `masivo:ver:${x.clientId}:${safePage}` },
    ]);
  });
  const todosEnPag = slice.every(x => selSet.has(x.clientId));
  kb.push([
    { text: todosEnPag ? "⬜ Deselec. página" : "✅ Selec. página", callback_data: `masivo:selpage:${safePage}` },
    { text: "✅ Todos", callback_data: "masivo:selall" },
  ]);
  if (selSet.size > 0) kb.push([
    { text: `+30d (${selSet.size})`, callback_data: `masivo:ren:30:${safePage}` },
    { text: `+31d (${selSet.size})`, callback_data: `masivo:ren:31:${safePage}` },
  ]);
  const nav = [];
  if (safePage > 0)              nav.push({ text: "< Anterior", callback_data: `masivo:pg:${safePage - 1}` });
  if (safePage < totalPages - 1) nav.push({ text: "Siguiente >", callback_data: `masivo:pg:${safePage + 1}` });
  if (nav.length) kb.push(nav);
  kb.push([{ text: "< Volver alertas", callback_data: "menu:alertas" }, { text: "Inicio", callback_data: "go:inicio" }]);
  return kb;
}

async function mostrarPanelMasivoVencidos(chatId, page = 0, tipo = "vencidos") {
  const sesion = global[masivoKey(chatId)] || { seleccionados: [] };
  const selSet = new Set(sesion.seleccionados || []);
  const rows = await getAlertaClientesLocal(tipo);
  const labelVacio = tipo === "hoy" ? "Sin clientes para hoy." : "Sin clientes vencidos.";
  if (!rows.length) {
    global[masivoKey(chatId)] = null;
    return upsertPanel(chatId, labelVacio, [[{ text: "< Volver alertas", callback_data: "menu:alertas" }]]);
  }
  global[masivoKey(chatId)] = { seleccionados: [...selSet], rows, tipo };
  const { txt } = renderMasivoPanel(rows, selSet, page, tipo);
  return upsertPanel(chatId, txt, buildMasivoKb(rows, selSet, page, tipo));
}

async function refrescarPanelMasivo(chatId, page = 0) {
  const sesion = global[masivoKey(chatId)];
  if (!sesion) return mostrarPanelMasivoVencidos(chatId, page);
  const tipo = sesion.tipo || "vencidos";
  const rows = sesion.rows || await getAlertaClientesLocal(tipo);
  const selSet = new Set(sesion.seleccionados || []);
  global[masivoKey(chatId)] = { ...sesion, rows };
  const { txt } = renderMasivoPanel(rows, selSet, page, tipo);
  return upsertPanel(chatId, txt, buildMasivoKb(rows, selSet, page, tipo));
}
async function mostrarPanelAlertaSeguro(chatId, tipo = "", page = 0) {
  const safePage = Math.max(0, Number(page || 0));

  try {
    if (tipo === "vencidos") {
      const rows = await getAlertaClientesLocal("vencidos");
      return upsertPanel(
        chatId,
        renderAlertaClientesMarkdown(rows, "🔴 *CLIENTES VENCIDOS*", "Sin clientes vencidos.", safePage),
        buildAlertNavKeyboard("vencidos", safePage, rows.length)
      );
    }

    if (tipo === "hoy") {
      const rows = await getAlertaClientesLocal("hoy");
      return upsertPanel(
        chatId,
        renderAlertaClientesMarkdown(rows, "🟠 *VENCEN HOY*", "Sin renovaciones para hoy.", safePage),
        buildAlertNavKeyboard("hoy", safePage, rows.length)
      );
    }

    if (tipo === "3dias") {
      const fecha3 = addDaysDMY(hoyDMY(), 3);
      const rows = await getAlertaClientesLocal("3dias");
      return upsertPanel(
        chatId,
        renderAlertaClientesMarkdown(rows, `⏳ *VENCEN EN 3 DÍAS (${escMD(fecha3)})*`, "Sin renovaciones en 3 días.", safePage),
        buildAlertNavKeyboard("3dias", safePage, rows.length)
      );
    }

    if (tipo === "inventario") {
      const rows = await getInventarioCriticoLocal();
      return upsertPanel(
        chatId,
        renderInventarioCriticoMarkdown(rows, safePage),
        buildAlertNavKeyboard("inventario", safePage, rows.length)
      );
    }

    if (tipo === "txt") {
      return enviarTxtAlertasDiaLocal(chatId);
    }

    return bot.sendMessage(chatId, "⚠️ Alerta no reconocida.");
  } catch (e) {
    logErr(`mostrarPanelAlertaSeguro:${tipo}`, e?.stack || e?.message || e);
    return bot.sendMessage(chatId, "⚠️ Error interno en alertas. Revise logs.");
  }
}

if (global.__SUBLICUENTAS_HANDLERS_READY__) {
  console.log("ℹ️ Handlers ya estaban registrados. Se omite registro duplicado.");
} else {
  global.__SUBLICUENTAS_HANDLERS_READY__ = true;

// ===============================
// COMANDOS CLIENTES
// ===============================
bot.onText(/\/buscar\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "clientes.read"))) return;

  const q = String(match[1] || "").trim();
  if (!q) return bot.sendMessage(chatId, "⚠️ Uso: /buscar texto");

  return resolverBusquedaAdmin(chatId, q);
});

bot.onText(/\/cliente\s+(\S+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "clientes.read"))) return;

  const tel = String(match[1] || "").trim();
  const resultados = await buscarPorTelefonoTodos(tel);
  const dedup = dedupeClientes(resultados);

  if (!dedup.length) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
  if (dedup.length === 1) return enviarFichaCliente(chatId, dedup[0].id);

  return enviarListaResultadosClientes(chatId, dedup);
});

bot.onText(/\/clientes_txt/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "clientes.read"))) return;
  return reporteClientesTXTGeneral(chatId);
});

bot.onText(/\/vendedores_txt_split/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "reportes.read"))) return;
  return reporteClientesSplitPorVendedorTXT(chatId);
});

bot.onText(/\/sincronizar_claves/i, async (msg) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!(await requirePermissionLocal(chatId, userId, "sincronizacion.claves"))) return;

  return upsertPanel(
    chatId,
    `🔄 *SINCRONIZAR CLAVES VIGENTES*\n\nEsto revisará todos los clientes vigentes y colocará la clave desde inventario cuando coincida la misma plataforma + correo/usuario.\n\nNo toca PIN. No toca Canva, Gemini, ChatGPT ni Duolingo porque son solo correo.`,
    [
      [{ text: "✅ Ejecutar sincronización", callback_data: "sync:claves:run" }],
      [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
    ]
  );
});

bot.onText(/\/sincronizar_todo/i, async (msg) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!(await requirePermissionLocal(chatId, userId, "sincronizacion.claves"))) return;

  await bot.sendMessage(
    chatId,
    "🔄 *Auditando y sincronizando inventario con el CRM...*\n\nSe cruzan los perfiles de las fichas por *accountId* y, si no tienen, por *plataforma + correo/usuario exactos* (misma regla que Sublichat Web y la APK). No se mezclan plataformas aunque usen el mismo correo.",
    { parse_mode: "Markdown" }
  );

  let perfilesVigentes = 0;
  let perfilesVinculados = 0;
  let perfilesAgregados = 0;
  let perfilesDepurados = 0;
  let cuentasActualizadas = 0;
  let cuentasDuplicadas = 0;
  let cuentasSinInventario = 0;
  let conflictosCapacidad = 0;
  let legacySinVerificar = 0;
  const avisosSinCuenta = [];
  const avisosDuplicados = [];
  const avisosCapacidad = [];
  const avisosOtraPlataforma = [];
  const anomalias = { otra: [], sin: [], dup: [], cap: [] }; // R141: detalle con clientes para corregir desde botones

  try {
    const [snapInv, snapClientes] = await Promise.all([
      db.collection("inventario").get(),
      db.collection("clientes").get(),
    ]);

    // 1) Indexar inventario por la identidad REAL: plataforma + acceso.
    const invPorKey = new Map();
    const keyPorAccountId = new Map();
    const plataformasPorAcceso = new Map();
    snapInv.forEach((d) => {
      const data = d.data() || {};
      const plat = normalizarPlataforma(data.plataforma || "");
      const acceso = normalizeIdentByPlatformLocal(plat, getIdentInventarioSyncLocal(data));
      if (!plat || !acceso) return;
      const key = `${plat}__${syncIdentKeyLocal(acceso)}`;
      if (!invPorKey.has(key)) invPorKey.set(key, []);
      invPorKey.get(key).push({ id: d.id, ref: d.ref, data, plat, acceso });
      keyPorAccountId.set(d.id, { key, plat });

      const accesoGlobal = syncIdentKeyLocal(acceso);
      const set = plataformasPorAcceso.get(accesoGlobal) || new Set();
      set.add(plat);
      plataformasPorAcceso.set(accesoGlobal, set);
    });

    // 2) Construir lo que DEBE haber en cada cuenta usando solo servicios vigentes.
    const esperadosPorKey = new Map();
    for (const docCli of snapClientes.docs) {
      const c = docCli.data() || {};
      const servicios = Array.isArray(c.servicios) ? c.servicios : [];
      const titular = String(c.nombrePerfil || c.nombre || "Sin Nombre").trim();
      const telefono = String(c.telefono || c.celular || c.phone || "").trim();

      for (let servicioIndex = 0; servicioIndex < servicios.length; servicioIndex++) {
        const s = servicios[servicioIndex] || {};
        if (!s.plataforma || !servicioOcupaBodegaLocal(s)) continue;
        const plat = normalizarPlataforma(s.plataforma || "");
        if (!plat) continue;
        const perfiles = perfilesServicioLocal(s, titular);
        const compraId = String(s.compraId || `legacy_compra_${docCli.id}_${servicioIndex}`);

        for (let perfilIndex = 0; perfilIndex < perfiles.length; perfilIndex++) {
          const perfil = perfiles[perfilIndex] || {};
          const acceso = normalizeIdentByPlatformLocal(plat, perfil.correo || s.correo || "");
          if (!acceso) continue;

          perfilesVigentes++;
          const perfilId = String(perfil.perfilId || `legacy_perfil_${docCli.id}_${servicioIndex}_${perfilIndex}`);
          const nombre = String(perfil.nombre || titular || "Sin Nombre").trim();
          const pin = String(perfil.pin || s.pin || s.pinPerfil || "").trim();
          // accountId primero: un perfil enlazado sigue en su cuenta aunque el correo haya cambiado.
          const porId = keyPorAccountId.get(String(perfil.inventarioId || ""));
          const keyCorreo = `${plat}__${syncIdentKeyLocal(acceso)}`;
          const key = porId && porId.plat === plat && !invPorKey.has(keyCorreo) ? porId.key : keyCorreo;
          const row = { nombre, pin, telefono, clienteId: docCli.id, compraId, perfilId, plat, acceso, servicioIndex };
          const arr = esperadosPorKey.get(key) || [];

          // Evitar duplicar el mismo perfil si una ficha vieja repite datos.
          const ya = arr.some((x) =>
            String(x.perfilId || "") === perfilId
            || (String(x.compraId || "") === compraId && String(x.clienteId || "") === docCli.id && normTxt(x.nombre || "") === normTxt(nombre))
          );
          if (!ya) arr.push(row);
          esperadosPorKey.set(key, arr);
        }
      }
    }

    // 3) Diagnosticar servicios vigentes que no tienen cuenta exacta.
    for (const [key, esperados] of esperadosPorKey.entries()) {
      if (invPorKey.has(key)) continue;
      cuentasSinInventario++;
      const e = esperados[0] || {};
      const otras = Array.from(plataformasPorAcceso.get(syncIdentKeyLocal(e.acceso || "")) || []).filter((p) => p !== e.plat);
      const quienes = esperados.map((x) => x.nombre).filter(Boolean).slice(0, 3).join(", ");
      const clientesR141 = esperados.map((x) => ({ clienteId: x.clienteId, nombre: x.nombre, telefono: x.telefono, compraId: x.compraId, servicioIndex: x.servicioIndex }));
      if (otras.length) {
        avisosOtraPlataforma.push(`${humanPlataforma(e.plat)} · ${e.acceso} (${quienes}) → ese mismo acceso existe en ${otras.map(humanPlataforma).join(", ")}`);
        anomalias.otra.push({ plat: e.plat, acceso: e.acceso, otras, clientes: clientesR141 });
      } else {
        avisosSinCuenta.push(`${humanPlataforma(e.plat)} · ${e.acceso} (${quienes})`);
        anomalias.sin.push({ plat: e.plat, acceso: e.acceso, clientes: clientesR141 });
      }
    }

    // 4) Reconciliar TODAS las cuentas de inventario.
    //    - añade perfiles vigentes del CRM que faltan;
    //    - enlaza IDs a filas legacy que sí coinciden;
    //    - quita únicamente filas con IDs que ya NO corresponden a un servicio
    //      vigente de esa misma plataforma + acceso (esto limpia contaminación
    //      creada por sincronizaciones anteriores);
    //    - conserva filas legacy sin IDs que no podemos demostrar como incorrectas.
    for (const [key, docs] of invPorKey.entries()) {
      if (docs.length !== 1) {
        cuentasDuplicadas++;
        const d0 = docs[0] || {};
        avisosDuplicados.push(`${humanPlataforma(d0.plat)} · ${d0.acceso} (${docs.length} documentos)`);
        anomalias.dup.push({ plat: d0.plat, acceso: d0.acceso, docIds: docs.map((x) => x.id) });
        continue;
      }

      const inv = docs[0];
      const data = inv.data || {};
      const actuales = Array.isArray(data.clientes) ? data.clientes.slice() : [];
      const esperados = (esperadosPorKey.get(key) || []).slice();
      const usados = new Set();
      const salida = [];
      let cambios = false;

      const encontrarActual = (e) => {
        let idx = -1;
        if (e.perfilId) idx = actuales.findIndex((x, i) => !usados.has(i) && String(x?.perfilId || "") === String(e.perfilId));
        if (idx === -1 && e.compraId) idx = actuales.findIndex((x, i) => !usados.has(i)
          && String(x?.compraId || "") === String(e.compraId)
          && String(x?.clienteId || "") === String(e.clienteId || ""));
        if (idx === -1) idx = actuales.findIndex((x, i) => !usados.has(i)
          && !String(x?.perfilId || "").trim()
          && !String(x?.compraId || "").trim()
          && normTxt(x?.nombre || "") === normTxt(e.nombre || "")
          && (!String(e.pin || "").trim() || String(x?.pin || "").trim() === String(e.pin || "").trim()));
        return idx;
      };

      for (const e of esperados) {
        const idx = encontrarActual(e);
        if (idx !== -1) {
          usados.add(idx);
          const anterior = actuales[idx] || {};
          const unido = {
            ...anterior,
            nombre: e.nombre,
            ...(e.pin ? { pin: e.pin } : {}),
            ...(e.telefono ? { telefono: e.telefono } : {}),
            clienteId: e.clienteId,
            compraId: e.compraId,
            perfilId: e.perfilId,
          };
          if (JSON.stringify(anterior) !== JSON.stringify(unido)) {
            perfilesVinculados++;
            cambios = true;
          }
          salida.push(unido);
        } else {
          salida.push({
            nombre: e.nombre,
            pin: e.pin,
            ...(e.telefono ? { telefono: e.telefono } : {}),
            clienteId: e.clienteId,
            compraId: e.compraId,
            perfilId: e.perfilId,
          });
          perfilesAgregados++;
          cambios = true;
        }
      }

      // Lo que sobró en inventario: si tiene IDs, fue enlazado por el sistema y
      // ya no existe como servicio vigente exacto → se depura. Si es una fila
      // legacy sin IDs, se conserva para no borrar datos manuales a ciegas.
      for (let i = 0; i < actuales.length; i++) {
        if (usados.has(i)) continue;
        const row = actuales[i] || {};
        const tieneIds = Boolean(String(row.perfilId || "").trim() || String(row.compraId || "").trim() || String(row.clienteId || "").trim());
        if (tieneIds) {
          perfilesDepurados++;
          cambios = true;
        } else {
          salida.push(row);
          legacySinVerificar++;
        }
      }

      const capacidad = Number(data.capacidad || data.total || getTotalPorPlataformaLocal(inv.plat) || 1);
      if (capacidad > 0 && salida.length > capacidad) {
        conflictosCapacidad++;
        avisosCapacidad.push(`${humanPlataforma(inv.plat)} · ${inv.acceso}: ${salida.length}/${capacidad} (${salida.map((x) => x.nombre).filter(Boolean).slice(0, 4).join(", ")})`);
        anomalias.cap.push({ plat: inv.plat, acceso: inv.acceso, docId: inv.id, ocupados: salida.length, capacidad, nombres: salida.map((x) => x.nombre || "Sin nombre") });
        // Oct-2026: la sobreasignación se REGISTRA (queda visible con 0 libres y marcada) en vez de dejar
        // la cuenta mostrando menos clientes de los reales. Se sigue reportando para corregirla.
      }

      const normalizados = salida.map((x, i) => ({ ...x, slot: i + 1 }));
      const ocupados = normalizados.length;
      const disponibles = invCanon.disponiblesCuenta({ ...data, clientes: normalizados }, capacidad, ocupados); // R198j · cuenta completa = 0
      const estado = disponibles === 0 ? "llena" : "activa";
      const metadataCambio = Number(data.ocupados) !== ocupados
        || Number(data.disponibles ?? data.disp) !== disponibles
        || Number(data.capacidad || data.total || capacidad) !== capacidad
        || String(data.estado || "") !== estado;

      if (cambios || metadataCambio) {
        await inv.ref.set({
          accountId: inv.id,
          clientes: normalizados,
          ocupados,
          disponibles,
          disp: disponibles,
          capacidad,
          sobreasignada: ocupados > capacidad,
          estado,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        cuentasActualizadas++;
      }
    }

    const lineas = [
      "✅ Sincronización segura completada",
      "",
      `👤 Perfiles vigentes revisados: ${perfilesVigentes}`,
      `🔗 Perfiles enlazados/corregidos: ${perfilesVinculados}`,
      `➕ Perfiles agregados a su cuenta exacta: ${perfilesAgregados}`,
      `🧹 Asignaciones antiguas depuradas: ${perfilesDepurados}`,
      `📦 Cuentas actualizadas: ${cuentasActualizadas}`,
      `⚠️ Cuentas exactas faltantes: ${cuentasSinInventario}`,
      `🧬 Cuentas duplicadas (no tocadas): ${cuentasDuplicadas}`,
      `📏 Conflictos de capacidad (no tocados): ${conflictosCapacidad}`,
      `🗂 Filas legacy sin IDs conservadas: ${legacySinVerificar}`,
    ];

    const agregarMuestra = (titulo, arr) => {
      if (!arr.length) return;
      lineas.push("", titulo);
      arr.slice(0, 10).forEach((x) => lineas.push(`• ${x}`));
      if (arr.length > 10) lineas.push(`…y ${arr.length - 10} más.`);
    };
    agregarMuestra("🚫 Servicio CRM sin cuenta de inventario exacta:", avisosSinCuenta);
    agregarMuestra("🔀 MISMO correo/usuario encontrado en OTRA plataforma (NO se mezcló):", avisosOtraPlataforma);
    agregarMuestra("🧬 Duplicados de plataforma + acceso (requieren revisión):", avisosDuplicados);
    agregarMuestra("📏 Capacidad excedida (no se modificó):", avisosCapacidad);

    lineas.push("", "🛡️ Regla nueva: nunca se sincroniza por correo solo. Deben coincidir plataforma + correo/usuario exactos y el servicio debe estar vigente.");
    const A = require("./index_34_anomalias_tg"); // R141: revisar y corregir cada anomalía con botones
    A.guardar(chatId, anomalias);
    const texto = lineas.join("\n");
    return bot.sendMessage(chatId, texto.length > 3900 ? `${texto.slice(0, 3900)}\n…` : texto, { reply_markup: { inline_keyboard: A.tecladoResumen(anomalias) } });
  } catch (error) {
    logErr("sincronizar_todo", error);
    return bot.sendMessage(chatId, "⚠️ Ocurrió un error al sincronizar. Revise los logs del servidor.");
  }
});

// ===============================
// ✅ NUEVO: /reparar_colisiones
// Separa clientes que quedaron mezclados en un mismo documento porque la
// ficha se guardó con el teléfono por defecto del vendedor (Yami, Jimena,
// Heber, Abner, Manuel) en vez del teléfono real del cliente. En ese caso,
// cada cliente nuevo del mismo vendedor pisaba el nombre del anterior en el
// MISMO documento de Firestore, aunque sus servicios (correo/clave/PIN) se
// mantuvieron intactos dentro del array "servicios". Aquí los separamos
// usando el campo "perfil" que cada servicio guarda con el nombre real del
// cliente al que pertenece.
// ===============================
const VENDOR_DEFAULT_PHONES_TG = new Set(["9687724", "88501036", "32174922", "94306551", "87989267"]);

async function detectarColisionesTelefono() {
  // ✅ Nunca debe quedarse "mudo": si Firestore tarda más de 25s (problema de
  // red, cuota, o el proceso reiniciándose por un deploy), se corta y avisa
  // en vez de dejar al admin esperando sin saber qué pasó.
  const TIMEOUT_MS = 25000;
  const snap = await Promise.race([
    require("./index_30_espejo_firestore").getColeccion("clientes"),
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout_firestore_25s")), TIMEOUT_MS)),
  ]);

  const colisiones = [];

  snap.forEach((doc) => {
    const c = doc.data() || {};
    const tel = String(c.telefono || "").trim();
    const telDigits = tel.replace(/\D/g, "");

    const servicios = Array.isArray(c.servicios) ? c.servicios : [];
    if (!servicios.length) return;

    const grupos = new Map(); // nombreNorm -> { nombre, servicios: [] }
    servicios.forEach((s) => {
      const nombreServ = String((s && s.perfil) || c.nombrePerfil || "Sin nombre").trim() || "Sin nombre";
      const key = nombreServ.toLowerCase();
      if (!grupos.has(key)) grupos.set(key, { nombre: nombreServ, servicios: [] });
      grupos.get(key).servicios.push(s);
    });

    // ✅ Ya no exigimos que el teléfono coincida exacto con el default del
    // vendedor (algunos quedaron con formato distinto): cualquier documento
    // con más de un nombre de perfil distinto entre sus servicios es
    // sospechoso de tener clientes mezclados.
    if (grupos.size > 1) {
      colisiones.push({
        docId: doc.id,
        telefonoVendedor: tel,
        esTelVendedorConocido: VENDOR_DEFAULT_PHONES_TG.has(telDigits),
        vendedor: c.vendedor || "",
        nombreActual: c.nombrePerfil || "",
        grupos: Array.from(grupos.values()),
      });
    }
  });

  return colisiones;
}

bot.onText(/\/reparar_colisiones(?:\s+(confirmar))?/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "auditoria.read"))) return;

  // SEGURIDAD: la versión anterior intentaba separar automáticamente usando
  // servicio.perfil como si siempre fuera el titular y vaciaba teléfonos. Eso
  // puede borrar evidencia y partir una compra legítima. Desde ahora este
  // comando es SOLO LECTURA. La recuperación debe hacerse por clienteId y con
  // evidencia (historial/inventario/respaldo), nunca por nombre inferido.
  const confirmar = !!(match && match[1]);
  if (confirmar) {
    return bot.sendMessage(chatId,
      "⛔ Reparación automática deshabilitada por seguridad. No se modificó Firebase. Use /reparar_colisiones sin 'confirmar' para auditar candidatos; la separación debe hacerse con evidencia por clienteId."
    );
  }

  await bot.sendMessage(chatId, "🔎 Auditando posibles fichas mezcladas (SOLO LECTURA)...");
  try {
    const colisiones = await detectarColisionesTelefono();
    if (!colisiones.length) return bot.sendMessage(chatId, "✅ No encontré documentos con varios nombres internos entre sus servicios.");
    let txt = `⚠️ Encontré ${colisiones.length} documento(s) que requieren revisión manual:

`;
    colisiones.slice(0, 15).forEach((c, i) => {
      txt += `${i + 1}) clientId: ${c.docId} — vendedor actual: ${c.vendedor || "-"} — tel actual: ${c.telefonoVendedor || "-"}
`;
      c.grupos.forEach((g) => { txt += `   • ${g.nombre} — ${g.servicios.length} servicio(s)
`; });
      txt += `
`;
    });
    if (colisiones.length > 15) txt += `…y ${colisiones.length - 15} más.
`;
    txt += `\n⚠️ Esto es una señal, NO prueba de fusión. No se modificó ningún dato.`;
    return bot.sendMessage(chatId, txt);
  } catch (error) {
    logErr("reparar_colisiones_auditoria", error);
    return bot.sendMessage(chatId, "⚠️ No pude completar la auditoría. Revise los logs del servidor.");
  }
});

// ===============================
// AUDITORÍA FORENSE DE IDENTIDAD (SOLO LECTURA)
// Detecta señales de fusiones antiguas sin modificar ningún documento.
// ===============================
bot.onText(/\/auditar_fusiones/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "auditoria.read"))) return;

  await bot.sendMessage(chatId, "🔎 Auditando identidad de clientes en Firestore (solo lectura)...");
  try {
    const snap = await require("./index_30_espejo_firestore").getColeccion("clientes");
    const docs = snap.docs.map(d => ({ id: d.id, ...(d.data() || {}) }));
    const norm = (v) => String(v || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
    const slug = (v) => norm(v).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "cliente";
    const vendorPhones = VENDOR_DEFAULT_PHONES_TG;
    const porNombre = new Map();
    const compraOwners = new Map();

    for (const c of docs) {
      const nn = norm(c.nombrePerfil || c.nombre || "");
      if (nn) {
        if (!porNombre.has(nn)) porNombre.set(nn, []);
        porNombre.get(nn).push(c);
      }
      const servicios = Array.isArray(c.servicios) ? c.servicios : [];
      for (const sv of servicios) {
        const cid = String(sv?.compraId || "").trim();
        if (!cid) continue;
        if (!compraOwners.has(cid)) compraOwners.set(cid, []);
        compraOwners.get(cid).push(c.id);
      }
    }

    const compraDuplicada = new Set([...compraOwners.entries()].filter(([, owners]) => new Set(owners).size > 1).map(([id]) => id));
    const resultados = [];
    for (const c of docs) {
      const nombre = String(c.nombrePerfil || c.nombre || "").trim();
      const nn = norm(nombre);
      const tel = String(c.telefono || "").trim();
      const telDigits = tel.replace(/\D/g, "");
      const vend = String(c.vendedor || "").trim();
      const servicios = Array.isArray(c.servicios) ? c.servicios : [];
      let score = 0;
      const motivos = [];

      if (nn && c.id === slug(nn) && servicios.length >= 2) { score += 5; motivos.push("ID antiguo derivado solo del nombre"); }
      if (vendorPhones.has(telDigits)) { score += 4; motivos.push("teléfono coincide con número default de vendedor"); }

      const homologos = porNombre.get(nn) || [];
      if (nn && homologos.length > 1) {
        const vendedores = new Set(homologos.map(x => norm(x.vendedor || "")));
        const telefonos = new Set(homologos.map(x => String(x.telefono || "").replace(/\D/g, "")).filter(Boolean));
        if (vendedores.size > 1 || telefonos.size > 1) { score += 3; motivos.push(`mismo nombre aparece en ${homologos.length} fichas con vendedor/teléfono distinto`); }
      }

      const nombresInternos = new Set();
      for (const sv of servicios) {
        const arr = Array.isArray(sv?.perfiles) && sv.perfiles.length ? sv.perfiles : [sv];
        for (const p of arr) {
          const x = norm(p?.perfil || p?.nombre || sv?.perfil || "");
          if (x && !/^perfil\s*\d*$/.test(x)) nombresInternos.add(x);
        }
        if (compraDuplicada.has(String(sv?.compraId || ""))) { score += 8; motivos.push(`compraId repetido en otra ficha: ${sv.compraId}`); }
      }
      if (nombresInternos.size > 1 && servicios.length > 1) { score += 4; motivos.push(`${nombresInternos.size} nombres internos distintos entre servicios/perfiles`); }

      if (score > 0) resultados.push({ id: c.id, nombre, tel, vend, servicios: servicios.length, score, motivos });
    }

    resultados.sort((a,b) => b.score - a.score || b.servicios - a.servicios);
    const altos = resultados.filter(x => x.score >= 7);
    let txt = `✅ Auditoría terminada\n\nClientes: ${docs.length}\nCandidatos: ${resultados.length}\nAlta sospecha (score ≥7): ${altos.length}\n\n`;
    (altos.length ? altos : resultados).slice(0, 20).forEach((x, i) => {
      txt += `${i+1}) ${x.nombre || "Sin nombre"}\n   clientId: ${x.id}\n   vendedor: ${x.vend || "-"} | tel: ${x.tel || "-"} | servicios: ${x.servicios} | score: ${x.score}\n   señales: ${x.motivos.join("; ")}\n\n`;
    });
    txt += "⚠️ Solo lectura: no se modificó Firebase. Un candidato no debe separarse sin verificar historial/inventario/respaldo.";
    if (txt.length > 3900) txt = txt.slice(0, 3850) + "\n…resultado recortado; hay más candidatos.";
    return bot.sendMessage(chatId, txt);
  } catch (e) {
    logErr("auditar_fusiones", e);
    return bot.sendMessage(chatId, "⚠️ No pude completar la auditoría de fusiones. Revise los logs.");
  }
});

// ===============================
// AUDITORÍA FORENSE INDIVIDUAL: /auditar_cliente <nombre|teléfono|clientId>
// SOLO LECTURA. Nunca crea, edita, separa ni elimina fichas.
// ===============================
function fechaAuditoriaLocal(v) {
  if (!v) return "-";
  if (typeof v === "string") return v;
  try {
    if (typeof v.toDate === "function") {
      const d = v.toDate();
      return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
    }
  } catch (_) {}
  return "-";
}

function cortarTelegramLocal(texto = "", max = 3800) {
  const s = String(texto || "");
  if (s.length <= max) return [s];
  const partes = [];
  let resto = s;
  while (resto.length > max) {
    let corte = resto.lastIndexOf("\n", max);
    if (corte < Math.floor(max * 0.55)) corte = max;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte).replace(/^\n+/, "");
  }
  if (resto) partes.push(resto);
  return partes;
}

async function buscarClienteAuditoriaLocal(query = "") {
  const q = String(query || "").trim();
  if (!q) return [];

  // 1) clientId exacto: máxima prioridad, porque es la identidad real.
  try {
    const exactDoc = await db.collection("clientes").doc(q).get();
    if (exactDoc.exists) return [{ id: exactDoc.id, ...(exactDoc.data() || {}) }];
  } catch (_) {}

  // 2) Reutilizamos el buscador robusto, pero reordenamos exactos primero.
  const candidatos = await buscarClienteRobusto(q);
  const norm = (v) => String(v || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  const digits = (v) => String(v || "").replace(/\D/g, "");
  const nq = norm(q);
  const dq = digits(q);

  return (Array.isArray(candidatos) ? candidatos : []).sort((a, b) => {
    const score = (c) => {
      const nombre = norm(c?.nombrePerfil || c?.nombre || "");
      const tel = digits(c?.telefono || "");
      let n = 0;
      if (nombre && nombre === nq) n += 100;
      if (dq.length >= 7 && tel === dq) n += 120;
      if (String(c?.id || "") === q) n += 200;
      if (nombre.includes(nq) && nq) n += 10;
      if (dq.length >= 4 && tel.includes(dq)) n += 10;
      return n;
    };
    return score(b) - score(a);
  });
}

async function historialAuditoriaLocal(clientId = "") {
  try {
    const snap = await db.collection("historial_clientes")
      .where("clientId", "==", String(clientId || ""))
      .get();
    return snap.docs.map(d => ({ id: d.id, ...(d.data() || {}) })).sort((a, b) => {
      const ta = a?.fechaTS?.toMillis?.() || 0;
      const tb = b?.fechaTS?.toMillis?.() || 0;
      return tb - ta;
    });
  } catch (e) {
    logErr("auditar_cliente_historial", e);
    return [];
  }
}

function nombresInternosAuditoriaLocal(cliente = {}) {
  const salida = new Set();
  const servicios = Array.isArray(cliente.servicios) ? cliente.servicios : [];
  for (const sv of servicios) {
    const perfiles = perfilesServicioLocal(sv, cliente.nombrePerfil || cliente.nombre || "");
    for (const p of perfiles) {
      const nombre = String(p?.nombre || p?.perfil || "").trim();
      if (nombre && !/^perfil\s*\d*$/i.test(nombre)) salida.add(nombre);
    }
  }
  return [...salida];
}

function renderAuditoriaClienteLocal(cliente = {}, eventos = []) {
  const servicios = Array.isArray(cliente.servicios) ? cliente.servicios : [];
  const internos = nombresInternosAuditoriaLocal(cliente);
  let txt = `🔎 AUDITORÍA INDIVIDUAL — SOLO LECTURA\n\n`;
  txt += `Nombre actual: ${cliente.nombrePerfil || cliente.nombre || "Sin nombre"}\n`;
  txt += `clientId: ${cliente.id || "-"}\n`;
  txt += `Teléfono actual: ${cliente.telefono || "-"}\n`;
  txt += `Vendedor actual: ${cliente.vendedor || "-"}\n`;
  txt += `Servicios actuales: ${servicios.length}\n`;
  txt += `Creado: ${fechaAuditoriaLocal(cliente.createdAt || cliente.fechaCreacion || cliente.created_at)}\n`;
  txt += `Actualizado: ${fechaAuditoriaLocal(cliente.updatedAt || cliente.fechaActualizacion || cliente.updated_at)}\n`;
  txt += `Nombres internos detectados (${internos.length}): ${internos.length ? internos.join(" | ") : "ninguno"}\n`;

  txt += `\n=== SERVICIOS ACTUALES ===\n`;
  if (!servicios.length) txt += `(sin servicios)\n`;
  servicios.forEach((sv, i) => {
    const perfiles = perfilesServicioLocal(sv, cliente.nombrePerfil || cliente.nombre || "");
    txt += `\n${i + 1}) ${humanPlataforma(sv?.plataforma || "")}\n`;
    txt += `   compraId: ${sv?.compraId || "⚠️ SIN compraId"}\n`;
    txt += `   correo/usuario: ${sv?.correo || perfiles?.[0]?.correo || "-"}\n`;
    txt += `   renovación: ${sv?.fechaRenovacion || "-"} | precio: L${Number(sv?.precio || 0).toFixed(2)}\n`;
    txt += `   creado: ${fechaAuditoriaLocal(sv?.createdAt || sv?.fechaCreacion)} | actualizado: ${fechaAuditoriaLocal(sv?.updatedAt || sv?.fechaActualizacion)}\n`;
    txt += `   perfiles (${perfiles.length}):\n`;
    perfiles.forEach((p, pi) => {
      txt += `      ${pi + 1}. ${p?.nombre || p?.perfil || "Sin nombre"} | perfilId: ${p?.perfilId || "⚠️ SIN perfilId"} | correo: ${p?.correo || "-"} | PIN: ${p?.pin || "-"}\n`;
    });
  });

  txt += `\n=== HISTORIAL DISPONIBLE (${eventos.length}) ===\n`;
  if (!eventos.length) {
    txt += `No hay eventos en historial_clientes para este clientId.\n`;
  } else {
    eventos.slice(0, 30).forEach((ev, i) => {
      const fecha = fechaAuditoriaLocal(ev?.fechaTS) !== "-" ? fechaAuditoriaLocal(ev?.fechaTS) : (ev?.fecha || "-");
      const partes = [];
      if (ev?.tipo) partes.push(String(ev.tipo));
      if (ev?.descripcion) partes.push(String(ev.descripcion));
      if (ev?.plataforma) partes.push(humanPlataforma(ev.plataforma));
      if (ev?.correoAnterior) partes.push(`correo anterior: ${ev.correoAnterior}`);
      if (ev?.correo) partes.push(`correo: ${ev.correo}`);
      if (ev?.fechaAnterior) partes.push(`fecha anterior: ${ev.fechaAnterior}`);
      if (ev?.precioAnterior != null) partes.push(`precio anterior: ${ev.precioAnterior}`);
      txt += `${i + 1}. ${fecha} — ${partes.join(" | ") || "evento sin descripción"}\n`;
    });
    if (eventos.length > 30) txt += `…${eventos.length - 30} evento(s) adicional(es) no mostrados.\n`;
  }

  txt += `\n⚠️ Este reporte NO modifica Firebase y NO determina por sí solo qué servicio pertenece a otra persona.`;
  return txt;
}

bot.onText(/^\/auditar_cliente(?:\s+(.+))?$/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "auditoria.read"))) return;

  const query = String(match?.[1] || "").trim();
  if (!query) {
    return bot.sendMessage(chatId, "Uso: /auditar_cliente Nombre del cliente\nTambién acepta teléfono o clientId.");
  }

  await bot.sendMessage(chatId, `🔎 Auditando “${query}” (solo lectura)...`);
  try {
    const encontrados = await buscarClienteAuditoriaLocal(query);
    if (!encontrados.length) return bot.sendMessage(chatId, "⚠️ No encontré ninguna ficha que coincida.");

    // Para evitar mezclar resultados parciales sin querer, mostramos hasta 8
    // coincidencias y cada ficha conserva su clientId claramente visible.
    const seleccion = encontrados.slice(0, 8);
    if (encontrados.length > 1) {
      let cab = `Encontré ${encontrados.length} coincidencia(s). Mostraré ${seleccion.length}:\n`;
      seleccion.forEach((c, i) => {
        cab += `${i + 1}) ${c.nombrePerfil || c.nombre || "Sin nombre"} | ${c.telefono || "-"} | ${c.vendedor || "-"} | clientId: ${c.id}\n`;
      });
      await bot.sendMessage(chatId, cab);
    }

    for (const c of seleccion) {
      const eventos = await historialAuditoriaLocal(c.id);
      const reporte = renderAuditoriaClienteLocal(c, eventos);
      const partes = cortarTelegramLocal(reporte);
      for (let i = 0; i < partes.length; i++) {
        const prefijo = partes.length > 1 ? `[${i + 1}/${partes.length}]\n` : "";
        await bot.sendMessage(chatId, prefijo + partes[i]);
      }
    }
  } catch (e) {
    logErr("auditar_cliente", e);
    return bot.sendMessage(chatId, "⚠️ No pude completar la auditoría individual. Revise los logs del servidor.");
  }
});

// ===============================
// ✅ NUEVO: /fix_duplicados (confirmar)
// El nombre ya estaba reservado en comandosReservados pero nunca se había
// implementado. Limpia clientes duplicados dentro del arreglo "clientes" de
// cada cuenta de inventario (ej: mismo nombre repetido con PIN "----" y
// "0000" por el bug de identidad ya corregido en syncServicioEnInventario /
// ajustarInventario). Deja UN solo registro por nombre, priorizando el que
// tenga un PIN real (no vacío, no "0000"), y recalcula ocupados/disponibles.
// ===============================
bot.onText(/\/fix_duplicados(?:\s+(confirmar))?/i, async (msg, match) => {
  // R199e · Regla nueva: se quita solo lo que es el MISMO perfil repetido (mismo perfilId, o misma compra +
  // nombre + PIN de más según la ficha). Antes agrupaba solo por nombre y podía borrar perfiles legítimos de una
  // compra de 2+ perfiles. Nunca saca a otra persona ni a quien ya no está en la ficha.
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "maintenance.write"))) return;
  const confirmar = !!(match && match[1]);
  await bot.sendMessage(chatId, confirmar
    ? "🔧 Quitando registros repetidos del mismo perfil en Bodega..."
    : "🔎 Revisando Bodega: registros repetidos del mismo perfil (no se guarda nada todavía)...");
  try {
    const snap = await db.collection("inventario").get();
    const afectadas = [];
    for (const doc of snap.docs) {
      const data = doc.data() || {};
      const clientes = Array.isArray(data.clientes) ? data.clientes : [];
      if (clientes.length < 2) continue;
      const plat = normalizarPlataforma(data.plataforma || "");
      const acceso = invCanon.identCuenta(data);
      const colapso = perfilesInv.colapsarPerfilesRepetidos(clientes, { perfilesPorCompra: await perfilesPorCompraCuentaLocal(clientes, plat, acceso) });
      if (colapso.quitadas.length) afectadas.push({ ref: doc.ref, data, plat, acceso, colapso, totalActual: clientes.length });
    }
    if (!afectadas.length) return bot.sendMessage(chatId, "✅ No hay registros repetidos del mismo perfil en Bodega.");
    if (!confirmar) {
      let txt = `⚠️ ${afectadas.length} cuenta(s) con registros repetidos del mismo perfil:\n\n`;
      afectadas.slice(0, 20).forEach((a, n) => {
        txt += `${n + 1}) ${humanPlataforma(a.plat)} — ${a.acceso}: ${a.totalActual} → ${a.colapso.filas.length}\n`;
        txt += `   • quita: ${a.colapso.quitadas.map((q) => `${q.nombre || "Sin nombre"}${q.pin ? ` (PIN ${q.pin})` : ""}`).join(", ")}\n`;
      });
      if (afectadas.length > 20) txt += `…y ${afectadas.length - 20} cuenta(s) más.\n`;
      txt += `\nNada se ha modificado. Ningún cliente sale de su cuenta: solo se borran copias del mismo perfil. Para aplicar:\n/fix_duplicados confirmar`;
      return bot.sendMessage(chatId, txt);
    }
    let cuentas = 0, quitados = 0;
    for (const a of afectadas) {
      await db.runTransaction(async (tx) => {
        const cur = await tx.get(a.ref); if (!cur.exists) return;
        const d = cur.data() || {};
        const colapso = perfilesInv.colapsarPerfilesRepetidos(Array.isArray(d.clientes) ? d.clientes : [], { perfilesPorCompra: await perfilesPorCompraCuentaLocal(d.clientes || [], a.plat, a.acceso) });
        if (!colapso.quitadas.length) return;
        const capacidad = Number(d.capacidad || d.total || 0) || colapso.filas.length || 1;
        const disp = invCanon.disponiblesCuenta({ ...d, clientes: colapso.filas }, capacidad, colapso.filas.length);
        tx.set(a.ref, { clientes: colapso.filas, ocupados: colapso.filas.length, disponibles: disp, disp, sobreasignada: colapso.filas.length > capacidad, estado: disp === 0 ? "llena" : "activa", updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        cuentas++; quitados += colapso.quitadas.length;
      });
    }
    cacheInvalidatePrefix?.("clientes:");
    return bot.sendMessage(chatId, `✅ Listo: ${cuentas} cuenta(s) corregida(s), ${quitados} registro(s) repetido(s) quitado(s). Ningún cliente salió de su cuenta.`);
  } catch (error) {
    logErr("fix_duplicados", error);
    return bot.sendMessage(chatId, "⚠️ No pude revisar los duplicados. No se modificó nada.");
  }
});

// ===============================
// ✅ NUEVO: /buscar_raw <texto>
// Diagnóstico sin ningún filtro inteligente: recorre TODA la colección
// "clientes" y muestra cualquier documento cuyo contenido (en JSON) incluya
// el texto buscado. Sirve para confirmar si un cliente existe o no en la
// base, sin depender de nombre_norm, teléfono, ni ninguna lógica de match.
// ===============================
bot.onText(/\/buscar_raw(?:\s+([\s\S]+))?/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!(await requirePermissionLocal(chatId, userId, "auditoria.read"))) return;

  const q = String((match && match[1]) || "").trim().toLowerCase();
  if (!q) return bot.sendMessage(chatId, "⚠️ Uso: /buscar_raw texto a buscar");

  await bot.sendMessage(chatId, `🔎 Buscando "${q}" en TODA la colección clientes (sin filtros)...`);

  try {
    const snap = await require("./index_30_espejo_firestore").getColeccion("clientes");
    const hits = [];

    snap.forEach((doc) => {
      const raw = JSON.stringify(doc.data() || {}).toLowerCase();
      if (raw.includes(q)) hits.push(doc);
    });

    if (!hits.length) {
      return bot.sendMessage(
        chatId,
        `⚠️ No encontré "${q}" en NINGÚN documento de la colección clientes (${snap.size} documentos revisados). No es un problema de búsqueda: ese cliente no existe guardado en Firebase.`
      );
    }

    // ✅ Texto plano: los nombres/correos reales de clientes pueden traer
    // símbolos que rompen el parser de Markdown de Telegram.
    let txt = `✅ Encontré "${q}" en ${hits.length} documento(s):\n\n`;
    hits.slice(0, 8).forEach((doc, i) => {
      const c = doc.data() || {};
      const servicios = Array.isArray(c.servicios) ? c.servicios : [];
      txt += `${i + 1}) doc ${doc.id}\n`;
      txt += `   nombrePerfil: ${c.nombrePerfil || "-"}\n`;
      txt += `   telefono: ${c.telefono || "-"}\n`;
      txt += `   vendedor: ${c.vendedor || "-"}\n`;
      txt += `   servicios: ${servicios.length}`;
      if (servicios.length) {
        const perfiles = [...new Set(servicios.map((s) => String((s && s.perfil) || "").trim()).filter(Boolean))];
        if (perfiles.length) txt += ` (perfiles: ${perfiles.join(", ")})`;
      }
      txt += `\n\n`;
    });
    if (hits.length > 8) txt += `…y ${hits.length - 8} documento(s) más.`;

    return bot.sendMessage(chatId, txt);
  } catch (error) {
    logErr("buscar_raw", error);
    const detalle = String(error?.code || error?.message || error || "error desconocido");
    return bot.sendMessage(chatId, `⚠️ Error real de Firestore:\n\n\`${detalle}\``, { parse_mode: "Markdown" });
  }
});

// ===============================
// COMANDOS RENOVACIONES
// ===============================
bot.onText(/\/renovaciones(?:\s+(.+))?/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;

  const adminOk = await safeIsAdminLocal(userId);
  const adminCan = adminOk && await safeHasPermissionLocal(userId, "renovaciones.read");
  const vend = await safeGetRevendedorLocal(userId);

  if (!adminCan && !(vend && vend.nombre)) {
    return bot.sendMessage(chatId, "⛔ Acceso denegado");
  }

  const arg = String(match[1] || "").trim();
  let fecha = "";
  let vendedor = "";

  if (!arg || arg.toLowerCase() === "hoy") {
    fecha = hoyDMY();
  } else {
    const parts = arg.split(/\s+/);
    if (parts.length === 1 && isFechaDMY(parts[0])) {
      fecha = parts[0];
    } else if (parts.length >= 2 && isFechaDMY(parts[parts.length - 1])) {
      fecha = parts[parts.length - 1];
      vendedor = parts.slice(0, -1).join(" ");
    } else {
      return bot.sendMessage(chatId, "⚠️ Uso:\n/renovaciones hoy\n/renovaciones dd/mm/yyyy\n/renovaciones VENDEDOR dd/mm/yyyy");
    }
  }

  if (!adminCan && vend?.nombre) vendedor = vend.nombre;

  const list = await obtenerRenovacionesPorFecha(fecha, vendedor || null);
  const texto = renovacionesTexto(list, fecha, vendedor || null);
  return bot.sendMessage(chatId, texto, { parse_mode: "Markdown" });
});

bot.onText(/\/txt(?:\s+(.+))?/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat.id;
  const userId = msg.from.id;

  const adminOk = await safeIsAdminLocal(userId);
  const adminCan = adminOk && await safeHasPermissionLocal(userId, "renovaciones.read");
  const vend = await safeGetRevendedorLocal(userId);

  if (!adminCan && !(vend && vend.nombre)) {
    return bot.sendMessage(chatId, "⛔ Acceso denegado");
  }

  const arg = String(match[1] || "").trim();
  let fecha = "";
  let vendedor = "";

  if (!arg || arg.toLowerCase() === "hoy") {
    fecha = hoyDMY();
  } else {
    const parts = arg.split(/\s+/);
    if (parts.length === 1 && isFechaDMY(parts[0])) {
      fecha = parts[0];
    } else if (parts.length >= 2 && isFechaDMY(parts[parts.length - 1])) {
      fecha = parts[parts.length - 1];
      vendedor = parts.slice(0, -1).join(" ");
    } else {
      return bot.sendMessage(chatId, "⚠️ Uso:\n/txt hoy\n/txt dd/mm/yyyy\n/txt VENDEDOR dd/mm/yyyy");
    }
  }

  if (!adminCan && vend?.nombre) vendedor = vend.nombre;

  const list = await obtenerRenovacionesPorFecha(fecha, vendedor || null);
  return enviarTXT(chatId, list, fecha, vendedor || null);
});

// ===============================
// COMANDOS FINANZAS
// ===============================
bot.onText(/\/finanzas/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  return menuPagos(chatId);
});

bot.onText(/\/resumen_fecha\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  const fecha = String(match[1] || "").trim().toLowerCase() === "hoy" ? hoyDMY() : String(match[1] || "").trim();
  if (!isFechaDMY(fecha)) return bot.sendMessage(chatId, "⚠️ Uso: /resumen_fecha dd/mm/yyyy");
  const list = await getMovimientosPorFecha(fecha, userId, await safeIsSuperAdminLocal(userId));
  return bot.sendMessage(chatId, resumenFinanzasTextoPorFecha(fecha, list), { parse_mode: "Markdown" });
});

bot.onText(/\/bancos_mes\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  const key = parseMonthInputToKey(String(match[1] || "").trim());
  if (!key) return bot.sendMessage(chatId, "⚠️ Uso: /bancos_mes mm/yyyy");
  const list = await getMovimientosPorMes(key, userId, await safeIsSuperAdminLocal(userId));
  return bot.sendMessage(chatId, resumenBancosMesTexto(key, list), { parse_mode: "Markdown" });
});

bot.onText(/\/top_plataformas_mes\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  const key = parseMonthInputToKey(String(match[1] || "").trim());
  if (!key) return bot.sendMessage(chatId, "⚠️ Uso: /top_plataformas_mes mm/yyyy");
  const list = await getMovimientosPorMes(key, userId, await safeIsSuperAdminLocal(userId));
  return bot.sendMessage(chatId, resumenTopPlataformasTexto(key, list), { parse_mode: "Markdown" });
});

bot.onText(/\/cierre_caja\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  const fecha = String(match[1] || "").trim().toLowerCase() === "hoy" ? hoyDMY() : String(match[1] || "").trim();
  if (!isFechaDMY(fecha)) return bot.sendMessage(chatId, "⚠️ Uso: /cierre_caja dd/mm/yyyy");
  const list = await getMovimientosPorFecha(fecha, userId, await safeIsSuperAdminLocal(userId));
  return bot.sendMessage(chatId, cierreCajaTexto(fecha, list), { parse_mode: "Markdown" });
});

bot.onText(/\/cierre_caja_rango\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{2}\/\d{2}\/\d{4})/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  const fechaInicio = String(match[1] || "").trim();
  const fechaFin = String(match[2] || "").trim();
  const list = await getMovimientosPorRango(fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
  return bot.sendMessage(chatId, cierreCajaTextoRango(fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
});

bot.onText(/\/excel_finanzas\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{2}\/\d{2}\/\d{4})/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.read"))) return;
  return exportarFinanzasRangoExcel(chatId, String(match[1] || "").trim(), String(match[2] || "").trim(), userId, await safeIsSuperAdminLocal(userId));
});

bot.onText(/\/editar_movimiento\s+([A-Za-z0-9_-]+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "finanzas.write"))) return;

  const id = String(match[1] || "").trim();
  const ref = db.collection(FINANZAS_COLLECTION).doc(id);
  const doc = await ref.get();
  if (!doc.exists) return bot.sendMessage(chatId, "⚠️ Movimiento no encontrado.");

  const m = doc.data() || {};
  const txt =
    `✏️ *EDITAR MOVIMIENTO*\n\n🆔 ID: \`${id}\`\n🗂️ Tipo: ${escMD(m.tipo || "-")}\n` +
    `💰 Monto: ${moneyLps(m.monto || 0)}\n🏦 Banco: ${escMD(m.banco || "-")}\n` +
    `🧾 Motivo: ${escMD(m.motivo || "-")}\n📦 Plataforma: ${escMD(m.plataforma || "-")}\n` +
    `📝 Detalle: ${escMD(m.detalle || "-")}\n📅 Fecha: ${escMD(m.fecha || "-")}\n\nSeleccione qué desea editar:`;

  return bot.sendMessage(chatId, txt, {
    parse_mode: "Markdown",
    reply_markup: {
      inline_keyboard: [
        [{ text: "💰 Editar monto", callback_data: `fin:edit:monto:${id}` }],
        [{ text: "🏦 Editar banco", callback_data: `fin:edit:banco:${id}` }],
        [{ text: "🧾 Editar motivo", callback_data: `fin:edit:motivo:${id}` }],
        [{ text: "📦 Editar plataforma", callback_data: `fin:edit:plataforma:${id}` }],
        [{ text: "📝 Editar detalle", callback_data: `fin:edit:detalle:${id}` }],
        [{ text: "📅 Editar fecha", callback_data: `fin:edit:fecha:${id}` }],
        [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
      ],
    },
  });
});

// ===============================
// BUZÓN DE AVISOS — WEB REVENDEDORES (revendedoreschat.vercel.app)
// ===============================
bot.onText(/^\/aviso\s+(.+)/is, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "avisos.write"))) return;

  const texto = String(match[1] || "").trim();
  if (!texto) return bot.sendMessage(chatId, "⚠️ Escriba el texto del aviso.\n\nEj: `/aviso Netflix subió a L110`", { parse_mode: "Markdown" });

  try {
    const autor = msg.from?.first_name || "Admin";
    const ref = await db.collection("avisos").add({
      texto,
      autor,
      autorId: String(userId),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      activo: true,
    });
    return bot.sendMessage(chatId,
      `✅ *Aviso publicado*\n\n📌 ${escMD(texto)}\n\n_Visible ya en el panel de revendedores._\n🆔 \`${ref.id}\``,
      { parse_mode: "Markdown" }
    );
  } catch (e) {
    logErr("cmd:aviso", e);
    return bot.sendMessage(chatId, "❌ Error al publicar el aviso.");
  }
});

bot.onText(/^\/avisos\s*$/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "avisos.read"))) return;

  try {
    const snap = await db.collection("avisos").orderBy("createdAt", "desc").limit(20).get();
    const activos = [];
    snap.forEach(d => {
      const a = d.data() || {};
      if (a.activo !== false) activos.push({ id: d.id, ...a });
    });
    const top = activos.slice(0, 10);

    if (!top.length) return bot.sendMessage(chatId, "📭 No hay avisos publicados.");

    let txt = "📌 *AVISOS ACTIVOS*\n\n";
    top.forEach(a => {
      const fecha = a.createdAt?.toDate ? a.createdAt.toDate().toLocaleDateString("es-HN") : "-";
      txt += `🆔 \`${a.id}\`\n${escMD(a.texto || "")}\n_${escMD(a.autor || "Admin")} · ${fecha}_\n\n`;
    });
    txt += "Para borrar uno: `/borraraviso <id>`";
    return bot.sendMessage(chatId, txt, { parse_mode: "Markdown" });
  } catch (e) {
    logErr("cmd:avisos", e);
    return bot.sendMessage(chatId, "❌ Error al listar avisos.");
  }
});

bot.onText(/^\/borraraviso\s+(\S+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "avisos.write"))) return;

  const id = String(match[1] || "").trim();
  try {
    await db.collection("avisos").doc(id).set({ activo: false }, { merge: true });
    return bot.sendMessage(chatId, "✅ Aviso eliminado del panel de revendedores.");
  } catch (e) {
    logErr("cmd:borraraviso", e);
    return bot.sendMessage(chatId, "❌ No se pudo borrar. Verifique el ID con /avisos.");
  }
});


// ===============================
// CUSTOM EMOJI PREMIUM — PROMOCIONES
// FIX 20260909: una sola ruta antes del buscador, lista directa y reply.
// ===============================
const PROMO_EMOJI_CONFIG_COLLECTION_LOCAL = "config";
const PROMO_EMOJI_CONFIG_DOC_LOCAL = "telegram_promo_emojis";
const PROMO_EMOJI_ROLES_LOCAL = [
  { key:"titulo",     label:"Encabezado",       fallback:"🔥" },
  { key:"plataforma", label:"Plataforma",       fallback:"🎯" },
  { key:"datos",      label:"Datos de la oferta",fallback:"💎" },
  { key:"normal",     label:"Precio normal",    fallback:"🧾" },
  { key:"socio",      label:"Precio socio",     fallback:"💰" },
  { key:"cupos",      label:"Cupos",            fallback:"📦" },
  { key:"vigencia",   label:"Vigencia",         fallback:"⏳" },
  { key:"detalles",   label:"Detalles",         fallback:"✨" },
  { key:"solicitar",  label:"Cómo solicitar",   fallback:"📲" },
];
const promoEmojiSessionsLocal = new Map();
const PROMO_EMOJI_SESSION_MS_LOCAL = 30 * 60 * 1000;

function promoEmojiSessionKeyLocal(msg) {
  return `${msg.chat?.id}:${msg.from?.id}:${msg.message_thread_id || 0}`;
}

function promoEmojiSessionLocal(msg) {
  const now = Date.now();
  for (const [key, value] of promoEmojiSessionsLocal) {
    if (now - value.at >= PROMO_EMOJI_SESSION_MS_LOCAL) promoEmojiSessionsLocal.delete(key);
  }
  return promoEmojiSessionsLocal.get(promoEmojiSessionKeyLocal(msg));
}

function promoEmojiTextLocal(msg) {
  return typeof msg?.text === "string" ? msg.text : String(msg?.caption || "");
}

function promoEmojiCommandLocal(msg) {
  // Acepta el comando solo, antes de la lista o en su última línea.
  const match = promoEmojiTextLocal(msg).match(/(?:^|\n)[ \t]*\/(promoemojis?)(?:@\w+)?(?=\s|$)(?:[ \t]+([^\r\n]*))?/i);
  if (!match) return null;
  return { name:match[1].toLowerCase(), action:String(match[2] || "").trim().split(/\s+/)[0].toLowerCase() };
}

function promoEmojiListLocal(msg) {
  const text = promoEmojiTextLocal(msg).replace(/(?:^|\n)[ \t]*\/promoemojis?(?:@\w+)?[^\r\n]*/gi, "");
  // Una lista de iconos (con o sin numeración) no es un nombre de cliente.
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u.test(text) &&
    /^[\s\d.,:;()\-]*$/.test(text.replace(/[\p{Emoji}\uFE0F\u200D\u20E3]/gu, ""));
}

function extractCustomEmojiLocal(message) {
  if (!message) return [];
  const text = promoEmojiTextLocal(message);
  const rawEntities = typeof message.text === "string" ? message.entities : message.caption_entities;
  const entities = Array.isArray(rawEntities) ? rawEntities : [];
  return entities
    .filter((e) => e && e.type === "custom_emoji" && e.custom_emoji_id)
    .sort((a,b) => Number(a.offset||0) - Number(b.offset||0))
    .map((e) => ({
      id: String(e.custom_emoji_id || "").replace(/\D/g, ""),
      alt: text.substring(Number(e.offset)||0, (Number(e.offset)||0) + (Number(e.length)||0)),
    }))
    .filter((x) => x.id && x.alt);
}

function promoEmojiTagLocal(icon, fallback) {
  const id = String(icon?.id || "").replace(/\D/g, "");
  const alt = String(icon?.alt || fallback || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  return id && alt ? `<tg-emoji emoji-id="${id}">${alt}</tg-emoji>` : fallback;
}

async function loadPromoEmojiConfigLocal() {
  const snap = await db.collection(PROMO_EMOJI_CONFIG_COLLECTION_LOCAL).doc(PROMO_EMOJI_CONFIG_DOC_LOCAL).get();
  const d = snap.exists ? (snap.data() || {}) : {};
  return d.activo !== false && d.icons && typeof d.icons === "object" ? d.icons : {};
}

function promoEmojiInstructionsLocal() {
  return [
    "💎 *ICONOS PREMIUM PARA PROMOCIONES*",
    "",
    "Envíe *11 custom emojis Premium* en un solo mensaje. Los guardaré automáticamente en este orden:",
    ...PROMO_EMOJI_ROLES_LOCAL.map((r,i)=>`${i+1}. ${r.fallback} ${r.label}`),
    "",
    "Si ya envió la lista, responda a ella con `/promoemojis guardar`.",
    "También puede escribir ese comando debajo de la lista, en el mismo mensaje.",
    "",
    "Comandos:",
    "• `/promoemojis ver` — ver configuración",
    "• `/promoemojis probar` — enviar muestra Premium",
    "• `/promoemojis limpiar` — volver a emojis normales",
    "• `/promoemojis cancelar` — salir sin guardar",
    "",
    "Para cambiar solo uno, escriba `/promoemoji titulo` y luego envíe el nuevo emoji, o responda al emoji con ese comando.",
    "Claves: `" + PROMO_EMOJI_ROLES_LOCAL.map(r=>r.key).join(", ") + "`",
  ].join("\n");
}

function promoEmojiSourceLocal(msg, session) {
  const inline = extractCustomEmojiLocal(msg);
  if (inline.length || promoEmojiListLocal(msg)) return inline;
  if (msg.reply_to_message) return extractCustomEmojiLocal(msg.reply_to_message);
  return session?.icons || [];
}

async function savePromoEmojisLocal(msg, found, role = null) {
  const expected = role ? 1 : PROMO_EMOJI_ROLES_LOCAL.length;
  if (found.length !== expected) {
    const help = found.length === 0
      ? "Telegram no recibió emojis Premium en ese mensaje. Selecciónelos desde el panel de emojis de Telegram; una captura o un sticker separado no sirve."
      : "Envíe exactamente esa cantidad en un solo mensaje, en el orden indicado.";
    await bot.sendMessage(msg.chat.id, `⚠️ Detecté ${found.length} emojis Premium; necesito ${expected}.\n\n${help}`);
    return;
  }
  const icons = {};
  (role ? [role] : PROMO_EMOJI_ROLES_LOCAL).forEach((item,i)=>{ icons[item.key] = found[i]; });
  await db.collection(PROMO_EMOJI_CONFIG_COLLECTION_LOCAL).doc(PROMO_EMOJI_CONFIG_DOC_LOCAL).set({
    icons, activo:true, updatedBy:String(msg.from.id), updatedAt:admin.firestore.FieldValue.serverTimestamp(),
  }, { merge:true });
  promoEmojiSessionsLocal.delete(promoEmojiSessionKeyLocal(msg));
  await bot.sendMessage(msg.chat.id, role
    ? `✅ Icono Premium actualizado: ${role.label}.\nUse /promoemojis probar.`
    : "✅ Los 11 iconos Premium quedaron guardados.\n\nUse /promoemojis probar para ver la muestra.");
}

async function runPromoEmojiCommandLocal(msg, command) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const action = command.action;
  const key = promoEmojiSessionKeyLocal(msg);
  const session = promoEmojiSessionLocal(msg);

  if (!action) {
    promoEmojiSessionsLocal.set(key, { mode:"all", at:Date.now() });
    return bot.sendMessage(chatId, promoEmojiInstructionsLocal(), { parse_mode:"Markdown" });
  }

  if (action === "guardar") {
    const found = promoEmojiSourceLocal(msg, session);
    promoEmojiSessionsLocal.set(key, { mode:"all", icons:found, at:Date.now() });
    return savePromoEmojisLocal(msg, found);
  }

  if (action === "ver") {
    const icons = await loadPromoEmojiConfigLocal();
    const lines = ["💎 <b>Iconos Premium configurados</b>",""];
    for (const role of PROMO_EMOJI_ROLES_LOCAL) {
      const x = icons[role.key];
      lines.push(`${promoEmojiTagLocal(x,role.fallback)} <b>${role.label}:</b> ${x?.id ? `<code>${String(x.id)}</code>` : "sin configurar"}`);
    }
    try { return await bot.sendMessage(chatId, lines.join("\n"), { parse_mode:"HTML" }); }
    catch (e) { return bot.sendMessage(chatId, `⚠️ La configuración existe, pero Telegram rechazó los custom emoji:\n${e?.message||e}`); }
  }

  if (action === "probar") {
    const icons = await loadPromoEmojiConfigLocal();
    if (!Object.keys(icons).length) return bot.sendMessage(chatId, "Todavía no hay iconos Premium activos. Escriba /promoemojis y envíe los emojis configurables.");
    const sample = [
      `${promoEmojiTagLocal(icons.titulo,"🔥")} <b>Oferta Premium de prueba</b>`,
      `${promoEmojiTagLocal(icons.plataforma,"🎯")} <b>Plataforma:</b> Sublicuentas`,
      "",
      `<b>${promoEmojiTagLocal(icons.datos,"💎")} Datos de la oferta</b>`,
      `• ${promoEmojiTagLocal(icons.normal,"🧾")} <b>Precio normal:</b> L100`,
      `• ${promoEmojiTagLocal(icons.socio,"💰")} <b>Precio socio:</b> L50`,
      `• ${promoEmojiTagLocal(icons.cupos,"📦")} <b>Cupos:</b> 5`,
      `• ${promoEmojiTagLocal(icons.vigencia,"⏳")} <b>Vigencia:</b> septiembre`,
      "",
      `<b>${promoEmojiTagLocal(icons.detalles,"✨")} Detalles</b>`,
      "• Esta es una prueba de visualización.",
      "",
      `<b>${promoEmojiTagLocal(icons.solicitar,"📲")} Cómo solicitar</b>`,
      "• Desde su Panel de Socios.",
    ].join("\n");
    try {
      await bot.sendMessage(chatId, sample, { parse_mode:"HTML" });
      return bot.sendMessage(chatId, "✅ Prueba enviada. Si arriba ve los iconos animados/custom, quedó listo.");
    } catch (e) {
      return bot.sendMessage(chatId, `❌ Telegram rechazó los custom emoji.\n\n${e?.message||e}\n\nRevise que la cuenta dueña del bot en BotFather tenga Premium activo.`);
    }
  }

  if (action === "limpiar") {
    await db.collection(PROMO_EMOJI_CONFIG_COLLECTION_LOCAL).doc(PROMO_EMOJI_CONFIG_DOC_LOCAL).set({
      icons:{}, activo:false, updatedBy:String(userId), updatedAt:admin.firestore.FieldValue.serverTimestamp(),
    }, { merge:true });
    promoEmojiSessionsLocal.delete(key);
    return bot.sendMessage(chatId, "✅ Custom emojis desactivados. Las promociones volverán a usar emojis normales.");
  }

  if (action === "cancelar") {
    promoEmojiSessionsLocal.delete(key);
    return bot.sendMessage(chatId, "Configuración cancelada. Los iconos guardados se conservan.");
  }

  const role = PROMO_EMOJI_ROLES_LOCAL.find((r)=>r.key===action);
  if (role) {
    const found = extractCustomEmojiLocal(msg);
    promoEmojiSessionsLocal.set(key, { mode:"single", role:role.key, at:Date.now() });
    if (found.length || msg.reply_to_message) return savePromoEmojisLocal(msg, found.length ? found : extractCustomEmojiLocal(msg.reply_to_message), role);
    return bot.sendMessage(chatId, `Envíe un solo emoji Premium para ${role.label}. Lo guardaré al recibirlo.\nPara salir: /promoemojis cancelar.`);
  }

  return bot.sendMessage(chatId, `⚠️ Opción no reconocida. Use /promoemojis, /promoemojis ver o /promoemojis probar.\nPara cambiar uno: /promoemoji ${PROMO_EMOJI_ROLES_LOCAL[0].key}.\nClaves: ${PROMO_EMOJI_ROLES_LOCAL.map(r=>r.key).join(", ")}`);
}

async function handlePromoEmojiMessageLocal(msg) {
  const command = promoEmojiCommandLocal(msg);
  const session = promoEmojiSessionLocal(msg);
  const found = extractCustomEmojiLocal(msg);
  if (!command && /^\s*\//.test(promoEmojiTextLocal(msg))) {
    if (/^\s*\/(?:menu|start|cancelar)(?:@\w+)?(?:\s|$)/i.test(promoEmojiTextLocal(msg))) promoEmojiSessionsLocal.delete(promoEmojiSessionKeyLocal(msg));
    return false;
  }
  const list = promoEmojiListLocal(msg);
  if (!command && !list && !(session?.mode && (found.length || msg.sticker || msg.photo))) return false;
  if (!(await safeHasPermissionLocal(msg.from?.id, "promociones.config"))) {
    await bot.sendMessage(msg.chat.id, "⛔ Solo Sublicuentas puede configurar los iconos Premium.");
    return true;
  }
  try {
    const currentSession = promoEmojiSessionLocal(msg);
    if (command) await runPromoEmojiCommandLocal(msg, command);
    else if (currentSession?.mode) {
      promoEmojiSessionsLocal.set(promoEmojiSessionKeyLocal(msg), { ...currentSession, icons:found, at:Date.now() });
      const role = currentSession.mode === "single" ? PROMO_EMOJI_ROLES_LOCAL.find(r=>r.key===currentSession.role) : null;
      await savePromoEmojisLocal(msg, found, role);
    } else {
      // Retener solo los IDs de este usuario y chat; nunca guardar sin comando.
      promoEmojiSessionsLocal.set(promoEmojiSessionKeyLocal(msg), { icons:found, at:Date.now() });
      await bot.sendMessage(msg.chat.id, found.length
        ? `Recibí ${found.length} emojis Premium. Para aplicar los 11 iconos de promociones, envíe /promoemojis guardar.`
        : "Ese mensaje contiene emojis normales. Para configurar los Premium, escriba /promoemojis y envíelos desde el panel de emojis de Telegram.");
    }
  } catch (error) {
    logErr("promoemojis", error?.message || error);
    await bot.sendMessage(msg.chat.id, "⚠️ No pude completar la configuración de emojis. Vuelva a enviar el comando; si estaba guardando una lista, responda a ella con /promoemojis guardar.");
  }
  return true;
}

// ===============================
// IDS / VINCULACIÓN
// ===============================
bot.onText(/\/id/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  return bot.sendMessage(chatId, `🆔 Tu Telegram ID es:\n${userId}\n\n📩 Envíelo al administrador para activarte en el bot.`);
});

bot.onText(/\/miid/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  return bot.sendMessage(chatId, `🆔 Tu Telegram ID es:\n${userId}\n\n📩 Envíelo al administrador para activarte en el bot.`);
});

bot.onText(/^\/vincular_vendedor\s+(\d+)\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "equipo.manage"))) return;
  const telegramId = String(match[1] || "").trim();
  const nombre = String(match[2] || "").trim();
  if (!telegramId || !nombre) return bot.sendMessage(chatId, "⚠️ Uso: /vincular_vendedor TELEGRAM_ID NOMBRE");
  const r = await linkRevendedorByNombre(nombre, telegramId);
  return bot.sendMessage(chatId, r.msg);
});

// ===============================
// REVENDEDORES ADMIN
// ===============================
bot.onText(/\/addvendedor\s+(\d+)\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "equipo.manage"))) return;
  const telegramId = String(match[1] || "").trim();
  let nombre = String(match[2] || "").trim();
  if (String(nombre).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim() === "geissel") nombre = "Geisell";
  if (!telegramId || !nombre) return bot.sendMessage(chatId, "⚠️ Uso:\n/addvendedor ID Nombre");
  const docId = String(nombre || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ") || String(Date.now());
  // ✅ PIN de un solo uso: sin esto, cualquiera que adivine el usuario (el
  // nombre en minúsculas) podía "reclamar" la cuenta con la clave que quisiera.
  const { pin, pinSetupHash } = await generarPinSetup();
  await db.collection("revendedores").doc(docId).set(
    {
      nombre, nombre_norm: docId, telegramId: String(telegramId), activo: true, autoLastSent: "",
      tarifaId: tarifaIdParaSocio({ nombre, nombre_norm: docId }),
      pinSetupHash, pinSetupCreatedAt: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  return bot.sendMessage(
    chatId,
    `✅ Revendedor agregado\n\n👤 ${nombre}\n🆔 ${telegramId}\n📌 DocID: ${docId}\n\n🔐 PIN de configuración (un solo uso): *${pin}*\nPasáselo al socio junto con su usuario (\`${docId}\`) por un canal de confianza. Lo va a necesitar la primera vez que entre al panel, junto con la clave que él mismo elija. El PIN se borra solo después de usarse.`,
    { parse_mode: "Markdown" }
  );
});

bot.onText(/\/resetpin\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "equipo.manage"))) return;
  const nombre = String(match[1] || "").trim();
  if (!nombre) return bot.sendMessage(chatId, "⚠️ Uso:\n/resetpin Nombre");
  const nombreNorm = String(nombre || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");
  const snap = await db.collection("revendedores").get();
  let found = null;
  snap.forEach((d) => {
    const rev = d.data() || {};
    const revNombreNorm = String(rev.nombre_norm || rev.nombre || d.id).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");
    if (revNombreNorm === nombreNorm) found = { ref: d.ref, nombre: rev.nombre || d.id };
  });
  if (!found) return bot.sendMessage(chatId, "⚠️ No encontré ese revendedor.");
  // Genera un PIN nuevo y BORRA la contraseña actual: obliga a reclamar la
  // cuenta de nuevo con el PIN. Útil si el socio olvidó su clave, o si
  // sospechás que alguien más la reclamó por error.
  const { pin, pinSetupHash } = await generarPinSetup();
  await found.ref.update({
    passwordHash: admin.firestore.FieldValue.delete(),
    pinSetupHash,
    pinSetupCreatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return bot.sendMessage(
    chatId,
    `🔐 PIN reiniciado para *${found.nombre}*\n\nNuevo PIN (un solo uso): *${pin}*\nSu clave anterior quedó invalidada — la próxima vez que entre al panel va a tener que poner este PIN y elegir una clave nueva.`,
    { parse_mode: "Markdown" }
  );
});

bot.onText(/\/delvendedor\s+(.+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "equipo.manage"))) return;
  const nombre = String(match[1] || "").trim();
  if (!nombre) return bot.sendMessage(chatId, "⚠️ Uso:\n/delvendedor Nombre");
  const nombreNorm = String(nombre || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");
  const snap = await db.collection("revendedores").get();
  let found = null;
  snap.forEach((d) => {
    const rev = d.data() || {};
    const revNombreNorm = String(rev.nombre || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");
    if (revNombreNorm === nombreNorm) found = { ref: d.ref, nombre: rev.nombre || d.id };
  });
  if (!found) return bot.sendMessage(chatId, "⚠️ No encontré ese revendedor.");
  const operationId = integrity.makeWindowOperationKey("tg-delete-reseller", [found.ref.id, String(userId || "")], 120000);
  const trashed = await integrity.trashDocument({
    ref: found.ref,
    kind: "revendedor",
    actor: { userId: String(userId || ""), name: msg.from?.first_name || msg.from?.username || "", source: "Telegram" },
    operationId,
    metadata: { nombre: found.nombre || found.ref.id },
  });
  invalidarCacheRevendedores();
  return bot.sendMessage(chatId, `🗑️ Revendedor movido a Papelera de Integridad:\n${found.nombre}\n\nRespaldo: ${trashed.trashId}`);
});

// ===============================
// PAPELERA DE INTEGRIDAD — solo perfiles con permiso explícito
// ===============================
bot.onText(/^\/papelera(?:\s+([\w_-]+))?$/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "integridad.read"))) return;
  const kind = String(match?.[1] || "").trim().toLowerCase();
  const rows = await integrity.listTrash({ kind, status: "deleted", limit: 15 });
  if (!rows.length) return bot.sendMessage(chatId, kind ? `🗑️ No hay elementos ${kind} pendientes de restaurar.` : "🗑️ La Papelera de Integridad está vacía.");
  const lines = rows.map((x, i) => {
    const label = x?.metadata?.cliente || x?.metadata?.nombre || x?.metadata?.cuenta || x?.source?.id || "registro";
    return `${i + 1}. ${x.kind || "registro"} · ${label}\nID: ${x.id}`;
  });
  return bot.sendMessage(chatId, `🗑️ PAPELERA DE INTEGRIDAD\n\n${lines.join("\n\n")}\n\nPara recuperar: /restaurar ID`);
});

bot.onText(/^\/restaurar\s+([A-Za-z0-9_-]+)$/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "integridad.restore"))) return;
  const papeleraId = String(match?.[1] || "").trim();
  const entry = await integrity.getTrashEntry(papeleraId);
  if (!entry) return bot.sendMessage(chatId, "⚠️ Ese respaldo no existe en la Papelera de Integridad.");
  const actor = { userId: String(userId || ""), name: msg.from?.first_name || msg.from?.username || "", source: "Telegram" };
  let result;
  if (entry.kind === "cliente") result = await restaurarClienteDesdePapelera(papeleraId, actor);
  else if (entry.kind === "servicio_cliente" || entry.kind === "servicios_cliente") result = await restaurarServiciosDesdePapelera(papeleraId, actor);
  else result = await integrity.restoreDocumentTrash(papeleraId, actor);
  if (entry.kind === "revendedor") invalidarCacheRevendedores();
  await registrarActividadTelegramLocal(userId, chatId, "restaurar_papelera", { papeleraId, tipo: entry.kind, origen: entry.source?.path || "" }, `Restauró ${entry.kind || "registro"} desde Papelera de Integridad · ${papeleraId}.`, "Integridad");
  return bot.sendMessage(chatId, `${result?.duplicate ? "ℹ️" : "✅"} ${result?.duplicate ? "Este respaldo ya estaba restaurado." : "Restauración completada."}\nTipo: ${entry.kind || "registro"}\nRespaldo: ${papeleraId}`);
});

// ===============================
// ADMINS
// ===============================
bot.onText(/\/adminadd\s+(\d+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await safeIsSuperAdminLocal(userId))) return bot.sendMessage(chatId, "⛔ Solo SUPER ADMIN puede agregar admins.");
  const id = String(match[1] || "").trim();
  await db.collection("admins").doc(id).set({ activo: true, updatedAt: admin.firestore.FieldValue.serverTimestamp(), creadoPor: String(userId) }, { merge: true });
  invalidarCacheAdmins();
  return bot.sendMessage(chatId, `✅ Admin agregado: ${id}`);
});

bot.onText(/\/admindel\s+(\d+)/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await safeIsSuperAdminLocal(userId))) return bot.sendMessage(chatId, "⛔ Solo SUPER ADMIN puede eliminar admins.");
  const id = String(match[1] || "").trim();
  await db.collection("admins").doc(id).set({ activo: false, updatedAt: admin.firestore.FieldValue.serverTimestamp(), desactivadoPor: String(userId) }, { merge: true });
  invalidarCacheAdmins();
  return bot.sendMessage(chatId, `🗑️ Admin desactivado: ${id}`);
});

bot.onText(/\/adminlist/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await safeIsSuperAdminLocal(userId))) return bot.sendMessage(chatId, "⛔ Solo SUPER ADMIN.");
  const snap = await db.collection("admins").get();
  if (snap.empty) return bot.sendMessage(chatId, "⚠️ No hay admins en colección.");
  let t = `👑 *ADMINS*\nSUPER_ADMIN: ${SUPER_ADMIN || "(no seteado)"}\n\n`;
  snap.forEach((d) => {
    const x = d.data() || {};
    t += `• ${d.id} — ${x.activo ? "✅ activo" : "⛔ inactivo"}\n`;
  });
  return bot.sendMessage(chatId, t, { parse_mode: "Markdown" });
});

// ===============================
// START / MENU
// ===============================
bot.onText(/^\/start(?:@\w+)?$/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  return sendBottomMainMenu(msg.chat.id, msg.from.id, true);
});

bot.onText(/^\/menu(?:@\w+)?$/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  return sendBottomMainMenu(msg.chat.id, msg.from.id, true);
});

// ✅ ATajos DE TEXTO SIN SLASH
const COMANDOS_SIN_SLASH = [
  { texto: "menu",       accion: (chatId, userId) => sendBottomMainMenu(chatId, userId, true), permiso: "" },
  { texto: "inicio",     accion: (chatId, userId) => sendBottomMainMenu(chatId, userId, true), permiso: "" },
  { texto: "inventario", accion: (chatId) => menuInventario(chatId), permiso: "inventario.read" },
  { texto: "finanzas",   accion: (chatId) => menuPagos(chatId), permiso: "finanzas.read" },
  { texto: "clientes",   accion: (chatId) => menuClientes(chatId), permiso: "clientes.read" },
  { texto: "alertas",    accion: (chatId) => menuAlertas(chatId), permiso: "reportes.read" },
  { texto: "dashboard",  accion: (chatId) => generarDashboard(chatId), permiso: "reportes.read" },
];

COMANDOS_SIN_SLASH.forEach(({ texto, accion, permiso }) => {
  bot.onText(new RegExp(`^${escapeRegex(texto)}$`, "i"), async (msg) => {
    if (!hasRuntimeLock()) return;
    const chatId = msg.chat.id; const userId = msg.from.id;
    if (!(await userHasAccessFromMessage(msg))) return;

    // Modo app: mantener el panel anclado, no crear mensaje nuevo.
    if (permiso && !(await requirePermissionLocal(chatId, userId, permiso))) return;
    // Modo app: limpiar flujos, pero mantener el panel principal.
    clearFlowStateKeepPanel(chatId);
    return accion(chatId, userId);
  });
});

// ===============================
// ATAJOS INVENTARIO
// ===============================
PLATFORM_KEYS.forEach((p) => {
  if (p === "spotify" || p === "spotifyfamiliar") return; // R196o · /spotify lo atiende index_38 (antes respondía dos veces 0/0)
  const safeP = escapeRegex(String(p));
  bot.onText(new RegExp(`^\\/${safeP}(?:@\\w+)?(?:\\s+.*)?$`, "i"), async (msg) => {
    if (!hasRuntimeLock()) return;
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    if (!(await requirePermissionLocal(chatId, userId, "inventario.read"))) return;
    return enviarInventarioPlataforma(chatId, p, 0);
  });
});

bot.onText(/\/stock/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "inventario.read"))) return;
  return mostrarStockGeneral(chatId);
});

// ✅ NUEVO: Comando /dashboard
bot.onText(/\/dashboard/i, async (msg) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "reportes.read"))) return;
  return generarDashboard(chatId);
});

// ===============================
// AGREGAR CUENTA INVENTARIO
// /addcorreo plataforma acceso [capacidad]
// ===============================
bot.onText(/\/addcorreo\s+(\S+)\s+(\S+)(?:\s+(\d+))?/i, async (msg, match) => {
  if (!hasRuntimeLock()) return;
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await requirePermissionLocal(chatId, userId, "inventario.write"))) return;

  const platRaw = match[1];
  const accesoRaw = match[2];
  const capacidadRaw = match[3];

  const plat = normalizarPlataforma(platRaw);
  if (!esPlataformaValida(plat)) return bot.sendMessage(chatId, "⚠️ *Plataforma no válida.*", { parse_mode: "Markdown" });

  const label = getIdentLabelLocal(plat);
  const acceso = normalizeIdentByPlatformLocal(plat, accesoRaw);

  if (!validateIdentByPlatformLocal(plat, acceso)) {
    return bot.sendMessage(chatId, `⚠️ *${escMD(label)} inválido.*\nRevise el formato para esta plataforma.`, { parse_mode: "Markdown" });
  }

  const idInv = docIdInventarioLocal(acceso, plat);
  const ref = db.collection("inventario").doc(idInv);
  const existente = await cuentaInvLocal(plat, acceso);

  if (existente) return bot.sendMessage(chatId, `⚠️ *Esta cuenta ya existe* en el inventario para *${escMD(plat)}*.`, { parse_mode: "Markdown" });

  let capacidad = Number(capacidadRaw);
  if (!capacidadRaw || isNaN(capacidad) || capacidad <= 0) {
    capacidad = getTotalPorPlataformaLocal(plat);
  }

  await ref.set({
    accountId: ref.id,
    plataforma: plat,
    correo: acceso,
    capacidad,
    clientes: [],
    ocupados: 0,
    disponibles: capacidad,
    disp: capacidad,
    estado: "activa",
    clave: getAccessTypeLabelLocal(plat) === "Solo correo" ? "" : "Sin clave",
    ...(plat === "hbomax" && require("./lib_hbo_planes").planPorCapacidad(capacidad) ? { planHbo: require("./lib_hbo_planes").planPorCapacidad(capacidad) } : {}), // R196u
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  let out = `✅ *NUEVA CUENTA AGREGADA AL INVENTARIO*\n\n📌 *Plataforma:* ${escMD(plat.toUpperCase())}\n`;
  out += `🔐 *Tipo de acceso:* ${escMD(getAccessTypeLabelLocal(plat))}\n`;
  out += `${identIcon(plat)} *${escMD(label)}:* ${escMD(acceso)}\n`;
  if (getAccessTypeLabelLocal(plat) !== "Solo correo") out += `🔑 *Clave inicial:* Sin clave\n`;
  out += `👥 *Capacidad:* ${capacidad}\n\n_💡 Ya puede editar la clave o asignar clientes._`;

  return bot.sendMessage(chatId, out, { parse_mode: "Markdown" });
});

// ===============================
// 💬 RESPUESTAS DE TICKETS / AVISOS DESDE TELEGRAM
// El mensaje fue creado en Sublichat (api/tickets.js). El socio puede tocar
// "Responder" o usar la respuesta nativa de Telegram. Todo queda en el mismo
// documento tickets_auditoria y vuelve a verse en Sublichat.
// ===============================
const ticketReplyState = global.__SUBLICUENTAS_TICKET_REPLY_STATE__ = global.__SUBLICUENTAS_TICKET_REPLY_STATE__ || new Map();
function ticketReplyStateKey(chatId){return String(chatId||'');}
function ticketDestNorm(v){return normVendedor(String(v||'')).replace(/^geissel$/,'geisell');}
function ticketActorAliases(rev={}){
  const vals=[rev.id,rev.nombre_norm,rev.nombre,rev.usuario,rev.username].filter(Boolean);
  const nombre=String(rev.nombre||'').trim();if(nombre)vals.push(nombre.split(/\s+/)[0]);
  return [...new Set(vals.map(ticketDestNorm).filter(Boolean))];
}
function ticketCanTelegramAccess(ticket={},rev=null,isSuperOk=false){
  if(isSuperOk)return true;
  if(!rev)return false;
  const aliases=ticketActorAliases(rev),dest=(Array.isArray(ticket.destinos)?ticket.destinos:[]).map(ticketDestNorm);
  const creator=ticketDestNorm(ticket.creadoPorRol||'');
  return aliases.some(a=>dest.includes(a)||a===creator);
}
function ticketTelegramLinkKey(chatId,messageId){
  const safeChat=String(chatId||'').replace(/[^0-9-]/g,'').slice(0,40);
  return `${safeChat}_${Number(messageId)||0}`;
}
async function ticketResolveIdFromTelegramReply(msg){
  const mid=msg?.reply_to_message?.message_id;if(!mid)return '';
  try{const snap=await db.collection('ticket_telegram_messages').doc(ticketTelegramLinkKey(msg.chat?.id,mid)).get();return snap.exists?String((snap.data()||{}).ticketId||''):'';}catch(_){return '';}
}
function ticketStorageBucketsLocal(){
  const projectId=process.env.FIREBASE_PROJECT_ID||'';
  return [...new Set([process.env.TICKETS_FIREBASE_STORAGE_BUCKET,process.env.FIREBASE_STORAGE_BUCKET,process.env.STORAGE_BUCKET,projectId?`${projectId}.firebasestorage.app`:'',projectId?`${projectId}.appspot.com`:''].map(x=>String(x||'').trim()).filter(Boolean))];
}
async function ticketTelegramPhotoUrl(msg,ticketId){
  const photos=Array.isArray(msg?.photo)?msg.photo:[];if(!photos.length)return '';
  const best=photos[photos.length-1];if(!best?.file_id)return '';
  let stream;try{stream=bot.getFileStream(best.file_id);}catch(e){throw new Error('No pude descargar la foto de Telegram.');}
  const chunks=[];for await(const chunk of stream)chunks.push(Buffer.from(chunk));const buffer=Buffer.concat(chunks);
  if(!buffer.length||buffer.length>8*1024*1024)throw new Error('La foto de Telegram pesa demasiado.');
  const path=`tickets/respuestas-telegram/${String(ticketId||'sin-ticket').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80)}/${Date.now()}-${Math.random().toString(36).slice(2,9)}.jpg`;
  let last=null;
  for(const bucketName of ticketStorageBucketsLocal()){
    try{const file=admin.storage().bucket(bucketName).file(path);await file.save(buffer,{contentType:'image/jpeg',resumable:false,metadata:{cacheControl:'public,max-age=31536000'}});const [url]=await file.getSignedUrl({action:'read',expires:'2099-12-31'});return url;}catch(e){last=e;}
  }
  throw new Error('No pude guardar la evidencia en Storage. '+String(last?.message||''));
}
async function ticketAppendTelegramReply({ticketId,msg,rev,isSuperOk}){
  const ref=db.collection('tickets_auditoria').doc(String(ticketId||''));
  const snap=await ref.get();if(!snap.exists)throw new Error('Ese ticket ya no existe.');
  const old=snap.data()||{};if(!ticketCanTelegramAccess(old,rev,isSuperOk))throw new Error('Este ticket no corresponde a su usuario.');
  const texto=String(msg?.text||msg?.caption||'').trim().slice(0,3000);
  const imagenUrl=await ticketTelegramPhotoUrl(msg,ticketId);
  if(!texto&&!imagenUrl)throw new Error('Envíe texto o una foto como respuesta.');
  const actor=rev?.nombre||rev?.nombre_norm||(isSuperOk?'Sublicuentas':'Socio');
  const actorRol=rev?ticketDestNorm(rev.nombre_norm||rev.id||rev.nombre):(isSuperOk?'sublicuentas':'usuario');
  const entry={texto:texto||(imagenUrl?'Evidencia adjunta':''),por:String(actor).slice(0,100),porRol:actorRol,imagenUrl,origen:'telegram',telegramUserId:String(msg?.from?.id||''),at:new Date().toISOString()};
  await db.runTransaction(async tx=>{const fresh=await tx.get(ref);if(!fresh.exists)throw new Error('Ese ticket ya no existe.');const data=fresh.data()||{},respuestas=Array.isArray(data.respuestas)?data.respuestas.slice():[];respuestas.push(entry);tx.set(ref,{respuestas,ultimaRespuesta:entry.texto,ultimaRespuestaPor:entry.por,estado:String(data.estado||'abierto')==='resuelto'?'resuelto':'respondido',updatedAt:new Date().toISOString()},{merge:true});});
  const label=String(old.tipo||'').toLowerCase()==='aviso'?`aviso "${old.titulo||'Sin título'}"`:`ticket #${old.numero||String(ticketId).slice(-4)}`;
  const aviso=`💬 *Respuesta desde Telegram*\n👤 ${escMD(entry.por)}\n🎫 ${escMD(label)}\n\n${escMD(entry.texto||'Evidencia adjunta')}`;
  // PRIVACIDAD: una respuesta nunca se abanica a todos los admins.
  // Si el aviso/ticket tiene autor identificable, vuelve únicamente a ese autor.
  // Si no se puede resolver, el fallback exclusivo es Sublicuentas.
  const recipients=new Set();
  const directOwnerIds=[old.autorId,old.creadoPorTelegramId,old.remitenteTelegramId,old.ownerTelegramId]
    .map(v=>String(v||'').trim()).filter(v=>/^-?\d{5,}$/.test(v));
  directOwnerIds.forEach(id=>recipients.add(id));
  if(!recipients.size){
    // No dejar que un rol genérico (por ejemplo "admin") tape el nombre real
    // del autor. Probamos cada identidad y detenemos al encontrar propietario.
    const ownerCandidates=[old.creadoPor,old.remitente,old.autor,old.creadoPorRol]
      .map(ticketDestNorm).filter(Boolean);
    for(const ownerAlias of ownerCandidates){
      if(['admin','administrador','usuario','socio'].includes(ownerAlias)) continue;
      const ids=await accessControl.getTelegramIdsForAlias(ownerAlias);
      ids.forEach(id=>recipients.add(String(id)));
      if(recipients.size) break;
    }
  }
  if(!recipients.size){
    const ids=await accessControl.getSublicuentasRecipientChatIds();
    ids.forEach(id=>recipients.add(String(id)));
  }
  for(const id of recipients){
    if(String(id)===String(msg?.chat?.id))continue;
    try{if(imagenUrl)await bot.sendPhoto(id,imagenUrl,{caption:aviso,parse_mode:'Markdown'});else await bot.sendMessage(id,aviso,{parse_mode:'Markdown'});}catch(e){logErr('ticket:notify-owner',e?.message||e);}
  }
  return {old,entry};
}
async function ticketStartTelegramReply(chatId,userId,ticketId,isSuperOk,vend){
  const ref=db.collection('tickets_auditoria').doc(String(ticketId||''));const snap=await ref.get();if(!snap.exists)return bot.sendMessage(chatId,'⚠️ Ese ticket ya no existe.');const t=snap.data()||{};
  if(!ticketCanTelegramAccess(t,vend,isSuperOk))return bot.sendMessage(chatId,'⛔ Ese ticket no corresponde a su usuario.');
  ticketReplyState.set(ticketReplyStateKey(chatId),{ticketId:String(ticketId),at:Date.now()});
  return bot.sendMessage(chatId,`💬 Respondiendo ${String(t.tipo||'').toLowerCase()==='aviso'?'al aviso':`al ticket #${t.numero||'—'}`}\n\nEscriba su respuesta. También puede enviar una foto con comentario como evidencia.\n\n/cancelar para salir.`);
}
async function ticketTryConsumeTelegramReply(msg,isSuperOk,vend){
  const chatId=msg.chat?.id,key=ticketReplyStateKey(chatId),pendingReply=ticketReplyState.get(key);
  const nativeTicketId=await ticketResolveIdFromTelegramReply(msg);
  const ticketId=String(nativeTicketId||(pendingReply&&pendingReply.ticketId)||'');if(!ticketId)return false;
  const raw=String(msg.text||'').trim().toLowerCase();if(['/cancelar','cancelar','cancel'].includes(raw)){ticketReplyState.delete(key);await bot.sendMessage(chatId,'✅ Respuesta cancelada.');return true;}
  if(raw.startsWith('/')&&!nativeTicketId)return false;
  try{const {old}=await ticketAppendTelegramReply({ticketId,msg,rev:vend,isSuperOk});ticketReplyState.delete(key);await registrarActividadTelegramLocal(msg?.from?.id,chatId,'responder_ticket',{ticketId, titulo:old.titulo||'',destino:old.creadoPor||old.remitente||'',campo:'respuesta'},`Respondió ${String(old.tipo||'').toLowerCase()==='aviso'?'el aviso':`el ticket #${old.numero||'—'}`}${old.titulo?` “${old.titulo}”`:''} desde Telegram.`,'Tickets');await bot.sendMessage(chatId,`✅ Su respuesta quedó agregada ${String(old.tipo||'').toLowerCase()==='aviso'?'al aviso':`al ticket #${old.numero||'—'}`}. Solo el responsable de esa conversación recibirá la respuesta.`);return true;}catch(e){ticketReplyState.delete(key);await bot.sendMessage(chatId,'⚠️ '+String(e?.message||'No pude guardar la respuesta.'));return true;}
}


// ===============================
// ACTIVIDAD DETALLADA · Sublichat + Telegram comparten actividad_usuarios
// ===============================
function actividadCleanLocal(v,n=220){return String(v??'').trim().replace(/\s+/g,' ').slice(0,n);}
function actividadUsuarioKeyLocal(v){const x=normTxt(v||'usuario');return x==='geissel'?'geisell':x||'usuario';}
function actividadActorLabelLocal(v){const k=actividadUsuarioKeyLocal(v);if(['naara','sublicuentas'].includes(k))return 'Sublicuentas';if(['libni','relojes','daniela'].includes(k))return 'Relojes';if(k==='geisell')return 'Geisell';if(k==='magdiel')return 'Magdiel';return actividadCleanLocal(v||'Usuario',80);}
async function actividadActorTelegramLocal(userId,chatId){
  const uid=String(userId||chatId||'').trim();
  try{
    const revSnap=await db.collection('revendedores').get();let found=null;
    revSnap.forEach(d=>{if(found)return;const x=d.data()||{};const ids=[x.telegramId,x.userId].map(v=>String(v||'').trim());if(ids.includes(uid))found={id:d.id,...x};});
    if(found){const raw=found.nombre||found.nombre_norm||found.usuario||found.id||'Usuario';return {usuario:actividadUsuarioKeyLocal(raw),actorLabel:actividadActorLabelLocal(raw),rol:'telegram'};}
  }catch(_){}
  try{
    const direct=await db.collection('admins').doc(uid).get();
    if(direct.exists){const x=direct.data()||{},raw=x.nombre||x.usuario||x.nombre_norm||x.username||'Sublicuentas';return {usuario:actividadUsuarioKeyLocal(raw),actorLabel:actividadActorLabelLocal(raw),rol:'admin'};}
    const snap=await db.collection('admins').get();let found=null;
    snap.forEach(d=>{if(found)return;const x=d.data()||{};const ids=[d.id,x.telegramId,x.userId,x.uid].map(v=>String(v||'').trim());if(ids.includes(uid))found={id:d.id,...x};});
    if(found){const raw=found.nombre||found.usuario||found.nombre_norm||found.username||'Sublicuentas';return {usuario:actividadUsuarioKeyLocal(raw),actorLabel:actividadActorLabelLocal(raw),rol:'admin'};}
  }catch(_){}
  try{if(await isSuperAdmin(uid))return {usuario:'sublicuentas',actorLabel:'Sublicuentas',rol:'admin'};}catch(_){}
  return {usuario:`telegram_${uid||'usuario'}`,actorLabel:'Usuario Telegram',rol:'telegram'};
}
async function registrarActividadTelegramLocal(userId,chatId,accion,detalle={},detalleTexto='',modulo='Bot Telegram'){
  try{
    const actor=await actividadActorTelegramLocal(userId,chatId),now=new Date().toISOString();
    const safe={origen:'Telegram Bot'};
    for(const k of ['clienteId','cliente','clienteAnterior','telefono','servicioIndex','servicioId','inventarioId','ticketId','id','plataforma','cuenta','perfil','pagador','vendedor','seccion','tipo','motivo','campo','cambio','destino','titulo','resultado']){
      if(detalle[k]!=null&&typeof detalle[k]!=='object'&&String(detalle[k]).trim()!=='')safe[k]=actividadCleanLocal(detalle[k]);
    }
    await db.collection('actividad_usuarios').add({
      usuario:actor.usuario,actorLabel:actor.actorLabel,rol:actor.rol,uid:String(userId||''),modulo,accion:actividadCleanLocal(accion,120),metodo:'BOT',ruta:'telegram',origen:'Telegram Bot',detalle:safe,
      detalleTexto:actividadCleanLocal(detalleTexto||Object.entries(safe).filter(([k])=>k!=='origen').slice(0,5).map(([k,v])=>`${k}: ${v}`).join(' · '),520),
      createdAt:admin.firestore.FieldValue.serverTimestamp(),createdAtIso:now
    });
  }catch(e){logErr('actividad.telegram',e?.message||e);}
}
async function actividadClienteServicioLocal(clientId,idx=null,compraId=''){
  try{
    const c=await getCliente(String(clientId||''));if(!c)return {clienteId:String(clientId||'')};
    const servicios=Array.isArray(c.servicios)?c.servicios:[];let i=Number.isInteger(Number(idx))?Number(idx):-1;
    const compra=String(compraId||'').trim();if(compra){const by=servicios.findIndex(s=>String(s?.compraId||'')===compra);if(by>=0)i=by;}
    const s=i>=0&&i<servicios.length?servicios[i]||{}:{};
    return {clienteId:String(c.id||clientId||''),cliente:c.nombrePerfil||c.nombre||'Cliente',telefono:c.telefono||'',servicioIndex:i>=0?i:'',plataforma:s.plataforma?humanPlataforma(s.plataforma):'',cuenta:s.correo||s.usuario||s.cuenta||'',vendedor:s.vendedor||c.vendedor||'',perfil:nombrePerfilRealServicioLocal(s,c.nombrePerfil||'')||''};
  }catch(_){return {clienteId:String(clientId||'')};}
}

// ===============================
// CALLBACKS
// ===============================
// R196v · plan HBO elegido en «➕ Agregar servicio» (se usa al guardar; el resto del flujo no cambia)
const PLAN_HBO_ADD = new Map();
bot.on("callback_query", async (q) => {
  if (!hasRuntimeLock()) return;

  const chatId = q.message?.chat?.id;
  const userId = q.from?.id;
  const data = String(q.data || "");

  try {
    if (data.startsWith("sj:")) { await require("./lib_sala_juntas").handleCallback(q, { db, bot }); return; }
    if (data.startsWith("alz:")) { await require("./index_41_alianza_tg").tryCallback(q, { esSuper: () => safeIsSuperAdminLocal(userId) }); return; } // R218 · Publinexthn (permisos en el módulo; responde el callback) // R168 · Sala de Juntas (valida chat ↔ cuenta; responde el callback)
    await answerCallbackSilentlySafe(q);

    if (!chatId) return;
    if (await premiumIcons?.handleCallback?.(q)) return;
    if (!(await userHasAccessById(chatId, userId))) return;

    bindPanelFromCallback(q);

    const adminOk = await safeIsAdminLocal(userId);
    const superOk = await safeIsSuperAdminLocal(userId);
    const vend = await safeGetRevendedorLocal(userId);
    const vendOk = !!(vend && vend.nombre);

    if (!adminOk && !vendOk) return bot.sendMessage(chatId, "⛔ Acceso denegado");
    if (data.startsWith("bz:r:")) { await require("./index_36_socios_telegram").tryCallback(q,{vend}); return; }
    if (data.startsWith("baul:")) { await require("./index_37_baul_apks").tryCallback(q,{adminOk,superOk,vend}); return; } // R187 · Baúl de APKs + URLs TV (permisos en el módulo)
    if (data.startsWith("spf:")) { await require("./index_38_spotify_familias").tryCallback(q,{adminOk,superOk,vend}); return; } // R188 · Spotify Familiar (permisos en el módulo)
    if (data.startsWith("vipx:") || data.startsWith("hog:")) { await require("./index_40_bodega_vip").tryCallback(q,{adminOk,superOk}); return; } // R196u · /addextra Bodega VIP (solo Sublicuentas)

    const neededPermission = callbackPermission(data);
    if (neededPermission === "self-service" && !vendOk) return bot.sendMessage(chatId, "⛔ Esta opción corresponde a su perfil de vendedor.");
    if (neededPermission && !["self-service", "tickets.reply"].includes(neededPermission)) {
      if (!(await safeHasPermissionLocal(userId, neededPermission))) return bot.sendMessage(chatId, "⛔ No tiene permiso para esta función.");
    }

    if (data.startsWith("tk:reply:")) {
      const ticketId=data.slice("tk:reply:".length).trim();
      return ticketStartTelegramReply(chatId,userId,ticketId,superOk,vend);
    }
    if (data === "noop") return;

    if (data.startsWith("sync:clave:serv:")) {
      if (!adminOk) return bot.sendMessage(chatId, "⛔ Solo ADMIN puede sincronizar claves.");
      const parts = data.split(":");
      const clientId = parts[3];
      const idx = Number(parts[4]);
      try {
        const beforeAudit = await actividadClienteServicioLocal(clientId, idx);
        const r = await sincronizarUnServicioDesdeInventarioLocal(clientId, idx);
        await registrarActividadTelegramLocal(userId, chatId, 'sincronizar_servicio_inventario', {
          clienteId: clientId,
          cliente: beforeAudit.cliente,
          telefono: beforeAudit.telefono,
          plataforma: humanPlataforma(r.plataformaNueva || beforeAudit.plataforma),
          cuenta: r.correo || beforeAudit.cuenta,
          campo: 'datos desde Bodega',
          cambio: `${r.claveActualizada ? 'clave actualizada' : 'clave sin cambio'} · ${r.pinConservado ? 'PIN conservado' : 'sin PIN'}`
        }, `Sincronizó ${humanPlataforma(r.plataformaNueva || beforeAudit.plataforma)} de ${beforeAudit.cliente || 'un cliente'} desde Bodega · cuenta ${r.correo || beforeAudit.cuenta || '-'} · ${r.claveActualizada ? 'clave actualizada' : 'clave sin cambio'} · ${r.pinConservado ? 'PIN conservado' : 'sin PIN'}.`, 'Clientes');
        let txt = `✅ *Servicio sincronizado*

`;
        if (r.plataformaAnterior !== r.plataformaNueva) {
          txt += `📌 Plataforma: *${escMD(humanPlatLabelSyncLocal(r.plataformaAnterior))}* → *${escMD(humanPlatLabelSyncLocal(r.plataformaNueva))}*
`;
        } else {
          txt += `📌 Plataforma: *${escMD(humanPlatLabelSyncLocal(r.plataformaNueva))}*
`;
        }
        txt += `📧 Correo/usuario: ${escMD(r.correo)}
`;
        txt += `🔑 Clave: ${r.claveActualizada ? "actualizada" : "sin cambio"}
`;
        txt += `🔐 PIN: ${r.pinConservado ? "conservado" : "sin PIN"}`;
        return upsertPanel(chatId, txt, [
          [{ text: "⬅️ Volver servicio", callback_data: `cli:serv:menu:${clientId}:${idx}` }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      } catch (e) {
        return upsertPanel(chatId, `⚠️ *No se pudo sincronizar este servicio*

${escMD(e.message || "Revise inventario.")}`, [
          [{ text: "⬅️ Volver servicio", callback_data: `cli:serv:menu:${clientId}:${idx}` }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }
    }

    if (data === "sync:claves:ask") {
      if (!adminOk) return bot.sendMessage(chatId, "⛔ Solo ADMIN puede sincronizar claves.");
      return upsertPanel(
        chatId,
        `🔄 *SINCRONIZAR CLAVES VIGENTES*

Esto revisará todos los clientes vigentes y colocará la clave desde inventario. Si el correo existe en inventario con otra plataforma, también corrige la plataforma del servicio.

No toca Canva, Gemini, ChatGPT ni Duolingo porque son solo correo. Conserva el PIN existente.`,
        [
          [{ text: "✅ Ejecutar sincronización", callback_data: "sync:claves:run" }],
          [{ text: "❌ Cancelar", callback_data: "go:inicio" }],
        ]
      );
    }

    if (data === "sync:claves:run") {
      if (!adminOk) return bot.sendMessage(chatId, "⛔ Solo ADMIN puede sincronizar claves.");
      await upsertPanel(chatId, `🔄 *Sincronizando claves vigentes...*\n\nEspere un momento.`, [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]);
      return sincronizarClavesClientesVigentes(chatId);
    }

    if (data === "go:inicio") {
      resetChatStateFull(chatId);
      return sendBottomMainMenu(chatId, userId);
    }

    // 📲 Recordatorios de vencimiento al cliente final (piloto Relojes/Sublicuentas)
    if (data.startsWith("rec:start:") || data.startsWith("rec:next:")) {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      if (!VENDEDORES_PILOTO_RECORDATORIOS.has(normTxt(vend.nombre))) {
        return bot.sendMessage(chatId, "⚠️ Esta función todavía no está activa para su cuenta.");
      }

      const parts = data.split(":");
      const dmy = parts[2];
      const key = recordatoriosKey(chatId, dmy);
      let estado = recordatoriosState.get(key);

      // Si el estado se perdió (reinicio del bot, o lo retoma otro día),
      // se reconstruye de cero desde Firestore en vez de fallar en silencio.
      if (!estado) {
        const total = await prepararRecordatoriosPendientes(chatId, vend.nombre, dmy);
        if (!total) return bot.sendMessage(chatId, "✅ No quedan recordatorios pendientes para esa fecha.");
        estado = recordatoriosState.get(key);
      }

      if (data.startsWith("rec:next:")) {
        const flag = parts[3];
        if (flag === "e") estado.enviados++; else estado.omitidos++;
        estado.indice++;
      }

      if (estado.indice >= estado.items.length) {
        recordatoriosState.delete(key);
        return bot.sendMessage(chatId,
          `✅ *Listo — recordatorios de hoy*\n\n` +
          `📲 Enviados: *${estado.enviados}*\n` +
          `⏭️ Omitidos: *${estado.omitidos}*` +
          (estado.omitidos ? `\n\n_Los omitidos ya no se pueden retomar desde aquí — reaparecerán si siguen pendientes en el aviso de mañana._` : ""),
          { parse_mode: "Markdown" }
        );
      }

      const { txt, kb } = tarjetaRecordatorio(dmy, estado);
      try {
        return await bot.sendMessage(String(chatId), txt, { parse_mode: "Markdown", reply_markup: { inline_keyboard: kb } });
      } catch (e) {
        logErr("recordatorios:tarjeta", e);
        return bot.sendMessage(chatId, "⚠️ No se pudo mostrar el recordatorio. Intente de nuevo.");
      }
    }

    const vendedorOnlyAllowed = new Set([
      "ren:mis:hoy", "ren:mis:prox3", "txt:mis", "vend:clientes",
      "vend:clientes:txt", "vend:resumen", "vend:vencidos", "vend:precios",
      "vend:buscar", "go:inicio",
    ]);

    // ✅ Los callbacks de ficha de cliente para vendedores se permiten
    const vendedorDynamicOk = data.startsWith("vend:cli:");
    if (!adminOk && !vendedorOnlyAllowed.has(data) && !vendedorDynamicOk) {
      return upsertPanel(
        chatId,
        "⛔ Modo vendedor.\n\nUsa:\n• Mis renovaciones hoy\n• Renovaciones en 3 días\n• TXT renovaciones\n• Mis clientes\n• TXT Mis clientes\n• Mi resumen\n",
        [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]
      );
    }

    if (adminOk) {
      // Cambiar de módulo cancela cualquier flujo anterior. Antes un pending
      // abandonado podía seguir bloqueando búsquedas aunque el usuario ya
      // estuviera en otra pantalla y obligaba a escribir "menu".
      if (data.startsWith("menu:")) clearFlowStateKeepPanel(chatId);

      if (data === "menu:inventario") return menuInventario(chatId);
      if (data === "menu:dashboard")  return generarDashboard(chatId);
      if (data === "menu:inventario:video") return menuInventarioVideo(chatId);
      if (data === "menu:inventario:musica") return menuInventarioMusica(chatId);
      if (data === "menu:inventario:iptv") return menuInventarioIptv(chatId);
      if (data.startsWith("menu:inventario:tvdigital:")) return menuInventarioTvDigitalMarca(chatId, data.split(":")[3]);
      if (data === "menu:inventario:designai") return menuInventarioDisenoIA(chatId);
      if (data === "menu:clientes") return menuClientes(chatId);
      if (data === "menu:pagos") return menuPagos(chatId);
      if (data.startsWith("anom:")) return require("./index_34_anomalias_tg").callback(chatId, userId, data, q); // R141 · anomalías de /sincronizar_todo
      if (data.startsWith("fl:")) return finLibro.handleCallback(chatId, userId, data); // R104 · ciclo, planilla y pago real al renovar
      if (data === "menu:alertas") return menuAlertas(chatId);
      if (data === "menu:renovaciones") return menuRenovaciones(chatId, userId);
      if (data === "menu:revendedores")  return menuGestionRevendedores(chatId);

      // ✅ FIX ALERTAS: usar startsWith para tolerar el sufijo :0 de paginación
      // Formato: alert:vencidos:0 o alert:pg:vencidos:2 (navegación)
      if (data.startsWith("alert:pg:")) {
        // Paginación directa: alert:pg:tipo:page
        const parts = data.split(":");
        const tipo = parts[2] || "";
        const pg = Number(parts[3] || 0);
        return mostrarPanelAlertaSeguro(chatId, tipo, pg);
      }

      // ✅ RENOVACIÓN MASIVA
      if (data === "masivo:start") {
        global[masivoKey(chatId)] = null;
        return mostrarPanelMasivoVencidos(chatId, 0, "vencidos");
      }
      if (data === "masivo:start:hoy") {
        global[masivoKey(chatId)] = null;
        return mostrarPanelMasivoVencidos(chatId, 0, "hoy");
      }
      if (data.startsWith("masivo:pg:")) {
        return refrescarPanelMasivo(chatId, Number(data.split(":")[2] || 0));
      }
      if (data.startsWith("masivo:toggle:")) {
        const parts = data.split(":");
        const sesion = global[masivoKey(chatId)] || {};
        const selSet = new Set(Array.isArray(sesion.seleccionados) ? sesion.seleccionados : []);
        selSet.has(parts[2]) ? selSet.delete(parts[2]) : selSet.add(parts[2]);
        global[masivoKey(chatId)] = { ...sesion, seleccionados: [...selSet] };
        return refrescarPanelMasivo(chatId, Number(parts[3] || 0));
      }
      if (data.startsWith("masivo:selpage:")) {
        const pg = Number(data.split(":")[2] || 0);
        const sesion = global[masivoKey(chatId)] || {};
        const rows = sesion.rows || await getAlertaClientesLocal("vencidos");
        const slice = rows.slice(pg * MASIVO_PAGE_SIZE, (pg + 1) * MASIVO_PAGE_SIZE);
        const selSet = new Set(Array.isArray(sesion.seleccionados) ? sesion.seleccionados : []);
        const todosEnPag = slice.every(x => selSet.has(x.clientId));
        slice.forEach(x => todosEnPag ? selSet.delete(x.clientId) : selSet.add(x.clientId));
        global[masivoKey(chatId)] = { ...sesion, rows, seleccionados: [...selSet] };
        return refrescarPanelMasivo(chatId, pg);
      }
      if (data === "masivo:selall") {
        const sesion = global[masivoKey(chatId)] || {};
        const rows = sesion.rows || await getAlertaClientesLocal("vencidos");
        const selSet = new Set(Array.isArray(sesion.seleccionados) ? sesion.seleccionados : []);
        const todosSelec = rows.every(x => selSet.has(x.clientId));
        todosSelec ? selSet.clear() : rows.forEach(x => selSet.add(x.clientId));
        global[masivoKey(chatId)] = { ...sesion, rows, seleccionados: [...selSet] };
        return refrescarPanelMasivo(chatId, 0);
      }
      if (data.startsWith("masivo:ver:")) {
        const parts = data.split(":");
        const cliId = parts[2]; const pg = Number(parts[3] || 0);
        const cVer = await getCliente(cliId);
        if (!cVer) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
        // ✅ Ficha con botón Volver al masivo en la misma página
        return upsertPanel(chatId, renderFichaClienteMarkdown(cVer), [
          [{ text: "✏️ Editar cliente",         callback_data: `cli:edit:menu:${cVer.id}` }],
          [{ text: "🧩 Editar servicios",       callback_data: `cli:serv:list:${cVer.id}` }],
          [{ text: "🔄 Gestionar renovaciones", callback_data: `cli:ren:list:${cVer.id}` }],
          [{ text: "➕ Agregar servicio",       callback_data: `cli:serv:add:${cVer.id}` }],
          [{ text: "🗑️ Borrar cliente",        callback_data: `cli:del:ask:${cVer.id}` }],
          [{ text: "⬅️ Volver masivo", callback_data: `masivo:pg:${pg}` }, { text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }
      if (data === "masivo:back" || data.startsWith("masivo:back:")) {
        return refrescarPanelMasivo(chatId, Number((data.split(":")[2]) || 0));
      }
      if (data.startsWith("masivo:ren:") && !data.startsWith("masivo:ren:ok:")) {
        const parts = data.split(":");
        const dias = Number(parts[2] || 30); const pg = Number(parts[3] || 0);
        const sesion = global[masivoKey(chatId)] || {};
        const selArr = Array.isArray(sesion.seleccionados) ? sesion.seleccionados : [];
        if (!selArr.length) return bot.sendMessage(chatId, "⚠️ No hay clientes seleccionados.");
        const rows = sesion.rows || [];
        const nombres = selArr.slice(0, 5).map(id => {
          const r = rows.find(x => x.clientId === id);
          return r ? escMD(r.nombrePerfil || id) : id;
        });
        const extra = selArr.length > 5 ? ` y ${selArr.length - 5} más` : "";
        return upsertPanel(chatId,
          `⚡ *CONFIRMAR RENOVACIÓN MASIVA*\n\n📅 *+${dias} días* a *${selArr.length}* cliente(s):\n\n${nombres.map(n => `• ${n}`).join("\n")}${escMD(extra)}\n\n⚠️ Se renuevan todos los servicios de cada cliente.`,
          [[{ text: `✅ Confirmar +${dias}d`, callback_data: `masivo:ren:ok:${dias}:${pg}` }, { text: "❌ Cancelar", callback_data: `masivo:pg:${pg}` }]]
        );
      }
      if (data.startsWith("masivo:ren:ok:")) {
        const parts = data.split(":");
        const dias = Number(parts[3] || 30); const pg = Number(parts[4] || 0);
        const sesion = global[masivoKey(chatId)] || {};
        const selArr = Array.isArray(sesion.seleccionados) ? sesion.seleccionados : [];
        if (!selArr.length) return bot.sendMessage(chatId, "⚠️ No hay clientes seleccionados.");
        await bot.sendMessage(chatId, `⏳ Renovando ${selArr.length} cliente(s)...`);
        let ok = 0; let err = 0;
        for (const cliId of selArr) {
          try {
            await renovarTodosServiciosTx(String(cliId), { dias });
            ok++;
          } catch(e) { logErr(`masivo:ren:ok:${cliId}`, e); err++; }
        }
        global[masivoKey(chatId)] = null;
        await bot.sendMessage(chatId,
          `✅ *Renovación masiva completada*\n✅ Renovados: *${ok}*${err ? `\n❌ Con error: *${err}*` : ""}\n📅 +${dias} días`,
          { parse_mode: "Markdown" }
        );
        return mostrarPanelMasivoVencidos(chatId, 0);
      }

      if (data.startsWith("alert:vencidos") || data.startsWith("alertas:vencidos")) {
        const pg = Number((data.split(":")[2]) || 0);
        return mostrarPanelAlertaSeguro(chatId, "vencidos", isNaN(pg) ? 0 : pg);
      }
      if (data.startsWith("alert:hoy") || data.startsWith("alertas:hoy")) {
        const pg = Number((data.split(":")[2]) || 0);
        return mostrarPanelAlertaSeguro(chatId, "hoy", isNaN(pg) ? 0 : pg);
      }
      if (data.startsWith("alert:3dias") || data.startsWith("alertas:3dias")) {
        const pg = Number((data.split(":")[2]) || 0);
        return mostrarPanelAlertaSeguro(chatId, "3dias", isNaN(pg) ? 0 : pg);
      }
      if (data.startsWith("alert:inventario") || data.startsWith("alertas:inventario")) {
        const pg = Number((data.split(":")[2]) || 0);
        return mostrarPanelAlertaSeguro(chatId, "inventario", isNaN(pg) ? 0 : pg);
      }
      if (data.startsWith("alert:txt:hoy") || data.startsWith("alertas:txt:hoy")) {
        return mostrarPanelAlertaSeguro(chatId, "txt", 0);
      }

      if (data === "fin:menu:registro") return menuFinRegistro(chatId);
      if (data === "fin:menu:reportes") return menuFinReportes(chatId);
      if (data === "fin:menu:eliminar") return menuFinEliminarTipo(chatId);

      if (data === "fin:menu:eliminar:ingreso") {
        pending.set(String(chatId), { mode: "finEliminarFechaAsk", tipo: "ingreso" });
        return upsertPanel(chatId, "✏️ *EDITAR INGRESOS*\n\nEscriba la fecha del pago en formato *dd/mm/yyyy*.\n\nEjemplo: *23/03/2026*", [
          [{ text: "⬅️ Volver a editar", callback_data: "fin:menu:eliminar" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:eliminar:egreso") {
        pending.set(String(chatId), { mode: "finEliminarFechaAsk", tipo: "egreso" });
        return upsertPanel(chatId, "✏️ *EDITAR EGRESOS*\n\nEscriba la fecha del pago en formato *dd/mm/yyyy*.\n\nEjemplo: *23/03/2026*", [
          [{ text: "⬅️ Volver a editar", callback_data: "fin:menu:eliminar" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:ingreso") {
        pending.set(String(chatId), { mode: "finIngresoMonto" });
        return upsertPanel(chatId, "➕ *REGISTRAR INGRESO*\n\n💰 Escriba el monto del ingreso en lempiras (L):", [
          [{ text: "⬅️ Volver Finanzas", callback_data: "fin:menu:registro" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:egreso") {
        pending.set(String(chatId), { mode: "finEgresoMonto" });
        return upsertPanel(chatId, "➖ *REGISTRAR EGRESO*\n\n💸 Escriba el monto del gasto en lempiras (L):", [
          [{ text: "⬅️ Volver Finanzas", callback_data: "fin:menu:registro" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:resumen_fecha") {
        pending.set(String(chatId), { mode: "finResumenFechaAsk" });
        return upsertPanel(chatId, "📊 *VER RESUMEN POR FECHA*\n\nEscriba la fecha en formato *dd/mm/yyyy* o escriba *hoy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:resumen_rango") {
        pending.set(String(chatId), { mode: "finResumenRangoInicio" });
        return upsertPanel(chatId, "🗓️ *RESUMEN POR RANGO*\n\nEscriba la fecha inicial en formato *dd/mm/yyyy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:bancos_fecha") {
        pending.set(String(chatId), { mode: "finBancosFechaAsk" });
        return upsertPanel(chatId, "🏦 *BANCOS POR FECHA*\n\nEscriba la fecha en formato *dd/mm/yyyy* o escriba *hoy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:bancos_rango") {
        pending.set(String(chatId), { mode: "finBancosRangoInicio" });
        return upsertPanel(chatId, "🏦 *BANCOS POR RANGO*\n\nEscriba la fecha inicial en formato *dd/mm/yyyy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:detalle_banco") {
        pending.set(String(chatId), { mode: "finDetalleBancoNombreAsk" });
        return upsertPanel(chatId, "🏦 *DETALLE DE BANCO*\n\nEscriba el nombre del banco.\nEjemplo: *BAC*", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:top_plataformas") {
        pending.set(String(chatId), { mode: "finTopPlataformasRangoInicio" });
        return upsertPanel(chatId, "🏆 *TOP PLATAFORMAS*\n\nEscriba la fecha inicial en formato *dd/mm/yyyy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:top_combos") {
        pending.set(String(chatId), { mode: "finTopCombosRangoInicio" });
        return upsertPanel(chatId, "🎯 *TOP COMBOS*\n\nEscriba la fecha inicial en formato *dd/mm/yyyy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:cierre") {
        pending.set(String(chatId), { mode: "finCierreCajaAsk" });
        return upsertPanel(chatId, "🧾 *CIERRE DE CAJA*\n\nEscriba la fecha en formato *dd/mm/yyyy* o escriba *hoy*.", [
          [{ text: "⬅️ Volver Finanzas", callback_data: "fin:menu:registro" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:cierre:rango") {
        pending.set(String(chatId), { mode: "finCierreCajaRangoInicio" });
        return upsertPanel(chatId, "🧾 *CIERRE DE CAJA POR RANGO*\n\nEscriba la *fecha inicial* en formato *dd/mm/yyyy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data === "fin:menu:excel_rango") {
        pending.set(String(chatId), { mode: "finExcelRangoInicio" });
        return upsertPanel(chatId, "📤 *EXPORTAR EXCEL POR RANGO*\n\nEscriba la fecha inicial en formato *dd/mm/yyyy*.", [
          [{ text: "⬅️ Volver Reportes", callback_data: "fin:menu:reportes" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data.startsWith("fin:ing:banco:")) {
        const bancoSel = await finLibro.bancoDesdeBoton(decodeURIComponent(data.split(":").slice(3).join(":") || "")); // R104: banco registrado y enlazado
        const banco = bancoSel.nombre;
        const p = pending.get(String(chatId));
        if (!p || p.mode !== "finIngresoBancoPick") return bot.sendMessage(chatId, "⚠️ Flujo de ingreso no activo.");
        pending.set(String(chatId), { mode: "finIngresoPlataformaManual", monto: p.monto, banco, bancoId: bancoSel.id });
        return upsertPanel(chatId, `➕ *REGISTRAR INGRESO*\n\n🏦 Banco: *${escMD(banco)}*\n\n📦 Escriba manualmente la plataforma o plataformas.\nEjemplo:\nNetflix\nDisney\nHBO Max\nPrime Video`, [
          [{ text: "⬅️ Volver Finanzas", callback_data: "fin:menu:registro" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data.startsWith("fin:egr:motivo:")) {
        const motivo = decodeURIComponent(data.split(":").slice(3).join(":") || "");
        const p = pending.get(String(chatId));
        if (!p || p.mode !== "finEgresoMotivoPick") return bot.sendMessage(chatId, "⚠️ Flujo de egreso no activo.");
        pending.set(String(chatId), { mode: "finEgresoBancoPick", monto: p.monto, motivo });
        return bot.sendMessage(chatId, `➖ *REGISTRAR EGRESO*\n\n🧾 Motivo: *${escMD(motivo)}*\n\n🏦 Seleccione el banco desde donde salió el dinero:`, {
          parse_mode: "Markdown",
          reply_markup: await kbBancosFinanzasEgreso(),
        });
      }

      if (data.startsWith("fin:egr:banco:")) {
        const bancoSel = await finLibro.bancoDesdeBoton(decodeURIComponent(data.split(":").slice(3).join(":") || "")); // R104: banco registrado y enlazado
        const banco = bancoSel.nombre;
        const p = pending.get(String(chatId));
        if (!p || p.mode !== "finEgresoBancoPick") return bot.sendMessage(chatId, "⚠️ Flujo de egreso no activo.");
        pending.set(String(chatId), { mode: "finEgresoDetalle", monto: p.monto, motivo: p.motivo, banco, bancoId: bancoSel.id });
        return upsertPanel(chatId, `➖ *REGISTRAR EGRESO*\n\n🧾 Motivo: *${escMD(p.motivo)}*\n🏦 Banco: *${escMD(banco)}*\n\n📝 Escriba el detalle del egreso:`, [
          [{ text: "⬅️ Volver Finanzas", callback_data: "fin:menu:registro" }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data.startsWith("fin:del:grp:")) { // R129 · un pago con varios servicios
        const [, , , t1, dd, idx] = data.split(":");
        const fecha = /^\d{8}$/.test(dd || "") ? `${dd.slice(0, 2)}/${dd.slice(2, 4)}/${dd.slice(4)}` : "";
        if (!fecha) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        return panelGrupoR129(chatId, userId, t1 === "e" ? "egreso" : "ingreso", fecha, Number(idx || 0));
      }
      if (data.startsWith("fin:del:pg:")) { // R124 · páginas / solo repetidos
        const [, , , t1, dd, pg, modo] = data.split(":");
        const fecha = /^\d{8}$/.test(dd || "") ? `${dd.slice(0, 2)}/${dd.slice(2, 4)}/${dd.slice(4)}` : "";
        if (!fecha) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        return panelEliminarPorFechaR124(chatId, userId, t1 === "e" ? "egreso" : "ingreso", fecha, Number(pg || 0), modo === "r");
      }
      if (data.startsWith("fin:corr:ask:") || data.startsWith("fin:edit:banco:")) { // R128 · corregir monto/banco (bancos registrados, no texto libre)
        const id = data.startsWith("fin:corr:ask:") ? idLargoFinanzas(String(data.split(":")[3] || "").trim()) : String(data.split(":")[3] || "").trim();
        if (!id) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        const m = await require("./index_05_finanzas_menus").getMovimientoFinanzaById(id);
        if (!m) return bot.sendMessage(chatId, "⚠️ Movimiento no encontrado.");
        const ligado = movimientoLigadoFinanzas(m);
        if (ligado && !(await finLibro.esLibroUser(userId))) return bot.sendMessage(chatId, "⛔ Corregir es exclusivo de Sublicuentas y Relojes.");
        const bloqueo = ligado ? finLibro.motivoBloqueoAnular(m) : "";
        if (bloqueo) return bot.sendMessage(chatId, `⚠️ ${bloqueo.replace("anular", "corregir")}`);
        const bancos = await finLibro.loadMethods();
        pending.set(String(chatId), { mode: "finCorrBanco", movimientoId: id, ligado, opId: finLibro.newOpId(), bancos: bancos.map((b) => b.id), montoActual: Number(m.monto || 0), bancoActual: m.bancoId || "" });
        const kb = []; for (let i = 0; i < bancos.length; i += 2) kb.push(bancos.slice(i, i + 2).map((b, j) => ({ text: `${b.id === m.bancoId ? "✅ " : ""}${b.nombre}`, callback_data: `fin:corr:bk:${i + j}` })));
        kb.push([{ text: "❌ Cancelar", callback_data: "fin:corr:cancel" }]);
        return upsertPanel(chatId, `✏️ *CORREGIR MOVIMIENTO*\n\n${escMD(String(m.clienteNombre || m.detalle || m.motivo || m.plataforma || "Movimiento"))} · ${escMD(moneyLps(m.monto || 0))} · ${escMD(String(m.banco || "Sin banco"))}\n\n1) ¿A qué banco entró *de verdad*?`, kb);
      }
      if (data === "fin:corr:cancel") { pending.delete(String(chatId)); return bot.sendMessage(chatId, "Corrección cancelada. No se cambió nada."); }
      if (data.startsWith("fin:corr:bk:")) {
        const p = pending.get(String(chatId)) || {};
        if (p.mode !== "finCorrBanco") return bot.sendMessage(chatId, "⚠️ La corrección venció. Ábrala otra vez.");
        p.bancoId = (p.bancos || [])[Number(data.split(":")[3])] || ""; if (!p.bancoId) return bot.sendMessage(chatId, "⚠️ Banco no válido.");
        if (p.soloBanco) { // R133 · Cambiar banco: mismo monto
          if (p.bancoId === p.bancoActual) return bot.sendMessage(chatId, "ℹ️ Ya está en ese banco. Elija otro o cancele.");
          p.monto = p.montoActual; return pasoMotivoCorreccionR128(chatId, userId, p);
        }
        p.mode = "finCorrMonto"; pending.set(String(chatId), p);
        return upsertPanel(chatId, `2) Escriba el *monto correcto* o toque “Mismo monto” (${escMD(moneyLps(p.montoActual))}).`, [[{ text: `Mismo monto (${moneyLps(p.montoActual)})`, callback_data: "fin:corr:same" }], [{ text: "❌ Cancelar", callback_data: "fin:corr:cancel" }]]);
      }
      if (data === "fin:corr:same") {
        const p = pending.get(String(chatId)) || {};
        if (p.mode !== "finCorrMonto") return bot.sendMessage(chatId, "⚠️ La corrección venció. Ábrala otra vez.");
        p.monto = p.montoActual; return pasoMotivoCorreccionR128(chatId, userId, p);
      }
      if (data.startsWith("fin:anul:ask:")) { // R122 · anular desde Telegram
        const id = idLargoFinanzas(String(data.split(":")[3] || "").trim());
        if (!id) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        if (!(await finLibro.esLibroUser(userId))) return bot.sendMessage(chatId, "⛔ Anular es exclusivo de Sublicuentas y Relojes.");
        pending.set(String(chatId), { mode: "finAnularMotivo", movimientoId: id, opId: finLibro.newOpId() });
        return bot.sendMessage(chatId, "✍️ Escriba el *motivo* de la anulación (ej. voucher repetido, pago registrado dos veces):", { parse_mode: "Markdown" });
      }
      if (data.startsWith("fin:del:pick:")) { // R133 · abre EDITAR MOVIMIENTO (monto · banco · fecha · anular)
        const id = idLargoFinanzas(String(data.split(":")[3] || "").trim());
        if (!id) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        const m = await require("./index_05_finanzas_menus").getMovimientoFinanzaById(id);
        if (!m) return bot.sendMessage(chatId, "⚠️ Movimiento no encontrado.");
        return panelEditarMovimientoR133(chatId, userId, m);
      }
      if (data.startsWith("fin:del:conf:")) { // R133 · eliminar (solo manual sin acceso al libro) pide confirmación
        const id = idLargoFinanzas(String(data.split(":")[3] || "").trim());
        const m = id ? await require("./index_05_finanzas_menus").getMovimientoFinanzaById(id) : null;
        if (!m) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        return upsertPanel(chatId, textoConfirmarEliminacionMovimiento(m), [[{ text: "✅ Sí, eliminar este", callback_data: `fin:del:ok:${idCortoFinanzas(id)}` }], ...volverListaR133(m)]);
      }
      if (data.startsWith("fin:corr:m:") || data.startsWith("fin:corr:b:")) return iniciarCorreccionR133(chatId, userId, idLargoFinanzas(String(data.split(":")[3] || "").trim()), data.split(":")[2]); // R133
      if (data.startsWith("fin:fecha:ask:")) return panelFechaR133(chatId, userId, idLargoFinanzas(String(data.split(":")[3] || "").trim())); // R133
      if (data.startsWith("fin:fecha:set:")) return aplicarFechaR133(chatId, userId, data.slice("fin:fecha:set:".length)); // R133

      if (data.startsWith("fin:del:ok:")) {
        const id = idLargoFinanzas(String(data.split(":")[3] || "").trim());
        if (!id) return bot.sendMessage(chatId, "⚠️ La lista venció. Busque la fecha otra vez.");
        try {
          const eliminado = await eliminarMovimientoFinanzas(id, userId, await safeIsSuperAdminLocal(userId));
          const tipoEliminado = String(eliminado.tipo || "").toLowerCase() === "egreso" ? "egreso" : "ingreso";
          await registrarActividadTelegramLocal(userId,chatId,'eliminar_movimiento',{id,tipo:tipoEliminado,motivo:eliminado.motivo||eliminado.detalle||'',cambio:`${moneyLps(eliminado.monto||0)} · ${eliminado.fecha||''}`},`Eliminó un ${tipoEliminado} de ${moneyLps(eliminado.monto||0)}${eliminado.motivo?` · ${eliminado.motivo}`:''} · fecha ${eliminado.fecha||'-'}.`,'Finanzas');
          return upsertPanel(chatId,
            `✅ *Movimiento eliminado correctamente*\n\n🗂️ Tipo: ${escMD(eliminado.tipo || "-")}\n💰 Monto: ${moneyLps(eliminado.monto || 0)}\n📅 Fecha: ${escMD(eliminado.fecha || "-")}`,
            [
              [{ text: tipoEliminado === "egreso" ? "➖ Buscar egreso por fecha" : "➕ Buscar ingreso por fecha", callback_data: tipoEliminado === "egreso" ? "fin:menu:eliminar:egreso" : "fin:menu:eliminar:ingreso" }],
              [{ text: "⬅️ Volver a editar", callback_data: "fin:menu:eliminar" }],
              [{ text: "⬅️ Volver a Finanzas", callback_data: "menu:pagos" }],
              [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
            ]
          );
        } catch (e) {
          return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo eliminar el movimiento."}`);
        }
      }

      if (data === "fin:otro:ingreso") { pending.set(String(chatId), { mode: "finIngresoMonto" }); return bot.sendMessage(chatId, "💰 Escriba el monto del nuevo ingreso:"); }
      if (data === "fin:otro:egreso") { pending.set(String(chatId), { mode: "finEgresoMonto" }); return bot.sendMessage(chatId, "💸 Escriba el monto del nuevo egreso:"); }
      if (data === "fin:otro:no") { pending.delete(String(chatId)); return menuPagos(chatId); }

      if (data.startsWith("fin:edit:monto:")) { pending.set(String(chatId), { mode: "finEditMonto", id: data.split(":")[3] }); return bot.sendMessage(chatId, "💰 Escriba el nuevo monto:"); }
      if (data.startsWith("fin:edit:banco:")) { pending.set(String(chatId), { mode: "finEditBanco", id: data.split(":")[3] }); return bot.sendMessage(chatId, "🏦 Escriba el nuevo banco:"); }
      if (data.startsWith("fin:edit:motivo:")) { pending.set(String(chatId), { mode: "finEditMotivo", id: data.split(":")[3] }); return bot.sendMessage(chatId, "🧾 Escriba el nuevo motivo:"); }
      if (data.startsWith("fin:edit:plataforma:")) { pending.set(String(chatId), { mode: "finEditPlataforma", id: data.split(":")[3] }); return bot.sendMessage(chatId, "📦 Escriba la nueva plataforma o plataformas:"); }
      if (data.startsWith("fin:edit:detalle:")) { pending.set(String(chatId), { mode: "finEditDetalle", id: data.split(":")[3] }); return bot.sendMessage(chatId, "📝 Escriba el nuevo detalle:"); }
      if (data.startsWith("fin:edit:fecha:")) { pending.set(String(chatId), { mode: "finEditFecha", id: data.split(":")[3] }); return bot.sendMessage(chatId, "📅 Escriba la nueva fecha en formato dd/mm/yyyy:"); }

      if (data === "menu:buscar") {
        return upsertPanel(chatId, "🔎 *BUSCAR*\n\nUse:\n• /buscar NOMBRE\n• /buscar TELEFONO\n\nTambién puede escribir directamente el nombre, teléfono o correo.", [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]);
      }

      if (data === "inv:general") return mostrarStockGeneral(chatId);

      if (data.startsWith("inv:new:plat:")) {
        const plat = normalizarPlataforma(data.split(":")[3]);
        const identLabel = getIdentLabelLocal(plat);
        pending.set(String(chatId), { mode: "invNewCorreo", plat });
        return upsertPanel(chatId,
          `➕ *NUEVA CUENTA*\n📌 *Plataforma:* ${String(plat).toUpperCase()}\n\nEscriba el *${identLabel.toLowerCase()}* de la cuenta:`,
          [[{ text: "❌ Cancelar", callback_data: `inv:${plat}:0` }]]
        );
      }

      if (data.startsWith("invf:")) {
        const [, plat, filtro, pageStr] = data.split(":");
        return enviarInventarioPlataformaEstado(chatId, plat, filtro, Number(pageStr || 0));
      }

      if (data.startsWith("inv:") && !data.startsWith("inv:open:") && !data.startsWith("inv:menu:")) {
        pending.delete(String(chatId));
        const [, plat, pageStr] = data.split(":");
        return enviarInventarioPlataforma(chatId, plat, Number(pageStr || 0));
      }

      if (data.startsWith("inv:open:")) {
        pending.delete(String(chatId));
        const [, , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        pending.set(String(chatId), { mode: "invSubmenuCtx", plat: normalizarPlataforma(plat), correo: normalizeIdentByPlatformLocal(plat, acceso) });
        return enviarSubmenuInventario(chatId, plat, acceso);
      }

      if (data.startsWith("inv:menu:sumar:")) {
        const [, , , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        pending.set(String(chatId), { mode: "invSumarQty", plat, correo: acceso });
        return upsertPanel(chatId, `➕ *Agregar perfil*\n📌 ${String(plat).toUpperCase()}\n${identIcon(plat)} ${escMD(getIdentLabelLocal(plat))}: ${escMD(acceso)}\n\nEscriba cantidad a *SUMAR* (ej: 1):`, [[{ text: "↩️ Cancelar", callback_data: `inv:menu:cancel:${plat}:${encodeURIComponent(acceso)}` }]]);
      }

      if (data.startsWith("inv:menu:restar:")) {
        const [, , , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        pending.set(String(chatId), { mode: "invRestarQty", plat, correo: acceso });
        return upsertPanel(chatId, `➖ *Quitar perfil*\n📌 ${String(plat).toUpperCase()}\n${identIcon(plat)} ${escMD(getIdentLabelLocal(plat))}: ${escMD(acceso)}\n\nEscriba cantidad a *RESTAR* (ej: 1):`, [[{ text: "↩️ Cancelar", callback_data: `inv:menu:cancel:${plat}:${encodeURIComponent(acceso)}` }]]);
      }

      if (data.startsWith("inv:menu:clave:")) {
        const [, , , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        pending.set(String(chatId), { mode: "invEditClave", plat, correo: acceso });
        return upsertPanel(chatId, `✏️ *Editar clave*\n📌 ${String(plat).toUpperCase()}\n${identIcon(plat)} ${escMD(getIdentLabelLocal(plat))}: ${escMD(acceso)}\n\nEscriba la nueva clave:`, [[{ text: "↩️ Cancelar", callback_data: `inv:menu:cancel:${plat}:${encodeURIComponent(acceso)}` }]]);
      }

      if (data.startsWith("inv:menu:cancel:")) {
        const [, , , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        pending.set(String(chatId), { mode: "invSubmenuCtx", plat: normalizarPlataforma(plat), correo: normalizeIdentByPlatformLocal(plat, acceso) });
        return enviarSubmenuInventario(chatId, plat, acceso);
      }

      if (data.startsWith("inv:menu:borrar:")) {
        const [, , , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        return upsertPanel(chatId, `🗑️ Confirmar *borrar cuenta*?\n📌 ${String(plat).toUpperCase()}\n${identIcon(plat)} ${escMD(getIdentLabelLocal(plat))}: ${escMD(acceso)}`, [
          [{ text: "✅ Confirmar", callback_data: `inv:menu:borrarok:${normalizarPlataforma(plat)}:${encodeURIComponent(normalizeIdentByPlatformLocal(plat, acceso))}` }],
          [{ text: "⬅️ Cancelar", callback_data: `inv:menu:cancel:${plat}:${encodeURIComponent(acceso)}` }],
        ]);
      }

      if (data.startsWith("inv:menu:borrarok:")) {
        const [, , , plat, accesoEnc] = data.split(":");
        const acceso = decodeURIComponent(accesoEnc || "");
        const encontrada = await cuentaInvLocal(plat, acceso);
        if (!encontrada) return bot.sendMessage(chatId, "⚠️ No existe esa cuenta en inventario.");
        const ref = encontrada.ref;
        const trash = await integrity.trashDocument({
          ref, kind: "inventario_cuenta",
          actor: { userId: String(userId || ""), name: q.from?.first_name || q.from?.username || "", source: "Telegram" },
          operationId: integrity.makeWindowOperationKey("tg-delete-inventory", [ref.id, String(userId || "")], 120000),
          metadata: { plataforma: humanPlataforma(plat), cuenta: acceso },
        });
        pending.delete(String(chatId));
        await registrarActividadTelegramLocal(userId,chatId,'eliminar_cuenta_inventario',{inventarioId:ref.id,plataforma:humanPlataforma(plat),cuenta:acceso,campo:'cuenta de Bodega',papeleraId:trash.trashId},`Movió la cuenta ${acceso} de ${humanPlataforma(plat)} a Papelera de Integridad · respaldo ${trash.trashId}.`,'Bodega');
      forceNextPanelAtBottom(chatId);
        return enviarInventarioPlataforma(chatId, plat, 0);
      }

      if (data.startsWith("mail_panel|")) {
        pending.delete(String(chatId));
        const [, plataforma, accesoEnc] = data.split("|");
        return mostrarPanelCorreo(chatId, plataforma, decodeURIComponent(accesoEnc || ""));
      }

      if (data.startsWith("mail_menu_clientes|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        return mostrarMenuClientesCorreo(chatId, plataforma, decodeURIComponent(accesoEnc || ""));
      }

      if (data.startsWith("mail_menu_codigos|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        return responderMenuCodigosNetflix(chatId, plataforma, decodeURIComponent(accesoEnc || ""));
      }

      if (data.startsWith("nf_code|")) {
        const parts = data.split("|");
        return responderCodigoNetflix(chatId, decodeURIComponent(parts[2] || ""), parts[1] || "");
      }

      if (data.startsWith("mail_ver_clientes|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const correoData = found.data || {};
        const clientes = Array.isArray(correoData.clientes) ? correoData.clientes : [];
        const vistas = await Promise.all(clientes.map((c) => resolverVistaClienteInventarioCRM(c, plataforma, acceso)));
        let reparado = false;
        const clientesCorregidos = clientes.map((c, i) => {
          const vista = vistas[i] || {};
          const siguiente = {
            ...(c || {}),
            nombre: String(vista.nombre || c?.nombre || "Sin nombre").trim(),
            ...(vista.clienteId ? { clienteId: vista.clienteId } : {}),
            ...(vista.compraId ? { compraId: vista.compraId } : {}),
            ...(vista.perfilId ? { perfilId: vista.perfilId } : {}),
          };
          if (vista.pagadoPor && normTxt(vista.pagadoPor) !== normTxt(siguiente.nombre)) siguiente.pagadoPor = String(vista.pagadoPor).trim();
          else delete siguiente.pagadoPor;
          if (JSON.stringify(siguiente) !== JSON.stringify(c || {})) reparado = true;
          return siguiente;
        });
        // R199e · filas repetidas del MISMO perfil (mismo perfilId, o misma compra+nombre+PIN de más según la ficha) → una.
        // Nunca se quita a otra persona ni a quien ya no esté en la ficha (eso queda para revisión del dueño).
        let quitadasRepetidas = [];
        let clientesFinales = clientesCorregidos;
        try {
          const colapso = perfilesInv.colapsarPerfilesRepetidos(clientesCorregidos, { perfilesPorCompra: await perfilesPorCompraCuentaLocal(clientesCorregidos, plataforma, acceso) });
          if (colapso.quitadas.length) { clientesFinales = colapso.filas; quitadasRepetidas = colapso.quitadas; reparado = true; }
        } catch (e) { logErr?.("colapsarPerfilesRepetidos", e); }
        const capacidad = getCapacidadCorreo(correoData, plataforma);
        if (reparado) {
          try {
            const dispR = invCanon.disponiblesCuenta({ ...correoData, clientes: clientesFinales }, capacidad, clientesFinales.length);
            await found.ref.set({ clientes: clientesFinales, ...(quitadasRepetidas.length ? { ocupados: clientesFinales.length, disponibles: dispR, disp: dispR, sobreasignada: clientesFinales.length > capacidad, estado: dispR === 0 ? "llena" : "activa" } : {}), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
            cacheInvalidatePrefix?.("clientes:");
          } catch (_) {}
        }
        let clientesCorregidosFinal = clientesFinales;
        // R283 · clientes de Diana (Publinexthn) en esta cuenta: si su puesto no está en el inventario, se vuelve a poner
        // (igual que lo pone Sublichat HQ al amarrar) para que salga en la lista y cuente como ocupado.
        let alzAgregados = [];
        try {
          const AB = require("./lib_alianza_buscar");
          const alzEn = await AB.enCuenta(db, acceso, plataforma);
          const faltan = alzEn.filter((a) => !clientesCorregidosFinal.some((c) => c && (c.clienteId === a.fid || (a.compraId && c.compraId === a.compraId))));
          if (faltan.length) {
            const iso = new Date().toISOString();
            const nuevos = faltan.map((a) => ({ nombre: `${a.codigo} ${a.nombre} · ${a.marca}`.trim().slice(0, 100), slot: a.perfil, pin: a.pin, clienteId: a.fid, compraId: a.compraId || `amarre-${a.clienteDocId}-${a.idx}`, alianza: "publinexthn", asignadoAt: iso, asignadoPor: "bot-reparacion", amarre: true, reparadoAt: iso }));
            clientesCorregidosFinal = clientesCorregidosFinal.concat(nuevos); alzAgregados = faltan;
            const capA = getCapacidadCorreo(correoData, plataforma), dispA = invCanon.disponiblesCuenta({ ...correoData, clientes: clientesCorregidosFinal }, capA, clientesCorregidosFinal.length);
            await found.ref.set({ clientes: clientesCorregidosFinal, ocupados: clientesCorregidosFinal.length, disponibles: dispA, disp: dispA, sobreasignada: clientesCorregidosFinal.length > capA, estado: dispA === 0 ? "llena" : "activa", updatedAt: iso }, { merge: true });
            cacheInvalidatePrefix?.("clientes:");
          }
        } catch (e) { logErr?.("R283 alianza en cuenta", e); }
        const ocupados = clientesCorregidosFinal.length;
        const esCompleta = invCanon.esCuentaCompleta({ ...correoData, clientes: clientesCorregidosFinal }); // R198j
        const disponibles = invCanon.disponiblesCuenta({ ...correoData, clientes: clientesCorregidosFinal }, capacidad, ocupados);
        const estado = esCompleta ? "CUENTA COMPLETA" : disponibles === 0 ? "LLENA" : "CON ESPACIO";
        let txt = "👥 *Clientes en esta cuenta*\n\n";
        txt += `${identIcon(plataforma)} *${escMD(getIdentLabelLocal(plataforma))}:* ${escMD(acceso)}\n📌 *${escMD(String(plataforma).toUpperCase())}*\n\n`;
        if (!clientesCorregidosFinal.length) txt += "_No hay clientes asignados._\n\n";
        else {
          clientesCorregidosFinal.forEach((c, i) => {
            // En el inventario de Telegram se muestra únicamente el perfil real.
            // "Pagado por" es una nota exclusiva de Control Maestro.
            txt += `${i + 1}. ${escMD(c.nombre || "Sin nombre")} — PIN ${escMD(c.pin || "----")}\n`;
          });
          txt += "\n";
        }
        txt += `👤 *Ocupados:* ${ocupados}/${capacidad}\n✅ *Disponibles:* ${disponibles}\n📊 *Estado:* ${escMD(estado)}`;
        if (alzAgregados.length) txt += `\n\n🚀 Se volvió a poner a ${escMD(alzAgregados.map((a) => `${a.codigo} ${a.nombre}`.trim()).join(", "))} (cliente de Diana): su puesto no estaba en el inventario.`; // R283
        if (ocupados > capacidad) txt += `\n\n⚠️ *Hay ${ocupados} personas para ${capacidad} perfiles.* Revise quién ya no debería estar en esta cuenta.`;
        if (quitadasRepetidas.length) txt += `\n\n🧹 Se quitaron ${quitadasRepetidas.length} registro(s) repetido(s) del mismo perfil: ${escMD(quitadasRepetidas.map((q) => q.nombre || "Sin nombre").join(", "))}. Ningún cliente salió de la cuenta.`;
        return upsertPanel(chatId, txt, [
          [{ text: "⬅️ Volver a la cuenta", callback_data: `mail_panel|${normalizarPlataforma(plataforma)}|${encodeURIComponent(acceso)}` }],
          [{ text: "🏠 Inicio", callback_data: "go:inicio" }],
        ]);
      }

      if (data.startsWith("mail_add_cliente|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const correoData = found.data || {};
        const clientes = Array.isArray(correoData.clientes) ? correoData.clientes : [];
        const capacidad = getCapacidadCorreo(correoData, plataforma);
        if (invCanon.esCuentaCompleta(correoData)) return bot.sendMessage(chatId, "❌ Esta cuenta está vendida como CUENTA COMPLETA a un cliente: no se le agregan perfiles."); // R198j
        const disponibles = Math.max(0, capacidad - clientes.length);
        if (disponibles <= 0) return bot.sendMessage(chatId, `❌ Esta cuenta ya está llena.\n\n👤 Ocupados: ${clientes.length}/${capacidad}\n✅ Disponibles: 0\n📊 Estado: LLENA`);
        pending.set(String(chatId), { mode: "mailAddClienteNombre", plataforma: normalizarPlataforma(plataforma), correo: normalizeIdentByPlatformLocal(plataforma, acceso) });
        return bot.sendMessage(chatId, "👤 *Agregar cliente*\n\nEscriba el nombre del cliente:", { parse_mode: "Markdown" });
      }

      if (data.startsWith("mail_del_cliente|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const platNorm = normalizarPlataforma(plataforma);
        const accesoNorm = normalizeIdentByPlatformLocal(platNorm, acceso);
        const found = await buscarCorreoInventarioPorPlatCorreo(platNorm, accesoNorm);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const clientes = Array.isArray(found.data?.clientes) ? found.data.clientes : [];
        if (!clientes.length) return bot.sendMessage(chatId, "⚠️ Esta cuenta no tiene clientes.");
        pending.set(String(chatId), { mode: "mailDelClientePickCtx", plataforma: platNorm, correo: accesoNorm });
        const kb = clientes.map((c, i) => [{ text: `${i + 1}. ${c.nombre || "Sin nombre"} — PIN ${c.pin || "----"}`, callback_data: `mail_del_cliente_ok|${i}` }]);
        kb.push([{ text: "⬅️ Volver", callback_data: `mail_panel|${platNorm}|${encodeURIComponent(accesoNorm)}` }]);
        return upsertPanel(chatId, `➖ *Quitar cliente*\n\n${identIcon(platNorm)} *${escMD(getIdentLabelLocal(platNorm))}:* ${escMD(accesoNorm)}\n\nSeleccione el cliente que desea quitar:`, kb);
      }

      if (data.startsWith("mail_del_cliente_ok|")) {
        const parts = data.split("|");
        let plataforma = "", acceso = "", index = -1;
        if (parts.length >= 4) {
          plataforma = normalizarPlataforma(parts[1] || "");
          acceso = normalizeIdentByPlatformLocal(plataforma, decodeURIComponent(parts[2] || ""));
          index = Number(parts[3]);
        } else {
          const ctx = pending.get(String(chatId));
          if (!ctx || ctx.mode !== "mailDelClientePickCtx") return bot.sendMessage(chatId, "⚠️ El selector expiró. Abra otra vez el menú de quitar cliente.");
          plataforma = normalizarPlataforma(ctx.plataforma || "");
          acceso = normalizeIdentByPlatformLocal(plataforma, ctx.correo || "");
          index = Number(parts[1]);
        }
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const ref = found.ref;
        const correoData = found.data || {};
        let clientes = Array.isArray(correoData.clientes) ? correoData.clientes.slice() : [];
        if (!clientes.length) return bot.sendMessage(chatId, "⚠️ Esta cuenta ya no tiene clientes.");
        if (isNaN(index) || index < 0 || index >= clientes.length) return bot.sendMessage(chatId, "❌ Cliente inválido.");
        const cliente = clientes[index];
        clientes.splice(index, 1);
        clientes = clientes.map((c, i) => ({ ...c, slot: i + 1 }));
        const capacidad = getCapacidadCorreo(correoData, plataforma);
        const ocupados = clientes.length;
        const disponibles = invCanon.disponiblesCuenta({ ...correoData, clientes }, capacidad, ocupados); // R198j
        await ref.set({ clientes, ocupados, disponibles, disp: disponibles, estado: disponibles === 0 ? "llena" : "activa", capacidad, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

        // La salida desde Telegram también limpia la fila histórica del Excel
        // privado de Control Maestro. Si el Excel no puede tocarse, Bodega no
        // se revierte: se informa el motivo para que nunca parezca que falló la
        // eliminación principal.
        let excelSync = null;
        try { excelSync = await cmAutoRemoveClient({ plataforma, acceso, cliente }); }
        catch (e) { excelSync = { ok:false, code:"error", message:e?.message || "No se pudo sincronizar el Excel." }; console.error("cmAutoRemoveClient", e); }
        const excelLine = excelSync?.ok
          ? `\n📗 *Control Maestro:* eliminado también del Excel.`
          : `\n⚠️ *Control Maestro:* ${escMD(excelSync?.message || "No se pudo sincronizar el Excel.")}`;

        await bot.sendMessage(chatId, `✅ *Cliente quitado correctamente*\n\n👤 *Nombre:* ${escMD(cliente.nombre || "Sin nombre")}\n🔐 *PIN:* ${escMD(cliente.pin || "----")}\n\n👤 *Ocupados:* ${ocupados}/${capacidad}\n✅ *Disponibles:* ${disponibles}\n📊 *Estado:* ${escMD(disponibles === 0 ? "LLENA" : "CON ESPACIO")}${excelLine}`, { parse_mode: "Markdown" });
        return mostrarPanelCorreo(chatId, plataforma, acceso);
      }

      // ==========================================================
      // MOVER CUENTA ENTRE PLATAFORMAS — CALLBACK 100% STATELESS
      // ==========================================================
      // Antes este flujo dependía de pending/Map en memoria. Si el proceso
      // reiniciaba o Telegram entregaba el siguiente callback a otra instancia,
      // aparecía "El cambio venció" aunque el clic fuera inmediato.
      // Ahora cada botón lleva un token corto derivado del docId y la cuenta se
      // vuelve a resolver directamente desde Firestore en CADA clic.
      if (data === "mail_move_platform" || data.startsWith("mail_move_platform|")) {
        let token = String(data.split("|")[1] || "").trim();
        let found = null;

        if (token) {
          try { found = await buscarCuentaInventarioPorMoveToken(token); } catch (e) {
            return bot.sendMessage(chatId, `⚠️ No pude abrir esa cuenta: ${e.message || "token inválido"}`);
          }
        } else {
          // Compatibilidad con botones viejos que quedaron en mensajes anteriores.
          const ctx = getMailPanelContext(chatId);
          if (ctx?.docId) {
            token = getInventoryMoveToken(ctx.docId);
            try { found = await buscarCuentaInventarioPorMoveToken(token); } catch (_) {}
          }
        }

        if (!found) {
          pending.delete(String(chatId));
          return bot.sendMessage(chatId, "⚠️ Esa pantalla era de una versión anterior. Busque la cuenta otra vez y abra su ficha; el bot ya quedó libre para seguir buscando.");
        }

        const cuenta = found.data || {};
        const oldPlat = normalizarPlataforma(cuenta.plataforma || "");
        const acceso = String(cuenta.correo || cuenta.usuario || cuenta.ident || "").trim();
        if (!oldPlat || !acceso) return bot.sendMessage(chatId, "⚠️ La cuenta no tiene plataforma o correo/usuario válido.");

        // Importante: el cambio de plataforma ya NO deja pending activo.
        pending.delete(String(chatId));

        const keys = Object.keys(PLATAFORMAS || {}).filter((k) => !["iptv1", "iptv3", "iptv4", "evoutouch4"].includes(k));
        const buttons = keys
          .filter((k) => normalizarPlataforma(k) !== oldPlat)
          .map((k) => ({
            text: `${iconPlataforma(k)} ${humanPlataforma(k)}`,
            callback_data: `mail_move_now|${token}|${normalizarPlataforma(k)}`,
          }));
        const kb = [];
        for (let i = 0; i < buttons.length; i += 2) kb.push(buttons.slice(i, i + 2));
        kb.push([{ text: "❌ Cancelar", callback_data: `mail_move_cancel|${token}` }]);

        return upsertPanel(
          chatId,
          `🔄 *CAMBIAR PLATAFORMA DE LA CUENTA*\n\n${identIcon(oldPlat)} *${escMD(getIdentLabelLocal(oldPlat))}:* ${escMD(acceso)}\n📌 *Actual:* ${escMD(humanPlataforma(oldPlat))}\n\nSeleccione la plataforma correcta. *Al tocarla, el cambio se aplica de inmediato.*`,
          kb
        );
      }

      // Tocar una plataforma mueve la cuenta de inmediato. También capturamos
      // los botones mail_move_to de mensajes viejos para que NO queden muertos.
      if (data.startsWith("mail_move_now|") || data.startsWith("mail_move_to|")) {
        const parts = data.split("|");
        const token = String(parts[1] || "").trim();
        const nuevaPlat = normalizarPlataforma(parts[2] || "");
        try {
          return await moverCuentaPorTokenYDestinoLocal(chatId, token, nuevaPlat);
        } catch (e) {
          pending.delete(String(chatId));
          forceNextPanelAtBottom(chatId);
          return bot.sendMessage(
            chatId,
            `⚠️ No se movió la cuenta: ${escMD(e?.message || "error desconocido")}\n\nPuede buscar otra cuenta inmediatamente o usar /movercuenta.`,
            { parse_mode: "Markdown" }
          );
        }
      }

      if (data.startsWith("mail_move_to|")) {
        const parts = data.split("|");
        const token = String(parts[1] || "").trim();
        const nuevaPlat = normalizarPlataforma(parts[2] || "");

        // Compatibilidad con botones del flujo anterior: mail_move_to|primevideo
        if (!parts[2]) {
          pending.delete(String(chatId));
          return bot.sendMessage(chatId, "⚠️ Ese botón pertenece a la versión anterior. Abra nuevamente la cuenta y vuelva a tocar Cambiar plataforma.");
        }
        if (!esPlataformaValida(nuevaPlat)) return bot.sendMessage(chatId, "⚠️ Plataforma destino inválida.");

        let found;
        try { found = await buscarCuentaInventarioPorMoveToken(token); } catch (e) {
          return bot.sendMessage(chatId, `⚠️ No pude resolver la cuenta: ${e.message || "error"}`);
        }
        if (!found) return bot.sendMessage(chatId, "⚠️ La cuenta ya no existe. Puede buscar otra cuenta inmediatamente.");

        const src = found.data || {};
        const oldPlat = normalizarPlataforma(src.plataforma || "");
        const acceso = String(src.correo || src.usuario || src.ident || "").trim();
        if (oldPlat === nuevaPlat) return bot.sendMessage(chatId, "ℹ️ La cuenta ya está en esa plataforma.");

        pending.delete(String(chatId));
        return upsertPanel(
          chatId,
          `⚠️ *CONFIRMAR CAMBIO DE PLATAFORMA*\n\n${identIcon(oldPlat)} ${escMD(acceso)}\n\n${escMD(humanPlataforma(oldPlat))} ➜ *${escMD(humanPlataforma(nuevaPlat))}*\n\nEsto mueve la cuenta de Bodega conservando correo/usuario, clave y perfiles actuales. Después ejecute /sincronizar_todo para reconciliar los perfiles con el CRM.`,
          [
            [{ text: "✅ Sí, mover cuenta", callback_data: `mail_move_confirm|${token}|${nuevaPlat}` }],
            [{ text: "❌ Cancelar", callback_data: `mail_move_cancel|${token}` }],
          ]
        );
      }

      if (data === "mail_move_cancel" || data.startsWith("mail_move_cancel|")) {
        const token = String(data.split("|")[1] || "").trim();
        pending.delete(String(chatId));
        if (token) {
          try {
            const found = await buscarCuentaInventarioPorMoveToken(token);
            if (found) {
              const d = found.data || {};
              const plat = normalizarPlataforma(d.plataforma || "");
              const acceso = String(d.correo || d.usuario || d.ident || "").trim();
              if (plat && acceso) return mostrarPanelCorreo(chatId, plat, acceso);
            }
          } catch (_) {}
        }
        return bot.sendMessage(chatId, "Cambio cancelado. Puede buscar otra cuenta inmediatamente.");
      }

      if (data === "mail_move_confirm" || data.startsWith("mail_move_confirm|")) {
        const parts = data.split("|");
        const token = String(parts[1] || "").trim();
        const nuevaPlat = normalizarPlataforma(parts[2] || "");

        if (!token || !nuevaPlat) {
          pending.delete(String(chatId));
          return bot.sendMessage(chatId, "⚠️ Ese botón pertenece a la versión anterior. Abra nuevamente la cuenta; el bot no quedó bloqueado.");
        }

        let found;
        try { found = await buscarCuentaInventarioPorMoveToken(token); } catch (e) {
          return bot.sendMessage(chatId, `⚠️ No pude resolver la cuenta: ${e.message || "error"}`);
        }
        if (!found) {
          pending.delete(String(chatId));
          return bot.sendMessage(chatId, "⚠️ La cuenta ya no existe. Puede hacer otra búsqueda sin regresar a Menú.");
        }

        try {
          const r = await moverCuentaInventarioPlataforma(found.id, nuevaPlat);
          pending.delete(String(chatId));
          forceNextPanelAtBottom(chatId);
          await bot.sendMessage(
            chatId,
            `✅ *Cuenta movida correctamente*\n\n${escMD(humanPlataforma(r.anterior))} ➜ *${escMD(humanPlataforma(r.nueva))}*\n${identIcon(r.nueva)} ${escMD(r.ident)}\n👥 Cupos actuales: ${r.ocupados}/${r.capacidad}\n\nAhora ejecute /sincronizar_todo para quitar asignaciones cruzadas y colocar los perfiles vigentes del CRM en la plataforma correcta.`,
            { parse_mode: "Markdown" }
          );
          return mostrarPanelCorreo(chatId, r.nueva, r.ident);
        } catch (e) {
          pending.delete(String(chatId));
          return bot.sendMessage(chatId, `⚠️ No se movió la cuenta: ${e.message || "error desconocido"}\n\nEl bot quedó libre; puede buscar otra cuenta inmediatamente.`);
        }
      }

      if (data.startsWith("mail_edit_pin|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const platNorm = normalizarPlataforma(plataforma);
        const accesoNorm = normalizeIdentByPlatformLocal(platNorm, acceso);
        const found = await buscarCorreoInventarioPorPlatCorreo(platNorm, accesoNorm);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const clientes = Array.isArray(found.data?.clientes) ? found.data.clientes : [];
        if (!clientes.length) return bot.sendMessage(chatId, "⚠️ Esta cuenta no tiene clientes.");
        pending.set(String(chatId), { mode: "mailEditPinPickCtx", plataforma: platNorm, correo: accesoNorm });
        const kb = clientes.map((c, i) => [{ text: `${i + 1}. ${c.nombre || "Sin nombre"} — PIN ${c.pin || "----"}`, callback_data: `mail_edit_pin_sel|${i}` }]);
        kb.push([{ text: "⬅️ Volver", callback_data: `mail_panel|${platNorm}|${encodeURIComponent(accesoNorm)}` }]);
        return upsertPanel(chatId, `🔐 *Editar PIN*\n\n${identIcon(platNorm)} *${escMD(getIdentLabelLocal(platNorm))}:* ${escMD(accesoNorm)}\n\nSeleccione el cliente:`, kb);
      }

      if (data.startsWith("mail_edit_pin_sel|")) {
        const parts = data.split("|");
        let plataforma = "", acceso = "", clienteIndex = -1;
        if (parts.length >= 4) {
          plataforma = normalizarPlataforma(parts[1] || "");
          acceso = normalizeIdentByPlatformLocal(plataforma, decodeURIComponent(parts[2] || ""));
          clienteIndex = Number(parts[3]);
        } else {
          const ctx = pending.get(String(chatId));
          if (!ctx || ctx.mode !== "mailEditPinPickCtx") return bot.sendMessage(chatId, "⚠️ El selector expiró. Abra otra vez el menú de editar PIN.");
          plataforma = normalizarPlataforma(ctx.plataforma || "");
          acceso = normalizeIdentByPlatformLocal(plataforma, ctx.correo || "");
          clienteIndex = Number(parts[1]);
        }
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const clientes = Array.isArray(found.data?.clientes) ? found.data.clientes : [];
        if (!clientes.length) return bot.sendMessage(chatId, "⚠️ Esta cuenta no tiene clientes.");
        if (isNaN(clienteIndex) || clienteIndex < 0 || clienteIndex >= clientes.length) return bot.sendMessage(chatId, "❌ Cliente inválido.");
        const cliente = clientes[clienteIndex];
        pending.set(String(chatId), { mode: "mailEditPin", plataforma: normalizarPlataforma(plataforma), correo: normalizeIdentByPlatformLocal(plataforma, acceso), clienteIndex });
        return bot.sendMessage(chatId, `🔐 *Editar PIN*\n\n👤 *Cliente:* ${escMD(cliente.nombre || "Sin nombre")}\n🔑 *PIN actual:* ${escMD(cliente.pin || "----")}\n\nEscriba el nuevo PIN de 4 dígitos:`, { parse_mode: "Markdown" });
      }

      if (data.startsWith("mail_edit_capacidad_cancel|")) {
        pending.delete(String(chatId));
        const found = await buscarCuentaInventarioPorMoveToken(data.split("|")[1]);
        if (!found) return bot.sendMessage(chatId, "La cuenta ya no existe. Abra Inventario.");
        return mostrarPanelCorreo(chatId, found.data.plataforma, found.data.correo || found.data.usuario || found.data.ident || "");
      }

      if (data.startsWith("mail_edit_capacidad|")) {
        const token = data.split("|")[1];
        const found = await buscarCuentaInventarioPorMoveToken(token);
        if (!found) return bot.sendMessage(chatId, "La cuenta ya no existe. Abra Inventario.");
        pending.set(String(chatId), {mode:"mailEditCapacidad", docId:found.id, userId:String(userId)});
        return upsertPanel(chatId, `✏️ *Cambiar cantidad de perfiles*\n\nCuenta: ${escMD(found.data.correo || found.data.usuario || found.data.ident || "")}\nCapacidad actual: ${getCapacidadCorreo(found.data, found.data.plataforma)}\n\nEscriba la nueva cantidad TOTAL. Para pasar de 6 a 7, escriba *7*.`,
          [[{text:"❌ Cancelar", callback_data:`mail_edit_capacidad_cancel|${token}`}]]);
      }

      if (data.startsWith("mail_edit_clave|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        if (!requiereClaveLocal(plataforma)) return bot.sendMessage(chatId, "ℹ️ Esta plataforma usa solo correo; no requiere clave.");
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const claveActual = found.data?.clave || "Sin clave";
        pending.set(String(chatId), { mode: "mailEditClaveCorreo", plataforma: normalizarPlataforma(plataforma), correo: normalizeIdentByPlatformLocal(plataforma, acceso) });
        return bot.sendMessage(chatId, `✏️ *Editar clave de la cuenta*\n\n${identIcon(plataforma)} *${escMD(getIdentLabelLocal(plataforma))}:* ${escMD(acceso)}\n🔑 *Clave actual:* ${escMD(claveActual)}\n\nEscriba la nueva clave:`, { parse_mode: "Markdown" });
      }

      if (data.startsWith("mail_edit_correo|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const identLabel = getIdentLabelLocal(plataforma);
        const editIcon = identIcon(plataforma);
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        pending.set(String(chatId), {
          mode: "mailEditCorreoCuenta",
          plataforma: normalizarPlataforma(plataforma),
          correo: normalizeIdentByPlatformLocal(plataforma, acceso),
        });
        return bot.sendMessage(
          chatId,
          `${editIcon} *Editar ${identLabel.toLowerCase()} de la cuenta*\n\n${editIcon} *${escMD(identLabel)}:* ${escMD(acceso)}\n\nEscriba el nuevo ${identLabel.toLowerCase()}:`,
          { parse_mode: "Markdown" }
        );
      }

      if (data.startsWith("mail_delete|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return bot.sendMessage(chatId, "❌ Esta cuenta ya no existe.");
        return upsertPanel(chatId, `⚠️ *Confirmar eliminación*\n\n📌 *Plataforma:* ${escMD(normalizarPlataforma(plataforma).toUpperCase())}\n${identIcon(plataforma)} *${escMD(getIdentLabelLocal(plataforma))}:* ${escMD(acceso)}\n\n¿Está seguro que desea borrarla?`, [
          [{ text: "✅ Sí borrar", callback_data: `mail_delete_confirm|${normalizarPlataforma(plataforma)}|${encodeURIComponent(acceso)}` }],
          [{ text: "❌ Cancelar", callback_data: `mail_panel|${normalizarPlataforma(plataforma)}|${encodeURIComponent(acceso)}` }],
        ]);
      }

      if (data.startsWith("mail_delete_confirm|")) {
        const [, plataforma, accesoEnc] = data.split("|");
        const acceso = decodeURIComponent(accesoEnc || "");
        const found = await buscarCorreoInventarioPorPlatCorreo(plataforma, acceso);
        if (!found) return mostrarListaCorreosPlataforma(chatId, plataforma);
        const clientes = Array.isArray(found.data?.clientes) ? found.data.clientes : [];
        if (clientes.length > 0) await bot.sendMessage(chatId, "⚠️ Esta cuenta tenía clientes asignados. Se eliminará igualmente del inventario.");
        const trash = await integrity.trashDocument({
          ref: found.ref, kind: "inventario_cuenta",
          actor: { userId: String(userId || ""), name: q.from?.first_name || q.from?.username || "", source: "Telegram" },
          operationId: integrity.makeWindowOperationKey("tg-delete-inventory-mail", [found.ref.id, String(userId || "")], 120000),
          metadata: { plataforma: humanPlataforma(plataforma), cuenta: acceso, clientesAsignados: clientes.length },
        });
        await registrarActividadTelegramLocal(userId,chatId,'eliminar_cuenta_inventario',{inventarioId:found.ref.id,plataforma:humanPlataforma(plataforma),cuenta:acceso,campo:'cuenta de Bodega',papeleraId:trash.trashId},`Movió la cuenta ${acceso} de ${humanPlataforma(plataforma)} a Papelera de Integridad · respaldo ${trash.trashId}.`,'Bodega');
        return enviarInventarioPlataforma(chatId, plataforma, 0);
      }

      if (data === "cli:excel:general") return enviarExcelClientesGeneralBot(chatId);
      if (data === "cli:txt:general") return reporteClientesTXTGeneral(chatId);
      if (data === "cli:txt:agenda") return enviarAgendaSimpleClientesTXT(chatId);
      if (data === "cli:txt:vigentes") return enviarClientesPorEstadoTXT(chatId, "vigente");
      if (data === "cli:txt:no_vigentes") return enviarClientesPorEstadoTXT(chatId, "no_vigente");
      if (data === "cli:crm:resumen") return enviarResumenCRMLocal(chatId);
      if (data === "cli:txt:vendedores_split") return reporteClientesSplitPorVendedorTXT(chatId);

      if (data.startsWith("cli:txt:hist:")) return enviarHistorialClienteTXTReal(chatId, data.split(":")[3]);

      if (data.startsWith("cli:txt:one:")) {
        const clientId = data.split(":")[3];
        const c = await getCliente(clientId);
        if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
        try {
          return enviarTxtComoArchivo(chatId, clienteResumenTXT(c), `cliente_${onlyDigits(c.telefono || "") || clientId}.txt`);
        } catch (_) {
          return bot.sendMessage(chatId, clienteResumenTXT(c));
        }
      }

      if (data.startsWith("cli:view:")) return enviarFichaCliente(chatId, data.split(":")[2]);
      if (data === "cli:wiz:start") { pending.delete(String(chatId)); return wizardStart(chatId); }

      if (data.startsWith("platcat:")) { // R118: categoría → plataformas
        const [, mode, code, cId, cIdx] = data.split(":");
        const prefix = ({ wiz: "wiz:plat", add: "cli:add:plat", set: "cli:serv:set:plat" })[mode];
        if (!prefix) return bot.sendMessage(chatId, "⚠️ Selector inválido.");
        const clientId = cId || null, compraSel = cIdx ?? null;
        const ctxBtn = (base) => `${base}${clientId ? `:${clientId}` : ""}${compraSel !== null && compraSel !== undefined && compraSel !== "" ? `:${compraSel}` : ""}`;
        const kb = code === "menu" ? kbPlataformasWiz(prefix, clientId, compraSel) : kbPlataformasWiz(prefix, clientId, compraSel, code);
        if (code !== "menu") kb.push([{ text: "⬅️ Categorías", callback_data: ctxBtn(`platcat:${mode}:menu`) }]);
        if (mode === "add" && clientId) kb.push([{ text: "❌ Cancelar", callback_data: `cli:view:${clientId}` }]);
        const titulo = { per: "👤 PERFILES", tv: "📺 TV DIGITAL", mus: "🎵 MÚSICA", sof: "💻 SOFTWARE", cc: "🔐 CUENTAS COMPLETAS\n_Correo + clave + precio (sin PIN ni perfiles)_" }[code] || "📌 *Seleccione una categoría*";
        return upsertPanel(chatId, code === "menu" ? "📌 *Seleccione una categoría*" : `*${titulo}*\nSeleccione plataforma:`, kb);
      }
      if (data.startsWith("ccsel:set:") || data.startsWith("ccv:")) { // R196q · Cambiar plataforma → cuenta completa de LA MISMA compra
        return require("./index_39_cuenta_completa").tryCallback(q, { auditar: (accion, detalle, texto) => registrarActividadTelegramLocal(userId, chatId, accion, detalle, texto) });
      }
      if (data.startsWith("ccsel:")) { // R118: cuenta completa → correo → clave → precio → pago
        const [, mode, plat, cId] = data.split(":");
        let clientId = cId || (mode === "wiz" ? (wizard.get(String(chatId)) || {}).clientId : null);
        if (!clientId && mode === "wiz") { // R142: cliente nuevo → se crea ahora con nombre, teléfono y vendedor del asistente
          const st = wizard.get(String(chatId));
          if (st && st.nombre) { try { clientId = await require("./index_03_clientes_crm").asegurarClienteWizard(st); } catch (e) { return bot.sendMessage(chatId, `⚠️ ${String(e?.message || e).slice(0, 160)}`); } }
        }
        if (!clientId) return bot.sendMessage(chatId, "⚠️ No encontré el cliente. Abra la ficha y vuelva a intentar.");
        if (mode === "wiz") wizard.delete(String(chatId));
        return finLibro.iniciarCuentaCompleta(chatId, userId, { clientId: String(clientId), plat, planHbo: require("./lib_hbo_planes").planDesdePlataforma(plat) }); // R196v
      }
      if (data.startsWith("platgrp:")) {
        const parts = data.split(":");
        const mode = parts[1];
        const view = parts[2];
        if (!["wiz", "add", "set"].includes(mode)) return bot.sendMessage(chatId, "⚠️ Selector de plataforma inválido.");

        const brand = view === "brand" ? String(parts[3] || "").toLowerCase() : "";
        let clientId = view === "brand" ? (parts[4] || null) : (parts[3] || null);
        let compraSel = view === "brand" ? (parts[5] ?? null) : (parts[4] ?? null);

        // En "cambiar plataforma" no enviamos clientId/compraSel dentro de
        // callback_data. Con IDs automáticos de Firestore algunos botones
        // superaban los 64 bytes permitidos por Telegram (por ejemplo,
        // Crunchyroll llegaba a 66) y Telegram rechazaba el teclado completo.
        // El contexto queda ligado al chat mientras se navega por TV Digital.
        if (mode === "set" && (!clientId || compraSel === null)) {
          const ctx = pending.get(String(chatId));
          if (!ctx || ctx.mode !== "cliServSelectPlat") {
            return bot.sendMessage(chatId, "⚠️ El cambio de plataforma venció. Abra nuevamente la ficha del servicio.");
          }
          clientId = ctx.clientId;
          compraSel = ctx.compraSel;
        }

        const prefix = ({ wiz: "wiz:plat", add: "cli:add:plat", set: "cli:serv:set:plat" })[mode];
        const callbackClientId = mode === "set" ? null : clientId;
        const callbackCompraSel = mode === "set" ? null : compraSel;
        const brandLabels = {
          stella: "🔥 STELLA TV",
          oleada: "🌊 OLEADA TV",
          lion: "🦁 LION TV",
          latin: "📡 LATIN TV",
          evoutouch: "📺 NANOTECH",
          icomplay: "▶️ ICOMPLAY",
        };
        const brandDuraciones = {
          stella: "1, 3 y 7 meses (6 + 1 gratis)",
          oleada: "1, 3, 7 y 14 meses (6 + 1 / 12 + 2)",
          lion: "1, 3, 5 y 12 meses (10 + 2 gratis)",
          latin: "1, 4, 8 y 12 meses (3 + 1 gratis = 4)",
          evoutouch: "1, 3, 6 y 12 meses",
          icomplay: "1, 3, 6 y 12 meses · 1, 2, 3, 5 o 7 pantallas",
        };
        const addContextActions = (keyboard = []) => {
          const kb = Array.isArray(keyboard) ? keyboard.slice() : [];
          if (mode === "add" && clientId) kb.push([{ text: "❌ Cancelar", callback_data: `cli:view:${clientId}` }]);
          if (mode === "set" && clientId && compraSel !== null) kb.push([{ text: "❌ Cancelar", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }]);
          return kb;
        };

        if (view === "all") {
          return upsertPanel(chatId, "📌 *SELECCIONE PLATAFORMA*", addContextActions(kbPlataformasWiz(prefix, callbackClientId, callbackCompraSel)));
        }
        if (view === "brand" && brandLabels[brand]) {
          return upsertPanel(
            chatId,
            `${brandLabels[brand]}\n\n🗓️ Planes: *${brandDuraciones[brand]}*\n\nSeleccione la cantidad de dispositivos:`,
            addContextActions(kbTvDigitalPlanesWiz(mode, brand, callbackClientId, callbackCompraSel))
          );
        }
        return upsertPanel(
          chatId,
          "📺 *TV DIGITAL*\n\nSeleccione el servicio:",
          addContextActions(kbTvDigitalMarcasWiz(mode, callbackClientId, callbackCompraSel))
        );
      }

      if (data.startsWith("wiz:plat:")) {
        const parts = data.split(":");
        const platRaw = parts[2] || "";
        const clientId = parts[3] || null;
        const plat = normalizarPlataforma(platRaw);
        if (!esPlataformaValida(plat)) return bot.sendMessage(chatId, `⚠️ Plataforma inválida en wizard: ${platRaw}`);
        let st = wizard.get(String(chatId));
        if (!st) st = { step: 4, clientId, nombre: "", telefono: "", vendedor: "", servicio: {}, servStep: 1 };
        st.clientId = clientId || st.clientId;
        st.servicio = st.servicio || {};
        st.servicio.plataforma = plat;
        { const ph = require("./lib_hbo_planes").planDesdePlataforma(platRaw); if (ph) st.servicio.planHbo = ph; else delete st.servicio.planHbo; } // R196v · HBO Standard / Platinum
        st.step = 4;
        if (requiereCorreoLocal(plat)) st.servStep = 2;
        else if (requiereClaveLocal(plat)) st.servStep = 3;
        else if (requierePinLocal(plat)) st.servStep = 4;
        else st.servStep = 5;
        wizard.set(String(chatId), st);
        if (st.servStep === 2) return bot.sendMessage(chatId, `(Servicio 2/6) ${getIdentLabelLocal(plat)} de la cuenta:`);
        if (st.servStep === 3) return bot.sendMessage(chatId, "(Servicio 3/6) Clave de la cuenta:");
        if (st.servStep === 4) return bot.sendMessage(chatId, "(Servicio 4/6) PIN del perfil:");
        return bot.sendMessage(chatId, "(Servicio 5/6) Precio (solo número, en lempiras):");
      }

      if (data.startsWith("wiz:addmore:")) {
        const clientId = data.split(":")[2];
        const current = wizard.get(String(chatId)) || {};
        wizard.set(String(chatId), { step: 4, clientId, nombre: current.nombre || "", telefono: current.telefono || "", vendedor: current.vendedor || "", servicio: {}, servStep: 1 });
        return bot.sendMessage(chatId, "📌 Agregar otro servicio\nSeleccione plataforma:", { reply_markup: { inline_keyboard: kbPlataformasWiz("wiz:plat", clientId) } });
      }

      if (data.startsWith("wiz:finish:")) {
        const clientId = data.split(":")[2];
        wizard.delete(String(chatId));
        return enviarFichaCliente(chatId, clientId);
      }

      if (data.startsWith("cli:edit:menu:")) return menuEditarCliente(chatId, data.split(":")[3]);

      if (data.startsWith("cli:edit:nombre:")) {
        const clientId = data.split(":")[3];
        pending.set(String(chatId), { mode: "cliEditNombre", clientId });
        return upsertPanel(chatId, "👤 *Editar nombre*\nEscriba el nuevo nombre:", [[{ text: "⬅️ Cancelar", callback_data: `cli:edit:menu:${clientId}` }]]);
      }

      if (data.startsWith("cli:edit:tel:")) {
        const clientId = data.split(":")[3];
        pending.set(String(chatId), { mode: "cliEditTel", clientId });
        return upsertPanel(chatId, "📱 *Editar teléfono*\nEscriba el nuevo teléfono:", [[{ text: "⬅️ Cancelar", callback_data: `cli:edit:menu:${clientId}` }]]);
      }

      if (data.startsWith("cli:edit:vend:")) {
        const clientId = data.split(":")[3];
        await bot.sendMessage(chatId, "ℹ️ El vendedor ahora se asigna por cuenta. Elija el servicio que desea transferir.");
        return menuListaServicios(chatId, clientId);
      }

      // ✅ BORRAR CLIENTE
      if (data.startsWith("cli:del:ask:")) {
        const clientId = data.split(":")[3];
        const c2 = await getCliente(clientId);
        const nombre = c2?.nombrePerfil || "este cliente";
        return upsertPanel(chatId,
          `🗑️ *BORRAR CLIENTE*\n\n👤 *${escMD(nombre)}*\n\n⚠️ El cliente se quitará de la operación activa, pero quedará respaldado en la Papelera de Integridad para recuperación. El historial se conserva.\n\n¿Confirma borrar a *${escMD(nombre)}*?`,
          [
            [{ text: "✅ Sí, mover a papelera", callback_data: `cli:del:ok:${clientId}` }],
            [{ text: "❌ Cancelar", callback_data: `cli:view:${clientId}` }],
          ]
        );
      }

      if (data.startsWith("cli:del:ok:")) {
        const clientId = data.split(":")[3];
        const c2 = await getCliente(clientId);
        const nombre = c2?.nombrePerfil || "Cliente";
        const resultado = await eliminarClienteConPapelera(clientId, {
          actor: { userId:String(userId||""), name:q.from?.first_name || q.from?.username || "", source:"Telegram" },
        });
        await registrarActividadTelegramLocal(userId,chatId,'eliminar_cliente',{clienteId:clientId,cliente:nombre,telefono:c2?.telefono||'',campo:'cliente completo',papeleraId:resultado.papeleraId},`Movió al cliente ${nombre} a la Papelera de Integridad desde Telegram · respaldo ${resultado.papeleraId}.`);
        forceNextPanelAtBottom(chatId);
        return bot.sendMessage(chatId, `✅ Cliente *${escMD(nombre)}* movido a papelera.
🔐 Respaldo: ${escMD(resultado.papeleraId)}`, { parse_mode: "Markdown" });
      }

      if (data.startsWith("cli:serv:list:")) return menuListaServicios(chatId, data.split(":")[3]);
      if (data.startsWith("cli:serv:menu:")) {
        const estado = pending.get(String(chatId));
        if (String(estado?.mode || "").startsWith("cliServ")) pending.delete(String(chatId));
        return menuServicio(chatId, data.split(":")[3], data.split(":")[4]);
      }

      if (data.startsWith("cli:prof:list:")) {
        const parts = data.split(":");
        return menuListaPerfilesServicio(chatId, parts[3], parts[4]);
      }
      if (data.startsWith("cli:prof:menu:")) {
        const parts = data.split(":");
        return menuPerfilServicio(chatId, parts[3], parts[4], parts[5]);
      }
      if (data.startsWith("cli:prof:add:")) {
        const parts = data.split(":");
        const clientId = parts[3], compraSel = parts[4];
        const c = await getCliente(clientId);
        const servicios = Array.isArray(c?.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const compraId = String(servicios[idx]?.compraId || "");
        wizard.delete(String(chatId));
        pending.set(String(chatId), { mode: "cliProfAddName", clientId, idx, compraId });
        return upsertPanel(chatId,
          "👥 *AÑADIR PERFIL A LA MISMA COMPRA*\n\nEscriba el nombre de la persona o perfil. El precio y la fecha no se pedirán otra vez porque pertenecen a toda la compra:",
          [[{ text: "⬅️ Cancelar", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }]]
        );
      }
      if (data.startsWith("cli:prof:edit:")) {
        const parts = data.split(":");
        const field = parts[3], clientId = parts[4], compraSel = parts[5], perfilSel = parts[6];
        const labels = { name: "👤 Escriba el nuevo nombre del perfil:", mail: "📧 Escriba el nuevo correo/usuario:", key: "🔑 Escriba la nueva clave:", pin: "🔐 Escriba el nuevo PIN individual:" };
        if (!labels[field]) return bot.sendMessage(chatId, "⚠️ Opción inválida.");
        const c = await getCliente(clientId);
        const servicios = Array.isArray(c?.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const perfiles = perfilesServicioLocal(servicios[idx] || {}, c?.nombrePerfil || "");
        const perfilIndex = resolverIndicePerfilSelectorLocal(perfiles, perfilSel);
        if (perfilIndex < 0) return bot.sendMessage(chatId, "⚠️ Ese perfil cambió o ya no existe. Abra nuevamente la compra.");
        const compraId = String(servicios[idx]?.compraId || "");
        const perfilId = String(perfiles[perfilIndex]?.perfilId || "");
        const platPerfil = normalizarPlataforma(servicios[idx]?.plataforma || "");
        if (field === "mail" && !requiereCorreoLocal(platPerfil)) return bot.sendMessage(chatId, "ℹ️ Apple TV se entrega solo con PIN; no usa correo.");
        if (field === "key" && !requiereClaveLocal(platPerfil)) return bot.sendMessage(chatId, "ℹ️ Apple TV se entrega solo con PIN; no usa clave.");
        if (field === "pin" && !requierePinLocal(platPerfil)) return bot.sendMessage(chatId, "ℹ️ Esta plataforma no usa PIN.");
        pending.set(String(chatId), { mode: "cliProfEdit", field, clientId, idx, perfilIndex, compraId, perfilId });
        return upsertPanel(chatId, labels[field], [[{ text: "⬅️ Cancelar", callback_data: `cli:prof:menu:${clientId}:${compraSel}:${perfilSel}` }]]);
      }
      if (data.startsWith("cli:prof:del:ask:")) {
        const parts = data.split(":");
        const clientId = parts[4], compraSel = parts[5], perfilSel = parts[6];
        const c = await getCliente(clientId);
        const servicios = Array.isArray(c?.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const perfiles = perfilesServicioLocal(servicios[idx] || {}, c?.nombrePerfil || "");
        const perfilIndex = resolverIndicePerfilSelectorLocal(perfiles, perfilSel);
        if (perfilIndex < 0) return bot.sendMessage(chatId, "⚠️ Ese perfil cambió o ya no existe. Abra nuevamente la compra.");
        pending.set(String(chatId), {
          mode: "cliProfDelete", clientId, idx, perfilIndex, compraSel, perfilSel,
          compraId: String(servicios[idx]?.compraId || ""),
          perfilId: String(perfiles[perfilIndex]?.perfilId || "")
        });
        return upsertPanel(chatId,
          "🗑️ *QUITAR PERFIL*\n\nSe quitará solo esta persona y se liberará su cupo. La compra, el precio, la renovación y los demás perfiles se conservarán. ¿Confirma?",
          [[{ text: "✅ Sí, quitar perfil", callback_data: `cli:prof:del:ok:${clientId}:${compraSel}:${perfilSel}` }],[{ text: "❌ Cancelar", callback_data: `cli:prof:menu:${clientId}:${compraSel}:${perfilSel}` }]]
        );
      }
      if (data.startsWith("cli:prof:del:ok:")) {
        const parts = data.split(":");
        const clientId = parts[4];
        const ctx = pending.get(String(chatId));
        const idx = Number(ctx?.idx);
        const perfilIndex = Number(ctx?.perfilIndex);
        try {
          const antes=await actividadClienteServicioLocal(clientId,idx,ctx?.compraId||"");
          const cAntes=await getCliente(clientId);const perfilesAntes=perfilesServicioLocal((cAntes?.servicios||[])[idx]||{},cAntes?.nombrePerfil||'');
          const perfilNombre=perfilesAntes[perfilIndex]?.nombre||perfilesAntes[perfilIndex]?.perfil||antes.perfil||'Perfil';
          await eliminarPerfilTx(clientId, idx, perfilIndex, ctx?.compraId || "", ctx?.perfilId || "");
          pending.delete(String(chatId));
          await registrarActividadTelegramLocal(userId,chatId,'eliminar_perfil',{...antes,perfil:perfilNombre,campo:'perfil'},`Quitó el perfil ${perfilNombre}${antes.cliente?` de ${antes.cliente}`:''}${antes.plataforma?` · ${antes.plataforma}`:''}${antes.cuenta?` · cuenta ${antes.cuenta}`:''}.`);
          await bot.sendMessage(chatId, "✅ Perfil retirado. La compra conserva un solo precio y una sola renovación.");
          return menuListaPerfilesServicio(chatId, clientId, ctx?.compraSel || idx);
        } catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo quitar el perfil."}`); }
      }

      if (data.startsWith("cli:serv:add:")) {
        const clientId = data.split(":")[3];
        return upsertPanel(chatId, "➕ *AGREGAR SERVICIO*\nSeleccione plataforma:", [
          ...kbPlataformasWiz("cli:add:plat", clientId),
          [{ text: "⬅️ Cancelar", callback_data: `cli:view:${clientId}` }],
        ]);
      }

      if (data.startsWith("cli:add:plat:")) {
        const parts = data.split(":");
        const plat = normalizarPlataforma(parts[3]);
        { const ph = require("./lib_hbo_planes").planDesdePlataforma(parts[3]); if (ph) PLAN_HBO_ADD.set(String(chatId), ph); else PLAN_HBO_ADD.delete(String(chatId)); } // R196v
        const clientId = parts[4];
        if (!esPlataformaValida(plat)) return bot.sendMessage(chatId, "⚠️ Plataforma inválida.");
        if (requiereCorreoLocal(plat)) {
          pending.set(String(chatId), { mode: "cliAddServMail", clientId, plat });
          return upsertPanel(chatId, `${identIcon(plat)} *${getIdentLabelLocal(plat)}* (${plat})\nEscriba el ${getIdentLabelLocal(plat).toLowerCase()}:`, [[{ text: "⬅️ Cancelar", callback_data: `cli:view:${clientId}` }]]);
        }
        if (requiereClaveLocal(plat)) {
          pending.set(String(chatId), { mode: "cliAddServClave", clientId, plat, mail: "" });
          return upsertPanel(chatId, `🔑 *${humanPlataforma(plat)}*\nEscriba la clave:`, [[{ text: "⬅️ Cancelar", callback_data: `cli:view:${clientId}` }]]);
        }
        if (requierePinLocal(plat)) {
          pending.set(String(chatId), { mode: "cliAddServPin", clientId, plat, mail: "", clave: "" });
          return upsertPanel(chatId, `🔐 *${humanPlataforma(plat)} · Solo PIN*\nEscriba el PIN:`, [[{ text: "⬅️ Cancelar", callback_data: `cli:view:${clientId}` }]]);
        }
        pending.set(String(chatId), { mode: "cliAddServPrecio", clientId, plat, mail: "", clave: "", pin: "" });
        return upsertPanel(chatId, `💰 *${humanPlataforma(plat)}*\nEscriba el precio:`, [[{ text: "⬅️ Cancelar", callback_data: `cli:view:${clientId}` }]]);
      }

      if (data.startsWith("cli:serv:edit:")) {
        const parts = data.split(":");
        const field = parts[3];
        const clientId = parts[4];
        const compraSel = parts[5];
        const c = await getCliente(clientId);
        if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
        const servicios = Array.isArray(c.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");

        if (field === "plat") {
          const actual = servicios[idx] || {};
          pending.set(String(chatId), {
            mode: "cliServSelectPlat",
            clientId,
            compraSel,
            idx,
            compraId: String(actual.compraId || ""),
          });
          return upsertPanel(chatId, "📌 *Cambiar plataforma*\nSeleccione:", [
            ...kbPlataformasWiz("cli:serv:set:plat"),
            [{ text: "⬅️ Cancelar", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }],
          ]);
        }

        const platActual = normalizarPlataforma(servicios[idx]?.plataforma || "");
        const compraId = String(servicios[idx]?.compraId || "");

        if (field === "mail" && !requiereCorreoLocal(platActual)) return bot.sendMessage(chatId, "ℹ️ Apple TV se entrega solo con PIN; no usa correo.");
        if (field === "clave" && !requiereClaveLocal(platActual)) return bot.sendMessage(chatId, "ℹ️ Apple TV se entrega solo con PIN; no usa clave.");
        if (field === "pin" && !requierePinLocal(platActual)) return bot.sendMessage(chatId, "ℹ️ Esta plataforma no usa PIN.");

        if (field === "mail") pending.set(String(chatId), { mode: "cliServEditMail", clientId, idx, plat: platActual, compraId });
        if (field === "clave") pending.set(String(chatId), { mode: "cliServEditClave", clientId, idx, plat: platActual, compraId });
        if (field === "pin") pending.set(String(chatId), { mode: "cliServEditPin", clientId, idx, plat: platActual, compraId });
        if (field === "precio") pending.set(String(chatId), { mode: "cliServEditPrecio", clientId, idx, compraId });
        if (field === "fecha") pending.set(String(chatId), { mode: "cliServEditFecha", clientId, idx, compraId });
        if (field === "vendedor") pending.set(String(chatId), { mode: "cliServEditVendedor", clientId, idx, compraId });

        const titulo =
          field === "mail" ? `${identIcon(platActual)} *Cambiar ${getIdentLabelLocal(platActual).toLowerCase()}*` :
          field === "clave" ? "🔑 *Cambiar clave*" :
          field === "pin" ? "🔐 *Cambiar PIN*" :
          field === "precio" ? "💰 *Cambiar precio*" :
          field === "vendedor" ? "🧾 *Cambiar vendedor responsable de esta cuenta*" :
          "📅 *Cambiar fecha*";

        const hint =
          field === "mail" ? `Escriba el nuevo ${getIdentLabelLocal(platActual).toLowerCase()}:` :
          field === "clave" ? "Escriba la nueva clave:" :
          field === "pin" ? "Escriba el nuevo PIN:" :
          field === "precio" ? "Escriba el precio (solo número):" :
          field === "vendedor" ? "Escriba el nombre del vendedor. Solo cambiará esta cuenta:" :
          "Escriba dd/mm/yyyy:";

        return upsertPanel(chatId, `${titulo}\n${hint}`, [[{ text: "⬅️ Cancelar", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }]]);
      }

      if (data.startsWith("cli:serv:set:plat:")) {
        const parts = data.split(":");
        const plat = normalizarPlataforma(parts[4]);
        if (!esPlataformaValida(plat)) return bot.sendMessage(chatId, "⚠️ Plataforma inválida.");

        // Compatibilidad doble:
        // - botones nuevos: solo llevan la plataforma y leen el contexto del chat;
        // - botones antiguos que aún estén visibles: conservan clientId/selector.
        const tieneContextoLegacy = Boolean(parts[5] && parts[6] !== undefined);
        const ctx = pending.get(String(chatId));
        const ctxValido = ctx && ctx.mode === "cliServSelectPlat";
        const clientId = tieneContextoLegacy ? parts[5] : (ctxValido ? ctx.clientId : "");
        const compraSel = tieneContextoLegacy ? parts[6] : (ctxValido ? ctx.compraSel : null);
        if (!clientId || compraSel === null || compraSel === undefined) {
          return bot.sendMessage(chatId, "⚠️ El cambio de plataforma venció. Abra nuevamente la ficha del servicio.");
        }

        try {
          const c = await getCliente(clientId);
          if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
          const servicios = Array.isArray(c.servicios) ? c.servicios : [];
          let idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
          if (idx < 0 && ctxValido && ctx.compraId) {
            idx = servicios.findIndex((s) => String(s?.compraId || "") === String(ctx.compraId));
          }
          if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");

          const actual = servicios[idx] || {};
          if (!requiereCorreoLocal(plat) && !requiereClaveLocal(plat) && requierePinLocal(plat)) {
            pending.set(String(chatId), {
              mode: "cliServSetPlatPin",
              clientId,
              idx,
              compraId: String(actual.compraId || ""),
              plat,
            });
            return upsertPanel(chatId, `🔐 *${humanPlataforma(plat)} · Solo PIN*\n\nEscriba el PIN para terminar el cambio de plataforma:`, [[{ text: "⬅️ Cancelar", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }]]);
          }
          const patch = { plataforma: plat };
          { const ph = require("./lib_hbo_planes").planDesdePlataforma(parts[4]); if (plat === "hbomax" && ph) patch.planHbo = ph; } // R196v · cambiar a HBO Standard / Platinum
          const identActual = getIdentServicioSyncLocal(actual);

          if (esSoloCorreoLocal(plat)) {
            patch.clave = "";
            patch.pin = "";
          } else if (identActual) {
            const inv = await buscarInventarioFlexiblePorServicioLocal(actual, plat);
            if (inv && normalizarPlataforma(inv.plataformaCoincidente || inv.plataforma || "") === plat) {
              const claveInv = extraerClaveInventarioLocal(inv.data || {});
              const pinInv = extraerPinInventarioLocal(inv.data || {});
              if (requiereClaveLocal(plat) && claveInv) patch.clave = claveInv;
              if (requierePinLocal(plat)) patch.pin = extraerPinServicioLocal(actual) || pinInv || "";
              if (!requierePinLocal(plat)) patch.pin = "";
            }
          }

          const antes=await actividadClienteServicioLocal(clientId,idx,actual.compraId||"");
          await patchServicio(clientId, idx, patch, actual.compraId || "");
          const despues=await actividadClienteServicioLocal(clientId,idx,actual.compraId||"");
          await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...despues,campo:'plataforma',cambio:`${antes.plataforma||'Servicio'} → ${despues.plataforma||humanPlataforma(plat)}`},`Cambió la plataforma de ${despues.cliente||antes.cliente||'un cliente'}: ${antes.plataforma||'anterior'} → ${despues.plataforma||humanPlataforma(plat)}${despues.cuenta?` · cuenta ${despues.cuenta}`:''}.`);
          if (ctxValido) pending.delete(String(chatId));
          return menuServicio(chatId, clientId, compraSel);
        } catch (e) {
          const msg = String(e.message || "No se pudo cambiar la plataforma.");
          if (msg.includes("Clave inválida")) {
            return upsertPanel(chatId,
              `⚠️ *No se pudo cambiar la plataforma*

La plataforma seleccionada ocupa clave y este servicio no tiene clave todavía.

Revise que el correo exista en inventario con esa plataforma o coloque la clave manualmente.`,
              [
                [{ text: "🔑 Cambiar clave", callback_data: `cli:serv:edit:clave:${clientId}:${compraSel}` }],
                [{ text: "📧 Cambiar correo", callback_data: `cli:serv:edit:mail:${clientId}:${compraSel}` }],
                [{ text: "⬅️ Volver servicio", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }],
              ]
            );
          }
          return bot.sendMessage(chatId, `⚠️ ${msg}`);
        }
      }

      if (data.startsWith("cli:serv:del:ask:")) {
        const parts = data.split(":");
        const clientId = parts[4];
        const compraSel = parts[5];
        const c = await getCliente(clientId);
        const servicios = Array.isArray(c?.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        pending.set(String(chatId), { mode: "cliServDelete", clientId, idx, compraSel, compraId: String(servicios[idx]?.compraId || "") });
        return upsertPanel(chatId, "🗑️ *Eliminar compra completa*\n\nSe quitarán todos los perfiles incluidos, se liberarán sus cupos y se eliminará el precio/renovación de este servicio. ¿Confirma?", [
          [{ text: "✅ Confirmar", callback_data: `cli:serv:del:ok:${clientId}:${compraSel}` }],
          [{ text: "⬅️ Cancelar", callback_data: `cli:serv:menu:${clientId}:${compraSel}` }],
        ]);
      }

      if (data.startsWith("cli:serv:del:ok:")) {
        const parts = data.split(":");
        const clientId = parts[4];
        const ctx = pending.get(String(chatId));
        const idx = Number(ctx?.idx);
        const auditAntes=await actividadClienteServicioLocal(clientId,idx,ctx?.compraId||"");
        try { await eliminarServicioTx(clientId, idx, ctx?.compraId || "", { actor:{userId:String(userId||""),name:q.from?.first_name||q.from?.username||"",source:"Telegram"} }); pending.delete(String(chatId)); }
        catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo eliminar la compra."}`); }
        await registrarActividadTelegramLocal(userId,chatId,'eliminar_servicio',{...auditAntes,campo:'servicio completo'},`Eliminó ${auditAntes.plataforma||'un servicio'}${auditAntes.cliente?` de ${auditAntes.cliente}`:''}${auditAntes.cuenta?` · cuenta ${auditAntes.cuenta}`:''}.`);
        const actualizado = await getCliente(clientId);
        const restantes = Array.isArray(actualizado?.servicios) ? actualizado.servicios : [];
        if (restantes.length) return menuListaServicios(chatId, clientId);
        return enviarFichaCliente(chatId, clientId);
      }

      // ✅ LISTA DE SERVICIOS A RENOVAR (ficha del cliente)
      if (data.startsWith("cli:ren:list:")) {
        const clientId = data.split(":")[3];
        return menuListaRenovacion(chatId, clientId);
      }

      // ✅ PANEL DE ACCIÓN — 4 opciones por servicio (desde ficha del cliente)
      if (data.startsWith("cli:ren:one:")) {
        const raw = data.slice("cli:ren:one:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        return menuRenovacionServicio(chatId, clientId, compraSel);
      }

      // ✅ ACCIÓN DESDE PANEL DEL DÍA
      if (data.startsWith("ren:accion:")) {
        const raw = data.slice("ren:accion:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        return menuRenovacionServicio(chatId, clientId, compraSel);
      }

      // ✅ Oct-2026 · RENOVAR POR DURACIÓN (+31 días, 1, 2, 3, 6, 12 meses) — igual que Web y APK.
      // R163 · Siempre desde la fecha de vencimiento · 1 mes = 30 días (sumarDuracionRenovacionLocal).
      if (data.startsWith("cli:ren:dur:")) {
        const raw = data.slice("cli:ren:dur:".length);
        const code = raw.slice(0, raw.indexOf(":"));
        const rest = raw.slice(raw.indexOf(":") + 1);
        const lastColon = rest.lastIndexOf(":");
        const clientId = rest.slice(0, lastColon);
        const compraSel = rest.slice(lastColon + 1);
        const dur = duracionDesdeCodigoLocal(code);
        if (!dur) return bot.sendMessage(chatId, "⚠️ Opción no válida. Abra de nuevo la renovación.");
        const actual = await getCliente(clientId);
        const servicios = Array.isArray(actual?.servicios) ? actual.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const compraId = String(servicios[idx]?.compraId || "");
        const opciones = dur.meses ? { meses: dur.meses } : { dias: dur.dias };
        if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "uno", clientId, idx, compraId, ...opciones, etiqueta: `${servicios[idx]?.plataforma || "servicio"} ${dur.etiqueta}` });
        const renovado = await renovarServicioTx(clientId, idx, { ...opciones, compraId });
        const aud=await actividadClienteServicioLocal(clientId,idx,compraId);
        await registrarActividadTelegramLocal(userId,chatId,'renovar_servicio',{...aud,campo:'renovación',cambio:`nueva fecha ${renovado.fechaNueva}`},`Renovó ${aud.plataforma||'servicio'}${aud.cliente?` de ${aud.cliente}`:''} ${dur.etiqueta} · nueva fecha ${renovado.fechaNueva}.`);
        await bot.sendMessage(chatId, `✅ Renovado ${dur.etiqueta}\nNueva fecha: *${escMD(renovado.fechaNueva)}*`, { parse_mode: "Markdown" });
        return enviarFichaCliente(chatId, clientId);
      }

      // ✅ RENOVAR +30 DÍAS (botones viejos que sigan en el chat)
      if (data.startsWith("cli:ren:auto:")) {
        const raw = data.slice("cli:ren:auto:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        const actual = await getCliente(clientId);
        const servicios = Array.isArray(actual?.servicios) ? actual.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const compraId = String(servicios[idx]?.compraId || "");
        if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "uno", clientId, idx, compraId, dias: 30, etiqueta: `${servicios[idx]?.plataforma || "servicio"} +30 días` }); // R104
        const renovado = await renovarServicioTx(clientId, idx, { dias: 30, compraId });
        const aud=await actividadClienteServicioLocal(clientId,idx,compraId);
        await registrarActividadTelegramLocal(userId,chatId,'renovar_servicio',{...aud,campo:'renovación',cambio:`nueva fecha ${renovado.fechaNueva}`},`Renovó ${aud.plataforma||'servicio'}${aud.cliente?` de ${aud.cliente}`:''} +30 días · nueva fecha ${renovado.fechaNueva}.`);
        await bot.sendMessage(chatId, `✅ Renovado +30 días\nNueva fecha: *${escMD(renovado.fechaNueva)}*`, { parse_mode: "Markdown" });
        return enviarFichaCliente(chatId, clientId);
      }

      // ✅ RENOVAR +31 DÍAS
      if (data.startsWith("cli:ren:auto31:")) {
        const raw = data.slice("cli:ren:auto31:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        const actual = await getCliente(clientId);
        const servicios = Array.isArray(actual?.servicios) ? actual.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const compraId = String(servicios[idx]?.compraId || "");
        if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "uno", clientId, idx, compraId, dias: 31, etiqueta: `${servicios[idx]?.plataforma || "servicio"} +31 días` }); // R104
        const renovado = await renovarServicioTx(clientId, idx, { dias: 31, compraId });
        const aud=await actividadClienteServicioLocal(clientId,idx,compraId);
        await registrarActividadTelegramLocal(userId,chatId,'renovar_servicio',{...aud,campo:'renovación',cambio:`nueva fecha ${renovado.fechaNueva}`},`Renovó ${aud.plataforma||'servicio'}${aud.cliente?` de ${aud.cliente}`:''} +31 días · nueva fecha ${renovado.fechaNueva}.`);
        await bot.sendMessage(chatId, `✅ Renovado +31 días\nNueva fecha: *${escMD(renovado.fechaNueva)}*`, { parse_mode: "Markdown" });
        return enviarFichaCliente(chatId, clientId);
      }

      // ✅ RENOVAR CON FECHA MANUAL
      if (data.startsWith("cli:ren:manual:")) {
        const raw = data.slice("cli:ren:manual:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        const c = await getCliente(clientId);
        const servicios = Array.isArray(c?.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const compraId = String(servicios[idx]?.compraId || "");
        pending.set(String(chatId), { mode: "cliRenovarFechaManual", clientId, idx, compraId });
        return upsertPanel(chatId,
          "📅 *Renovar — fecha personalizada*\n\n" +
          "Escriba la fecha o los días a sumar:\n\n" +
          "• `dd/mm/yyyy` — fecha exacta\n" +
          "• `+40` — suma 40 días desde la fecha de vencimiento\n" +
          "• `+3m` — suma 3 meses (90 días) desde la fecha de vencimiento\n" +
          "• `+90` — suma 90 días",
          [[{ text: "⬅️ Cancelar", callback_data: `cli:ren:one:${clientId}:${compraSel}` }]]
        );
      }

      // ✅ CAMBIÓ DE SERVICIO — elimina el actual y abre wizard para agregar uno nuevo
      if (data.startsWith("cli:ren:cambio:")) {
        const raw = data.slice("cli:ren:cambio:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        try {
          const actual = await getCliente(clientId);
          const servicios = Array.isArray(actual?.servicios) ? actual.servicios : [];
          const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
          if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
          const compraId = String(servicios[idx]?.compraId || "");
          const auditAntes=await actividadClienteServicioLocal(clientId,idx,compraId);
          const result = await eliminarServicioTx(clientId, idx, compraId, { actor:{userId:String(userId||""),name:q.from?.first_name||q.from?.username||"",source:"Telegram"} });
          await registrarActividadTelegramLocal(userId,chatId,'cambiar_servicio',{...auditAntes,campo:'servicio',cambio:'servicio anterior eliminado para reemplazo'},`Inició cambio de servicio de ${auditAntes.cliente||result.nombreCliente||'cliente'}: eliminó ${auditAntes.plataforma||humanPlatAlertLocal(result.eliminado?.plataforma||'servicio')}${auditAntes.cuenta?` · cuenta ${auditAntes.cuenta}`:''}.`);
          await bot.sendMessage(chatId,
            `🔄 *Servicio eliminado*\n\n` +
            `📦 ${escMD(humanPlatAlertLocal(result.eliminado?.plataforma || "-"))} — ${escMD(result.eliminado?.correo || "-")}\n` +
            `_El slot en inventario fue liberado._\n\nAhora agregue el nuevo servicio:`,
            { parse_mode: "Markdown" }
          );
          const st = wizard.get(String(chatId)) || {};
          wizard.set(String(chatId), { step: 4, clientId, nombre: result.nombreCliente, telefono: st.telefono || "", vendedor: st.vendedor || "", servicio: {}, servStep: 1 });
          return bot.sendMessage(chatId, "📌 Seleccione la nueva plataforma:", {
            reply_markup: { inline_keyboard: kbPlataformasWiz("wiz:plat", clientId) },
          });
        } catch (e) {
          logErr("cli:ren:cambio", e);
          return bot.sendMessage(chatId, `⚠️ Error: ${e.message}`);
        }
      }

      // ✅ NO RENOVÓ — pedir confirmación antes de eliminar
      if (data.startsWith("cli:ren:noren:ask:")) {
        // Formato: cli:ren:noren:ask:CLIENTID:IDX
        // clientId puede contener caracteres varios — tomamos todo excepto el último segmento
        const raw = data.slice("cli:ren:noren:ask:".length); // "CLIENTID:IDX"
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        const c = await getCliente(clientId);
        if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
        const servicios = Array.isArray(c.servicios) ? c.servicios : [];
        const idx = resolverIndiceCompraSelectorLocal(servicios, compraSel);
        if (idx < 0) return bot.sendMessage(chatId, "⚠️ Esa compra cambió o ya no existe. Abra nuevamente la ficha.");
        const s = servicios[idx] || {};
        pending.set(String(chatId), {
          mode: "cliRenNoRenovo",
          clientId,
          idx,
          compraId: String(s.compraId || "")
        });
        return upsertPanel(chatId,
          `❌ *NO RENOVÓ — CONFIRMAR ELIMINACIÓN*\n\n` +
          `👤 *${escMD(c.nombrePerfil || "Cliente")}*\n` +
          `📦 *${escMD(humanPlatAlertLocal(s.plataforma || ""))}*\n` +
          `${requiereCorreoLocal(s.plataforma || "") ? `${identIcon(s.plataforma || "")} ${escMD(s.correo || "-")}` : `🔐 PIN: ${escMD(extraerPinServicioLocal(s) || "-")}`}\n\n` +
          `_El servicio se eliminará y el slot en inventario quedará libre._\n\n¿Confirmar?`,
          [
            [{ text: "✅ Sí, eliminar", callback_data: `cli:ren:noren:ok:${clientId}:${compraSel}` }],
            [{ text: "⬅️ Cancelar",    callback_data: `cli:ren:one:${clientId}:${compraSel}` }],
          ]
        );
      }

      // ✅ NO RENOVÓ — ejecutar eliminación
      if (data.startsWith("cli:ren:noren:ok:")) {
        const raw = data.slice("cli:ren:noren:ok:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const compraSel = raw.slice(lastColon + 1);
        try {
          const ctx = pending.get(String(chatId));
          const idx = Number(ctx?.idx);
          const auditAntes=await actividadClienteServicioLocal(clientId,idx,ctx?.compraId||"");
          const result = await eliminarServicioTx(clientId, idx, ctx?.compraId || "", { motivo:"no_renovo", actor:{userId:String(userId||""),name:q.from?.first_name||q.from?.username||"",source:"Telegram"} });
          pending.delete(String(chatId));
          await registrarActividadTelegramLocal(userId,chatId,'no_renovo_eliminar',{...auditAntes,campo:'servicio',motivo:'No renovó'},`Marcó NO RENOVÓ y eliminó ${auditAntes.plataforma||'el servicio'}${auditAntes.cliente?` de ${auditAntes.cliente}`:''}${auditAntes.cuenta?` · cuenta ${auditAntes.cuenta}`:''}.`);
          await bot.sendMessage(chatId,
            `✅ *Servicio eliminado correctamente*\n\n` +
            `📦 ${escMD(humanPlatAlertLocal(result.eliminado?.plataforma || "-"))} — ${escMD(result.eliminado?.correo || "-")}\n` +
            `_Slot liberado en inventario._` + (result.spotifyRetiro && result.spotifyRetiro.estado === "liberado" ? `\n\n🎵 Spotify Familiar ${escMD(result.spotifyRetiro.codigo || "")}: espacio liberado (${result.spotifyRetiro.ocupados}/${result.spotifyRetiro.capacidad || 5}). Falta quitar el correo en la app de Spotify.` : result.spotifyRetiro && result.spotifyRetiro.pendienteRevision ? `\n\n⚠️ Spotify Familiar: no se pudo liberar el espacio; revíselo en /spotify.` : ""),
            { parse_mode: "Markdown" }
          );
          return enviarFichaCliente(chatId, clientId);
        } catch (e) {
          logErr("cli:ren:noren:ok", e);
          return bot.sendMessage(chatId, `⚠️ Error al eliminar: ${e.message}`);
        }
      }

      // ✅ RENOVAR TODOS — FECHA PERSONALIZADA (aplica a todos los servicios del cliente)
      if (data.startsWith("cli:ren:allcustom:ask:")) {
        const clientId = data.slice("cli:ren:allcustom:ask:".length);
        pending.set(String(chatId), { mode: "cliRenovarFechaManualAll", clientId });
        return upsertPanel(chatId,
          "📅 *Renovar TODOS — fecha personalizada*\n\n" +
          "Escriba la fecha o los días a sumar:\n\n" +
          "• `dd/mm/yyyy` — fecha exacta para todos los servicios\n" +
          "• `+40` — suma 40 días a cada servicio desde su vencimiento\n" +
          "• `+3m` — suma 3 meses (90 días) a cada uno desde su vencimiento\n" +
          "• `+90` — suma 90 días a cada uno desde su vencimiento",
          [[{ text: "⬅️ Cancelar", callback_data: `cli:ren:list:${clientId}` }]]
        );
      }

      // ✅ Oct-2026 · RENOVAR TODOS POR DURACIÓN
      if (data.startsWith("cli:ren:alldur:ask:") || data.startsWith("cli:ren:alldur:ok:")) {
        const ok = data.startsWith("cli:ren:alldur:ok:");
        const raw = data.slice((ok ? "cli:ren:alldur:ok:" : "cli:ren:alldur:ask:").length);
        const code = raw.slice(0, raw.indexOf(":"));
        const clientId = raw.slice(raw.indexOf(":") + 1);
        const dur = duracionDesdeCodigoLocal(code);
        if (!dur) return bot.sendMessage(chatId, "⚠️ Opción no válida. Abra de nuevo la renovación.");
        if (!ok) {
          return upsertPanel(chatId, `⏫ *Renovar TODOS ${escMD(dur.etiqueta)}*\n\nVigentes: desde su vencimiento · vencidos: desde hoy.\n¿Desea renovar todos los servicios de este cliente?`, [
            [{ text: "✅ Confirmar", callback_data: `cli:ren:alldur:ok:${code}:${clientId}` }],
            [{ text: "⬅️ Cancelar", callback_data: `cli:ren:list:${clientId}` }],
          ]);
        }
        const opciones = dur.meses ? { meses: dur.meses } : { dias: dur.dias };
        if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "todos", clientId, ...opciones, etiqueta: `todos los servicios ${dur.etiqueta}` });
        const cAudit=await getCliente(clientId);
        await renovarTodosServiciosTx(clientId, opciones);
        await registrarActividadTelegramLocal(userId,chatId,'renovar_todos',{clienteId:clientId,cliente:cAudit?.nombrePerfil||cAudit?.nombre||'Cliente',telefono:cAudit?.telefono||'',campo:'todos los servicios',cambio:dur.etiqueta},`Renovó todos los servicios de ${cAudit?.nombrePerfil||cAudit?.nombre||'Cliente'} ${dur.etiqueta}.`);
        await bot.sendMessage(chatId, `✅ Todos los servicios renovados ${dur.etiqueta}.`);
        return enviarFichaCliente(chatId, clientId);
      }

      if (data.startsWith("cli:ren:all:ask:")) {
        const clientId = data.slice("cli:ren:all:ask:".length);
        return upsertPanel(chatId, "⏫ *Renovar TODOS +30 días*\n\n¿Desea renovar todos los servicios de este cliente?", [
          [{ text: "✅ Confirmar", callback_data: `cli:ren:all:ok:${clientId}` }],
          [{ text: "⬅️ Cancelar", callback_data: `cli:ren:list:${clientId}` }],
        ]);
      }

      if (data.startsWith("cli:ren:all:ok:")) {
        const clientId = data.slice("cli:ren:all:ok:".length);
        if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "todos", clientId, dias: 30, etiqueta: "todos los servicios +30 días" }); // R104
        const cAudit=await getCliente(clientId);
        await renovarTodosServiciosTx(clientId, { dias: 30 });
        await registrarActividadTelegramLocal(userId,chatId,'renovar_todos',{clienteId:clientId,cliente:cAudit?.nombrePerfil||cAudit?.nombre||'Cliente',telefono:cAudit?.telefono||'',campo:'todos los servicios',cambio:'+30 días'},`Renovó todos los servicios de ${cAudit?.nombrePerfil||cAudit?.nombre||'Cliente'} +30 días.`);
        await bot.sendMessage(chatId, `✅ Todos los servicios renovados +30 días.`);
        return enviarFichaCliente(chatId, clientId);
      }

      // ✅ RENOVAR TODOS +31 DÍAS
      if (data.startsWith("cli:ren:all31:ask:")) {
        const clientId = data.slice("cli:ren:all31:ask:".length);
        return upsertPanel(chatId, "⏫ *Renovar TODOS +31 días*\n\n¿Desea renovar todos los servicios de este cliente?", [
          [{ text: "✅ Confirmar", callback_data: `cli:ren:all31:ok:${clientId}` }],
          [{ text: "⬅️ Cancelar", callback_data: `cli:ren:list:${clientId}` }],
        ]);
      }

      if (data.startsWith("cli:ren:all31:ok:")) {
        const clientId = data.slice("cli:ren:all31:ok:".length);
        if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "todos", clientId, dias: 31, etiqueta: "todos los servicios +31 días" }); // R104
        const cAudit=await getCliente(clientId);
        await renovarTodosServiciosTx(clientId, { dias: 31 });
        await registrarActividadTelegramLocal(userId,chatId,'renovar_todos',{clienteId:clientId,cliente:cAudit?.nombrePerfil||cAudit?.nombre||'Cliente',telefono:cAudit?.telefono||'',campo:'todos los servicios',cambio:'+31 días'},`Renovó todos los servicios de ${cAudit?.nombrePerfil||cAudit?.nombre||'Cliente'} +31 días.`);
        await bot.sendMessage(chatId, `✅ Todos los servicios renovados +31 días.`);
        return enviarFichaCliente(chatId, clientId);
      }

      // ✅ BAJA MASIVA — mostrar servicios con checkboxes para seleccionar cuáles eliminar
      if (data.startsWith("cli:baja:menu:")) {
        const clientId = data.slice("cli:baja:menu:".length);
        const c = await getCliente(clientId);
        if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
        const servicios = Array.isArray(c.servicios) ? c.servicios : [];
        if (!servicios.length) return bot.sendMessage(chatId, "⚠️ Este cliente no tiene servicios.");

        // Inicializar selección vacía en pending
        pending.set(String(chatId), {
          mode: "bajaMasiva", clientId, seleccionados: [],
          referencias: servicios.map((s, idx) => ({ idx, compraId: String(s?.compraId || "") }))
        });

        let txt = `🗑️ *BAJA MASIVA DE SERVICIOS*\n👤 *${escMD(c.nombrePerfil || "Cliente")}*\n\n`;
        txt += `Seleccione los servicios a *eliminar* (los que NO renovaron).\nLuego presione *Confirmar eliminación*.\n\n`;
        txt += `_Ninguno seleccionado aún._`;

        const kb = servicios.map((s, i) => [{
          text: `⬜ ${humanPlatAlertLocal(s.plataforma || "")} — ${s.fechaRenovacion || "sin fecha"}`,
          callback_data: `cli:baja:toggle:${clientId}:${i}`,
        }]);
        kb.push([{ text: "🗑️ Confirmar eliminación", callback_data: `cli:baja:confirm:${clientId}` }]);
        kb.push([{ text: "⬅️ Volver renovaciones",   callback_data: `cli:ren:list:${clientId}` }]);

        return upsertPanel(chatId, txt, kb);
      }

      // ✅ BAJA MASIVA — toggle selección de un servicio
      if (data.startsWith("cli:baja:toggle:")) {
        const raw = data.slice("cli:baja:toggle:".length);
        const lastColon = raw.lastIndexOf(":");
        const clientId = raw.slice(0, lastColon);
        const idx = Number(raw.slice(lastColon + 1));

        const ctx = pending.get(String(chatId));
        if (!ctx || ctx.mode !== "bajaMasiva" || ctx.clientId !== clientId) {
          // Reiniciar si el contexto expiró
          return bot.sendMessage(chatId, "⚠️ La sesión expiró. Abra baja masiva de nuevo desde el menú de renovaciones.");
        }

        const c = await getCliente(clientId);
        if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
        const servicios = Array.isArray(c.servicios) ? c.servicios : [];

        // Toggle idx en la lista de seleccionados
        const sel = new Set(ctx.seleccionados || []);
        if (sel.has(idx)) sel.delete(idx);
        else sel.add(idx);
        ctx.seleccionados = Array.from(sel);
        pending.set(String(chatId), ctx);

        // Reconstruir panel con checkboxes actualizados
        const selCount = ctx.seleccionados.length;
        let txt = `🗑️ *BAJA MASIVA DE SERVICIOS*\n👤 *${escMD(c.nombrePerfil || "Cliente")}*\n\n`;
        txt += `Seleccione los servicios a *eliminar*.\nLuego presione *Confirmar eliminación*.\n\n`;
        if (selCount === 0) txt += `_Ninguno seleccionado._`;
        else txt += `*${selCount} seleccionado(s) para eliminar.*`;

        const kb = servicios.map((s, i) => {
          const marcado = sel.has(i);
          return [{
            text: `${marcado ? "✅" : "⬜"} ${humanPlatAlertLocal(s.plataforma || "")} — ${s.fechaRenovacion || "sin fecha"}`,
            callback_data: `cli:baja:toggle:${clientId}:${i}`,
          }];
        });
        kb.push([{ text: `🗑️ Confirmar eliminación${selCount ? ` (${selCount})` : ""}`, callback_data: `cli:baja:confirm:${clientId}` }]);
        kb.push([{ text: "⬅️ Volver renovaciones", callback_data: `cli:ren:list:${clientId}` }]);

        return upsertPanel(chatId, txt, kb);
      }

      // ✅ BAJA MASIVA — confirmar y ejecutar eliminación
      if (data.startsWith("cli:baja:confirm:")) {
        const clientId = data.slice("cli:baja:confirm:".length);
        const ctx = pending.get(String(chatId));

        if (!ctx || ctx.mode !== "bajaMasiva" || ctx.clientId !== clientId) {
          return bot.sendMessage(chatId, "⚠️ La sesión expiró. Abra baja masiva de nuevo.");
        }

        const seleccionados = Array.isArray(ctx.seleccionados) ? ctx.seleccionados : [];
        if (!seleccionados.length) {
          return bot.sendMessage(chatId, "⚠️ No seleccionó ningún servicio. Toque los que desea eliminar primero.");
        }

        const referenciasBase = Array.isArray(ctx.referencias) ? ctx.referencias : [];
        const referencias = seleccionados.map((idx) => referenciasBase[idx] || { idx, compraId: "" });
        const cAudit=await getCliente(clientId);
        const baja = await eliminarServiciosTx(clientId, referencias, { actor:{userId:String(userId||""),name:q.from?.first_name||q.from?.username||"",source:"Telegram"} });
        const eliminados = baja.eliminados || [];
        const servicios = baja.servicios || [];
        pending.delete(String(chatId));
        const resumenEliminados=eliminados.map(x=>humanPlatAlertLocal(x.plataforma||'')).filter(Boolean).join(', ');
        await registrarActividadTelegramLocal(userId,chatId,'baja_masiva',{clienteId:clientId,cliente:cAudit?.nombrePerfil||cAudit?.nombre||'Cliente',telefono:cAudit?.telefono||'',campo:'servicios',cambio:`eliminó ${eliminados.length}: ${resumenEliminados}`},`Hizo baja masiva a ${cAudit?.nombrePerfil||cAudit?.nombre||'Cliente'} · eliminó ${eliminados.length} servicio(s)${resumenEliminados?`: ${resumenEliminados}`:''}.`);
      forceNextPanelAtBottom(chatId);

        let msg = `✅ *Baja masiva completada*\n\n`;
        msg += `*Eliminados (${eliminados.length}):*\n`;
        eliminados.forEach((s) => { msg += `• ${escMD(humanPlatAlertLocal(s.plataforma || ""))} — ${escMD(requiereCorreoLocal(s.plataforma || "") ? (s.correo || "-") : `PIN ${extraerPinServicioLocal(s) || "-"}`)}\n`; });
        msg += `\n*Servicios restantes:* ${servicios.length}`;

        await bot.sendMessage(chatId, msg, { parse_mode: "Markdown" });
        return enviarFichaCliente(chatId, clientId);
      }

      if (data === "txt:todos:hoy") {
        if (!(await safeIsSuperAdminLocal(userId))) return bot.sendMessage(chatId, "⛔ Solo SUPERADMIN.");
        return enviarTXTATodosHoy(chatId);
      }
    }

    if (data === "ren:hoy") {
      const fecha = hoyDMY();
      const list = await obtenerRenovacionesPorFecha(fecha, adminOk ? null : vend?.nombre);
      // ✅ Admin ve panel con botones de acción. Vendedor ve texto simple.
      if (adminOk) return enviarPanelRenovacionesConAcciones(chatId, fecha, list);
      return bot.sendMessage(chatId, renovacionesTexto(list, fecha, vend?.nombre), { parse_mode: "Markdown" });
    }

    if (data === "txt:hoy") {
      const fecha = hoyDMY();
      const list = await obtenerRenovacionesPorFecha(fecha, adminOk ? null : vend?.nombre);
      return enviarTXT(chatId, list, fecha, adminOk ? null : vend?.nombre);
    }

    if (data === "ren:mis:hoy") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const fecha = hoyDMY();
      const list = await obtenerRenovacionesPorFecha(fecha, vend.nombre);
      if (!list.length) return upsertPanel(chatId,
        `📅 *RENOVACIONES HOY — ${escMD(fecha)}*\n👤 ${escMD(vend.nombre)}\n\n_Sin renovaciones para hoy._`,
        [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]
      );
      let total = 0; list.forEach(x => { total += Number(x.precio || 0); });
      let txt = `📅 *RENOVACIONES HOY — ${escMD(fecha)}*\n`;
      txt += `👤 *${escMD(vend.nombre)}* · 👥 *${list.length}* · 💰 *L${escMD(total.toFixed(2))}*\n\n`;
      list.forEach((x, i) => {
        txt += `*${i + 1}.* ${iconPlataforma(x.plataforma || "")} ${escMD(x.nombrePerfil || "Sin nombre")}\n`;
        txt += `   📱 ${escMD(x.telefono || "-")} · 💰 L${escMD(Number(x.precio || 0).toFixed(2))}\n`;
      });
      const kb = list.slice(0, 20).map((x, i) => [{
        text: `${i + 1}) ${(x.nombrePerfil || "Sin nombre").slice(0, 22)} • ${humanPlataforma(x.plataforma || "")}`,
        callback_data: `vend:cli:${x.clientId || x.id || ""}`,
      }]);
      kb.push([{ text: "🏠 Inicio", callback_data: "go:inicio" }]);
      return upsertPanel(chatId, txt, kb);
    }

    if (data === "ren:mis:prox3") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const fecha = addDaysDMY(hoyDMY(), 3);
      const list = await obtenerRenovacionesPorFecha(fecha, vend.nombre);
      if (!list.length) return upsertPanel(chatId,
        `⏳ *RENOVACIONES EN 3 DÍAS — ${escMD(fecha)}*\n👤 ${escMD(vend.nombre)}\n\n_Sin renovaciones._`,
        [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]
      );
      let total = 0; list.forEach(x => { total += Number(x.precio || 0); });
      let txt = `⏳ *RENOVACIONES EN 3 DÍAS — ${escMD(fecha)}*\n`;
      txt += `👤 *${escMD(vend.nombre)}* · 👥 *${list.length}* · 💰 *L${escMD(total.toFixed(2))}*\n\n`;
      list.forEach((x, i) => {
        txt += `*${i + 1}.* ${iconPlataforma(x.plataforma || "")} ${escMD(x.nombrePerfil || "Sin nombre")}\n`;
        txt += `   📱 ${escMD(x.telefono || "-")} · 💰 L${escMD(Number(x.precio || 0).toFixed(2))}\n`;
      });
      const kb = list.slice(0, 20).map((x, i) => [{
        text: `${i + 1}) ${(x.nombrePerfil || "Sin nombre").slice(0, 22)} • ${humanPlataforma(x.plataforma || "")}`,
        callback_data: `vend:cli:${x.clientId || x.id || ""}`,
      }]);
      kb.push([{ text: "🏠 Inicio", callback_data: "go:inicio" }]);
      return upsertPanel(chatId, txt, kb);
    }

    if (data === "txt:mis") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const sent = await enviarTxtRenovacionesVendedorPro(chatId, vend.nombre);
      if (!sent) return bot.sendMessage(chatId, "ℹ️ No tiene renovaciones para hoy ni para dentro de 3 días.");
      return;
    }

    if (data === "vend:clientes") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const { enviarMisClientes } = require("./index_03_clientes_crm");
      return enviarMisClientes(chatId, vend.nombre);
    }

    if (data === "vend:clientes:txt") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const { enviarMisClientesTXT } = require("./index_03_clientes_crm");
      return enviarMisClientesTXT(chatId, vend.nombre);
    }

    if (data === "vend:resumen") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      return enviarResumenVendedorPro(chatId, vend.nombre);
    }

    if (data === "rev:lista") return listarRevendedores(chatId);

    // ✅ Ver ficha de cliente desde búsqueda del vendedor
    if (data.startsWith("vend:cli:")) {
      const clientId = data.slice("vend:cli:".length);
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      return enviarFichaClienteVendedor(chatId, clientId, "vend:buscar", vend.nombre);
    }

    if (data.startsWith("vreg:e:")) {
      const v = await vregDesdeIndice(chatId, data.slice("vreg:e:".length));
      if (!v) return menuGestionRevendedores(chatId);
      pending.set(String(chatId), { mode: "vregEditNombre", nombreAnterior: v.nombre, telefonoAnterior: v.telefono || "" });
      return upsertPanel(chatId,
        `✏️ *EDITAR ${escMD(v.nombre)}*\n📱 Actual: ${escMD(v.telefono || "sin número")}\n\nEscriba el *nombre* (o un punto \`.\` para dejarlo igual):`,
        [[{ text: "❌ Cancelar", callback_data: "menu:revendedores" }]]);
    }
    if (data.startsWith("vreg:d:")) {
      const n = data.slice("vreg:d:".length);
      const v = await vregDesdeIndice(chatId, n);
      if (!v) return menuGestionRevendedores(chatId);
      return upsertPanel(chatId, `🗑️ *ELIMINAR ${escMD(v.nombre)}*\n\nDeja de salir en Web, APK y Bot. Sus clientes NO se borran.\n¿Confirma?`, [
        [{ text: "✅ Sí, eliminar", callback_data: `vreg:dok:${n}` }],
        [{ text: "❌ Cancelar", callback_data: "menu:revendedores" }],
      ]);
    }
    if (data.startsWith("vreg:dok:")) {
      const v = await vregDesdeIndice(chatId, data.slice("vreg:dok:".length));
      if (!v) return menuGestionRevendedores(chatId);
      await vendedoresReg.eliminarVendedor(db, { nombre: v.nombre, usuario: String(userId || "") });
      vendedoresDescubiertosCache = { expiresAt: 0, items: new Map() };
      await registrarActividadTelegramLocal(userId,chatId,'eliminar_vendedor',{vendedor:v.nombre,campo:'vendedor',cambio:'eliminado'},`Eliminó al vendedor ${v.nombre}.`,'Equipo');
      await bot.sendMessage(chatId, `✅ ${v.nombre} eliminado de las listas.`);
      return menuGestionRevendedores(chatId);
    }

    if (data === "rev:add:start") {
      pending.set(String(chatId), { mode: "revAddNombre" });
      return upsertPanel(chatId,
        "➕ *AGREGAR VENDEDOR O SOCIO*\n\nEscriba el *nombre* (ej. Sublicuentas 1):",
        [[{ text: "❌ Cancelar", callback_data: "menu:revendedores" }]]
      );
    }

    if (data.startsWith("rev:del:ask:")) {
      const docId = data.split(":")[3];
      const snap2 = await db.collection("revendedores").doc(docId).get();
      const nombre = snap2.exists ? (snap2.data()?.nombre || docId) : docId;
      return upsertPanel(chatId,
        `🗑️ *ELIMINAR REVENDEDOR*\n\n👤 *${escMD(nombre)}*\n\n¿Confirma eliminación?`,
        [
          [{ text: "✅ Sí, eliminar", callback_data: `rev:del:ok:${docId}` }],
          [{ text: "❌ Cancelar",     callback_data: "menu:revendedores" }],
        ]
      );
    }

    if (data.startsWith("rev:del:ok:")) {
      const docId = data.split(":")[3];
      const ref = db.collection("revendedores").doc(docId);
      const operationId = integrity.makeWindowOperationKey("tg-delete-reseller-callback", [docId, String(userId || "")], 120000);
      const trash = await integrity.trashDocument({
        ref, kind: "revendedor",
        actor: { userId: String(userId || ""), name: q.from?.first_name || q.from?.username || "", source: "Telegram" },
        operationId,
        metadata: { revendedorId: docId },
      });
      const nombre = trash?.snapshot?.nombre || docId;
      await vendedoresReg.anotarCambioSocio(db, { antes: { ...(trash?.snapshot || {}), nombre_norm: trash?.snapshot?.nombre_norm || docId } }).catch(() => null);
      invalidarCacheRevendedores();
      forceNextPanelAtBottom(chatId);
      await bot.sendMessage(chatId, `✅ Revendedor *${escMD(nombre)}* movido a Papelera de Integridad.\nRespaldo: \`${escMD(trash.trashId)}\``, { parse_mode: "Markdown" });
      return menuGestionRevendedores(chatId);
    }

    if (data === "vend:vencidos") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const rows = await getAlertaClientesLocal("vencidos");
      const misVencidos = rows.filter(x => normVendorText(x.vendedor || "") === normVendorText(vend.nombre || ""));
      if (!misVencidos.length) return upsertPanel(chatId,
        `🔴 *MIS VENCIDOS*\n👤 ${escMD(vend.nombre)}\n\n✅ _No tiene clientes vencidos._`,
        [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]
      );
      let txt = `🔴 *MIS VENCIDOS*\n👤 *${escMD(vend.nombre)}*\n*Total: ${misVencidos.length}*\n\n`;
      misVencidos.forEach((x, i) => {
        txt += `*${i + 1}.* ${escMD(x.nombrePerfil || "Sin nombre")}\n`;
        txt += `   📦 ${escMD(humanPlatAlertLocal(x.plataforma || ""))} · 📅 ${escMD(x.fechaRenovacion || "-")} · ⏰ ${x.atrasoDias}d\n`;
      });
      const kb = misVencidos.slice(0, 20).map((x, i) => [{
        text: `${i + 1}) ${(x.nombrePerfil || "Sin nombre").slice(0, 24)} • ${x.atrasoDias}d`,
        callback_data: `vend:cli:${x.clientId}`,
      }]);
      kb.push([{ text: "🏠 Inicio", callback_data: "go:inicio" }]);
      return upsertPanel(chatId, txt, kb);
    }

    if (data === "vend:buscar") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      pending.set(String(chatId), { mode: "vendBuscarCliente" });
      return upsertPanel(chatId,
        "🔍 *BUSCAR CLIENTE*\n\nEscriba el nombre o teléfono del cliente:",
        [[{ text: "❌ Cancelar", callback_data: "go:inicio" }]]
      );
    }

    if (data === "vend:precios") {
      if (!vendOk) return bot.sendMessage(chatId, "⚠️ No está vinculado a un vendedor.");
      const catalogo = await obtenerCatalogoSocio(db, vend);
      let txt = `💲 *LISTA DE PRECIOS — ${escMD(vend.nombre || "REVENDEDOR")}*\n`;
      for (const grupo of catalogo.grupos || []) {
        txt += `\n*${escMD(grupo.cat || "Catálogo")}*\n`;
        for (const it of grupo.items || []) {
          const nombre = it.s ? `${it.n} · ${it.s}` : it.n;
          const precio = it.p == null ? "Por comisión" : `L${Number(it.p)}`;
          txt += `• ${escMD(nombre)}: *${escMD(precio)}*\n`;
        }
      }
      txt += "\n_Catálogo sincronizado con el Panel de Socios._";
      return upsertPanel(chatId, txt, [[{ text: "🏠 Inicio", callback_data: "go:inicio" }]]);
    }

    // Un botón viejo/desconocido no debe dejar un flujo pendiente pegado.
    pending.delete(String(chatId));
    return bot.sendMessage(chatId, "⚠️ Ese botón ya no está vigente. Puede hacer otra búsqueda inmediatamente.");
  } catch (err) {
    logErr("callback_query", err?.stack || err?.message || err);
    if (chatId) {
      try { pending.delete(String(chatId)); } catch (_) {}
      try {
        const detalle = String(err?.message || "Error interno").replace(/\s+/g, " ").trim().slice(0, 180);
        await bot.sendMessage(chatId, `⚠️ No se pudo completar la acción: ${detalle}\n\nEl bot quedó libre; puede buscar nuevamente sin escribir menu.`);
      } catch (_) {}
    }
  }
});

// ===============================
// ✅ FIX MESSAGE HANDLER: texto libre activa búsqueda para admins
// ===============================
bot.on("message", async (msg) => {
  if (!hasRuntimeLock()) return;

  const chatId = msg.chat?.id;
  const userId = msg.from?.id;
  const text = String(msg.text || "");
  const textClean = String(text || "").trim();
  if (!chatId) return;

  // Modo app: los textos de navegación los atienden los atajos bot.onText.
  // Aquí se detienen para que NO disparen búsqueda ni "Sin resultados".
  if (isNavigationTextLocal(textClean)) {
    promoEmojiSessionsLocal.delete(promoEmojiSessionKeyLocal(msg));
    premiumIcons?.cancelSession?.(msg);
    return sendBottomMainMenu(chatId, userId, true);
  }

  try {
    // Oct-2026 · /start v_<token> desde "Conectar Telegram" del Panel de Socios (antes del control de acceso:
    // es justamente el paso que vincula al socio).
    if (await require("./index_36_socios_telegram").tryVincular(msg)) return;
    // R218 · Publinexthn: /start alz_<token> y menús de Diana (antes del control de acceso: Diana no es admin ni socia;
    // su permiso es el vínculo de Telegram de la alianza). Sublicuentas (super admin) usa /alianza.
    if (await require("./index_41_alianza_tg").tryVincular(msg)) return;
    if (await require("./index_41_alianza_tg").tryMensaje(msg, { esSuper: () => safeIsSuperAdminLocal(userId) })) return;
    if (await require("./lib_sala_juntas").tryVincular(msg, { db, bot })) return; // R182 · /start sj_<token> vincula Telegram para la Sala de Juntas
    // Los comandos y listas de emojis se consumen aquí una sola vez, antes
    // de los flujos de clientes y de la búsqueda libre (incluye captions).
    if (await premiumIcons?.handleMessage?.(msg)) {
      promoEmojiSessionsLocal.delete(promoEmojiSessionKeyLocal(msg));
      return;
    }
    if (await handlePromoEmojiMessageLocal(msg)) return;
    if (!(await userHasAccessFromMessage(msg))) return;

    // Modo app: mantener el panel anclado, no crear mensaje nuevo.

    const adminOk = await safeIsAdminLocal(userId);
    const superOk = await safeIsSuperAdminLocal(userId);
    const vend = await safeGetRevendedorLocal(userId);
    const vendOk = !!(vend && vend.nombre);

    if ((adminOk || vendOk) && await ticketTryConsumeTelegramReply(msg,superOk,vend)) return;
    // Oct-2026 · Buzón de dos vías: respuesta nativa o botón "Responder consulta #C…" (nunca por suposición).
    if ((adminOk || vendOk) && await require("./index_36_socios_telegram").tryMensaje(msg,{adminOk,superOk,vend})) return;
    if ((adminOk || vendOk) && await require("./index_37_baul_apks").tryMensaje(msg,{adminOk,superOk,vend})) return; // R187 · /baul, /urltv
    if (adminOk && await require("./index_40_bodega_vip").tryMensaje(msg,{adminOk,superOk})) return; // R196u · /addextra Bodega VIP
    if ((adminOk || vendOk) && await require("./index_39_cuenta_completa").tryMensaje(msg)) return; // R196q · búsqueda/clave al cambiar a cuenta completa
    if ((adminOk || vendOk) && await require("./index_38_spotify_familias").tryMensaje(msg,{adminOk,superOk,vend})) return; // R188 · /spotify

    // Si hay wizard activo y mandan un comando que no sea menu/start, avisar
    if (wizard.has(String(chatId)) && text.startsWith("/")) {
      const cmdWizard = limpiarComandoTexto(text).split(" ")[0];
      if (cmdWizard !== "menu" && cmdWizard !== "start") {
        return bot.sendMessage(chatId, "⚠️ Está en creación de cliente.\nPrimero toque *➕ Agregar otra* o *✅ Finalizar*.", { parse_mode: "Markdown" });
      }
    }

    if (text.startsWith("/")) {
      if (!adminOk && !vendOk) return bot.sendMessage(chatId, "⛔ Acceso denegado");

      const rawCmd = String(text || "").trim().replace(/^\/+/, "");
      const partsCmd = rawCmd.split(/\s+/).filter(Boolean);
      const first = String(partsCmd[0] || "").toLowerCase();
      const rest = String(rawCmd.slice((partsCmd[0] || "").length) || "").trim();

      const vendedorCmd = new Set(["menu", "start", "miid", "id", "vincular_vendedor", "renovaciones", "txt"]);
      if (!adminOk && vendOk && !vendedorCmd.has(first)) return;

      if (adminOk && PLATFORM_KEYS.includes(first)) {
        if (!(await safeHasPermissionLocal(userId, "inventario.read"))) return bot.sendMessage(chatId, "⛔ No tiene permiso para consultar inventario.");
        return enviarInventarioPlataforma(chatId, first, 0);
      }

      if (adminOk && first === "buscar" && rest) {
        if (!(await safeHasPermissionLocal(userId, "clientes.read"))) return bot.sendMessage(chatId, "⛔ No tiene permiso para consultar clientes.");
        return resolverBusquedaAdmin(chatId, rest);
      }

      if (adminOk && ["movercuenta", "mover_cuenta"].includes(first)) {
        if (!(await safeHasPermissionLocal(userId, "inventario.write"))) return bot.sendMessage(chatId, "⛔ No tiene permiso para mover cuentas de inventario.");
        const args = partsCmd.slice(1);
        if (args.length < 2) {
          return bot.sendMessage(
            chatId,
            "Uso rápido:\n/movercuenta correo@dominio.com primevideo\n\nSi el mismo acceso existe en varias plataformas:\n/movercuenta disneyp correo@dominio.com primevideo"
          );
        }

        let origen = "";
        let acceso = "";
        let destino = "";
        if (args.length === 2) {
          [acceso, destino] = args;
        } else {
          origen = args[0];
          destino = args[args.length - 1];
          acceso = args.slice(1, -1).join(" ");
        }

        try {
          return await moverCuentaPorAccesoLocal(chatId, acceso, destino, origen);
        } catch (e) {
          pending.delete(String(chatId));
          return bot.sendMessage(chatId, `⚠️ ${e?.message || "No se pudo mover la cuenta."}`);
        }
      }

      if (adminOk && first === "clientes_excel") {
        if (!(await safeHasPermissionLocal(userId, "clientes.read"))) return bot.sendMessage(chatId, "⛔ No tiene permiso para exportar clientes.");
        try {
          await bot.sendMessage(chatId, "⏳ Generando Excel de clientes...");
          const { generarExcelClientesGeneral } = require("./index_11_clientes_excel");
          const buffer = await generarExcelClientesGeneral();
          
          if (!buffer || buffer.length === 0) {
            return bot.sendMessage(chatId, "❌ Error al generar el archivo");
          }
          
          await bot.sendDocument(chatId, buffer, 
            { caption: "👥 Listado General de Clientes\n✅ Incluye: Resumen, Listado (con filtros), Análisis" },
            { filename: `clientes_${Date.now()}.xlsx`,
              contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
          );
          return bot.sendMessage(chatId, "✅ Excel de clientes generado correctamente");
        } catch (e) {
          logErr("cmd_clientes_excel", e);
          return bot.sendMessage(chatId, "❌ Error: " + e.message);
        }
      }

      const comandosReservados = new Set([
        "start", "menu", "stock", "buscar", "cliente", "renovaciones", "txt",
        "clientes_txt", "vendedores_txt_split", "reindex_clientes", "fix_duplicados",
        "add", "del", "editclave", "adminadd", "admindel", "adminlist",
        "addvendedor", "delvendedor", "resetpin", "id", "miid", "vincular_vendedor",
        "sincronizar_todo", "sincronizar_claves", "addcorreo", "finanzas", "resumen_fecha", "bancos_mes",
        "top_plataformas_mes", "cierre_caja", "cierre_caja_rango", "excel_finanzas",
        "editar_movimiento", "clientes_excel", "movercuenta", "mover_cuenta",
        "reportes_excel_rango", "reportes_excel_mes", "imapstatus",
        // ✅ Diagnóstico / reparación de colisiones (antes faltaban aquí y por eso
        // el buscador genérico también los interceptaba y mandaba "Sin resultados").
        "reparar_colisiones", "auditar_fusiones", "auditar_cliente", "buscar_raw",
        // ✅ Comandos IMAP — no pasar a resolverBusquedaAdmin
        "code", "link", "hogar", "prime", "inbox", "debug",
        // ✅ Buzón de avisos web revendedores
        "aviso", "avisos", "borraraviso",
        "promoemoji", "promoemojis",
        ...PLATFORM_KEYS,
      ]);

      if (adminOk && !comandosReservados.has(first) && await safeHasPermissionLocal(userId, "clientes.read")) {
        return resolverBusquedaAdmin(chatId, rawCmd);
      }

      return;
    }

    // ── Búsqueda directa sin / desde CUALQUIER panel ──
    // Un selector que funciona únicamente con botones NUNCA puede dejar pegado
    // el buscador. Solo bloqueamos cuando el flujo realmente espera texto.
    if (adminOk && !text.startsWith("/") && await safeHasPermissionLocal(userId, "clientes.read")) {
      cleanupStaleInteractiveStateLocal(chatId);

      const tSearch = String(text || "").trim();
      const keySearch = String(chatId);
      const pSearch = pending.get(keySearch);
      const pendingBloqueaBusqueda = pendingReallyExpectsTextLocal(pSearch);
      const wizardActivo = wizard.has(keySearch);

      // HOTFIX 2026-09-25: los datos de una operación activa tienen prioridad
      // absoluta sobre la búsqueda libre. Esto corrige el caso visible de
      // Agregar servicio -> Fecha renovación (ej. 25/10/2026) que terminaba
      // como búsqueda y respondía “Sin resultados”.
      const pareceBusqueda =
        isEmailLike(tSearch) ||
        onlyDigits(tSearch).length >= 7 ||
        normalizeLooseText(tSearch).length >= 2;

      if (pareceBusqueda && !wizardActivo && !pendingBloqueaBusqueda) {
        // Si quedó un selector por botones abierto/abandonado, se cancela y
        // la búsqueda nueva toma prioridad sin obligar a escribir "menu".
        if (pSearch) pending.delete(keySearch);
        return resolverBusquedaAdmin(chatId, tSearch);
      }
    }

    // R106: la hoja de pago de una compra nueva tiene prioridad sobre el wizard (que queda esperando botones).
    { const pFl = pending.get(String(chatId)); if (pFl && /^fl[A-Z]/.test(String(pFl.mode || ""))) return finLibro.handleText(chatId, userId, String(text || "").trim(), pFl); }

    // ── Flujo wizard (texto libre, admin) ──
    if (wizard.has(String(chatId))) {
      if (!adminOk) return;
      return wizardNext(chatId, text);
    }

    // ── Flujo pending (texto libre, admin) ──
    if (pending.has(String(chatId))) {
      if (!adminOk) return;

      const p = pending.get(String(chatId));
      const t = String(text || "").trim();

      if (/^fl[A-Z]/.test(String(p?.mode || ""))) return finLibro.handleText(chatId, userId, t, p); // R104

      if (p.mode === "finFechaR133") { // R133 · fecha escrita
        if (!isFechaDMY(t)) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy (ej. 05/10/2026).");
        return aplicarFechaR133(chatId, userId, t.split("/").reverse().join("-"));
      }
      if (p.mode === "finCorrMonto") { // R128
        const n = parseMontoNumber(t);
        if (!(n > 0)) return bot.sendMessage(chatId, "Escriba el monto correcto (mayor que 0), ej. 130.");
        p.monto = n; return pasoMotivoCorreccionR128(chatId, userId, p);
      }
      if (p.mode === "finCorrMotivo") { // R128
        if (String(t || "").trim().length < 4) return bot.sendMessage(chatId, "Escriba un motivo un poco más claro (mínimo 4 letras).");
        p.motivo = String(t).trim(); return ejecutarCorreccionR128(chatId, userId, p);
      }
      if (p.mode === "finAnularMotivo") { // R122
        if (String(t || "").trim().length < 4) return bot.sendMessage(chatId, "Escriba un motivo un poco más claro (mínimo 4 letras).");
        try {
          const r = await finLibro.anularMovimientoTg({ movimientoId: p.movimientoId, motivo: t, opId: p.opId, actor: await finLibro.actorDe(userId) });
          pending.delete(String(chatId));
          return upsertPanel(chatId, r.duplicado ? "ℹ️ Ese movimiento ya se había anulado." : `✅ *Anulado* ${escMD(moneyLps(r.monto))}${r.cliente ? ` · ${escMD(String(r.cliente))}` : ""}${r.banco ? ` · ${escMD(String(r.banco))}` : ""}\nSe creó su reversa y quedó en auditoría.`, [[{ text: "⬅️ Buscar ingresos por fecha", callback_data: "fin:menu:eliminar:ingreso" }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]]);
        } catch (e) { pending.delete(String(chatId)); return bot.sendMessage(chatId, `⚠️ ${String(e?.message || e).slice(0, 220)}`); }
      }
      if (p.mode === "finEliminarFechaAsk") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use *dd/mm/yyyy*.\nEjemplo: *23/03/2026*", { parse_mode: "Markdown" });
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        return panelEliminarPorFechaR124(chatId, userId, p.tipo === "egreso" ? "egreso" : "ingreso", fecha, 0, false);
      }

      if (p.mode === "finIngresoMonto") {
        const monto = parseMontoNumber(t);
        if (!Number.isFinite(monto) || monto <= 0) return bot.sendMessage(chatId, "⚠️ Monto inválido. Escriba solo número.");
        pending.set(String(chatId), { mode: "finIngresoBancoPick", monto });
        return bot.sendMessage(chatId, "🏦 Seleccione el banco:", { reply_markup: await kbBancosFinanzas() });
      }

      if (p.mode === "finIngresoPlataformaManual") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba la plataforma o plataformas manualmente.");
        pending.set(String(chatId), { mode: "finIngresoDetalle", monto: p.monto, banco: p.banco, bancoId: p.bancoId || "", plataforma: t });
        return bot.sendMessage(chatId, "📝 Escriba el detalle del ingreso:");
      }

      if (p.mode === "finIngresoDetalle") {
        pending.set(String(chatId), { mode: "finIngresoFecha", monto: p.monto, banco: p.banco, bancoId: p.bancoId || "", plataforma: p.plataforma, detalle: p.detalle || t });
        return bot.sendMessage(chatId, "📅 Escriba la fecha del ingreso en formato dd/mm/yyyy o escriba hoy:");
      }

      if (p.mode === "finIngresoFecha") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy o escriba hoy.");
        // ✅ Bloquear fechas de meses futuros
        const vf = validarFechaFinanzas(fecha);
        if (!vf.ok) return bot.sendMessage(chatId, vf.msg, { parse_mode: "Markdown" });
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const ok = await registrarIngresoTx({ monto: p.monto, banco: p.banco, bancoId: p.bancoId || "", plataforma: p.plataforma, detalle: p.detalle || "", fecha, userId, userName: msg.from?.first_name || "", operationId:`tg-fin-ingreso:${chatId}:${msg.message_id}` });
        await registrarActividadTelegramLocal(userId,chatId,'registrar_ingreso',{id:ok.id,plataforma:ok.plataforma||p.plataforma||'',cambio:`${moneyLps(ok.monto)} · ${ok.banco||''} · ${ok.fecha||fecha}`,motivo:ok.detalle||''},`Registró ingreso de ${moneyLps(ok.monto)} · ${ok.banco||p.banco||'-'} · ${ok.plataforma||p.plataforma||'-'} · fecha ${ok.fecha||fecha}.`,'Finanzas');
        return bot.sendMessage(chatId, `✅ *Ingreso registrado*\n\n💰 Monto: ${moneyLps(ok.monto)}\n🏦 Banco: ${escMD(ok.banco)}\n📦 Plataforma(s): ${escMD(ok.plataforma || "-")}\n📝 Detalle: ${escMD(ok.detalle || "-")}\n📅 Fecha: ${escMD(ok.fecha)}\n🆔 ID: \`${ok.id}\``, {
          parse_mode: "Markdown",
          reply_markup: { inline_keyboard: [[{ text: "➕ Registrar otro ingreso", callback_data: "fin:otro:ingreso" }], [{ text: "⬅️ Volver a Finanzas", callback_data: "menu:pagos" }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]] },
        });
      }

      if (p.mode === "finEgresoMonto") {
        const monto = parseMontoNumber(t);
        if (!Number.isFinite(monto) || monto <= 0) return bot.sendMessage(chatId, "⚠️ Monto inválido. Escriba solo número.");
        pending.set(String(chatId), { mode: "finEgresoMotivoPick", monto });
        return bot.sendMessage(chatId, "🧾 Seleccione el motivo del egreso:", { reply_markup: kbMotivosFinanzas() });
      }

      if (p.mode === "finEgresoDetalle") {
        pending.set(String(chatId), { mode: "finEgresoFecha", monto: p.monto, motivo: p.motivo, banco: p.banco, bancoId: p.bancoId || "", detalle: t });
        return bot.sendMessage(chatId, "📅 Escriba la fecha del egreso en formato dd/mm/yyyy o escriba hoy:");
      }

      if (p.mode === "finEgresoFecha") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy o escriba hoy.");
        // ✅ Bloquear fechas de meses futuros
        const vf2 = validarFechaFinanzas(fecha);
        if (!vf2.ok) return bot.sendMessage(chatId, vf2.msg, { parse_mode: "Markdown" });
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const ok = await registrarEgresoTx({ monto: p.monto, banco: p.banco, bancoId: p.bancoId || "", motivo: p.motivo, detalle: p.detalle || "", fecha, userId, userName: msg.from?.first_name || "", operationId:`tg-fin-egreso:${chatId}:${msg.message_id}` });
        await registrarActividadTelegramLocal(userId,chatId,'registrar_egreso',{id:ok.id,motivo:ok.motivo||p.motivo||'',cambio:`${moneyLps(ok.monto)} · ${ok.banco||''} · ${ok.fecha||fecha}`},`Registró egreso de ${moneyLps(ok.monto)} · ${ok.banco||p.banco||'-'} · ${ok.motivo||p.motivo||'-'} · fecha ${ok.fecha||fecha}.`,'Finanzas');
        return bot.sendMessage(chatId, `✅ *Egreso registrado*\n\n💸 Monto: ${moneyLps(ok.monto)}\n🏦 Banco: ${escMD(ok.banco || "-")}\n🧾 Motivo: ${escMD(ok.motivo)}\n📝 Detalle: ${escMD(ok.detalle || "-")}\n📅 Fecha: ${escMD(ok.fecha)}\n🆔 ID: \`${ok.id}\``, {
          parse_mode: "Markdown",
          reply_markup: { inline_keyboard: [[{ text: "➕ Registrar otro egreso", callback_data: "fin:otro:egreso" }], [{ text: "⬅️ Volver a Finanzas", callback_data: "menu:pagos" }], [{ text: "🏠 Inicio", callback_data: "go:inicio" }]] },
        });
      }

      if (p.mode === "finResumenFechaAsk") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy o escriba hoy.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorFecha(fecha, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenFinanzasTextoPorFecha(fecha, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finResumenRangoInicio") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finResumenRangoFin", fechaInicio: fecha });
        return bot.sendMessage(chatId, "📅 Escriba la fecha final en formato dd/mm/yyyy:");
      }

      if (p.mode === "finResumenRangoFin") {
        const fechaFin = parseFechaFlexible(t);
        if (!fechaFin) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorRango(p.fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenFinanzasTextoPorRango(p.fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finBancosFechaAsk") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy o escriba hoy.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorFecha(fecha, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenBancosFechaTexto(fecha, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finBancosRangoInicio") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finBancosRangoFin", fechaInicio: fecha });
        return bot.sendMessage(chatId, "📅 Escriba la fecha final en formato dd/mm/yyyy:");
      }

      if (p.mode === "finBancosRangoFin") {
        const fechaFin = parseFechaFlexible(t);
        if (!fechaFin) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorRango(p.fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenBancosRangoTexto(p.fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finDetalleBancoNombreAsk") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el nombre del banco.");
        pending.set(String(chatId), { mode: "finDetalleBancoInicio", banco: t });
        return bot.sendMessage(chatId, "📅 Escriba la fecha inicial en formato dd/mm/yyyy:");
      }

      if (p.mode === "finDetalleBancoInicio") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finDetalleBancoFin", banco: p.banco, fechaInicio: fecha });
        return bot.sendMessage(chatId, "📅 Escriba la fecha final en formato dd/mm/yyyy:");
      }

      if (p.mode === "finDetalleBancoFin") {
        const fechaFin = parseFechaFlexible(t);
        if (!fechaFin) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorRango(p.fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, detalleBancoRangoTexto(p.banco, p.fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finTopPlataformasRangoInicio") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finTopPlataformasRangoFin", fechaInicio: fecha });
        return bot.sendMessage(chatId, "📅 Escriba la fecha final en formato dd/mm/yyyy:");
      }

      if (p.mode === "finTopPlataformasRangoFin") {
        const fechaFin = parseFechaFlexible(t);
        if (!fechaFin) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorRango(p.fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenTopPlataformasRangoTexto(p.fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finTopCombosRangoInicio") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finTopCombosRangoFin", fechaInicio: fecha });
        return bot.sendMessage(chatId, "📅 Escriba la fecha final en formato dd/mm/yyyy:");
      }

      if (p.mode === "finTopCombosRangoFin") {
        const fechaFin = parseFechaFlexible(t);
        if (!fechaFin) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorRango(p.fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenTopCombosRangoTexto(p.fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finResumenBancoMesAsk") {
        const key = parseMonthInputToKey(t);
        if (!key) return bot.sendMessage(chatId, "⚠️ Mes inválido. Use mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorMes(key, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenBancosMesTexto(key, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finTopPlataformasMesAsk") {
        const key = parseMonthInputToKey(t);
        if (!key) return bot.sendMessage(chatId, "⚠️ Mes inválido. Use mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorMes(key, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, resumenTopPlataformasTexto(key, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finCierreCajaAsk") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy o escriba hoy.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorFecha(fecha, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, cierreCajaTexto(fecha, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finCierreCajaRangoInicio") {
        const fecha = parseFechaFlexible(t);
        if (!fecha) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finCierreCajaRangoFin", fechaInicio: fecha });
        return bot.sendMessage(chatId, "📅 Escriba la *fecha final* en formato dd/mm/yyyy:", { parse_mode: "Markdown" });
      }

      if (p.mode === "finCierreCajaRangoFin") {
        const fechaFin = parseFechaFlexible(t);
        if (!fechaFin) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const list = await getMovimientosPorRango(p.fechaInicio, fechaFin, userId, await safeIsSuperAdminLocal(userId));
        return bot.sendMessage(chatId, cierreCajaTextoRango(p.fechaInicio, fechaFin, list), { parse_mode: "Markdown" });
      }

      if (p.mode === "finExcelRangoInicio") {
        if (!isFechaDMY(t)) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.set(String(chatId), { mode: "finExcelRangoFin", fechaInicio: t });
        return bot.sendMessage(chatId, "📅 Escriba la fecha final en formato dd/mm/yyyy:");
      }

      if (p.mode === "finExcelRangoFin") {
        if (!isFechaDMY(t)) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        return exportarFinanzasRangoExcel(chatId, p.fechaInicio, t, userId, await safeIsSuperAdminLocal(userId));
      }

      if (p.mode === "finEditMonto") {
        const monto = parseMontoNumber(t);
        if (!Number.isFinite(monto) || monto <= 0) return bot.sendMessage(chatId, "⚠️ Monto inválido.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const finRef = db.collection(FINANZAS_COLLECTION).doc(String(p.id));
        const finPrev = (await finRef.get()).data() || {};
        await finRef.set({ monto: Number(monto), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_movimiento_finanzas',{id:String(p.id),campo:'monto',cambio:`L${Number(finPrev.monto||0).toFixed(2)} → L${Number(monto).toFixed(2)}`,cliente:finPrev.cliente||finPrev.nombreCliente||'',plataforma:finPrev.plataforma||'',motivo:finPrev.motivo||''},`Actualizó el monto de un movimiento: L${Number(finPrev.monto||0).toFixed(2)} → L${Number(monto).toFixed(2)}${finPrev.cliente||finPrev.nombreCliente?` · ${finPrev.cliente||finPrev.nombreCliente}`:''}.`,'Finanzas');
        return bot.sendMessage(chatId, "✅ Monto actualizado correctamente.");
      }

      if (p.mode === "finEditBanco") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el banco.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const finRef = db.collection(FINANZAS_COLLECTION).doc(String(p.id));
        const finPrev = (await finRef.get()).data() || {};
        await finRef.set({ banco: t, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_movimiento_finanzas',{id:String(p.id),campo:'banco',cambio:`${finPrev.banco||'-'} → ${t}`,cliente:finPrev.cliente||finPrev.nombreCliente||'',plataforma:finPrev.plataforma||'',motivo:finPrev.motivo||''},`Actualizó el banco de un movimiento: ${finPrev.banco||'-'} → ${t}${finPrev.cliente||finPrev.nombreCliente?` · ${finPrev.cliente||finPrev.nombreCliente}`:''}.`,'Finanzas');
        return bot.sendMessage(chatId, "✅ Banco actualizado correctamente.");
      }

      if (p.mode === "finEditMotivo") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el motivo.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const finRef = db.collection(FINANZAS_COLLECTION).doc(String(p.id));
        const finPrev = (await finRef.get()).data() || {};
        await finRef.set({ motivo: t, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_movimiento_finanzas',{id:String(p.id),campo:'motivo',cambio:`${finPrev.motivo||'-'} → ${t}`,cliente:finPrev.cliente||finPrev.nombreCliente||'',plataforma:finPrev.plataforma||''},`Actualizó el motivo de un movimiento: ${finPrev.motivo||'-'} → ${t}.`,'Finanzas');
        return bot.sendMessage(chatId, "✅ Motivo actualizado correctamente.");
      }

      if (p.mode === "finEditPlataforma") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba la plataforma.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const finRef = db.collection(FINANZAS_COLLECTION).doc(String(p.id));
        const finPrev = (await finRef.get()).data() || {};
        await finRef.set({ plataforma: t, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_movimiento_finanzas',{id:String(p.id),campo:'plataforma',cambio:`${finPrev.plataforma||'-'} → ${t}`,cliente:finPrev.cliente||finPrev.nombreCliente||''},`Actualizó la plataforma de un movimiento: ${finPrev.plataforma||'-'} → ${t}${finPrev.cliente||finPrev.nombreCliente?` · ${finPrev.cliente||finPrev.nombreCliente}`:''}.`,'Finanzas');
        return bot.sendMessage(chatId, "✅ Plataforma actualizada correctamente.");
      }

      if (p.mode === "finEditDetalle") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el detalle.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const finRef = db.collection(FINANZAS_COLLECTION).doc(String(p.id));
        const finPrev = (await finRef.get()).data() || {};
        await finRef.set({ detalle: t, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_movimiento_finanzas',{id:String(p.id),campo:'detalle',cambio:`${String(finPrev.detalle||'-').slice(0,100)} → ${String(t).slice(0,100)}`,cliente:finPrev.cliente||finPrev.nombreCliente||'',plataforma:finPrev.plataforma||''},`Actualizó el detalle de un movimiento${finPrev.cliente||finPrev.nombreCliente?` de ${finPrev.cliente||finPrev.nombreCliente}`:''}.`,'Finanzas');
        return bot.sendMessage(chatId, "✅ Detalle actualizado correctamente.");
      }

      if (p.mode === "finEditFecha") {
        if (!isFechaDMY(t)) return bot.sendMessage(chatId, "⚠️ Fecha inválida. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const finRef = db.collection(FINANZAS_COLLECTION).doc(String(p.id));
        const finPrev = (await finRef.get()).data() || {};
        await finRef.set({ fecha: t, fechaPago: t.split("/").reverse().join("-"), fechaTS: admin.firestore.Timestamp.fromMillis(parseDMYtoTS(t)), /* R132: Timestamp (antes número: la APK no lo veía) */ mesKey: getMonthKeyFromDMY(t), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_movimiento_finanzas',{id:String(p.id),campo:'fecha',cambio:`${finPrev.fecha||'-'} → ${t}`,cliente:finPrev.cliente||finPrev.nombreCliente||'',plataforma:finPrev.plataforma||''},`Actualizó la fecha de un movimiento: ${finPrev.fecha||'-'} → ${t}${finPrev.cliente||finPrev.nombreCliente?` · ${finPrev.cliente||finPrev.nombreCliente}`:''}.`,'Finanzas');
        return bot.sendMessage(chatId, "✅ Fecha actualizada correctamente.");
      }

      if (p.mode === "mailAddClienteNombre") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el nombre del cliente.");
        pending.set(String(chatId), { mode: "mailAddClientePin", plataforma: p.plataforma, correo: p.correo, nombre: t });
        return bot.sendMessage(chatId, "🔐 Escriba el PIN del cliente:");
      }

      if (p.mode === "mailAddClientePin") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el PIN.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const found = await buscarCorreoInventarioPorPlatCorreo(p.plataforma, p.correo);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const ref = found.ref;
        const correoData = found.data || {};
        let clientes = Array.isArray(correoData.clientes) ? correoData.clientes.slice() : [];
        // ⚠️ FIX: esta alta manual no revisaba si el nombre ya estaba en la
        // cuenta, así que agregar de nuevo a alguien que ya estaba creaba un
        // duplicado. Ahora, si ya existe, se le actualiza el PIN en vez de
        // crear otro registro.
        const idxExiste = clientes.findIndex((c) => normalizeLooseText(c?.nombre || "") === normalizeLooseText(p.nombre));
        if (idxExiste !== -1) {
          clientes[idxExiste] = { ...clientes[idxExiste], pin: t };
          await ref.set({ clientes, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
          await registrarActividadTelegramLocal(userId,chatId,'editar_pin_perfil_bodega',{inventarioId:ref.id,cliente:p.nombre,perfil:p.nombre,plataforma:humanPlataforma(p.plataforma),cuenta:p.correo,campo:'PIN',cambio:'PIN actualizado'},`Actualizó el PIN de ${p.nombre} en Bodega · ${humanPlataforma(p.plataforma)} · cuenta ${p.correo}.`,'Bodega');
          await bot.sendMessage(chatId, `⚠️ *${escMD(p.nombre)}* ya estaba en esta cuenta — actualicé su PIN a *${escMD(t)}* en vez de duplicarlo.`, { parse_mode: "Markdown" });
          return mostrarPanelCorreo(chatId, p.plataforma, p.correo);
        }
        const capacidad = getCapacidadCorreo(correoData, p.plataforma);
        if (invCanon.esCuentaCompleta(correoData)) return bot.sendMessage(chatId, "❌ Esta cuenta está vendida como CUENTA COMPLETA a un cliente: no se le agregan perfiles."); // R198j
        const disponiblesActual = Math.max(0, capacidad - clientes.length);
        if (disponiblesActual <= 0) return bot.sendMessage(chatId, "❌ Esta cuenta ya está llena.");
        clientes.push({ nombre: p.nombre, pin: t, slot: clientes.length + 1 });
        const ocupados = clientes.length;
        const disponibles = Math.max(0, capacidad - ocupados);
        await ref.set({ clientes, ocupados, disponibles, disp: disponibles, estado: disponibles === 0 ? "llena" : "activa", capacidad, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'agregar_perfil_bodega',{inventarioId:ref.id,cliente:p.nombre,perfil:p.nombre,plataforma:humanPlataforma(p.plataforma),cuenta:p.correo,campo:'perfil'},`Agregó a ${p.nombre} a Bodega · ${humanPlataforma(p.plataforma)} · cuenta ${p.correo}.`,'Bodega');
        await bot.sendMessage(chatId, `✅ *Cliente agregado correctamente*\n\n👤 *Nombre:* ${escMD(p.nombre)}\n🔐 *PIN:* ${escMD(t)}\n\n👤 *Ocupados:* ${ocupados}/${capacidad}\n✅ *Disponibles:* ${disponibles}\n📊 *Estado:* ${escMD(disponibles === 0 ? "LLENA" : "CON ESPACIO")}`, { parse_mode: "Markdown" });
        return mostrarPanelCorreo(chatId, p.plataforma, p.correo);
      }

      if (p.mode === "mailEditPin") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el nuevo PIN.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const found = await buscarCorreoInventarioPorPlatCorreo(p.plataforma, p.correo);
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        const ref = found.ref;
        const clientes = Array.isArray(found.data?.clientes) ? found.data.clientes.slice() : [];
        if (p.clienteIndex < 0 || p.clienteIndex >= clientes.length) return bot.sendMessage(chatId, "❌ Cliente inválido.");
        const perfilEditado = clientes[p.clienteIndex]?.nombre || `perfil ${p.clienteIndex + 1}`;
        clientes[p.clienteIndex] = { ...clientes[p.clienteIndex], pin: t };
        await ref.set({ clientes, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_pin_perfil_bodega',{inventarioId:ref.id,cliente:perfilEditado,perfil:perfilEditado,plataforma:humanPlataforma(p.plataforma),cuenta:p.correo,campo:'PIN',cambio:'PIN actualizado'},`Actualizó el PIN de ${perfilEditado} en Bodega · ${humanPlataforma(p.plataforma)} · cuenta ${p.correo}.`,'Bodega');
        await bot.sendMessage(chatId, "✅ PIN actualizado correctamente.");
        return mostrarPanelCorreo(chatId, p.plataforma, p.correo);
      }

      if (p.mode === "mailEditClaveCorreo") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba la nueva clave.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const found = await cuentaInvLocal(p.plataforma, p.correo, p.docId || "");
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");
        // Oct-2026: la clave nueva llega también a las fichas enlazadas (antes solo cambiaba Bodega).
        const sync = await invCanon.editarCuentaCanonica(db, admin, { cuenta: found, nuevaClave: t, sincronizarFichas: sincronizarCuentaEnComprasTx });
        cacheInvalidatePrefix?.("inventario:");
        await registrarActividadTelegramLocal(userId,chatId,'editar_clave_cuenta_bodega',{inventarioId:found.ref.id,plataforma:humanPlataforma(p.plataforma),cuenta:p.correo,campo:'clave',cambio:`clave actualizada · ${sync.perfilesActualizados||0} perfil(es) sincronizados`},`Actualizó la clave de una cuenta de Bodega · ${humanPlataforma(p.plataforma)} · cuenta ${p.correo}${sync.perfilesActualizados?` · sincronizó ${sync.perfilesActualizados} perfil(es)`:''}.`,'Bodega');
        await bot.sendMessage(chatId, `✅ Clave de la cuenta actualizada${sync.perfilesActualizados?` y replicada en ${sync.perfilesActualizados} perfil(es) de clientes`:""}.`);
        return mostrarPanelCorreo(chatId, p.plataforma, p.correo);
      }

      if (p.mode === "mailEditCorreoCuenta") {
        const identLabel = getIdentLabelLocal(p.plataforma);
        if (!validateIdentByPlatformLocal(p.plataforma, t)) {
          return bot.sendMessage(chatId, `⚠️ ${identLabel} inválido. Escriba un ${identLabel.toLowerCase()} válido.`);
        }
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);

        const found = await cuentaInvLocal(p.plataforma, p.correo, p.docId || "");
        if (!found) return bot.sendMessage(chatId, "❌ La cuenta no existe.");

        const nuevoCorreo = normalizeIdentByPlatformLocal(p.plataforma, t);
        const otra = await cuentaInvLocal(p.plataforma, nuevoCorreo);
        if (otra && otra.ref.id !== found.ref.id) {
          return bot.sendMessage(chatId, `⚠️ Ya existe una cuenta con ese ${identLabel.toLowerCase()} en esta plataforma.`);
        }

        // Oct-2026: el correo cambia EN EL MISMO documento (el accountId no cambia) y se replica a las
        // fichas enlazadas. Antes se creaba un documento nuevo, se borraba el viejo y las fichas
        // quedaban con el correo anterior (cuenta paralela / vínculos perdidos).
        const sync = await invCanon.editarCuentaCanonica(db, admin, { cuenta: found, nuevoCorreo, sincronizarFichas: sincronizarCuentaEnComprasTx });
        cacheInvalidatePrefix?.("inventario:");
        await registrarActividadTelegramLocal(userId,chatId,'editar_cuenta_bodega',{inventarioId:found.ref.id,plataforma:humanPlataforma(p.plataforma),cuenta:nuevoCorreo,campo:identLabel,cambio:`${p.correo} → ${nuevoCorreo} · ${sync.perfilesActualizados||0} perfil(es) sincronizados`},`Actualizó ${identLabel.toLowerCase()} de una cuenta de Bodega · ${humanPlataforma(p.plataforma)} · ${p.correo} → ${nuevoCorreo}.`,'Bodega');

        await bot.sendMessage(chatId, `✅ ${identLabel} de la cuenta actualizado${sync.perfilesActualizados?` y replicado en ${sync.perfilesActualizados} perfil(es) de clientes`:""}.`);
        return mostrarPanelCorreo(chatId, p.plataforma, nuevoCorreo);
      }

      // ✅ AGREGAR REVENDEDOR — paso 1: nombre
      // ✅ BÚSQUEDA DE CLIENTE PARA VENDEDOR
      if (p.mode === "vendBuscarCliente") {
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        if (!t || t.length < 2) return bot.sendMessage(chatId, "⚠️ Escriba al menos 2 caracteres.");
        const { buscarClienteRobusto } = require("./index_03_clientes_crm");
        const vendedorActual = await safeGetRevendedorLocal(userId);
        const resultadosTodos = await buscarClienteRobusto(t);
        const resultados = resultadosTodos.filter((cliente) =>
          vendedorActual?.nombre && clientePerteneceAVendedor(cliente, vendedorActual.nombre)
        );
        if (!resultados.length) {
          return upsertPanel(chatId,
            `🔍 Sin resultados para *${escMD(t)}*`,
            [[{ text: "🔍 Buscar de nuevo", callback_data: "vend:buscar" }, { text: "🏠 Inicio", callback_data: "go:inicio" }]]
          );
        }
        if (resultados.length === 1) {
          return enviarFichaClienteVendedor(chatId, resultados[0].id, "vend:buscar", vendedorActual.nombre);
        }
        // Varios resultados — mostrar lista
        const kb = resultados.slice(0, 20).map(r => [{
          text: `👤 ${(r.nombrePerfil || "Sin nombre").slice(0, 25)} • ${r.telefono || "-"}`,
          callback_data: `vend:cli:${r.id}`,
        }]);
        kb.push([{ text: "🔍 Nueva búsqueda", callback_data: "vend:buscar" }, { text: "🏠 Inicio", callback_data: "go:inicio" }]);
        return upsertPanel(chatId, `🔍 *RESULTADOS — "${escMD(t)}"*\n\n${resultados.length} cliente(s) encontrado(s):`, kb);
      }

      if (p.mode === "revAddNombre") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba el nombre.");
        pending.set(String(chatId), { mode: "revAddTelefono", nombre: t.trim() });
        return upsertPanel(chatId,
          `➕ *AGREGAR*\n👤 *${escMD(t.trim())}*\n\nEscriba el *WhatsApp*:\n• Honduras: 8 dígitos (2255-4675)\n• Otro país: con su código (+52 55 1234 5678)\n• \`0\` si no tiene`,
          [[{ text: "❌ Cancelar", callback_data: "menu:revendedores" }]]
        );
      }

      if (p.mode === "revAddTelefono") {
        const tel = t.trim() === "0" ? "" : vendedoresReg.telValido(t);
        if (t.trim() !== "0" && !tel) return bot.sendMessage(chatId, "⚠️ Número inválido. Honduras: 8 dígitos. Otro país: con su código (+52…). O escriba 0.");
        pending.set(String(chatId), { mode: "revAddTelegramId", nombre: p.nombre, telefono: tel });
        return upsertPanel(chatId,
          `➕ *AGREGAR*\n👤 *${escMD(p.nombre)}* · 📱 ${escMD(tel || "sin número")}\n\n¿Es *socio* con acceso al bot? Escriba su *ID de Telegram*.\nSi es *vendedor del equipo* escriba \`0\`.`,
          [[{ text: "❌ Cancelar", callback_data: "menu:revendedores" }]]
        );
      }

      if (p.mode === "vregEditNombre") {
        const nombre = t.trim() === "." ? p.nombreAnterior : t.trim();
        if (!nombre) return bot.sendMessage(chatId, "⚠️ Escriba el nombre o un punto.");
        pending.set(String(chatId), { ...p, mode: "vregEditTelefono", nombre });
        return upsertPanel(chatId, `✏️ *${escMD(nombre)}*\n\nEscriba el *WhatsApp* nuevo (Honduras 8 dígitos; otro país con +código), un punto \`.\` para dejarlo igual (${escMD(p.telefonoAnterior || "sin número")}) o \`0\` para quitarlo:`,
          [[{ text: "❌ Cancelar", callback_data: "menu:revendedores" }]]);
      }

      if (p.mode === "vregEditTelefono") {
        const raw = t.trim();
        const telefono = raw === "." ? p.telefonoAnterior : raw === "0" ? "" : raw;
        if (raw !== "." && raw !== "0" && !vendedoresReg.telValido(raw)) return bot.sendMessage(chatId, "⚠️ Número inválido. Honduras: 8 dígitos. Otro país: con su código (+52…).");
        pending.delete(String(chatId));
        try {
          const v = await vendedoresReg.guardarVendedor(db, { nombre: p.nombre, telefono, nombreAnterior: p.nombreAnterior, usuario: String(userId || "") });
          vendedoresDescubiertosCache = { expiresAt: 0, items: new Map() };
          invalidarCacheRevendedores();
          await registrarActividadTelegramLocal(userId,chatId,'editar_vendedor',{vendedor:v?.nombre||p.nombre,campo:'vendedor',cambio:`${p.nombreAnterior} ${p.telefonoAnterior||'-'} → ${v?.nombre||p.nombre} ${v?.telefono||'-'}`},`Editó al vendedor ${p.nombreAnterior}.`,'Equipo');
          await bot.sendMessage(chatId, `✅ Guardado: ${v?.nombre || p.nombre} · ${v?.telefono || "sin número"}\nSe actualiza en Web, APK, Bot y fichas.`);
        } catch (e) { await bot.sendMessage(chatId, `⚠️ ${e.message}`); }
        return menuGestionRevendedores(chatId);
      }

      // ✅ AGREGAR REVENDEDOR — paso 2: ID Telegram
      if (p.mode === "revAddTelegramId") {
        const telegramId = t.trim().replace(/[^0-9]/g, "");
        if (t.trim() === "0") {
          // Vendedor del equipo (sin acceso al Panel de Socios): solo registro único.
          pending.delete(String(chatId));
          try {
            const v = await vendedoresReg.guardarVendedor(db, { nombre: p.nombre, telefono: p.telefono || "", usuario: String(userId || ""), tipo: "equipo" });
            vendedoresDescubiertosCache = { expiresAt: 0, items: new Map() };
            await registrarActividadTelegramLocal(userId,chatId,'agregar_vendedor',{vendedor:v?.nombre||p.nombre,campo:'vendedor',cambio:'vendedor agregado'},`Agregó al vendedor ${v?.nombre||p.nombre}.`,'Equipo');
            await bot.sendMessage(chatId, `✅ ${v?.nombre || p.nombre} agregado · ${v?.telefono || "sin número"}\nYa aparece en Web, APK, Bot, cobros y renovación.`);
          } catch (e) { await bot.sendMessage(chatId, `⚠️ ${e.message}`); }
          return menuGestionRevendedores(chatId);
        }
        if (!telegramId || telegramId.length < 5) return bot.sendMessage(chatId, "⚠️ ID inválido. Debe ser un número (ej: 123456789) o 0 si es del equipo.");
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        const nombre = p.nombre || "Sin nombre";
        const docId = nombre.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ");
        await db.collection("revendedores").doc(docId).set({
          nombre, nombre_norm: docId, telegramId: String(telegramId), activo: true, ...(p.telefono ? { telefono: p.telefono } : {}),
          autoLastSent: "", createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        await vendedoresReg.anotarCambioSocio(db, { despues: { nombre, nombre_norm: docId, telefono: p.telefono || "" } }).catch(() => null);
        invalidarCacheRevendedores();
        await registrarActividadTelegramLocal(userId,chatId,'agregar_vendedor',{vendedor:nombre,campo:'usuario Telegram',cambio:'vendedor agregado'},`Agregó al vendedor ${nombre} al bot de Telegram.`,'Equipo');
        await bot.sendMessage(chatId, `✅ Revendedor *${escMD(nombre)}* agregado.\n🆔 ${escMD(telegramId)}`, { parse_mode: "Markdown" });
        return menuGestionRevendedores(chatId);
      }

      if (p.mode === "invNewCorreo") {
        const identLabel = getIdentLabelLocal(p.plat);
        if (!validateIdentByPlatformLocal(p.plat, t)) {
          return bot.sendMessage(chatId, `⚠️ ${identLabel} inválido. Escriba un ${identLabel.toLowerCase()} válido.`);
        }
        const correoNorm = normalizeIdentByPlatformLocal(p.plat, t);
        const yaExiste = await cuentaInvLocal(p.plat, correoNorm);
        if (yaExiste) return bot.sendMessage(chatId, `⚠️ Ya existe una cuenta con ese ${identLabel.toLowerCase()} para *${String(p.plat).toUpperCase()}*.`, { parse_mode: "Markdown" });
        pending.set(String(chatId), { mode: "invNewClave", plat: p.plat, correo: correoNorm });
        return bot.sendMessage(chatId, `➕ *NUEVA CUENTA*\n📌 ${String(p.plat).toUpperCase()}\n${identIcon(p.plat)} ${escMD(correoNorm)}\n\nEscriba la *clave*:`, { parse_mode: "Markdown" });
      }

      if (p.mode === "invNewClave") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Escriba la clave.");
        pending.set(String(chatId), { mode: "invNewPerfiles", plat: p.plat, correo: p.correo, clave: t });
        return bot.sendMessage(chatId, `➕ *NUEVA CUENTA*\n📌 ${String(p.plat).toUpperCase()}\n${identIcon(p.plat)} ${escMD(p.correo)}\n🔑 ${escMD(t)}\n\nEscriba la *cantidad de perfiles* (ej: 4):`, { parse_mode: "Markdown" });
      }

      if (p.mode === "invNewPerfiles") {
        const qty = Number(t);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 20) return bot.sendMessage(chatId, "⚠️ Cantidad inválida. Escriba un número entre 1 y 20.");
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        const correoNorm = normalizeIdentByPlatformLocal(p.plat, p.correo);
        const ref = db.collection("inventario").doc(docIdInventarioLocal(correoNorm, p.plat));
        if (await cuentaInvLocal(p.plat, correoNorm)) return bot.sendMessage(chatId, "⚠️ Esa cuenta ya existe en inventario.");
        await ref.set({ ...(p.plat === "hbomax" && require("./lib_hbo_planes").planPorCapacidad(qty) ? { planHbo: require("./lib_hbo_planes").planPorCapacidad(qty) } : {}), /* R196u · HBO 5 = Platinum, 3 = Standard */ accountId: ref.id, plataforma: p.plat, correo: correoNorm, ident: correoNorm, clave: p.clave, capacidad: qty, ocupados: 0, disponibles: qty, disp: qty, estado: "activa", clientes: [], createdAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        await registrarActividadTelegramLocal(userId,chatId,'crear_cuenta_inventario',{inventarioId:ref.id,plataforma:humanPlataforma(p.plat),cuenta:correoNorm,campo:'cuenta de Bodega',cambio:`capacidad ${qty}`},`Creó la cuenta ${correoNorm} de ${humanPlataforma(p.plat)} en Bodega · capacidad ${qty}.`,'Bodega');
        await bot.sendMessage(chatId, `✅ Cuenta *${escMD(correoNorm)}* creada con ${qty} perfiles.`, { parse_mode: "Markdown" });
        pending.set(String(chatId), { mode: "invSubmenuCtx", plat: p.plat, correo: correoNorm });
        return enviarSubmenuInventario(chatId, p.plat, correoNorm);
      }

      if (p.mode === "mailEditCapacidad") {
        if (String(p.userId) !== String(userId)) return bot.sendMessage(chatId, "Esta edición la inició otro usuario. Abra la cuenta desde su menú.");
        if (!(await requirePermissionLocal(chatId, userId, "inventario.write"))) return;
        let result;
        try { result = await actualizarCapacidadCuenta(p.docId, t); }
        catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo cambiar la capacidad."}`); }
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        cacheInvalidatePrefix?.("inventario:");
        await registrarActividadTelegramLocal(userId,chatId,'editar_cuenta_inventario',{inventarioId:result.docId,plataforma:humanPlataforma(result.plataforma),cuenta:result.ident,campo:'capacidad',cambio:`${result.anterior} → ${result.capacidad}`},`Cambió la capacidad de ${result.ident}: ${result.anterior} → ${result.capacidad}.`,'Bodega');
        await bot.sendMessage(chatId, `✅ Capacidad actualizada: ${result.anterior} → ${result.capacidad} perfiles.\n👥 Ocupados: ${result.ocupados}/${result.capacidad}\n✅ Disponibles: ${result.disponibles}`);
        return mostrarMenuClientesCorreo(chatId, result.plataforma, result.ident);
      }

      if (p.mode === "invSumarQty") {
        const qty = Number(t);
        if (!Number.isFinite(qty) || qty <= 0) return bot.sendMessage(chatId, "⚠️ Cantidad inválida. Escriba un número (ej: 1)");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const acceso = normalizeIdentByPlatformLocal(p.plat, p.correo);
        const plat = normalizarPlataforma(p.plat);
        const encontrada = await cuentaInvLocal(plat, acceso);
        if (!encontrada) return bot.sendMessage(chatId, "⚠️ Esa cuenta no existe en inventario.");
        const ref = encontrada.ref;
        const doc = { exists: true, id: ref.id, data: () => encontrada.data };
        const d = doc.data() || {};
        const capacidad = Number(d.capacidad || d.total || getCapacidadCorreo(d, plat) || 0);
        const clientes = Array.isArray(d.clientes) ? d.clientes : [];
        const ocupados = clientes.length;
        const nuevaCapacidad = Math.max(capacidad, ocupados + qty);
        const disponibles = Math.max(0, nuevaCapacidad - ocupados);
        await ref.set({ capacidad: nuevaCapacidad, ocupados, disponibles, disp: disponibles, estado: disponibles === 0 ? "llena" : "activa", updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_cuenta_inventario',{inventarioId:ref.id,plataforma:humanPlataforma(plat),cuenta:acceso,campo:'capacidad',cambio:`${capacidad} → ${nuevaCapacidad}`},`Aumentó la capacidad de ${acceso} · ${humanPlataforma(plat)}: ${capacidad} → ${nuevaCapacidad}.`,'Bodega');
        pending.set(String(chatId), { mode: "invSubmenuCtx", plat, correo: acceso });
        return enviarSubmenuInventario(chatId, plat, acceso);
      }

      if (p.mode === "invRestarQty") {
        const qty = Number(t);
        if (!Number.isFinite(qty) || qty <= 0) return bot.sendMessage(chatId, "⚠️ Cantidad inválida. Escriba un número (ej: 1)");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const acceso = normalizeIdentByPlatformLocal(p.plat, p.correo);
        const plat = normalizarPlataforma(p.plat);
        const encontrada = await cuentaInvLocal(plat, acceso);
        if (!encontrada) return bot.sendMessage(chatId, "⚠️ Esa cuenta no existe en inventario.");
        const ref = encontrada.ref;
        const doc = { exists: true, id: ref.id, data: () => encontrada.data };
        const d = doc.data() || {};
        const clientes = Array.isArray(d.clientes) ? d.clientes : [];
        const ocupados = clientes.length;
        const capacidadActual = Number(d.capacidad || d.total || getCapacidadCorreo(d, plat) || 0);
        const nuevaCapacidad = Math.max(ocupados, capacidadActual - qty);
        const disponibles = Math.max(0, nuevaCapacidad - ocupados);
        const antes = { ...d, disp: Math.max(0, capacidadActual - ocupados), capacidad: capacidadActual };
        await ref.set({ capacidad: nuevaCapacidad, ocupados, disponibles, disp: disponibles, estado: disponibles === 0 ? "llena" : "activa", updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await registrarActividadTelegramLocal(userId,chatId,'editar_cuenta_inventario',{inventarioId:ref.id,plataforma:humanPlataforma(plat),cuenta:acceso,campo:'capacidad',cambio:`${capacidadActual} → ${nuevaCapacidad}`},`Redujo la capacidad de ${acceso} · ${humanPlataforma(plat)}: ${capacidadActual} → ${nuevaCapacidad}.`,'Bodega');
        await aplicarAutoLleno(chatId, ref, antes, { ...d, disp: disponibles, plataforma: plat, correo: acceso, capacidad: nuevaCapacidad });
        pending.set(String(chatId), { mode: "invSubmenuCtx", plat, correo: acceso });
        return enviarSubmenuInventario(chatId, plat, acceso);
      }

      if (p.mode === "invEditClave") {
        if (!t) return bot.sendMessage(chatId, "⚠️ Clave vacía.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const acceso = normalizeIdentByPlatformLocal(p.plat, p.correo);
        const plat = normalizarPlataforma(p.plat);
        const encontrada = await cuentaInvLocal(plat, acceso);
        if (!encontrada) return bot.sendMessage(chatId, "⚠️ Esa cuenta no existe en inventario.");
        const ref = encontrada.ref;
        const doc = { exists: true, id: ref.id, data: () => encontrada.data };
        const sync = await invCanon.editarCuentaCanonica(db, admin, { cuenta: encontrada, nuevaClave: t, sincronizarFichas: sincronizarCuentaEnComprasTx });
        await registrarActividadTelegramLocal(userId,chatId,'editar_cuenta_inventario',{inventarioId:ref.id,plataforma:humanPlataforma(plat),cuenta:acceso,campo:'clave',cambio:`clave actualizada · ${sync.perfilesActualizados||0} perfil(es) sincronizados`},`Actualizó la clave de ${acceso} · ${humanPlataforma(plat)}${sync.perfilesActualizados?` · sincronizó ${sync.perfilesActualizados} perfil(es)`:''}.`,'Bodega');
        if (sync.perfilesActualizados) await bot.sendMessage(chatId, `✅ Clave actualizada también en ${sync.perfilesActualizados} perfil(es) del CRM.`);
        pending.set(String(chatId), { mode: "invSubmenuCtx", plat, correo: acceso });
        return enviarSubmenuInventario(chatId, plat, acceso);
      }

      if (p.mode === "cliRenovarFechaManualAll") {
        // Acepta: dd/mm/yyyy | +40 | +3m | +90 — aplica a TODOS los servicios del cliente
        let fechaFinal = "", diasManualTodos = 0, mesesManualTodos = 0;
        const tClean = t.trim();

        if (isFechaDMY(tClean)) {
          fechaFinal = tClean;
        } else if (/^\+\d+m?$/i.test(tClean)) {
          // R186 · +40 = 40 días · +1m = 30 días · +3m = 3 meses calendario — cada servicio desde SU fecha de vencimiento.
          const n = parseInt(tClean.slice(1), 10);
          const esMesT = /m$/i.test(tClean);
          if (esMesT ? !(n >= 1 && n <= 24) : !(n >= 1 && n <= 730)) return bot.sendMessage(chatId, "⚠️ Use entre +1 y +730 días (o +1m a +24m).");
          if (esMesT && n > 1) mesesManualTodos = n; else diasManualTodos = esMesT ? 30 : n;
        } else {
          return bot.sendMessage(chatId,
            "⚠️ Formato inválido.\n\nUse:\n• `dd/mm/yyyy` — fecha exacta\n• `+40` — suma 40 días desde el vencimiento\n• `+3m` — suma 3 meses calendario desde el vencimiento (+1m = 30 días)",
            { parse_mode: "Markdown" }
          );
        }

        forceNextPanelAtBottom(chatId);
        if (mesesManualTodos) { // R186 · meses calendario
          pending.delete(String(chatId));
          if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "todos", clientId: p.clientId, meses: mesesManualTodos, etiqueta: `todos los servicios +${mesesManualTodos} meses` });
          try { await renovarTodosServiciosTx(p.clientId, { meses: mesesManualTodos }); }
          catch (e) { logErr("renovar TODOS +meses", e?.stack || e?.message || e); return bot.sendMessage(chatId, `⚠️ No se pudo renovar: ${String(e?.message || "error desconocido").slice(0, 220)}`); }
          await bot.sendMessage(chatId, `✅ Todos los servicios renovados +${mesesManualTodos} meses (calendario), cada uno desde su fecha de vencimiento.`);
          return enviarFichaCliente(chatId, p.clientId);
        }
        if (diasManualTodos) {
          pending.delete(String(chatId));
          if (await finLibro.esLibroUser(userId)) return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "todos", clientId: p.clientId, dias: diasManualTodos, etiqueta: `todos los servicios +${diasManualTodos} días` });
          const cAuditD = await getCliente(p.clientId);
          try { await renovarTodosServiciosTx(p.clientId, { dias: diasManualTodos }); }
          catch (e) { logErr("renovar TODOS +dias", e?.stack || e?.message || e); return bot.sendMessage(chatId, `⚠️ No se pudo renovar: ${String(e?.message || "error desconocido").slice(0, 220)}`); }
          try { await registrarActividadTelegramLocal(userId,chatId,'renovar_todos',{clienteId:p.clientId,cliente:cAuditD?.nombrePerfil||cAuditD?.nombre||'Cliente',telefono:cAuditD?.telefono||'',campo:'todos los servicios',cambio:`+${diasManualTodos} días desde el vencimiento`},`Renovó todos los servicios de ${cAuditD?.nombrePerfil||cAuditD?.nombre||'Cliente'} +${diasManualTodos} días.`); } catch (e) { logErr("auditoria renovar TODOS", e?.message || e); }
          await bot.sendMessage(chatId, `✅ Todos los servicios renovados *+${diasManualTodos} días*, cada uno desde su fecha de vencimiento.`, { parse_mode: "Markdown" });
          return enviarFichaCliente(chatId, p.clientId);
        }
        if (await finLibro.esLibroUser(userId)) { pending.delete(String(chatId)); return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "todos", clientId: p.clientId, fechaExacta: fechaFinal, etiqueta: `todos los servicios hasta ${fechaFinal}` }); } // R104
        const cAudit=await getCliente(p.clientId);
        try {
          await renovarTodosServiciosTx(p.clientId, { fechaExacta: fechaFinal });
        } catch (e) {
          logErr("renovar TODOS fecha manual", e?.stack || e?.message || e);
          return bot.sendMessage(chatId, `⚠️ No se pudo renovar: ${String(e?.message || "error desconocido").slice(0, 220)}\n\nPuede corregir la fecha y enviarla de nuevo.`);
        }
        pending.delete(String(chatId));
        try {
          await registrarActividadTelegramLocal(userId,chatId,'renovar_todos',{clienteId:p.clientId,cliente:cAudit?.nombrePerfil||cAudit?.nombre||'Cliente',telefono:cAudit?.telefono||'',campo:'todos los servicios',cambio:`fecha → ${fechaFinal}`},`Renovó todos los servicios de ${cAudit?.nombrePerfil||cAudit?.nombre||'Cliente'} a la fecha ${fechaFinal}.`);
        } catch (e) { logErr("auditoria renovar TODOS", e?.message || e); }
        await bot.sendMessage(chatId, `✅ Todos los servicios renovados a la fecha: *${fechaFinal}*`, { parse_mode: "Markdown" });
        return enviarFichaCliente(chatId, p.clientId);
      }

      if (p.mode === "cliRenovarFechaManual") {
        // Acepta: dd/mm/yyyy | +40 | +3m | +90
        let fechaFinal = "";
        const tClean = t.trim();

        if (isFechaDMY(tClean)) {
          fechaFinal = tClean;
        } else if (/^\+\d+m?$/i.test(tClean)) {
          // R186 · +40 = 40 días · +1m = 30 días · +3m = 3 meses calendario — desde la fecha de vencimiento de este servicio.
          const n = parseInt(tClean.slice(1), 10);
          const esMes = /m$/i.test(tClean);
          if (esMes ? !(n >= 1 && n <= 24) : !(n >= 1 && n <= 730)) return bot.sendMessage(chatId, "⚠️ Use entre +1 y +730 días (o +1m a +24m).");
          const cM = await getCliente(p.clientId);
          const sM = (Array.isArray(cM?.servicios) ? cM.servicios : [])[p.idx] || {};
          fechaFinal = sumarDuracionRenovacionLocal(String(sM.fechaRenovacion || ""), esMes ? { meses: n, diaAncla: sM.diaAncla } : { dias: n });
        } else {
          return bot.sendMessage(chatId,
            "⚠️ Formato inválido.\n\nUse:\n• `dd/mm/yyyy` — fecha exacta\n• `+40` — suma 40 días desde el vencimiento\n• `+3m` — suma 3 meses calendario desde el vencimiento (+1m = 30 días)",
            { parse_mode: "Markdown" }
          );
        }

      forceNextPanelAtBottom(chatId);
        if (await finLibro.esLibroUser(userId)) { pending.delete(String(chatId)); return finLibro.iniciarPagoRenovacion(chatId, userId, { tipo: "uno", clientId: p.clientId, idx: p.idx, compraId: p.compraId || "", fechaExacta: fechaFinal, etiqueta: `hasta ${fechaFinal}` }); } // R104
        try {
          await renovarServicioTx(p.clientId, p.idx, { fechaExacta: fechaFinal, compraId: p.compraId || "" });
        } catch (e) {
          logErr("renovar servicio fecha manual", e?.stack || e?.message || e);
          return bot.sendMessage(chatId, `⚠️ No se pudo renovar: ${String(e?.message || "error desconocido").slice(0, 220)}\n\nPuede corregir la fecha y enviarla de nuevo.`);
        }
        pending.delete(String(chatId));
        const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
        try {
          await registrarActividadTelegramLocal(userId,chatId,'renovar_servicio',{...aud,campo:'renovación',cambio:`fecha → ${fechaFinal}`},`Renovó ${aud.plataforma||'servicio'}${aud.cliente?` de ${aud.cliente}`:''} a la fecha ${fechaFinal}.`);
        } catch (e) { logErr("auditoria renovar servicio", e?.message || e); }
        await bot.sendMessage(chatId, `✅ Fecha actualizada: *${fechaFinal}*`, { parse_mode: "Markdown" });
        return menuServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliEditNombre") {
        const actual = await getCliente(p.clientId);
        if (!actual) { pending.delete(String(chatId)); return bot.sendMessage(chatId, "⚠️ Cliente no encontrado."); }
        const dup = await clienteDuplicado(t, actual.telefono || "", actual.id);
        if (dup) return bot.sendMessage(chatId, "⚠️ Ya existe otro cliente con ese mismo nombre y teléfono.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const ref = db.collection("clientes").doc(String(actual.id));
        await ref.set({ nombrePerfil: t, nombre_norm: String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " "), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        { const { cacheInvalidatePrefix: cIPn } = require("./index_01_core"); cIPn(`clientes:doc:${actual.id}`); }
        await registrarActividadTelegramLocal(userId,chatId,'editar_cliente',{clienteId:actual.id,cliente:t,clienteAnterior:actual.nombrePerfil||actual.nombre||'',telefono:actual.telefono||'',campo:'nombre',cambio:`${actual.nombrePerfil||actual.nombre||'Cliente'} → ${t}`},`Cambió el nombre del cliente ${actual.nombrePerfil||actual.nombre||'Cliente'} → ${t}.`);
        return menuEditarCliente(chatId, actual.id);
      }

      if (p.mode === "cliEditTel") {
        const actual = await getCliente(p.clientId);
        if (!actual) { pending.delete(String(chatId)); return bot.sendMessage(chatId, "⚠️ Cliente no encontrado."); }
        const dup = await clienteDuplicado(actual.nombrePerfil || "", t, actual.id);
        if (dup) return bot.sendMessage(chatId, "⚠️ Ya existe otro cliente con ese mismo nombre y teléfono.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        const ref = db.collection("clientes").doc(String(actual.id));
        const telefonoCanonico = normalizarTelefonoCliente(t);
        await ref.set({ telefono: telefonoCanonico, telefono_norm: telefonoCanonico, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        { const { cacheInvalidatePrefix: cIPt } = require("./index_01_core"); cIPt(`clientes:doc:${actual.id}`); }
        await registrarActividadTelegramLocal(userId,chatId,'editar_cliente',{clienteId:actual.id,cliente:actual.nombrePerfil||actual.nombre||'Cliente',telefono:telefonoCanonico,campo:'teléfono',cambio:`${actual.telefono||'-'} → ${telefonoCanonico}`},`Actualizó el teléfono de ${actual.nombrePerfil||actual.nombre||'Cliente'}: ${actual.telefono||'-'} → ${telefonoCanonico}.`);
        return menuEditarCliente(chatId, actual.id);
      }

      if (p.mode === "cliEditVendedor") {
        pending.delete(String(chatId));
        await bot.sendMessage(chatId, "ℹ️ Esa edición global fue desactivada para no mover todas las cuentas. Seleccione el servicio que desea transferir.");
        return menuListaServicios(chatId, p.clientId);
      }

      if (p.mode === "cliProfAddName") {
        const c = await getCliente(p.clientId);
        const s = c && Array.isArray(c.servicios) ? c.servicios[p.idx] : null;
        if (!s) { pending.delete(String(chatId)); return bot.sendMessage(chatId, "⚠️ La compra ya no existe."); }
        const plat = normalizarPlataforma(s.plataforma || "");
        if (!requiereCorreoLocal(plat)) {
          if (requiereClaveLocal(plat)) {
            pending.set(String(chatId), { ...p, mode: "cliProfAddKey", plat, nombre: t, mail: "" });
            return bot.sendMessage(chatId, "🔑 Escriba la clave de esa cuenta:");
          }
          if (requierePinLocal(plat)) {
            pending.set(String(chatId), { ...p, mode: "cliProfAddPin", plat, nombre: t, mail: "", clave: "" });
            return bot.sendMessage(chatId, "🔐 Escriba el PIN individual de Apple TV:");
          }
          pending.delete(String(chatId));forceNextPanelAtBottom(chatId);
          try { await addPerfilConPagoR106(chatId, userId, p.clientId, p.idx, { nombre: t, perfil: t, correo: "", clave: "", pin: "" }, p.compraId || ""); }
          catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo añadir el perfil."}`); }
          {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'agregar_perfil',{...aud,perfil:t,campo:'perfil'},`Agregó el perfil ${t}${aud.cliente?` a ${aud.cliente}`:''}${aud.plataforma?` · ${aud.plataforma}`:''}.`);}
          return menuListaPerfilesServicio(chatId, p.clientId, p.idx);
        }
        pending.set(String(chatId), { ...p, mode: "cliProfAddMail", plat, nombre: t });
        return bot.sendMessage(chatId, `${identIcon(plat)} Escriba el ${getIdentLabelLocal(plat).toLowerCase()} donde quedará el perfil de ${t}:`);
      }

      if (p.mode === "cliProfAddMail") {
        if (!validateIdentByPlatformLocal(p.plat, t)) return bot.sendMessage(chatId, `⚠️ ${getIdentLabelLocal(p.plat)} inválido. Intente otra vez:`);
        const mail = normalizeIdentByPlatformLocal(p.plat, t);
        if (requiereClaveLocal(p.plat)) {
          pending.set(String(chatId), { ...p, mode: "cliProfAddKey", mail });
          return bot.sendMessage(chatId, "🔑 Escriba la clave de esa cuenta:");
        }
        if (requierePinLocal(p.plat)) {
          pending.set(String(chatId), { ...p, mode: "cliProfAddPin", mail, clave: "" });
          return bot.sendMessage(chatId, "🔐 Escriba el PIN individual de este perfil:");
        }
        pending.delete(String(chatId));forceNextPanelAtBottom(chatId);
        try { await addPerfilConPagoR106(chatId, userId, p.clientId, p.idx, { nombre: p.nombre, perfil: p.nombre, correo: mail, clave: "", pin: "" }, p.compraId || ""); }
        catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo añadir el perfil."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'agregar_perfil',{...aud,perfil:p.nombre,cuenta:mail,campo:'perfil'},`Agregó el perfil ${p.nombre}${aud.cliente?` a ${aud.cliente}`:''}${aud.plataforma?` · ${aud.plataforma}`:''} · cuenta ${mail}.`);}
        await bot.sendMessage(chatId, "✅ Perfil añadido a la misma compra. No se creó otro precio ni otra renovación.");
        return menuListaPerfilesServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliProfAddKey") {
        if (requierePinLocal(p.plat)) {
          pending.set(String(chatId), { ...p, mode: "cliProfAddPin", clave: t });
          return bot.sendMessage(chatId, "🔐 Escriba el PIN individual de este perfil:");
        }
        pending.delete(String(chatId));forceNextPanelAtBottom(chatId);
        try { await addPerfilConPagoR106(chatId, userId, p.clientId, p.idx, { nombre: p.nombre, perfil: p.nombre, correo: p.mail, clave: t, pin: "" }, p.compraId || ""); }
        catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo añadir el perfil."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'agregar_perfil',{...aud,perfil:p.nombre,cuenta:p.mail||aud.cuenta,campo:'perfil + clave'},`Agregó el perfil ${p.nombre}${aud.cliente?` a ${aud.cliente}`:''}${aud.plataforma?` · ${aud.plataforma}`:''}${(p.mail||aud.cuenta)?` · cuenta ${p.mail||aud.cuenta}`:''}.`);}
        await bot.sendMessage(chatId, "✅ Perfil añadido a la misma compra. No se creó otro precio ni otra renovación.");
        return menuListaPerfilesServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliProfAddPin") {
        pending.delete(String(chatId));forceNextPanelAtBottom(chatId);
        try { await addPerfilConPagoR106(chatId, userId, p.clientId, p.idx, { nombre: p.nombre, perfil: p.nombre, correo: p.mail, clave: p.clave || "", pin: t }, p.compraId || ""); }
        catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo añadir el perfil."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'agregar_perfil',{...aud,perfil:p.nombre,cuenta:p.mail||aud.cuenta,campo:'perfil + PIN'},`Agregó el perfil ${p.nombre}${aud.cliente?` a ${aud.cliente}`:''}${aud.plataforma?` · ${aud.plataforma}`:''}${(p.mail||aud.cuenta)?` · cuenta ${p.mail||aud.cuenta}`:''} · PIN guardado.`);}
        await bot.sendMessage(chatId, "✅ Perfil añadido a la misma compra con su PIN individual. El precio y la fecha siguen únicos.");
        return menuListaPerfilesServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliProfEdit") {
        const c = await getCliente(p.clientId);
        const s = c && Array.isArray(c.servicios) ? c.servicios[p.idx] : null;
        if (!s) { pending.delete(String(chatId)); return bot.sendMessage(chatId, "⚠️ La compra ya no existe."); }
        const plat = normalizarPlataforma(s.plataforma || "");
        const patch = {};
        if (p.field === "name") { patch.nombre = t; patch.perfil = t; }
        else if (p.field === "mail") {
          if (!validateIdentByPlatformLocal(plat, t)) return bot.sendMessage(chatId, `⚠️ ${getIdentLabelLocal(plat)} inválido. Intente otra vez:`);
          patch.correo = normalizeIdentByPlatformLocal(plat, t);
        } else if (p.field === "key") patch.clave = t;
        else if (p.field === "pin") patch.pin = t;
        pending.delete(String(chatId));forceNextPanelAtBottom(chatId);
        const audAntes=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
        const perfilesAntes=perfilesServicioLocal(s,c?.nombrePerfil||'');const perfilAntes=perfilesAntes[p.perfilIndex]?.nombre||perfilesAntes[p.perfilIndex]?.perfil||audAntes.perfil||'Perfil';
        let rPerfil = null;
        try { rPerfil = await patchPerfilTx(p.clientId, p.idx, p.perfilIndex, patch, p.compraId || "", p.perfilId || ""); }
        catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo editar el perfil."}`); }
        await avisoSyncInventarioLocal(chatId, rPerfil && rPerfil.sync); // R198j
        const campoPerfil=p.field==='name'?'nombre del perfil':p.field==='mail'?'correo/cuenta':p.field==='key'?'clave':'PIN';
        const cambioPerfil=p.field==='name'?`${perfilAntes} → ${t}`:p.field==='mail'?`cuenta → ${patch.correo}`:p.field==='key'?'clave actualizada':'PIN actualizado';
        await registrarActividadTelegramLocal(userId,chatId,'editar_perfil',{...audAntes,perfil:p.field==='name'?t:perfilAntes,cuenta:p.field==='mail'?patch.correo:audAntes.cuenta,campo:campoPerfil,cambio:cambioPerfil},`Actualizó ${campoPerfil} de ${perfilAntes}${audAntes.cliente?` · cliente ${audAntes.cliente}`:''}${audAntes.plataforma?` · ${audAntes.plataforma}`:''}${p.field==='mail'?` · nueva cuenta ${patch.correo}`:''}.`);
        await bot.sendMessage(chatId, "✅ Perfil actualizado dentro de la misma compra.");
        return menuPerfilServicio(chatId, p.clientId, p.idx, p.perfilIndex);
      }

      if (p.mode === "cliAddServMail") {
        const label = getIdentLabelLocal(p.plat);
        if (!validateIdentByPlatformLocal(p.plat, t)) return bot.sendMessage(chatId, `⚠️ ${label} inválido. Escriba el ${label.toLowerCase()}:`);
        const normalizedMail = normalizeIdentByPlatformLocal(p.plat, t);
        if (esSoloCorreoLocal(p.plat)) {
          pending.set(String(chatId), { mode: "cliAddServPrecio", clientId: p.clientId, plat: p.plat, mail: normalizedMail, clave: "", pin: "" });
          return bot.sendMessage(chatId, "💰 Precio (solo número, en lempiras):");
        }
        if (requiereClaveLocal(p.plat)) {
          pending.set(String(chatId), { mode: "cliAddServClave", clientId: p.clientId, plat: p.plat, mail: normalizedMail });
          return bot.sendMessage(chatId, "🔑 Escriba la clave de la cuenta:");
        }
        pending.set(String(chatId), { mode: "cliAddServPin", clientId: p.clientId, plat: p.plat, mail: normalizedMail, clave: "" });
        return bot.sendMessage(chatId, "🔐 Escriba el PIN del perfil:");
      }

      if (p.mode === "cliAddServClave") {
        if (requierePinLocal(p.plat)) {
          pending.set(String(chatId), { mode: "cliAddServPin", clientId: p.clientId, plat: p.plat, mail: p.mail, clave: t });
          return bot.sendMessage(chatId, "🔐 Escriba el PIN del perfil:");
        }
        pending.set(String(chatId), { mode: "cliAddServPrecio", clientId: p.clientId, plat: p.plat, mail: p.mail, clave: t, pin: "" });
        return bot.sendMessage(chatId, "💰 Precio (solo número, en lempiras):");
      }

      if (p.mode === "cliAddServPin") {
        pending.set(String(chatId), { mode: "cliAddServPrecio", clientId: p.clientId, plat: p.plat, mail: p.mail, clave: p.clave || "", pin: t });
        return bot.sendMessage(chatId, "💰 Precio (solo número, en lempiras):");
      }

      if (p.mode === "cliAddServPrecio") {
        const n = Number(t);
        if (!Number.isFinite(n) || n <= 0) return bot.sendMessage(chatId, "⚠️ Precio inválido. Escriba solo número:");
        pending.set(String(chatId), { mode: "cliAddServFecha", clientId: p.clientId, plat: p.plat, mail: p.mail, clave: p.clave || "", pin: p.pin || "", precio: n });
        return bot.sendMessage(chatId, "📅 Fecha renovación (dd/mm/yyyy):");
      }

      if (p.mode === "cliAddServFecha") {
        if (!isFechaDMY(t)) return bot.sendMessage(chatId, "⚠️ Formato inválido. Use dd/mm/yyyy:");
        pending.set(String(chatId), { ...p, mode: "cliAddServVendedor", fechaRenovacion: t });
        return bot.sendMessage(chatId, "🧾 Vendedor responsable de esta cuenta (por ejemplo, Sublicuentas o Relojes):");
      }

      if (p.mode === "cliAddServVendedor") {
        const vendedorData = await resolverVendedorRegistradoLocal(t);
        if (!vendedorData) return bot.sendMessage(chatId, "⚠️ No encontré ese vendedor en Sublichat, clientes ni socios. Revise el nombre:");
        const vendedor = canonicalVendedor(vendedorData.nombre || t);
        const vendedorNorm = vendedorData.nombre_norm || vendedorNormCanonicoLocal(vendedor);
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        let guardadoServ = null;
        try {
          const phAdd = normalizarPlataforma(p.plat) === "hbomax" ? PLAN_HBO_ADD.get(String(chatId)) : ""; PLAN_HBO_ADD.delete(String(chatId)); // R196v
          guardadoServ = await addServicioTx(String(p.clientId), {
            plataforma: p.plat, ...(phAdd ? { planHbo: phAdd } : {}),
            correo: p.mail,
            clave: p.clave || "",
            pin: p.pin || "",
            precio: p.precio,
            fechaRenovacion: p.fechaRenovacion,
            vendedor,
            vendedor_norm: vendedorNorm,
            vendedorTelefono: String(vendedorData.telefono || "").trim(),
          });
        } catch (e) {
          return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo agregar el servicio."}`);
        }
        {const cAudit=await getCliente(p.clientId);await registrarActividadTelegramLocal(userId,chatId,'agregar_servicio',{clienteId:p.clientId,cliente:cAudit?.nombrePerfil||cAudit?.nombre||'Cliente',telefono:cAudit?.telefono||'',plataforma:humanPlataforma(p.plat),cuenta:p.mail||'',vendedor,campo:'servicio',cambio:`precio L${p.precio} · renovación ${p.fechaRenovacion}`},`Agregó ${humanPlataforma(p.plat)} a ${cAudit?.nombrePerfil||cAudit?.nombre||'Cliente'}${p.mail?` · cuenta ${p.mail}`:''} · L${p.precio} · renueva ${p.fechaRenovacion}.`);}
        if (await finLibro.esLibroUser(userId)) { // R106: compra nueva = operación financiera (total + recibido + banco/responsable)
          const cF = await getCliente(p.clientId);
          await enviarFichaCliente(chatId, p.clientId);
          return finLibro.iniciarPagoCompra(chatId, userId, { clientId: String(p.clientId), compraId: String(guardadoServ?.servicio?.compraId || ""), plataforma: p.plat, cliente: cF?.nombrePerfil || cF?.nombre || "Cliente" });
        }
        return enviarFichaCliente(chatId, p.clientId);
      }

      if (p.mode === "cliServEditMail") {
        const platBase = normalizarPlataforma(p.plat || "");
        const label = getIdentLabelLocal(platBase);
        if (!validateIdentByPlatformLocal(platBase, t)) {
          return bot.sendMessage(chatId, `⚠️ ${label} inválido. Escriba un ${label.toLowerCase()} válido:`);
        }

        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);

        try {
          const c = await getCliente(p.clientId);
          if (!c) return bot.sendMessage(chatId, "⚠️ Cliente no encontrado.");
          const servicios = Array.isArray(c.servicios) ? c.servicios : [];
          if (p.idx < 0 || p.idx >= servicios.length) return bot.sendMessage(chatId, "⚠️ Servicio inválido.");

          const actual = servicios[p.idx] || {};
          const correoIngresado = normalizeIdentByPlatformLocal(platBase, t);
          const servicioBusqueda = { ...actual, plataforma: platBase, correo: correoIngresado };
          const inv = await buscarInventarioFlexiblePorServicioLocal(servicioBusqueda, platBase);

          let patch = { correo: correoIngresado };

          if (inv) {
            const dataInv = inv.data || {};
            const platInv = normalizarPlataforma(inv.plataformaCoincidente || inv.plataforma || dataInv.plataforma || platBase);
            const identInv = getIdentInventarioSyncLocal(dataInv) || correoIngresado;
            const claveInv = extraerClaveInventarioLocal(dataInv);
            const pinInv = extraerPinInventarioLocal(dataInv);

            patch.plataforma = platInv;
            patch.correo = normalizeIdentByPlatformLocal(platInv, identInv);

            if (requiereClaveLocal(platInv)) {
              patch.clave = claveInv || actual.clave || actual.password || actual.pass || "";
            } else {
              patch.clave = "";
            }

            if (requierePinLocal(platInv)) {
              patch.pin = extraerPinServicioLocal(actual) || pinInv || "";
            } else {
              patch.pin = "";
            }
          }

          const auditAntes=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
          const rPatchMail = await patchServicio(p.clientId, p.idx, patch, p.compraId || "");
          const auditDespues=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
          await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...auditDespues,campo:'correo/cuenta',cambio:`${auditAntes.cuenta||'-'} → ${auditDespues.cuenta||patch.correo||correoIngresado}`},`Actualizó el correo/cuenta de ${auditDespues.cliente||auditAntes.cliente||'cliente'}${auditDespues.plataforma?` · ${auditDespues.plataforma}`:''}: ${auditAntes.cuenta||'-'} → ${auditDespues.cuenta||patch.correo||correoIngresado}.`);

          if (inv) {
            const platFinal = normalizarPlataforma(patch.plataforma || platBase);
            const msg = platFinal !== platBase
              ? `✅ ${label} actualizado. También corregí la plataforma a *${humanPlatLabelSyncLocal(platFinal)}* y traje los datos del inventario.`
              : `✅ ${label} actualizado y datos sincronizados desde inventario.`;
            await bot.sendMessage(chatId, msg, { parse_mode: "Markdown" });
          } else {
            await bot.sendMessage(chatId, `✅ ${label} actualizado. ⚠️ No lo encontré en inventario, revise clave/PIN si aplica.`);
          }
          await avisoSyncInventarioLocal(chatId, rPatchMail && rPatchMail.sync); // R198j

          return menuServicio(chatId, p.clientId, p.idx);
        } catch (e) {
          return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo actualizar el servicio."}`);
        }
      }

      if (p.mode === "cliServEditClave") {
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        try { await patchServicio(p.clientId, p.idx, { clave: t }, p.compraId || ""); } catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo actualizar el servicio."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...aud,campo:'clave',cambio:'clave actualizada'},`Actualizó la clave de ${aud.cliente||'cliente'}${aud.plataforma?` · ${aud.plataforma}`:''}${aud.cuenta?` · cuenta ${aud.cuenta}`:''}.`);}
        return menuServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliServEditPin") {
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        try { await patchServicio(p.clientId, p.idx, { pin: t }, p.compraId || ""); } catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo actualizar el servicio."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...aud,campo:'PIN',cambio:'PIN actualizado'},`Actualizó el PIN de ${aud.cliente||'cliente'}${aud.plataforma?` · ${aud.plataforma}`:''}${aud.cuenta?` · cuenta ${aud.cuenta}`:''}.`);}
        return menuServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliServSetPlatPin") {
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        try {
          const antes=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
          await patchServicio(p.clientId, p.idx, { plataforma: p.plat, correo: "", clave: "", pin: t }, p.compraId || "");
          const despues=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
          await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...despues,campo:'plataforma + PIN',cambio:`${antes.plataforma||'Servicio'} → ${despues.plataforma||humanPlataforma(p.plat)}`},`Cambió la plataforma de ${despues.cliente||antes.cliente||'cliente'}: ${antes.plataforma||'anterior'} → ${despues.plataforma||humanPlataforma(p.plat)} · PIN actualizado.`);
        } catch (e) {
          return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo cambiar la plataforma."}`);
        }
        return menuServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliServEditPrecio") {
        const n = Number(t);
        if (!Number.isFinite(n) || n <= 0) return bot.sendMessage(chatId, "⚠️ Precio inválido.");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        try { await patchServicio(p.clientId, p.idx, { precio: n }, p.compraId || ""); } catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo actualizar el servicio."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...aud,campo:'precio',cambio:`precio → L${n}`},`Actualizó el precio de ${aud.cliente||'cliente'}${aud.plataforma?` · ${aud.plataforma}`:''} → L${n}.`);}
        return menuServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliServEditFecha") {
        if (!isFechaDMY(t)) return bot.sendMessage(chatId, "⚠️ Formato inválido. Use dd/mm/yyyy");
        pending.delete(String(chatId));
      forceNextPanelAtBottom(chatId);
        try { await patchServicio(p.clientId, p.idx, { fechaRenovacion: t }, p.compraId || ""); } catch (e) { return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo actualizar el servicio."}`); }
        {const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");await registrarActividadTelegramLocal(userId,chatId,'editar_servicio',{...aud,campo:'renovación',cambio:`fecha → ${t}`},`Actualizó la renovación de ${aud.cliente||'cliente'}${aud.plataforma?` · ${aud.plataforma}`:''} → ${t}.`);}
        return menuServicio(chatId, p.clientId, p.idx);
      }

      if (p.mode === "cliServEditVendedor") {
        const vendedorData = await resolverVendedorRegistradoLocal(t);
        if (!vendedorData) return bot.sendMessage(chatId, "⚠️ No encontré ese vendedor en Sublichat, clientes ni socios. Revise el nombre.");
        const vendedor = canonicalVendedor(vendedorData.nombre || t);
        const vendedorNorm = vendedorData.nombre_norm || vendedorNormCanonicoLocal(vendedor);
        pending.delete(String(chatId));
        forceNextPanelAtBottom(chatId);
        try {
          await patchServicio(p.clientId, p.idx, {
            vendedor,
            vendedor_norm: vendedorNorm,
            vendedorTelefono: String(vendedorData.telefono || "").trim(),
            vendedorAsignadoAt: new Date().toISOString(),
          }, p.compraId || "");
        } catch (e) {
          return bot.sendMessage(chatId, `⚠️ ${e.message || "No se pudo transferir la cuenta."}`);
        }
        const aud=await actividadClienteServicioLocal(p.clientId,p.idx,p.compraId||"");
        await registrarActividadTelegramLocal(userId,chatId,'transferir_servicio',{...aud,vendedor,campo:'vendedor',cambio:`vendedor → ${vendedor}`},`Cambió el vendedor responsable de ${aud.cliente||'cliente'}${aud.plataforma?` · ${aud.plataforma}`:''}${aud.cuenta?` · cuenta ${aud.cuenta}`:''} → ${vendedor}.`);
        await bot.sendMessage(chatId, `✅ Cuenta transferida a ${vendedor}. Las demás cuentas del cliente no cambiaron.`);
        return menuServicio(chatId, p.clientId, p.idx);
      }

      return;
    }

    // ── Texto libre sin "/" → búsqueda (wizard y pending ya manejados arriba) ──
    if (!text.startsWith("/") && adminOk) {
      const t = text.trim();
      if (t.length >= 2) {
        // ✅ Ignorar comandos de menú — ya los maneja bot.onText
        const IGNORAR = new Set(["menu","inicio","inventario","finanzas","clientes","alertas","dashboard"]);
        if (IGNORAR.has(t.toLowerCase())) return;
        forceNextPanelAtBottom(chatId);

        return resolverBusquedaAdmin(chatId, t);
      }
    }

  } catch (err) {
    logErr("message handler", err?.stack || err?.message || err);
    if (chatId) {
      try { await bot.sendMessage(chatId, "⚠️ Error interno (revise logs)."); } catch (_) {}
    }
  }
});

} // fin if (!global.__SUBLICUENTAS_HANDLERS_READY__)

// ===============================
// AUTO TXT 7AM
// ===============================
function getTimePartsNow() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("es-HN", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const obj = {};
  fmt.forEach((p) => { if (p.type !== "literal") obj[p.type] = p.value; });
  return {
    dmy: `${obj.day}/${obj.month}/${obj.year}`,
    hh: Number(obj.hour),
    mm: Number(obj.minute),
  };
}

async function enviarListaRenovacionesVendedor7AM(chatId, vendedorNombre) {
  const fecha = hoyDMY();
  const list  = await obtenerRenovacionesPorFecha(fecha, vendedorNombre);
  if (!list.length) return false;
  let total = 0; list.forEach(x => { total += Number(x.precio || 0); });
  let txt = `📅 *RENOVACIONES DE HOY — ${escMD(fecha)}*\n`;
  txt += `👤 *${escMD(vendedorNombre)}* · 👥 *${list.length}* · 💰 *L${escMD(total.toFixed(2))}*\n\n`;
  list.forEach((x, i) => {
    txt += `*${i + 1}.* ${iconPlataforma(x.plataforma || "")} ${escMD(x.nombrePerfil || "Sin nombre")}\n`;
    txt += `   📱 ${escMD(x.telefono || "-")} · 💰 L${escMD(Number(x.precio || 0).toFixed(2))}\n`;
  });
  const kb = list.slice(0, 20).map((x, i) => [{ text: `${i + 1}) ${(x.nombrePerfil || "Sin nombre").slice(0, 22)} • ${humanPlataforma(x.plataforma || "")}`, callback_data: `vend:cli:${x.clientId || x.id || ""}` }]);
  try { await bot.sendMessage(String(chatId), txt, { parse_mode: "Markdown", reply_markup: { inline_keyboard: kb } }); return true; } catch(e) { return false; }
}

// ===============================
// 📲 NUEVO: recordatorios de vencimiento al CLIENTE FINAL (piloto)
// Hasta ahora los avisos de renovación solo llegan al vendedor por Telegram.
// Esto le arma, además, un mensaje personalizado y variado (nunca dos veces
// idéntico) por cada cliente que vence hoy, con un link de WhatsApp ya
// escrito — el vendedor solo tiene que abrirlo y darle enviar desde su
// propio número de siempre. No usa ninguna API de pago ni número nuevo.
//
// Por ahora, a propósito, solo se activa para los vendedores del piloto
// (Relojes y Sublicuentas). Para sumar más vendedores, solo hay que agregar
// su nombre (en minúsculas, sin tildes) a VENDEDORES_PILOTO_RECORDATORIOS.
// ===============================
const VENDEDORES_PILOTO_RECORDATORIOS = new Set(["relojes", "sublicuentas"]);

// Código de país para armar el link de WhatsApp (wa.me exige el número
// completo con código de país, sin "+" ni espacios). Ajustar aquí si el
// negocio empieza a operar en otro país.
const CODIGO_PAIS_TEL_WA = "504";

function telefonoWhatsApp(telefono = "") {
  let digits = onlyDigits(telefono);
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!digits) return "";
  if (digits.length === 8) return CODIGO_PAIS_TEL_WA + digits; // número local hondureño típico
  // Otros países (o Honduras ya con 504) vienen con su código completo.
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
}

// Variedad "combinatoria": no hay un único texto fijo, se arma combinando
// piezas sueltas. Con estas listas ya salen cientos de combinaciones
// distintas, y crece solo con agregar más frases a los arreglos — no hay
// límite de cuántas se pueden sumar.
const REC_SALUDOS = [
  (n) => `Hola ${n} 👋`,
  (n) => `¡Qué tal, ${n}! 😊`,
  (n) => `Hola ${n}, ¿cómo estás? 🙌`,
  (n) => `¡Hey ${n}! 👋`,
  (n) => `Buen día ${n} ☀️`,
  (n) => `Hola ${n} 🙂`,
  (n) => `¡Hola ${n}! Espero estés bien 😊`,
  (n) => `${n}, ¿todo bien? 👋`,
];
const REC_CUERPOS_HOY = [
  (plat, emoji) => `Tu ${emoji} *${plat}* vence *hoy* ⏰`,
  (plat, emoji) => `Te escribo porque tu ${emoji} *${plat}* vence *hoy*`,
  (plat, emoji) => `Pasando a recordarte que hoy vence tu ${emoji} *${plat}*`,
  (plat, emoji) => `Tu suscripción de ${emoji} *${plat}* vence *hoy* 📌`,
  (plat, emoji) => `Hoy es el día de renovar tu ${emoji} *${plat}* 🔄`,
  (plat, emoji) => `Un recordatorio rápido: tu ${emoji} *${plat}* vence *hoy* ✅`,
];
const REC_CIERRES = [
  () => `Cualquier duda, aquí estoy 🙌`,
  () => `Cualquier cosa me avisas 🙂`,
  () => `Quedo pendiente de tu renovación 🔄`,
  () => `Avísame si la renuevo 👍`,
  () => `Estoy para ayudarte 🤝`,
  () => `Me dices y te la dejo lista 💫`,
  () => `Quedo atenta/o a tu mensaje 📩`,
  () => `Gracias por seguir confiando en mí 🙏`,
];

// Selección "variada pero estable": usa un hash de datos propios del
// servicio (cliente + índice + fecha) para elegir la frase. Así, si el bot
// reintenta el mismo día por lo que sea, el mensaje no cambia a mitad de
// camino, pero entre clientes o fechas distintas sí varía.
function elegirVariado(lista, semilla) {
  let hash = 0;
  const s = String(semilla || "");
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return lista[hash % lista.length];
}

function primerNombre(nombreCompleto = "") {
  return String(nombreCompleto || "").trim().split(/\s+/)[0] || "cliente";
}

function construirMensajeRecordatorio(row) {
  const nombre = primerNombre(row.nombrePerfil);
  const plat = humanPlataforma(row.plataforma || "");
  const emoji = iconPlataforma(row.plataforma || "");
  const precio = Number(row.precio || 0).toFixed(2);
  const semilla = `${row.clientId}:${row.idx}:${row.fechaRenovacion}`;

  const saludo = elegirVariado(REC_SALUDOS, semilla + ":s")(nombre);
  const cuerpo = elegirVariado(REC_CUERPOS_HOY, semilla + ":c")(plat, emoji);
  const cierre = elegirVariado(REC_CIERRES, semilla + ":z")();

  return `${saludo}\n\n${cuerpo}\n\n💰 Monto: *L${precio}*\n\n${cierre}`;
}

// WhatsApp Business (Android): los enlaces https://wa.me no permiten elegir
// de forma fiable entre WhatsApp normal y WhatsApp Business. Para este bot
// usamos un puente HTTPS propio que abre explícitamente el paquete Android
// com.whatsapp.w4b. Así los recordatorios de Sublicuentas van al Business.
//
// En Render puede sobreescribirse con WA_BUSINESS_BRIDGE_BASE_URL si cambia
// el dominio público de la API. RENDER_EXTERNAL_URL se usa automáticamente
// cuando está disponible.
const WA_BUSINESS_BRIDGE_BASE_URL = String(
  process.env.WA_BUSINESS_BRIDGE_BASE_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  process.env.PUBLIC_BASE_URL ||
  "https://sublicuentas-panel-api.onrender.com"
).trim().replace(/\/+$/, "");

function linkWhatsAppRecordatorio(row) {
  const tel = telefonoWhatsApp(row.telefono || "");
  if (!tel) return "";
  const texto = construirMensajeRecordatorio(row);
  const qs = new URLSearchParams({ phone: tel, text: texto });
  return `${WA_BUSINESS_BRIDGE_BASE_URL}/wa-business?${qs.toString()}`;
}

// Estado en memoria del flujo "uno a la vez" por chat+fecha. Mismo patrón
// que wizard/pending (global.__SUBLICUENTAS_...__) para que sobreviva a
// recargas del módulo sin perderse. No necesita Firestore: es un flujo
// corto, de una sola sesión de trabajo del vendedor.
const recordatoriosState = global.__SUBLICUENTAS_RECORDATORIOS__ =
  global.__SUBLICUENTAS_RECORDATORIOS__ || new Map();

function recordatoriosKey(chatId, dmy) { return `${chatId}:${dmy}`; }

async function prepararRecordatoriosPendientes(chatId, vendedorNombre, dmy) {
  const list = await obtenerRenovacionesPorFecha(dmy, vendedorNombre);
  const pendientes = list.filter((x) => telefonoWhatsApp(x.telefono || ""));
  if (!pendientes.length) return 0;
  recordatoriosState.set(recordatoriosKey(chatId, dmy), {
    items: pendientes, indice: 0, enviados: 0, omitidos: 0,
  });
  return pendientes.length;
}

async function enviarAvisoRecordatoriosPendientes(chatId, vendedorNombre) {
  if (!VENDEDORES_PILOTO_RECORDATORIOS.has(normTxt(vendedorNombre))) return false;
  const { dmy } = getTimePartsNow();
  const total = await prepararRecordatoriosPendientes(chatId, vendedorNombre, dmy);
  if (!total) return false;
  try {
    await bot.sendMessage(String(chatId),
      `📲 Tienes *${total}* cliente(s) para recordarles su renovación de hoy por WhatsApp.`,
      { parse_mode: "Markdown", reply_markup: { inline_keyboard: [[
        { text: `📲 Empezar a enviar recordatorios (${total} pendientes)`, callback_data: `rec:start:${dmy}` },
      ]] } }
    );
    return true;
  } catch (e) { logErr("recordatorios:aviso", e); return false; }
}

function tarjetaRecordatorio(dmy, estado) {
  const row = estado.items[estado.indice];
  const restantes = estado.items.length - estado.indice;
  const link = linkWhatsAppRecordatorio(row);
  const plat = humanPlataforma(row.plataforma || "");
  const emoji = iconPlataforma(row.plataforma || "");
  // ✅ El mensaje va dentro de un bloque de código (```): dentro de un
  // bloque, Telegram no interpreta *, _ como formato, así que el asterisco
  // de negrita del mensaje al cliente no choca con el Markdown del panel.
  const txt =
    `Recordatorio ${estado.indice + 1} de ${estado.items.length}\n\n` +
    `${emoji} *${escMD(row.nombrePerfil || "Sin nombre")}* — ${escMD(plat)}\n` +
    `📱 ${escMD(row.telefono || "-")} · vence *hoy*\n\n` +
    "💬 Mensaje que se va a mandar:\n```\n" + construirMensajeRecordatorio(row) + "\n```";
  const kb = [];
  if (link) kb.push([{ text: "🟢 Abrir WhatsApp Business y enviar", url: link }]);
  kb.push([
    { text: "✅ Ya lo envié → siguiente", callback_data: `rec:next:${dmy}:e` },
    { text: "⏭️ Omitir, siguiente", callback_data: `rec:next:${dmy}:o` },
  ]);
  return { txt, kb, restantes };
}

async function enviarTxtRenovacionesDiarias7AM() {
  if (!hasRuntimeLock()) return { ok: false, error: "runtime_lock_disabled" };
  const { dmy } = getTimePartsNow();
  const adminIds = new Set(await accessControl.getSublicuentasRecipientChatIds());
  let enviadosRevendedores = 0;
  let enviadosAdmins = 0;

  // ✅ Enviar a todos los revendedores (incluyendo admins que sean vendedores)
  // Solo el TXT filtrado por su propio nombre de vendedor
  const revendedores = await getActiveRevendedoresLocal();
  const revendedoresEnviados = new Set();

  for (const rev of revendedores) {
    try {
      await enviarListaRenovacionesVendedor7AM(rev.telegramId, rev.nombre);
      const sent = await enviarTxtRenovacionesVendedorPro(rev.telegramId, rev.nombre);
      if (!sent) continue;
      revendedoresEnviados.add(normalizeTelegramIdLocal(rev.telegramId));
      enviadosRevendedores++;
      await db.collection("revendedores").doc(rev.id).set({ autoLastSent: dmy, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      await enviarAvisoRecordatoriosPendientes(rev.telegramId, rev.nombre);
    } catch (e) { logErr(`AutoTXT:revendedor:${rev.id}`, e); }
  }

  // 🔒 Solo Sublicuentas recibe el TXT GENERAL (con todos). Otros admins/revendedores reciben únicamente su propio TXT.
  try {
    for (const adminId of adminIds) {
      try {
        if (revendedoresEnviados.has(normalizeTelegramIdLocal(adminId))) continue;
        await enviarTxtRenovacionesAdminPro(adminId);
        enviadosAdmins++;
      } catch (e) { logErr(`AutoTXT:admin:${adminId}`, e); }
    }
  } catch (e) { logErr("AutoTXT:admins", e); }
  return { ok: true, fecha: dmy, revendedores: enviadosRevendedores, admins: enviadosAdmins };
}

// El disparo por minuto exacto fue retirado. La ejecución de 7AM se registra
// en Firestore mediante index_24_durable_scheduler.js y puede ocurrir después
// de las 7:00 si Render reinició o estuvo temporalmente fuera de línea.

// ===============================
// HARDEN
// ===============================
process.on("unhandledRejection", (reason) => { console.error("❌ unhandledRejection:", reason); });
process.on("uncaughtException", (err) => { console.error("❌ uncaughtException:", err); });
process.on("SIGINT", async () => { try { hardStopBot(); releaseRuntimeLock(); } catch (_) {} process.exit(0); });
process.on("SIGTERM", async () => { try { hardStopBot(); releaseRuntimeLock(); } catch (_) {} process.exit(0); });

console.log("✅ index_06_handlers actualizado");

module.exports = { enviarTxtRenovacionesDiarias7AM };

// El servidor HTTP y /health los abre index_08_api.js en el mismo Express.
// Así el bot no intenta ocupar PORT dos veces y las rutas /api y /rev quedan activas.
