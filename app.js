// Forza Calcetti — legge le partite dall'app del gruppo (SOLA LETTURA). Voti iniziali, fiducia e
// correzioni stanno nel REGISTRO CONDIVISO (/api/registro): li vedono tutti, li cambia il gestore.
const DB_URL = "https://calcetti-1ebd7-default-rtdb.europe-west1.firebasedatabase.app/.json";
const API = "/api/registro";

const VOTO_MIN = 40, VOTO_MAX = 99;
// solo il gestore modifica il registro: la porta è un codice, verificato DAL SERVER a ogni
// salvataggio; qui resta solo sul telefono del gestore, per non doverlo riscrivere ogni volta
const K_CODICE = "forzacalcetti.codice";
// ⭐ voti e correzioni NON si leggono più dal browser: chi aveva salvato i suoi li ignora
// (erano il motivo per cui ognuno vedeva una classifica diversa)
const st = { giocatori: {}, partite: [], partiteBase: [], partiteTutte: [], baseById: {},
             voti: {}, fiducia: 10, corrSito: {}, corrBozza: {}, sbloccato: false, aggiornato: null,
             registroOk: false, salvando: false,
             stima: null, scelti: new Set(), aperte: new Set(), vista: "classifica", sel: null };

function leggi(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } }
function scrivi(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch {} }
st.sbloccato = !!leggi(K_CODICE, null);
st.bozza = { ...st.voti };
st.fidBozza = st.fiducia;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nome = id => st.giocatori[id]?.nome || id;
const pct = x => Math.round(100 * x) + "%";
const segno = (x, dec = 0) => { const v = Math.abs(x).toFixed(dec); return (Number(v) === 0 ? "" : x > 0 ? "+" : "−") + v; };

