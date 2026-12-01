// Il REGISTRO CONDIVISO di Forza Calcetti: voti iniziali, fiducia e correzioni alle partite.
// Sta in un Blob privato (un solo file, registro.json): tutti lo leggono, scrive solo chi ha il
// codice del gestore. Prima che esista, si parte da voti.json e correzioni.json pubblicati.
import { createHash } from "node:crypto";
import { get, put } from "@vercel/blob";

const FILE = "registro.json";
// SHA-256 del codice del gestore (lo stesso di app.js); il codice in chiaro non sta nel repo
const CODICE_SHA = "bd03e78c4045001b2d850c170e65398b0e47b951bf726e5ba5819f421d32d6ec";
const VOTO_MIN = 40, VOTO_MAX = 99;

async function leggiRegistro(origine) {
  const b = await get(FILE, { access: "private", useCache: false });
  if (b && b.statusCode === 200) return JSON.parse(await new Response(b.stream).text());
  // primo avvio: i file statici del sito
  const [v, c] = await Promise.all(["voti.json", "correzioni.json"].map(f =>
    fetch(`${origine}/${f}`, { cache: "no-store" }).then(r => (r.ok ? r.json() : {})).catch(() => ({}))));
  return { voti: v.voti || {}, fiducia: Number(v.fiducia) || 10, correzioni: c.partite || {}, aggiornato: null };
}

const pulisciVoti = v => Object.fromEntries(Object.entries(v || {})
  .map(([k, x]) => [String(k), Number(x)]).filter(([, x]) => x >= VOTO_MIN && x <= VOTO_MAX));

function pulisciCorrezioni(c) {
  const esito = x => (x === null || x === -1 || x === 0 || x === 1 ? x : undefined);
  const out = {};
  for (const [id, m] of Object.entries(c || {})) {
    const o = {};
    if (m && "esito" in m && esito(m.esito) !== undefined) o.esito = m.esito;
    for (const s of ["chiari", "scuri"])
      if (Array.isArray(m?.[s]) && m[s].length) o[s] = m[s].map(String);
    if (Object.keys(o).length) out[String(id)] = o;
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const origine = `https://${req.headers.host}`;
  try {
    if (req.method === "GET") return res.status(200).json(await leggiRegistro(origine));
    if (req.method !== "POST") return res.status(405).json({ errore: "metodo non ammesso" });

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const sha = createHash("sha256").update(String(body.codice || "")).digest("hex");
    if (sha !== CODICE_SHA) return res.status(401).json({ errore: "codice sbagliato" });
    if (body.verifica) return res.status(200).json({ ok: true });   // «Sblocca modifica»: solo il controllo

    // si aggiorna solo la parte mandata: salvare i voti non tocca le correzioni e viceversa
    const reg = await leggiRegistro(origine);
    if ("voti" in body) reg.voti = pulisciVoti(body.voti);
    if ("fiducia" in body) reg.fiducia = Math.min(30, Math.max(3, Number(body.fiducia) || 10));
    if ("correzioni" in body) reg.correzioni = pulisciCorrezioni(body.correzioni);
    reg.aggiornato = new Date().toISOString();
    await put(FILE, JSON.stringify(reg, null, 2), {
      access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json",
    });
    return res.status(200).json(reg);
  } catch (e) {
    return res.status(500).json({ errore: String(e.message || e) });
  }
}
