"use strict";
// R267 · Buscador del bot: también encuentra a los clientes de Diana (Publinexthn).
// Solo admin (lo llama resolverBusquedaAdmin). Solo para ver: plataforma, correo, perfil, vence y lo que Diana paga
// según su tabla. NUNCA muestra claves ni PIN. Misma tabla que Sublichat HQ (api/alianza.js › TABLA_DIANA).
const COL = { CLI: "alianza_clientes", ALZ: "alianzas" };
const MARCAS = { publinexthn: "Publinexthn" };
const TABLA = [
  { k: "vip75", c: 7500, u: "mes" }, { k: "vip80", c: 8000, u: "mes" },
  { k: "disney", c: 3000, u: "mes", re: /disney/ }, { k: "hbo", c: 3000, u: "mes", re: /hbo|^max\b/ },
  { k: "prime", c: 5000, u: "mes", re: /prime|amazon/ }, { k: "paramount", c: 5000, u: "mes", re: /paramount/ },
  { k: "crunchyroll", c: 3000, u: "mes", re: /crunchy/ }, { k: "vix", c: 5000, u: "plan 3 meses", re: /\bvix\b/ },
  { k: "viki", c: 6000, u: "mes", re: /viki/ },
  { k: "oleada3", c: 12000, u: "mes", re: /oleada.*(3|tres)/ }, { k: "oleada1", c: 6500, u: "mes", re: /oleada/ },
  { k: "icomplay", c: 10000, u: "mes", re: /icomplay|icom/ }, { k: "lion", c: 15000, u: "mes", re: /lion/ },
  { k: "stella", c: 13000, u: "mes", re: /stella/ }, { k: "spotify", c: 8000, u: "mes", re: /spotify/ },
  { k: "canva", c: 3000, u: "mes", re: /canva/ },
  { k: "office2021", c: 20000, u: "activación", re: /office.*2021|2021/ }, { k: "m365", c: 25000, u: "activación", re: /microsoft|365|office/ },
  { k: "mcafee3", c: 30000, u: "activación", re: /mcafee.*(3|tres)/ }, { k: "mcafee1", c: 15000, u: "activación", re: /mcafee|antivirus/ },
  { k: "duolingo", c: 5000, u: "mes", re: /duolingo/ }, { k: "openenglish", c: 11000, u: "activación", re: /open\s*english/ },
  { k: "gemini", c: 6900, u: "mes", re: /gemini/ }, { k: "chatgpt", c: 6900, u: "mes", re: /chat\s*gpt|openai/ },
  { k: "elevenreader", c: 2000, u: "mes", re: /eleven/ },
];
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\+/g, " ").replace(/\s+/g, " ").trim();
const esVip = (p) => /vipnetflix|netflix.*vip|vip.*netflix/.test(norm(p).replace(/\s/g, "") ) || /netflix.*vip|vip.*netflix/.test(norm(p));
const L = (c) => `L${Number.isInteger(c / 100) ? c / 100 : (c / 100).toFixed(2)}`;

function productoTabla(overrides, plat, costoVip) {
  const t = TABLA.map((x) => ({ ...x, c: Number.isInteger(overrides?.[x.k]?.c) ? overrides[x.k].c : x.c }));
  if (esVip(plat)) return t.find((x) => x.k === ((costoVip ?? 7500) >= 7600 ? "vip80" : "vip75"));
  const n = norm(plat);
  if (/netflix/.test(n)) return null;
  return t.find((x) => x.re && x.re.test(n)) || null;
}

let cache = { at: 0, aid: "", docs: [], alz: {} };
async function cargar(db, aid) {
  if (cache.aid === aid && Date.now() - cache.at < 60000) return cache;
  const [cs, alz] = await Promise.all([db.collection(COL.CLI).where("allianceId", "==", aid).get(), db.collection(COL.ALZ).doc(aid).get()]);
  cache = { at: Date.now(), aid, docs: cs.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })), alz: (alz.exists && alz.data()) || {} };
  return cache;
}