// ⭐ Il REGISTRO CONDIVISO: voti, fiducia e correzioni alle partite, uguali per tutti.
async function leggiRegistro() {
  try {
    const r = await fetch(API, { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    applicaRegistro(await r.json());
    st.registroOk = true;
  } catch { st.registroOk = false; }
}
function applicaRegistro(d) {
  st.voti = pulisci(d.voti || {});
  st.fiducia = Number(d.fiducia) || 10;
  st.corrSito = d.correzioni || {};
  st.aggiornato = d.aggiornato || null;
  st.bozza = { ...st.voti }; st.fidBozza = st.fiducia;
}
// Scrive sul registro (solo una parte: { voti, fiducia } oppure { correzioni }). Il codice lo
// controlla il server; se è sbagliato si dimentica e la modifica si richiude.
async function scriviRegistro(parte) {
  const codice = leggi(K_CODICE, null);
  if (!codice) throw new Error("serve il codice del gestore: «Sblocca modifica»");
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" },
                               body: JSON.stringify({ codice, ...parte }) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { scrivi(K_CODICE, null); st.sbloccato = false; throw new Error("codice sbagliato"); }
  if (!r.ok) throw new Error(d.errore || "HTTP " + r.status);
  applicaRegistro(d);
}

// un esito che non è -1/0/1 (es. "sospesa") non è un risultato: resta «non deciso»
const normEsito = x => { const n = Number(x); return x !== null && x !== "" && (n === -1 || n === 0 || n === 1) ? n : null; };

function applicaCorrezioni(lista, corr) {
  lista.forEach(m => {
    const c = corr[m.id];
    if (!c) return;
    m.correzione = true;
    if (Array.isArray(c.chiari) && c.chiari.length) m.chiari = [...c.chiari];
    if (Array.isArray(c.scuri) && c.scuri.length) m.scuri = [...c.scuri];
    if ("esito" in c) m.esito = normEsito(c.esito);
  });
}

function costruisciPartite() {
  st.partiteTutte = st.partiteBase.map(m => ({ ...m, esito: normEsito(m.esito), chiari: [...m.chiari], scuri: [...m.scuri] }));
  applicaCorrezioni(st.partiteTutte, st.corrSito);
  st.partite = st.partiteTutte.filter(m => m.esito !== null);   // il modello vede solo le partite finite
  st.baseById = Object.fromEntries(st.partiteBase.map(m => [m.id, m]));
}

async function carica() {
  await leggiRegistro();
  $("#stato").textContent = "Carico le partite…";
  $("#stato").classList.remove("err");
  try {
    const r = await fetch(DB_URL, { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = await r.json() || {};
    st.giocatori = d.giocatori || {};
    st.partiteBase = Object.entries(d.partite || {}).map(([id, m]) => ({ id, ...m }))
      .filter(m => Array.isArray(m.chiari) && Array.isArray(m.scuri))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    costruisciPartite();
    aggiornaStato();
    $("#ricarica").onclick = e => { e.preventDefault(); carica(); };
    ricalcola();
  } catch (e) {
    $("#stato").textContent = "Non riesco a leggere le partite (" + e.message + ").";
    $("#stato").classList.add("err");
  }
}

function aggiornaStato() {
  const ultima = st.partite.length ? st.partite[st.partite.length - 1].data : "—";
  $("#stato").innerHTML = `${st.partite.length} partite, ${Object.keys(st.giocatori).length} giocatori · ultima ${esc(ultima)} ·
    <a href="#" id="ricarica" style="color:inherit">ricarica</a>`;
  $("#ricarica").onclick = e => { e.preventDefault(); carica(); };
}

function ricalcola() {
  const ids = Object.keys(st.giocatori);
  st.stima = stimaForza(st.partite, ids, { base: st.voti, fiducia: st.fiducia });
  st.stimaPari = stimaForza(st.partite, ids, { base: {}, fiducia: FIDUCIA_PARI });
  disegnaVoti();
  disegnaClassifica();
  disegnaPari();
  disegnaPartite();
  disegnaGiocatore();
  disegnaSquadre();
}

function vps(id) {
  let v = 0, p = 0, s = 0;
  st.partite.forEach(m => {
    const c = m.chiari.includes(id), sc = m.scuri.includes(id);
    if (!c && !sc) return;
    const e = Number(m.esito);
    if (e === 0) p++; else if ((e === 1) === c) v++; else s++;
  });
  return `${v}-${p}-${s}`;
}

// ---------- VOTI INIZIALI ----------
// ⭐ Si modifica una BOZZA; la classifica usa i voti solo dopo «Salva». Ordine alfabetico fisso:
// le righe non si muovono mai mentre si scrive.
const pulisci = v => Object.fromEntries(Object.entries(v).filter(([, x]) => x >= VOTO_MIN && x <= VOTO_MAX));
const uguali = () => JSON.stringify(pulisci(st.bozza)) === JSON.stringify(pulisci(st.voti)) && st.fidBozza === st.fiducia;

function statoVoti(msg) {
  const el = $("#stato-voti");
  if (msg) { el.innerHTML = msg; return; }
  const n = Object.keys(pulisci(st.voti)).length;
  const quando = st.aggiornato ? ` · aggiornati il ${new Date(st.aggiornato).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}` : "";
  if (!st.registroOk) el.innerHTML = `<span class="giu">Non riesco a leggere i voti condivisi: tutti partono da 75.</span>`;
  else if (!st.sbloccato) el.innerHTML = `${n} giocatori con un voto${quando} · uguali per tutti. Li cambia il gestore: «Sblocca modifica».`;
  else el.innerHTML = st.salvando ? `Salvo…`
    : uguali() ? `<span class="salvato">✓ Salvato per tutti</span> · ${n} giocatori con un voto${quando}`
    : `<span class="modificato">● Modifiche non salvate</span>`;
  const ro = !st.sbloccato || !st.registroOk;
  $("#salva").disabled = $("#annulla").disabled = ro || st.salvando || uguali();
}

function spiegaFiducia() {
  const k = OVR_SCALA / 2 * (st.fidBozza / OVR_SCALA) ** 2;
  $("#fiducia-spiega").textContent = `ogni partita sposta un giocatore al massimo di ±${(2 * k).toFixed(1)} punti`;
}

function disegnaVoti() {
  const tb = $("#tab-voti tbody");
  const ordinati = Object.keys(st.giocatori).sort((a, b) => nome(a).localeCompare(nome(b)));
  const ovr = Object.fromEntries((st.stima?.giocatori || []).map(g => [g.id, g]));
  const pres = id => st.partite.filter(m => m.chiari.includes(id) || m.scuri.includes(id)).length;
  tb.innerHTML = ordinati.map(id => `<tr>
      <td class="nome" style="cursor:default">${esc(nome(id))}</td>
      <td><input type="number" step="1" min="${VOTO_MIN}" max="${VOTO_MAX}" placeholder="75" data-id="${esc(id)}"
        value="${st.bozza[id] ?? ""}" class="${(st.bozza[id] ?? "") !== (st.voti[id] ?? "") ? "cambiato" : ""}"></td>
      <td class="forza">${ovr[id] ? Math.round(ovr[id].punti) : "—"}</td>
      <td class="muted hide-s">${pres(id)}</td></tr>`).join("");
  tb.querySelectorAll("input").forEach(inp => {
    inp.oninput = () => {
      const v = inp.value.trim(), n = Number(v), id = inp.dataset.id;
      if (v === "") delete st.bozza[id];
      else if (n >= VOTO_MIN && n <= VOTO_MAX) st.bozza[id] = n;
      // un numero a meta' («9» mentre si scrive 95) resta nel campo ma non nella bozza
      inp.classList.toggle("cambiato", (st.bozza[id] ?? "") !== (st.voti[id] ?? ""));
      statoVoti();
    };
    inp.onblur = () => {
      const n = Number(inp.value);
      if (inp.value.trim() !== "" && !(n >= VOTO_MIN && n <= VOTO_MAX)) {
        inp.value = st.bozza[inp.dataset.id] ?? "";
        statoVoti(`<span class="giu">Il voto va da ${VOTO_MIN} a ${VOTO_MAX}</span>`);
        setTimeout(statoVoti, 2500);
      }
    };
    inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); salva(); } };
  });
  $("#fiducia").value = st.fidBozza;
  $("#fiducia-val").textContent = "±" + st.fidBozza;
  spiegaFiducia();
  const ro = !st.sbloccato || !st.registroOk;
  tb.querySelectorAll("input").forEach(inp => { inp.disabled = ro; });
  ["#fiducia", "#azzera", "#importa"].forEach(s => { $(s).disabled = ro; });
  $("#importa").closest("label").classList.toggle("disabilitato", ro);
  document.querySelectorAll(".sblocca").forEach(b => { b.textContent = st.sbloccato ? "Blocca modifica" : "Sblocca modifica"; });
  statoVoti();
}

async function salva() {
  if (st.salvando || uguali()) return;
  st.salvando = true; statoVoti();
  try {
    await scriviRegistro({ voti: pulisci(st.bozza), fiducia: st.fidBozza });
    st.salvando = false;
    costruisciPartite();   // il registro riletto porta anche le correzioni più recenti
    aggiornaStato();
    ricalcola();
  } catch (e) {
    st.salvando = false;
    disegnaVoti();
    statoVoti(`<span class="giu">Non salvato: ${esc(e.message)}</span>`);
  }
}

// ---------- PARTITE (correzioni al registro) ----------
// Il registro vero sta nell'app del gruppo; qui si corregge una partita segnata male.
// La bozza vale dopo «Salva correzioni», che la scrive nel registro condiviso: la vedono tutti.
function diffCorr(c, m) {
  if (!m) return {};
  const o = {};
  const cn = "esito" in c ? normEsito(c.esito) : m.esito, mn = normEsito(m.esito);
  if (cn !== mn) o.esito = cn;
  if (Array.isArray(c.chiari) && c.chiari.join(",") !== m.chiari.join(",")) o.chiari = c.chiari;
  if (Array.isArray(c.scuri) && c.scuri.join(",") !== m.scuri.join(",")) o.scuri = c.scuri;
  return o;
}
const canon = o => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]])));
const canonCorr = c => canon(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, canon(v)])));
function bozzaPulita() {          // le correzioni del registro se salvassi adesso
  const out = {};
  // correzioni di partite che l'app del gruppo non ha più: restano come sono
  Object.keys(st.corrSito).forEach(id => { if (!st.baseById[id]) out[id] = st.corrSito[id]; });
  st.partiteTutte.forEach(m => {  // m = com'è ora (originale + correzioni del registro)
    const d = st.corrBozza[m.id] || {};
    const o = diffCorr({ esito: "esito" in d ? d.esito : m.esito,
                         chiari: d.chiari || m.chiari,
                         scuri: d.scuri || m.scuri }, st.baseById[m.id]);
    if (Object.keys(o).length) out[m.id] = o;
  });
  return out;
};

