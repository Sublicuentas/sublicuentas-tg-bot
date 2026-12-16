const { startBotPollingSafe, db, admin } = require("./index_01_core");
// R161 · Interruptores de la Fase 1 (unificar Bot + Panel API). Sin variables nuevas todo queda como antes.
const INFRA = require("./lib_infra_flags");
const FLAGS = INFRA.leerFlags();
console.log(INFRA.resumenArranque(FLAGS, INFRA.variablesFaltantes(process.env, FLAGS)));
const { startTelegramOutboxWorker } = require("./index_22_telegram_outbox");
const { startDurableScheduler } = require("./index_24_durable_scheduler");

require("./index_02_utils_roles");
require("./index_03_clientes_crm");
require("./index_04_inventario_correos");
const finanzasMenus = require("./index_05_finanzas_menus");
const handlers = require("./index_06_handlers");
require("./index_07_imap");
require("./index_09_api_auth");  // ✅ NUEVO: Módulo compartido de auth
require("./index_08_api");
require("./index_10_reportes_excel");  // ✅ NUEVO: Generador de reportes Excel
require("./index_11_clientes_excel");  // ✅ NUEVO: Generador de clientes Excel
const respaldoDiario = require("./index_29_respaldo_diario"); // 🗄️ Respaldo diario 11 PM (solo Sublicuentas y Relojes)

// Render puede dormir el servicio web después de varios minutos sin tráfico;
// por eso el primer login llegaba a tardar más de 20 segundos. Mientras este
// proceso esté activo, una petición pública cada 8 minutos mantiene caliente
// la API. La URL se puede cambiar desde PANEL_API_HEALTH_URL sin tocar código.
const PANEL_API_HEALTH_URL = String(
  process.env.PANEL_API_HEALTH_URL || "https://sublicuentas-panel-api.onrender.com/health"
).trim();

async function keepPanelApiAwake() {
  if (!PANEL_API_HEALTH_URL || typeof fetch !== "function") return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    await fetch(PANEL_API_HEALTH_URL, {
      cache: "no-store",
      signal: controller.signal,
      headers: { "User-Agent": "SublicuentasBot-KeepAlive/1.0" },
    });
  } catch (_) {
    // El keepalive nunca debe interrumpir el bot ni llenar el registro.
  } finally {
    clearTimeout(timeout);
  }
}

if (FLAGS.keepalivePanel) {
  const keepAliveInicial = setTimeout(keepPanelApiAwake, 5_000);
  const keepAliveRecurrente = setInterval(keepPanelApiAwake, 8 * 60 * 1000);
  keepAliveInicial.unref?.();
  keepAliveRecurrente.unref?.();
}