async function buscar(db, q, { aid = "publinexthn", max = 8 } = {}) {
  const t = norm(q), dig = String(q || "").replace(/\D/g, "");
  if (t.length < 2 && dig.length < 7) return [];
  const { docs } = await cargar(db, aid);
  const palabras = t.split(" ").filter(Boolean);
  return docs.filter((c) => c.estado !== "inactivo").filter((c) => {
    const nom = norm(`${c.nombre || ""} ${c.codigo || ""}`);
    if (palabras.length && palabras.every((w) => nom.includes(w))) return true;
    if (dig.length >= 7 && String(c.telefono || "").replace(/\D/g, "").endsWith(dig.slice(-8))) return true;
    return t.includes("@") && (c.servicios || []).some((s) => norm(s.correo) === t);
  }).slice(0, max);
}

function fichaTexto(c, alz, { esc = (x) => String(x) } = {}) {
  const ov = alz.preciosDiana || {}, porCuenta = alz.costosCuenta || {};
  let total = 0;
  const lineas = (c.servicios || []).filter((s) => s && (s.plataformaNombre || s.plataforma)).map((s) => {
    const plat = s.plataformaNombre || s.plataforma;
    const t = productoTabla(ov, plat, null);
    const nuestra = !!s.inventarioId, completa = s.origenEntrega === "cuenta_completa";
    const paga = completa ? "cuenta completa de Diana (la paga entera)" : t ? `Diana paga ${L(t.c)}${t.u === "mes" ? "/mes" : " por " + t.u}` : "fuera de la tabla";
    if (nuestra && t && t.u === "mes") total += t.c;
    return [`📺 *${esc(plat)}*${s.perfil ? ` · perfil ${esc(s.perfil)}` : ""}`,
      s.correo ? `   ✉️ ${esc(s.correo)}` : "   ✉️ sin cuenta asignada",
      `   📅 Vence: ${esc(s.fechaRenovacion || "—")}`,
      `   ${nuestra ? "📌 Cuenta Sublicuentas (puesto ocupado)" : s.correo ? "🔸 Cuenta de Diana / sin amarrar" : "—"} · ${esc(paga)}`].join("\n");
  });
  void porCuenta;
  return [`🚀 *${esc(MARCAS[c.allianceId] || "Publinexthn")}* · ${esc(c.codigo || "")} *${esc(c.nombre || "")}*`, ...(c.telefono ? [`📱 ${esc(c.telefono)}`] : []), "",
    ...(lineas.length ? lineas : ["Sin servicios."]),
    ...(total ? ["", `💰 En cuentas Sublicuentas Diana paga *${L(total)}/mes* (entra a su corte del 15 o fin de mes).`] : []),
    "", "_Cliente de Diana: se edita en Sublichat HQ › Alianzas › Publinexthn._"].join("\n");
}

// R283 · Clientes de Diana que están en UNA cuenta del inventario (mismo correo y misma plataforma), para que salgan en
// «Clientes en esta cuenta» aunque su puesto se haya borrado del inventario. Sin caché: es para reparar.
const familia = (p) => { const n = norm(p).replace(/[^a-z0-9]/g, ""); return ["netflix", "disney", "hbo", "max", "prime", "paramount", "crunchyroll", "vix", "spotify", "youtube", "universal", "viki", "apple", "canva", "deezer", "oleada", "iptv"].find((f) => n.includes(f)) || n; };
async function enCuenta(db, correo, plataforma, { aid = "publinexthn" } = {}) {
  const co = norm(correo), fa = familia(plataforma);
  if (!co.includes("@")) return [];
  const cs = await db.collection(COL.CLI).where("allianceId", "==", aid).get();
  const out = [];
  cs.docs.forEach((d) => { const c = d.data() || {}; if (c.allianceId !== aid || c.estado === "inactivo") return;
    (c.servicios || []).forEach((s, idx) => { if (!s || norm(s.correo) !== co || familia(s.plataformaNombre || s.plataforma) !== fa) return;
      if (s.inventarioId || s.origenCuenta === "sublicuentas" || s.origenEntrega === "sublicuentas") out.push({ clienteDocId: d.id, codigo: c.codigo || "", nombre: c.nombre || "", perfil: s.perfil || "", pin: s.pinPerfil || "", idx, compraId: s.compraId || "", inventarioId: s.inventarioId || "", fid: `alz_${aid}_${d.id}`, marca: MARCAS[aid] || aid }); }); });
  return out;
}
module.exports = { buscar, fichaTexto, productoTabla, cargar, enCuenta, familia, _reset: () => { cache = { at: 0, aid: "", docs: [], alz: {} }; } };