function statoCorr(msg) {
  const el = $("#stato-corr");
  if (msg) { el.innerHTML = msg; return; }
  const n = Object.keys(st.corrSito).length;
  const sporco = canonCorr(bozzaPulita()) !== canonCorr(st.corrSito);
  el.innerHTML = st.salvando ? `Salvo…`
    : sporco ? `<span class="modificato">● Modifiche non salvate</span>`
    : `<span class="salvato">✓ Salvato per tutti</span> · ${n} partite corrette`;
  $("#corr-salva").disabled = !sporco || st.salvando;
}

function disegnaPartite() {
  const tb = $("#tab-partite tbody");
  if (!st.partiteTutte.length) { tb.innerHTML = ""; return; }
  tb.innerHTML = st.partiteTutte.map(m => {
    const e = { ...(st.corrSito[m.id] || {}), ...(st.corrBozza[m.id] || {}) };
    const ch = e.chiari || m.chiari, sc = e.scuri || m.scuri;
    const es = "esito" in e ? normEsito(e.esito) : m.esito;
    const opt = (v, l) => `<option value="${v === null ? "" : v}" ${es === v ? "selected" : ""}>${l}</option>`;
    const det = [];
    if (m.localita || m.fasciaOraria) det.push(`<b>${esc(m.localita || "")}</b>${m.fasciaOraria ? " · ore " + esc(m.fasciaOraria) : ""}`);
    if (m.mvp) det.push(`<b>MVP</b> ⭐ ${esc(nome(m.mvp))}`);
    [["Motivazione", "motivazione"], ["Soluzione", "soluzione"], ["Note", "note"]]
      .forEach(([l, k]) => { if (m[k]) det.push(`<div class="nota"><b>${l}:</b> ${esc(m[k])}</div>`); });
    const ap = st.aperte.has(m.id);
    return `<tr class="${m.correzione ? "corretta" : ""}">
      <td class="muted"><button class="apri" data-id="${esc(m.id)}" title="apri la partita">${ap ? "▾" : "▸"}</button> ${esc(m.data || "")}${m.correzione ? ' <span class="badge p">corretta</span>' : ""}</td>
      <td class="sx"><input class="sq" type="text" data-id="${esc(m.id)}" data-side="chiari" value="${esc(ch.map(nome).join(", "))}"></td>
      <td><select data-id="${esc(m.id)}">${opt(1, "Chiari")}${opt(0, "Pareggio")}${opt(-1, "Scuri")}${opt(null, "—")}</select></td>
      <td class="sx"><input class="sq" type="text" data-id="${esc(m.id)}" data-side="scuri" value="${esc(sc.map(nome).join(", "))}"></td></tr>
      ${det.length ? `<tr class="dettaglio ${ap ? "on" : ""}"><td colspan="4">${det.join(" · ")}</td></tr>` : ""}`;
  }).join("");
  tb.querySelectorAll(".apri").forEach(b => b.onclick = () => {
    const id = b.dataset.id;
    if (st.aperte.has(id)) st.aperte.delete(id); else st.aperte.add(id);
    disegnaPartite();
  });
  tb.querySelectorAll("select").forEach(s => s.onchange = () => {
    const id = s.dataset.id;
    st.corrBozza[id] = { ...(st.corrBozza[id] || {}), esito: s.value === "" ? null : Number(s.value) };
    statoCorr();
  });
  const daNome = {};
  Object.keys(st.giocatori).forEach(id => { daNome[id.toLowerCase()] = id; daNome[nome(id).toLowerCase().trim()] = id; });
  tb.querySelectorAll("input.sq").forEach(inp => inp.onchange = () => {
    const id = inp.dataset.id, side = inp.dataset.side;
    const parti = inp.value.split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
    const ids = parti.map(p => daNome[p]);
    if (!parti.length || ids.some(x => x === undefined)) {
      inp.classList.add("giu");
      statoCorr(`Nomi non riconosciuti: usa i nomi dei giocatori, separati da virgola.`);
      return;
    }
    inp.classList.remove("giu");
    st.corrBozza[id] = { ...(st.corrBozza[id] || {}), [side]: [...new Set(ids)] };
    statoCorr();
  });
  const ro = !st.sbloccato || !st.registroOk;
  tb.querySelectorAll("input, select").forEach(el => { el.disabled = ro; });
  $("#corr-salva").disabled = ro;
  $("#corr-ripristina").disabled = ro;
  $("#corr-esporta").disabled = !Object.keys(st.corrSito).length;
  document.querySelectorAll(".sblocca").forEach(b => { b.textContent = st.sbloccato ? "Blocca modifica" : "Sblocca modifica"; });
  if (ro) statoCorr(`<span class="nota">${Object.keys(st.corrSito).length} partite corrette, uguali per tutti. Le cambia il gestore: «Sblocca modifica».</span>`);
  else statoCorr();
}