(async () => {
  // Auditoría Firestore: un listener por colección en vez de miles de lecturas completas repetidas.
  try { require("./index_30_espejo_firestore").iniciarEspejos(); } catch (e) { console.error("espejos", e?.message || e); }
  if (!FLAGS.tareasFondo) {
    console.log("⏸️ Tareas de fondo DESACTIVADAS (TAREAS_FONDO_ENABLED=0): sin outbox, programador ni consolidación.");
  } else {
  startTelegramOutboxWorker();
  try { require("./index_41_alianza_tg").iniciarAvisos(); } catch (e) { console.error("alianza_avisos_init", e?.message || e); } // R218 · avisos Publinexthn → Telegram

  // Consolidación de fichas duplicadas (mismo nombre + mismo teléfono).
  // Sublichat HQ y el bot responden "reinicie el bot para ejecutar la
  // consolidación segura" cuando encuentran duplicados, así que DEBE correr
  // al arrancar. Va en segundo plano para no retrasar el polling. La
  // migración Nanotech sigue siendo manual (npm run maintenance:migrations).
  const consolidacionArranque = setTimeout(async () => {
    try {
      const { consolidarClientesDuplicadosPorTelefono } = require("./index_19_consolidar_clientes_telefono");
      const r = await consolidarClientesDuplicadosPorTelefono({ db, admin });
      try { require("./index_01_core").cacheInvalidatePrefix?.("clientes:"); } catch (_) {}
      console.log("✅ Consolidación de fichas duplicadas:", JSON.stringify(r));
    } catch (e) {
      console.error("❌ Consolidación de fichas duplicadas:", e?.message || e);
    }
  }, 15_000);
  consolidacionArranque.unref?.();

  // Fase 2 · aviso push de cobros (7 AM hoy · 7 PM mañana), solo a teléfonos con push activo.
  const pushCobros = require("./index_35_push_cobros");
  const horaLocal = () => { const { getLocalParts } = require("./lib_hardening"); const { TZ } = require("./index_01_core"); return Number(getLocalParts(new Date(), TZ).hour); };
  startDurableScheduler([
    {
      id: "push_cobros_7am", type: "daily", hour: 7, minute: 0,
      run: ({ scheduledDateDMY }) => pushCobros.enviarPushCobros({ db, admin, tipo: "hoy", scheduledDateDMY, horaLimite: 12, horaActual: horaLocal() }),
    },
    {
      id: "push_cobros_7pm", type: "daily", hour: 19, minute: 0,
      run: ({ scheduledDateDMY }) => pushCobros.enviarPushCobros({ db, admin, tipo: "manana", scheduledDateDMY, horaLimite: 23, horaActual: horaLocal() }),
    },
    {
      id: "auto_txt_7am",
      type: "daily",
      hour: 7,
      minute: 0,
      run: async ({ scheduledDateDMY }) => {
        // Compatibilidad con el scheduler anterior: si hoy ya fue marcado en
        // config/dailyRun, no duplicar el envío durante el primer despliegue.
        try {
          const legacy = await db.collection("config").doc("dailyRun").get();
          if (legacy.exists && String(legacy.data()?.lastRun || "") === scheduledDateDMY) {
            return { ok: true, skippedLegacy: true };
          }
        } catch (_) {}
        const result = await handlers.enviarTxtRenovacionesDiarias7AM();
        if (result?.ok !== false) {
          await db.collection("config").doc("dailyRun").set({
            lastRun: scheduledDateDMY,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          }, { merge: true });
        }
        return result;
      },
    },
    {
      id: "alianza_publinexthn_8am", type: "daily", hour: 8, minute: 0, // R218 · vencimientos de 3 días y día de cierre del corte
      run: () => require("./index_41_alianza_tg").tareaDiaria(),
    },
    {
      id: "pagos_proveedor_8am", type: "daily", hour: 8, minute: 5, // R268 · Prime, extras VIP, cuentas madre y Spotify: 3 días, 1 día, hoy y vencidos
      run: () => { const { getLocalParts } = require("./lib_hardening"); const { TZ } = require("./index_01_core"); return require("./index_45_pagos_proveedor").tareaDiaria({ db, admin, hoy: getLocalParts(new Date(), TZ).ymd, enqueue: require("./index_22_telegram_outbox").enqueueTelegramJob, destinos: require("./lib_destinos_tg").getDestinoChatIds, push: require("./lib_push") }); },
    },
    {
      id: "recordatorios_11am",
      type: "daily",
      hour: 11,
      minute: 0,
      run: ({ scheduledDateDMY }) => finanzasMenus.enviarRecordatorios11AM(scheduledDateDMY),
    },
    {
      // Respaldo diario: reemplaza el Keep manual. Solo Sublicuentas y Relojes.
      id: "respaldo_diario_23",
      type: "daily",
      hour: 23,
      minute: 0,
      run: () => respaldoDiario.ejecutarRespaldoDiario(),
    },
    {
      id: "backup_dominical_21",
      type: "weekly",
      weekday: 0,
      hour: 21,
      minute: 0,
      maxCatchupDays: 6,
      run: ({ scheduledDateDMY }) => finanzasMenus.ejecutarBackupDominical(scheduledDateDMY),
    },
  ]);
  // R168 · Sala de Juntas: invitaciones y recordatorios de Telegram (solo en el proceso con tareas de fondo).
  try { require("./lib_sala_juntas").iniciar({ db, bot: require("./index_01_core").bot }); } catch (e) { console.error("R168 sala de juntas", e?.message || e); }
  // Panel API unificada: tareas que antes arrancaba server_api.js al escuchar el puerto.
  if (FLAGS.panelApiUnificada) { try { require("./server_api").iniciarTareasPanel(); } catch (e) { console.error("R161 tareas panel", e?.message || e); } }
  }

  if (FLAGS.pollingTelegram) await startBotPollingSafe();
  else console.log("⏸️ Telegram polling DESACTIVADO (TELEGRAM_POLLING_ENABLED=0). El bot no recibe mensajes en este servicio.");
})();
