// lib_sorteo_temas.js · COPIA FIEL de Sublichat HQ sorteo-temas.js (R229): temas, emojis y premios de los sorteos.
/* R229 · Temas, emojis y tipos de premio de los SORTEOS — un solo archivo para Sublichat HQ (Sorteos de Sublicuentas
   y Finanzas › Alianzas), el portal de Publinexthn (web y APK) y la ficha del cliente.
   Diseño blanco y limpio: cada tema es un color sólido + emojis (sin degradados).
   En el navegador queda en window.SubliSorteoTemas; en Node (pruebas y servidor) con require(). */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (raiz) raiz.SubliSorteoTemas = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const TEMAS = Object.freeze({
    clasico: { nombre: 'Clásico', emoji: '🎟️', color: '#E2231A', adornos: ['🎟️', '✨', '🎁'] },
    navidad: { nombre: 'Navidad', emoji: '🎄', color: '#15803D', adornos: ['🎄', '🎅', '❄️', '🎁'] },
    fiesta: { nombre: 'Fiesta', emoji: '🎉', color: '#7C3AED', adornos: ['🎉', '🎊', '🥳', '✨'] },
    cine: { nombre: 'Cine y series', emoji: '🍿', color: '#BE123C', adornos: ['🍿', '🎬', '📺', '⭐'] },
    vip: { nombre: 'VIP dorado', emoji: '👑', color: '#B45309', adornos: ['👑', '💎', '⭐', '✨'] },
    verano: { nombre: 'Verano', emoji: '🏖️', color: '#0891B2', adornos: ['🏖️', '☀️', '🌴', '🍹'] },
    futbol: { nombre: 'Fútbol', emoji: '⚽', color: '#166534', adornos: ['⚽', '🏆', '🥅', '🔥'] },
    amor: { nombre: 'Amor y amistad', emoji: '💝', color: '#DB2777', adornos: ['💝', '💖', '🌹', '✨'] },
    halloween: { nombre: 'Halloween', emoji: '🎃', color: '#EA580C', adornos: ['🎃', '👻', '🦇', '🍬'] },
    anio_nuevo: { nombre: 'Año nuevo', emoji: '🥂', color: '#1D4ED8', adornos: ['🥂', '🎆', '🕛', '✨'] }
  });
  const EMOJIS = Object.freeze(['🎟️', '🎁', '🎉', '🏆', '🍿', '🎬', '📺', '👑', '💎', '⭐', '🔥', '🎄', '🎅', '❄️', '⚽', '💝', '🎃', '🥂', '🚀', '💸', '🏷️', '🗓️', '📱', '🎮']);
  // Premios de todo tipo: cuentas/perfiles de cualquier plataforma, descuentos, días extra, combos o algo personalizado.
  const TIPOS_PREMIO = Object.freeze({
    cuenta: { emoji: '📺', nombre: 'Cuenta o perfil de streaming', valor: 'Meses', usaPlataforma: true },
    descuento_porcentaje: { emoji: '％', nombre: 'Descuento en porcentaje', valor: '% de descuento' },
    descuento_fijo: { emoji: '🏷️', nombre: 'Descuento fijo (L)', valor: 'Lempiras de descuento' },
    dias_extra: { emoji: '🗓️', nombre: 'Días extra de servicio', valor: 'Días', usaPlataforma: true },
    combo: { emoji: '🎁', nombre: 'Combo de plataformas', valor: 'Meses', usaPlataforma: true },
    personalizado: { emoji: '✨', nombre: 'Premio personalizado', valor: '' }
  });
  const PLATAFORMAS = Object.freeze(['Netflix', 'Netflix VIP', 'Disney+ Premium', 'HBO Max Standard', 'HBO Max Platinum', 'Prime Video', 'Crunchyroll', 'Paramount+', 'Spotify', 'YouTube Premium', 'Vix', 'Deezer', 'IPTV', 'Canva', 'Gemini Pro']);

  const RE_EMOJI = /\p{Extended_Pictographic}|[％]/u;
  const limpiar = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001F<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  /** Emoji elegido (1–3 emojis, sin texto). Vacío si no es válido. */
  function emojiValido(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || s.length > 16 || !RE_EMOJI.test(s)) return '';
    return /[\p{L}\p{N}<>"'&]/u.test(s.replace(/[️‍]/g, '')) ? '' : s;
  }
  const temaValido = (v) => (Object.prototype.hasOwnProperty.call(TEMAS, String(v || '')) ? String(v) : 'clasico');
  const tipoValido = (v) => (Object.prototype.hasOwnProperty.call(TIPOS_PREMIO, String(v || '')) ? String(v) : (String(v || '') === 'perfil' ? 'cuenta' : 'personalizado'));
  /** Estilo del sorteo (lo guarda el servidor). */
  function estilo(raw = {}) { const tema = temaValido(raw.tema); return { tema, emoji: emojiValido(raw.emoji) || TEMAS[tema].emoji }; }
  /** Premio de cualquier tipo (lo guarda el servidor). El nombre se arma solo si viene vacío. */
  function premio(raw = {}) {
    const tipo = tipoValido(raw.tipo), T = TIPOS_PREMIO[tipo];
    const valor = T.valor ? Math.max(0, Math.min(tipo === 'descuento_porcentaje' ? 100 : 100000, Math.round(Number(raw.valor) || 0))) : 0;
    const plataforma = T.usaPlataforma ? limpiar(raw.plataforma, 60) : '';
    const out = { tipo, valor, plataforma, nombre: limpiar(raw.nombre, 100), descripcion: limpiar(raw.descripcion, 300) };
    if (!out.nombre) out.nombre = etiquetaPremio(out);
    return out;
  }
  function etiquetaPremio(p = {}) {
    const tipo = tipoValido(p.tipo), v = Number(p.valor) || 0, pl = limpiar(p.plataforma, 60);
    if (tipo === 'cuenta' && v) return `${v} mes${v === 1 ? '' : 'es'} de ${pl || 'streaming'}`;
    if (tipo === 'combo' && v) return `Combo ${pl || 'de plataformas'} · ${v} mes${v === 1 ? '' : 'es'}`;
    if (tipo === 'descuento_porcentaje' && v) return `${v}% de descuento`;
    if (tipo === 'descuento_fijo' && v) return `L${v.toLocaleString('es-HN')} de descuento`;
    if (tipo === 'dias_extra' && v) return `${v} días extra${pl ? ' de ' + pl : ''}`;
    return limpiar(p.nombre, 100) || TIPOS_PREMIO[tipo].nombre;
  }
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------- navegador: estilos + tarjeta + controles
  const CSS = `.sst-card{position:relative;overflow:hidden;background:#fff;border:1px solid #ECE7E1;border-radius:18px;padding:16px 16px 14px;color:#1F1B18;--sst:#E2231A}
.sst-card:before{content:"";position:absolute;left:0;top:0;right:0;height:6px;background:var(--sst)}
.sst-adornos{position:absolute;right:10px;top:12px;display:flex;gap:4px;font-size:18px;opacity:.9;pointer-events:none}
.sst-tag{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--sst);color:var(--sst);border-radius:999px;padding:3px 10px;font-size:11px;font-weight:800;letter-spacing:.02em;background:#fff}
.sst-tit{display:flex;align-items:center;gap:10px;margin:10px 0 4px;font-size:18px;font-weight:800;line-height:1.2}
.sst-emoji{display:grid;place-items:center;width:44px;height:44px;flex:0 0 44px;border-radius:14px;background:#F7F4F0;font-size:24px}
.sst-premio{display:flex;align-items:center;gap:10px;margin-top:10px;border:1px dashed var(--sst);border-radius:14px;padding:10px 12px;background:#fff}
.sst-premio b{display:block;font-size:14px}.sst-premio small{display:block;color:#6B635B;font-size:12px}
.sst-premio i{font-style:normal;font-size:22px}
.sst-fechas{margin-top:8px;color:#6B635B;font-size:12px}
.sst-desc{margin:8px 0 0;color:#3D3631;font-size:13px;white-space:pre-line}
.sst-pick{display:flex;flex-wrap:wrap;gap:6px}
.sst-pick button{min-width:38px;height:38px;border:1px solid #E5DFD8;border-radius:12px;background:#fff;font-size:18px;cursor:pointer;padding:0 8px;color:#1F1B18}
.sst-pick button[aria-pressed="true"]{border-color:var(--sst,#E2231A);box-shadow:0 0 0 2px var(--sst,#E2231A) inset}
.sst-pick.temas button{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700}
.sst-pick.temas button i{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--c)}`;
  function ponerCss(doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || d.getElementById('sst-css')) return;
    const st = d.createElement('style'); st.id = 'sst-css'; st.textContent = CSS; d.head.appendChild(st);
  }
  /** Tarjeta de vista previa (lista y formulario). s = { titulo, descripcion, tema, emoji, premio, fechaInicio, fechaFin, etiqueta } */
  function tarjetaHtml(s = {}, opts = {}) {
    const e = estilo(s), T = TEMAS[e.tema], p = premio(s.premio || {});
    const tp = TIPOS_PREMIO[p.tipo];
    const fechas = s.fechaInicio || s.fechaFin ? `<div class="sst-fechas">🗓️ ${esc(opts.fecha ? opts.fecha(s.fechaInicio) : s.fechaInicio || '')} – ${esc(opts.fecha ? opts.fecha(s.fechaFin) : s.fechaFin || '')}</div>` : '';
    return `<div class="sst-card sst-${esc(e.tema)}" style="--sst:${T.color}">
      <div class="sst-adornos" aria-hidden="true">${T.adornos.slice(0, 3).map((a) => `<span>${a}</span>`).join('')}</div>
      <span class="sst-tag">${T.emoji} ${esc(opts.etiqueta || T.nombre)}</span>
      <div class="sst-tit"><span class="sst-emoji">${e.emoji}</span><span>${esc(s.titulo || 'Título del sorteo')}</span></div>
      <div class="sst-premio"><i>${tp.emoji}</i><div><b>${esc(p.nombre)}</b><small>${esc(p.descripcion || tp.nombre)}</small></div></div>
      ${fechas}${s.descripcion ? `<p class="sst-desc">${esc(s.descripcion)}</p>` : ''}${opts.pie || ''}</div>`;
  }
  /** Controles del formulario: emojis, temas y premio. ids con prefijo para no chocar. */
  function controlesHtml(s = {}, px = 'sst', opts = {}) {
    const e = estilo(s), p = premio(s.premio || {});
    if (opts.soloEstilo) return `<div class="sst-ctl solo" data-sst-px="${esc(px)}">
      <div class="${px}-campo"><span>Tema</span><div class="sst-pick temas" id="${px}Temas">${Object.entries(TEMAS).map(([k, t]) => `<button type="button" data-tema="${k}" aria-pressed="${k === e.tema}" style="--c:${t.color}"><i></i>${t.emoji} ${esc(t.nombre)}</button>`).join('')}</div></div>
      <div class="${px}-campo"><span>Emoji del sorteo</span><div class="sst-pick" id="${px}Emojis">${EMOJIS.map((x) => `<button type="button" data-emoji="${x}" aria-pressed="${x === e.emoji}">${x}</button>`).join('')}</div></div></div>`;
    return `<div class="sst-ctl" data-sst-px="${esc(px)}">
      <div class="${px}-campo"><span>Tema</span><div class="sst-pick temas" id="${px}Temas">${Object.entries(TEMAS).map(([k, t]) => `<button type="button" data-tema="${k}" aria-pressed="${k === e.tema}" style="--c:${t.color}"><i></i>${t.emoji} ${esc(t.nombre)}</button>`).join('')}</div></div>
      <div class="${px}-campo"><span>Emoji del sorteo</span><div class="sst-pick" id="${px}Emojis">${EMOJIS.map((x) => `<button type="button" data-emoji="${x}" aria-pressed="${x === e.emoji}">${x}</button>`).join('')}</div></div>
      <div class="${px}-campo"><span>Tipo de premio</span><select id="${px}Tipo">${Object.entries(TIPOS_PREMIO).map(([k, t]) => `<option value="${k}"${k === p.tipo ? ' selected' : ''}>${t.emoji} ${esc(t.nombre)}</option>`).join('')}</select></div>
      <div class="${px}-campo" id="${px}ValorBox"><span id="${px}ValorTxt">${esc(TIPOS_PREMIO[p.tipo].valor || 'Valor')}</span><input id="${px}Valor" type="number" min="0" inputmode="numeric" value="${p.valor || ''}"></div>
      <div class="${px}-campo" id="${px}PlatBox"><span>Plataforma o cuenta</span><input id="${px}Plat" list="${px}PlatList" maxlength="60" value="${esc(p.plataforma)}" placeholder="Netflix VIP, Disney+ Premium…"><datalist id="${px}PlatList">${PLATAFORMAS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
    </div>`;
  }
  /** Conecta los controles dentro de raiz; alCambiar() se llama en cada cambio (para la vista previa). */
  function conectar(raiz, px = 'sst', alCambiar = () => {}) {
    const q = (id) => raiz.querySelector('#' + px + id);
    let tema = (raiz.querySelector(`#${px}Temas [aria-pressed="true"]`) || {}).dataset?.tema || 'clasico';
    let emoji = (raiz.querySelector(`#${px}Emojis [aria-pressed="true"]`) || {}).dataset?.emoji || TEMAS[tema].emoji;
    const conPremio = !!q('Tipo');
    const sync = () => {
      if (conPremio) { const T = TIPOS_PREMIO[tipoValido(q('Tipo').value)]; q('ValorBox').hidden = !T.valor; q('ValorTxt').textContent = T.valor || 'Valor'; q('PlatBox').hidden = !T.usaPlataforma; }
      raiz.style.setProperty('--sst', TEMAS[tema].color); alCambiar({ tema, emoji, color: TEMAS[tema].color });
    };
    raiz.querySelectorAll(`#${px}Temas [data-tema]`).forEach((b) => b.addEventListener('click', () => {
      const antes = TEMAS[tema].emoji; tema = b.dataset.tema;
      raiz.querySelectorAll(`#${px}Temas [data-tema]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (emoji === antes) { emoji = TEMAS[tema].emoji; raiz.querySelectorAll(`#${px}Emojis [data-emoji]`).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.emoji === emoji))); }
      sync();
    }));
    raiz.querySelectorAll(`#${px}Emojis [data-emoji]`).forEach((b) => b.addEventListener('click', () => { emoji = b.dataset.emoji; raiz.querySelectorAll(`#${px}Emojis [data-emoji]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); sync(); }));
    if (conPremio) ['Tipo', 'Valor', 'Plat'].forEach((k) => { q(k).addEventListener('input', sync); q(k).addEventListener('change', sync); });
    sync();
    return { valores: () => ({ tema, emoji, premio: conPremio ? { tipo: q('Tipo').value, valor: Number(q('Valor').value) || 0, plataforma: q('Plat').value } : {} }) };
  }
  return { TEMAS, EMOJIS, TIPOS_PREMIO, PLATAFORMAS, emojiValido, temaValido, tipoValido, estilo, premio, etiquetaPremio, tarjetaHtml, controlesHtml, conectar, ponerCss, CSS };
});