async function salvaCorr() {
  if (st.salvando) return;
  st.salvando = true; statoCorr();
  try {
    await scriviRegistro({ correzioni: bozzaPulita() });
    st.salvando = false;
    st.corrBozza = {};
    costruisciPartite();
    aggiornaStato();
    ricalcola();
  } catch (e) {
    st.salvando = false;
    disegnaPartite();
    statoCorr(`<span class="giu">Non salvato: ${esc(e.message)}</span>`);
  }
}

// ---------- CLASSIFICA (sola lettura) ----------
const classeDelta = d => d > 0.5 ? "su" : d < -0.5 ? "giu" : "muted";

function disegnaClassifica() {
  const tb = $("#tab-classifica tbody");
  tb.innerHTML = st.stima.giocatori.map((g, i) => {
    const delta = g.punti - g.partenza;
    return `<tr>
      <td class="muted">${i + 1}</td>
      <td class="nome" data-apri="${esc(g.id)}">${esc(nome(g.id))}</td>
      <td class="muted">${st.voti[g.id] ?? 75}</td>
      <td class="forza">${Math.round(g.punti)}</td>
      <td class="muted">±${Math.round(g.sd)}</td>
      <td class="${classeDelta(delta)}">${segno(delta, 1)}</td>
      <td class="muted hide-s">${g.presenze}</td>
      <td class="muted hide-s">${vps(g.id)}</td></tr>`;
  }).join("");
  tb.querySelectorAll("[data-apri]").forEach(td => td.onclick = () => { st.sel = td.dataset.apri; mostra("giocatore"); disegnaGiocatore(); });
  const nu = st.stima.nu, pv = 1 / (2 + nu);
  $("#nota-pareggio").textContent = `A squadre pari il modello si aspetta: vittoria ${pct(pv)}, pareggio ${pct(st.stima.pareggio)}, sconfitta ${pct(pv)}.`;
}

// ---------- TUTTI PARI (sola lettura) ----------
// Stesso modello, ma tutti da 75 e fiducia fissa: conta solo cosa dicono le partite.
const FIDUCIA_PARI = 10;

function disegnaPari() {
  const pos = Object.fromEntries(st.stima.giocatori.map((g, i) => [g.id, i + 1]));
  $("#tab-pari tbody").innerHTML = st.stimaPari.giocatori.map((g, i) => `<tr>
      <td class="muted">${i + 1}</td>
      <td class="nome" style="cursor:default">${esc(nome(g.id))}</td>
      <td class="forza">${g.punti.toFixed(1)}</td>
      <td class="muted">±${Math.round(g.sd)}</td>
      <td class="muted">${pos[g.id]}°</td>
      <td class="muted hide-s">${g.presenze}</td>
      <td class="muted hide-s">${vps(g.id)}</td></tr>`).join("");
}

// ---------- GIOCATORE ----------
function disegnaGiocatore() {
  const sel = $("#sel-giocatore");
  const ordinati = Object.keys(st.giocatori).sort((a, b) => nome(a).localeCompare(nome(b)));
  if (!st.sel || !st.giocatori[st.sel]) st.sel = st.stima.giocatori[0]?.id;
  sel.innerHTML = ordinati.map(id => `<option value="${esc(id)}" ${id === st.sel ? "selected" : ""}>${esc(nome(id))}</option>`).join("");
  sel.onchange = () => { st.sel = sel.value; disegnaGiocatore(); };
  const g = st.stima.giocatori.find(x => x.id === st.sel);
  if (!g) { $("#spiegazione").innerHTML = ""; return; }
  const righe = spiega(st.stima, st.partite, g.id);
  const somma = righe.reduce((s, r) => s + r.punti, 0);
  const pt = x => Math.round(x.punti);
  $("#spiegazione").innerHTML = `
    <div class="riassunto">
      <div class="eq">${esc(nome(g.id))}: voto ${Math.round(g.partenza)} ${(somma >= 0 ? "+ " : "− ") + Math.abs(somma).toFixed(1)}
        dalle partite = <span class="forza">${Math.round(g.punti)}</span> <span class="muted">± ${Math.round(g.sd)}</span></div>
      <div class="nota">Ogni partita sposta di <b>(risultato − atteso) × ${(OVR_SCALA / 2 * st.stima.sigma * st.stima.sigma).toFixed(1)}</b> punti di overall:
        risultato +1 vinta, 0 pari, −1 persa; atteso = P(vittoria) − P(sconfitta) con quei compagni e quegli avversari.
        Le forze di compagni e avversari sono quelle finali, che dipendono anche dalle partite giocate senza ${esc(nome(g.id))}.</div>
    </div>
    ${righe.map(r => `
      <div class="partita">
        <div class="testa"><b>${esc(r.data)}</b>
          <span class="badge ${r.esito === 1 ? "v" : r.esito === 0 ? "p" : "s"}">${r.esito === 1 ? "vinta" : r.esito === 0 ? "pari" : "persa"}</span>
          <span class="muted">atteso ${r.atteso >= 0 ? "+" : "−"}${Math.abs(r.atteso).toFixed(2)} · risultato ${r.esito > 0 ? "+1" : r.esito < 0 ? "−1" : "0"}</span></div>
        <div class="righe">Compagni: ${r.compagni.map(c => `<b>${esc(nome(c.id))}</b> ${pt(c)}`).join(", ")}<br>
          Avversari: ${r.avversari.map(c => `<b>${esc(nome(c.id))}</b> ${pt(c)}`).join(", ")}<br>
          Gli altri nove gli davano ${r.vantaggioAltri >= 0 ? "un vantaggio" : "uno svantaggio"} di <b>${Math.abs(r.vantaggioAltri).toFixed(0)}</b> punti di overall ·
          prima della partita: vittoria ${pct(r.pVinta)}, pari ${pct(r.pPari)}, sconfitta ${pct(r.pPersa)}
          <div class="prob"><span style="width:${100 * r.pVinta}%"></span><span style="width:${100 * r.pPari}%"></span><span style="width:${100 * r.pPersa}%"></span></div></div>
        <div class="delta ${r.punti > 0.5 ? "su" : r.punti < -0.5 ? "giu" : "muted"}">${segno(r.punti, 1)}<small>overall</small></div>
      </div>`).join("")}`;
}

// ---------- SQUADRE ----------
function disegnaSquadre() {
  const ordinati = Object.keys(st.giocatori).sort((a, b) => nome(a).localeCompare(nome(b)));
  $("#scelta").innerHTML = ordinati.map(id =>
    `<button data-id="${esc(id)}" class="${st.scelti.has(id) ? "on" : ""}">${esc(nome(id))}</button>`).join("");
  $("#scelta").querySelectorAll("button").forEach(b => b.onclick = () => {
    const id = b.dataset.id;
    if (st.scelti.has(id)) st.scelti.delete(id); else if (st.scelti.size < 10) st.scelti.add(id);
    disegnaSquadre();
  });
  $("#conta").textContent = `${st.scelti.size} / 10`;
  if (st.scelti.size !== 10) { $("#divisioni").innerHTML = ""; return; }
  const forza = id => Math.round(overall(st.stima.theta[id] ?? 0));
  const lista = s => s.map(id => forza(id)).reduce((a, b) => a + b, 0);
  $("#divisioni").innerHTML = squadre(st.stima, [...st.scelti]).slice(0, 5).map((d, i) => `
    <div class="divisione">
      <div class="nota">Proposta ${i + 1} · chiari ${pct(d.p.chiari)} · pari ${pct(d.p.pareggio)} · scuri ${pct(d.p.scuri)}</div>
      <div class="prob"><span style="width:${100 * d.p.chiari}%"></span><span style="width:${100 * d.p.pareggio}%"></span><span style="width:${100 * d.p.scuri}%"></span></div>
      <div class="squadre" style="margin-top:8px">
        <div><h3>Chiari · media ${(lista(d.a) / 5).toFixed(1)}</h3>${d.a.map(id => `${esc(nome(id))} <span class="muted">${forza(id)}</span>`).join("<br>")}</div>
        <div><h3>Scuri · media ${(lista(d.b) / 5).toFixed(1)}</h3>${d.b.map(id => `${esc(nome(id))} <span class="muted">${forza(id)}</span>`).join("<br>")}</div>
      </div></div>`).join("");
}

// ---------- navigazione e comandi ----------
function mostra(v) {
  st.vista = v;
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.v === v));
  document.querySelectorAll(".vista").forEach(s => s.classList.toggle("on", s.id === "v-" + v));
  window.scrollTo(0, 0);
}
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => mostra(b.dataset.v));

$("#fiducia").oninput = e => {
  st.fidBozza = Number(e.target.value);
  $("#fiducia-val").textContent = "±" + st.fidBozza;
  spiegaFiducia();
  statoVoti();
};
$("#salva").onclick = salva;
$("#annulla").onclick = () => { st.bozza = { ...st.voti }; st.fidBozza = st.fiducia; disegnaVoti(); };
$("#esporta").onclick = () => {
  const blob = new Blob([JSON.stringify({ voti: pulisci(st.voti), fiducia: st.fiducia, aggiornato: new Date().toISOString() }, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "voti.json" });
  a.click(); URL.revokeObjectURL(a.href);
};
$("#importa").onchange = async e => {          // nella BOZZA: si guarda e poi si salva
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    st.bozza = { ...(d.voti || d) };
    if (d.fiducia) st.fidBozza = Number(d.fiducia);
    disegnaVoti();
  } catch { alert("File non valido"); }
  e.target.value = "";
};
$("#azzera").onclick = () => { st.bozza = {}; disegnaVoti(); };
window.addEventListener("beforeunload", e => { if (!uguali()) { e.preventDefault(); e.returnValue = ""; } });
$("#pulisci").onclick = () => { st.scelti.clear(); disegnaSquadre(); };
$("#corr-salva").onclick = salvaCorr;
$("#corr-ripristina").onclick = () => { st.corrBozza = {}; disegnaPartite(); };
$("#corr-esporta").onclick = () => {
  const blob = new Blob([JSON.stringify({ aggiornato: new Date().toISOString(),
    partite: st.corrSito }, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "correzioni.json" });
  a.click(); URL.revokeObjectURL(a.href);
};
// «Sblocca modifica» (in Voti iniziali e in Partite): il codice lo verifica il server
async function sblocca() {
  const dove = st.vista === "partite" ? statoCorr : statoVoti;
  if (st.sbloccato) {
    st.sbloccato = false; scrivi(K_CODICE, null);
    st.corrBozza = {}; st.bozza = { ...st.voti }; st.fidBozza = st.fiducia;
    disegnaVoti(); disegnaPartite(); return;
  }
  const p = prompt("Codice del gestore:");
  if (p === null) return;
  try {
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" },
                                 body: JSON.stringify({ codice: p, verifica: true }) });
    if (r.status === 401) { dove(`<span class="giu">Codice sbagliato.</span>`); setTimeout(() => dove(), 2500); return; }
    if (!r.ok) throw new Error("HTTP " + r.status);
  } catch (e) { dove(`<span class="giu">Non riesco a verificare il codice (${esc(e.message)}).</span>`); return; }
  st.sbloccato = true;
  scrivi(K_CODICE, p);
  disegnaVoti(); disegnaPartite();
}
document.querySelectorAll(".sblocca").forEach(b => b.onclick = sblocca);
try { ["forzacalcetti.voti", "forzacalcetti.fiducia", "forzacalcetti.votsito", "forzacalcetti.correzioni",
       "forzacalcetti.sbloccato"].forEach(k => localStorage.removeItem(k)); } catch {}   // resti della versione nel browser

carica();
