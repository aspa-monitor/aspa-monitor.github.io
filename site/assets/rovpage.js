// ROV page: RPKI route origin validation of every route in this portal's feeds, from rov-validation
// (data/rov/: summary.json for counts and the Invalid routes, asn/<asn % 100>.json for each AS's loose ROAs and open
// alerts). The page computes nothing new: it filters, counts and shows what rov-validation published.
import { fillNames } from "./asnames.js";
import { IX_TAG, fillIx } from "./ixrs.js";
import { TIER1 } from "./peergroups.js";
import { formatIST } from "./timefmt.js";
import { whoisButton, wireWhois } from "./whois.js";
import { RIRS } from "./hygienedata.js";
import { HOLDER_TEXT, REASONS, blocksText, byCountry, filterLoose, inScope, invalidRows, looseCounts, looseFix, looseOrder,
  looseRows, pageOf, roaText, routesOfAs, shardOf, stateShares } from "./rovdata.js";

const BASE = "/data/rov/";
const LATE_HOURS = 3;
const PER_PAGE = 10;
const LOOSE_SHOWN = 20;
const DEFAULT_ASN = "4758"; // the box's example; Check with an empty box looks it up
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Number(n ?? 0).toLocaleString();
const pct = (x) => (x == null ? "—" : x < 0.001 ? "<0.1%" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const dayIST = (t) => (t ? new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");
let regionName;
try { regionName = new Intl.DisplayNames(["en"], { type: "region" }); } catch { regionName = null; }
const country = (cc) => (cc === "ZZ" || !cc ? "Unknown" : (regionName?.of(cc) || cc));
const RIR_NAME = { ...Object.fromEntries(RIRS), unknown: "not delegated" };
const asChip = (asn) => `<span class="asn" data-asn="${esc(asn)}"><span class="asnum">AS${esc(asn)}</span><span class="asname"></span>${TIER1.has(String(Number(asn)))
  ? '<span class="t1-tag" title="Tier 1 network (our fixed list)">Tier 1</span>' : ""}${IX_TAG}</span>`;
const prefixLink = (p) => `<a href="/lookup/?q=${encodeURIComponent(p)}">${esc(p)}</a>`;
const reasonTag = (r) => `<span class="h-group warn" title="${esc(REASONS[r]?.text || "")}">${esc(REASONS[r]?.name || r)}</span>`;
const HOLDER_OPEN = "Not decided: the prefix and the AS are in different registries (each has its own holder IDs), " +
  "or the registry data cannot tell (for example a national registry's shared pool).";
const holderText = (h) => (HOLDER_TEXT[h] ? `<span class="small">${esc(HOLDER_TEXT[h][0].toUpperCase() + HOLDER_TEXT[h].slice(1))}</span>`
  : `<span class="muted small has-note" title="${esc(HOLDER_OPEN)}">—</span>`);
const CC_NOTE = "The country the origin AS is registered to, from the registries' delegation data. " +
  "It is not where the routes are seen: a network registered in one country can operate in others.";
const ccLabel = (text) => `<span class="has-note" title="${esc(CC_NOTE)}">${esc(text)}</span>`;

const state = { doc: null, rows: [], rir: "apnic", cc: "", reason: "", page: 0,
  loose: { cache: {}, family: "all", announced: "all", aspa: "all", page: 0 } };
const TAS = ["afrinic", "apnic", "arin", "lacnic", "ripencc"];
try { state.rir = localStorage.getItem("hygieneRir") || "apnic"; } catch { /* storage blocked */ }

// The page address keeps what is shown: #asn=4758, and #rir=apnic&cc=IN for a picked country.
const hashGet = (k) => new URLSearchParams(location.hash.slice(1)).get(k);
function hashSet(changes, push = false) {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const [k, v] of Object.entries(changes)) { if (v) p.set(k, v); else p.delete(k); }
  const h = p.toString();
  history[push ? "pushState" : "replaceState"](null, "", h ? `#${h}` : location.pathname + location.search);
}
function stateFromHash() {
  const rir = hashGet("rir"), cc = hashGet("cc");
  if (rir && RIRS.some(([k]) => k === rir)) state.rir = rir;
  state.cc = cc && /^[A-Z]{2}$/i.test(cc) ? cc.toUpperCase() : "";
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function renderStatus() {
  const d = state.doc, asOf = new Date(d.as_of);
  const late = (Date.now() - asOf) / 3.6e6 > LATE_HOURS;
  const s = $("#rov-status");
  s.className = late ? "banner stale" : "banner";
  s.innerHTML = `Routing data as of <strong>${esc(formatIST(asOf))}</strong>` +
    (d.rpki_as_of ? `, RPKI (VRPs) as of ${esc(formatIST(new Date(d.rpki_as_of)))}` : "") +
    `, ${int(d.feeds_total)} feeds, ${int(d.counts?.routes)} routes checked.` + (late ? " The hourly update seems to be late." : "");
}

function renderGlobal() {
  const s = stateShares(state.doc.counts);
  const tile = (v, l, sub) => `<div class="tile"><div class="tile-value">${esc(v)}</div><div class="tile-label">${esc(l)}</div>` +
    `<div class="tile-sub muted small">${esc(sub)}</div></div>`;
  $("#rov-global").innerHTML = [
    tile(int(s.total), "Routes checked", "every prefix and origin in our feeds"),
    tile(pct(s.valid_share), "Valid", `${int(s.valid)} routes`),
    tile(pct(s.notfound_share), "NotFound", `${int(s.notfound)} routes: no ROA covers them`),
    tile(pct(s.invalid_share), "Invalid", `${int(s.invalid)} routes`),
  ].join("");
}

function renderControls() {
  const ccs = byCountry(inScope(state.rows, state.rir));
  if (state.cc && !ccs.some((c) => c.cc === state.cc)) state.cc = "";
  $("#rov-controls").innerHTML =
    `<label class="pairs-pick"><span class="muted small">Registry</span><select id="r-rir">${RIRS.map(([k, t]) =>
      `<option value="${k}"${k === state.rir ? " selected" : ""}>${t}</option>`).join("")}</select></label>
     <label class="pairs-pick"><span class="muted small">${ccLabel("Country")}</span><select id="r-cc"><option value="">All countries</option>${ccs.map((c) =>
      `<option value="${esc(c.cc)}"${c.cc === state.cc ? " selected" : ""}>${esc(country(c.cc))} (${int(c.total)})</option>`).join("")}</select></label>`;
  $("#r-rir").addEventListener("change", (e) => {
    state.rir = e.target.value; state.cc = ""; state.page = 0;
    try { localStorage.setItem("hygieneRir", state.rir); } catch { /* storage blocked */ }
    hashSet({ rir: "", cc: "" });
    renderAll();
  });
  $("#r-cc").addEventListener("change", (e) => {
    state.cc = e.target.value; state.page = 0;
    hashSet({ rir: state.cc ? state.rir : "", cc: state.cc });
    renderAll();
  });
}

function renderTiles(rows) {
  const l = looseCounts(state.doc, state.rir, state.cc);
  const where = state.cc ? country(state.cc) : RIR_NAME[state.rir];
  const n = (r) => rows.filter((x) => x.reason === r).length;
  const share = (k) => (rows.length ? `${Math.round((k / rows.length) * 100)}% of these` : "");
  const tile = (v, lab, sub) => `<div class="tile"><div class="tile-value">${esc(v)}</div><div class="tile-label">${esc(lab)}</div>` +
    `<div class="tile-sub muted small">${esc(sub)}</div></div>`;
  $("#rov-tiles").innerHTML = [
    tile(int(rows.length), "Invalid routes", `origin registered in ${where}`),
    tile(int(n("asn")), "Wrong AS", share(n("asn"))),
    tile(int(n("length")), "Too specific", share(n("length"))),
    tile(int(l.loose), "Loose ROAs", `published under ${state.cc ? `${RIR_NAME[state.rir]}, ${country(state.cc)}` : where}; ${int(l.loose - l.with_aspa)} of them for an AS with no ASPA`),
  ].join("");
}

function renderCountries(rows) {
  const all = byCountry(rows);
  const ccs = all.slice(0, state.cc ? 1 : 15);
  $("#rov-countries").innerHTML = !ccs.length ? "" :
    `<table class="list stack"><thead><tr><th>${ccLabel("Country")}</th><th class="num">Invalid routes</th><th class="num">Wrong AS</th>
      <th class="num">Too specific</th></tr></thead>
      <tbody>${ccs.map((c) => `<tr><td data-label="Country">${state.cc ? `<strong>${esc(country(c.cc))}</strong>
          <a href="#" class="r-cc small" data-cc="" title="Back to every country">Show all countries</a>`
        : `<a href="#cc=${esc(c.cc)}" class="r-cc" data-cc="${esc(c.cc)}" title="Show only ${esc(country(c.cc))}">${esc(country(c.cc))}</a>`}</td>
        <td class="num" data-label="Invalid routes">${int(c.total)}</td><td class="num" data-label="Wrong AS">${int(c.asn)}</td>
        <td class="num" data-label="Too specific">${int(c.length)}</td></tr>`).join("")}</tbody></table>` +
    (!state.cc && all.length > 15 ? '<p class="muted small">The 15 countries with the most Invalid routes; pick another under Country.</p>' : "");
}

// One Invalid route: the row, with what makes it Invalid and who carries it under "Details".
function invalidRow(r) {
  const total = state.doc.feeds_total;
  const vrps = r.vrps.map((v) => `<li>${v[0] === 0 ? "AS0 (no AS may originate it)" : asChip(v[0])} · ${esc(roaText(v[1], v[2]))}</li>`).join("");
  return `<tr><td data-label="Prefix">${prefixLink(r.prefix)}</td><td data-label="Origin">${asChip(r.origin)}</td>
    <td data-label="Why">${reasonTag(r.reason)}</td><td data-label="Holder check">${holderText(r.holder_check)}</td>
    <td class="num" data-label="Feeds">${int(r.feeds.length)}${total ? ` of ${int(total)}` : ""}</td>
    <td data-label=""><details class="r-more"><summary>Details</summary>
      <p class="small"><strong>Covering ROAs (VRPs)</strong></p><ul class="small">${vrps || "<li>—</li>"}</ul>
      <p class="small"><strong>Upstreams seen</strong> ${r.upstreams.length ? r.upstreams.map(asChip).join(" ") : '<span class="muted">none</span>'}</p>
      <p class="small"><strong>Origin has an ASPA:</strong> ${r.aspa ? "yes" : "no"} · ${esc(RIR_NAME[r.rir] || r.rir)}, ${esc(country(r.cc))}</p>
      <p class="muted small">Feeds: ${esc(r.feeds.join(", "))}</p></details></td></tr>`;
}

const invalidTable = (rows) => `<table class="list stack"><thead><tr><th>Prefix</th><th>Origin</th><th>Why Invalid</th>
  <th>Holder check</th><th class="num">Feeds</th><th></th></tr></thead><tbody>${rows.map(invalidRow).join("")}</tbody></table>`;

function renderList(rows) {
  const list = state.reason ? rows.filter((r) => r.reason === state.reason) : rows;
  const pg = pageOf(list, state.page, PER_PAGE);
  state.page = pg.page;
  const where = state.cc ? `<strong>${esc(country(state.cc))}</strong> (${esc(RIR_NAME[state.rir])})`
    : `<strong>${esc(RIR_NAME[state.rir])}</strong>, all countries`;
  const box = $("#rov-list");
  box.innerHTML = `<div class="h-controls"><p class="small h-scope">Showing ${where}, as picked under By registry and country.</p>
    <label class="pairs-pick"><span class="muted small">Why</span><select id="r-reason"><option value="">Both</option>${Object.entries(REASONS).map(([k, v]) =>
      `<option value="${k}"${k === state.reason ? " selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label></div>` +
    (!list.length ? '<p class="muted">No Invalid routes here.</p>' : invalidTable(pg.items) +
      (pg.pages > 1 ? `<div class="pager"><button type="button" class="pager-btn" id="r-prev"${pg.page ? "" : " disabled"}>Previous</button>
        <span class="muted small">Page ${pg.page + 1} of ${pg.pages} (${int(list.length)} routes, most feeds first)</span>
        <button type="button" class="pager-btn" id="r-next"${pg.page < pg.pages - 1 ? "" : " disabled"}>Next</button></div>` : ""));
  $("#r-reason").addEventListener("change", (e) => { state.reason = e.target.value; state.page = 0; renderList(rows); });
  $("#r-prev")?.addEventListener("click", () => { state.page--; renderList(rows); });
  $("#r-next")?.addEventListener("click", () => { state.page++; renderList(rows); });
  fillNames(box);
  fillIx(box);
}

function renderAll() {
  const rows = inScope(state.rows, state.rir, state.cc);
  renderControls();
  renderTiles(rows);
  renderCountries(rows);
  renderList(rows);
  state.loose.page = 0;
  renderLoose();
}

// ---------- loose ROAs of the picked registry (trust anchor) and country ----------

/** Loose ROAs of a registry, or of all of them, loaded once each. */
async function looseOf(rir) {
  const c = state.loose.cache;
  const one = async (ta) => {
    if (!c[ta]) c[ta] = getJson(`${BASE}loose/${ta}.json`).then((d) => { const r = looseRows(d); if (!r) throw new Error("unexpected format"); return r; });
    return c[ta];
  };
  if (rir !== "all") return one(rir);
  if (!c.all) c.all = Promise.all(TAS.map(one)).then((l) => l.flat().sort(looseOrder));
  return c.all;
}

async function renderLoose() {
  const box = $("#rov-loose"), L = state.loose, want = `${state.rir}|${state.cc}`;
  box.dataset.want = want;
  if (!box.innerHTML) box.innerHTML = '<p class="muted">Loading…</p>';
  let all;
  try { all = await looseOf(state.rir); } catch (e) {
    box.innerHTML = `<p class="error">Could not load the loose ROAs (${esc(e.message)}). Try again in a minute.</p>`;
    return;
  }
  if (box.dataset.want !== want) return; // the scope changed while loading
  const list = filterLoose(all, { cc: state.cc, family: L.family, announced: L.announced, aspa: L.aspa });
  const pg = pageOf(list, L.page, PER_PAGE);
  L.page = pg.page;
  const pick = (id, label, cur, opts) => `<label class="pairs-pick"><span class="muted small">${label}</span><select id="${id}">${opts.map(([k, t]) =>
    `<option value="${k}"${k === cur ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
  const where = state.cc ? `ROAs published under ${esc(RIR_NAME[state.rir])} for ASes of <strong>${esc(country(state.cc))}</strong>`
    : `ROAs published under <strong>${esc(RIR_NAME[state.rir])}</strong>, all countries`;
  box.innerHTML = `<p class="small h-scope">Showing ${where}, as picked under By registry and country.</p>
    <div class="h-controls">${pick("l-family", "IP", L.family, [["all", "IPv4 and IPv6"], ["4", "IPv4"], ["6", "IPv6"]])}
      ${pick("l-ann", "AS announces in or over it", L.announced, [["all", "Either"], ["yes", "Yes"], ["no", "No"]])}
      ${pick("l-aspa", "AS has an ASPA", L.aspa, [["all", "Either"], ["no", "No"], ["yes", "Yes"]])}</div>` +
    (!list.length ? '<p class="muted">No loose ROAs here.</p>'
      : `<table class="list stack"><thead><tr><th>ROA (prefix-maxLength)</th><th>AS</th><th>AS announces in or over it</th>
        <th class="num">Exposed (share · blocks)</th><th>ASPA</th><th>Fix</th></tr></thead><tbody>${pg.items.map((r) => `<tr>
        <td data-label="ROA"><span><a href="/lookup/?q=${encodeURIComponent(r.prefix)}">${esc(r.prefix)}</a>-${esc(r.max_length)}</span></td>
        <td data-label="AS">${asChip(r.asn)}</td>
        <td data-label="Announced">${r.status === "exposed" ? "yes" : '<span class="muted">no</span>'}</td>
        <td class="num" data-label="Exposed">${pct(r.share)} · ${esc(blocksText(r.blocks, r.max_length))}</td>
        <td data-label="ASPA">${r.aspa ? "yes" : '<span class="muted">no</span>'}</td>
        <td data-label="Fix" class="small">${esc(looseFix(r))}</td></tr>`).join("")}</tbody></table>` +
      (pg.pages > 1 ? `<div class="pager"><button type="button" class="pager-btn" id="l-prev"${pg.page ? "" : " disabled"}>Previous</button>
        <span class="muted small">Page ${pg.page + 1} of ${int(pg.pages)} (${int(list.length)} loose ROAs, IPv4 first, most exposed blocks first)</span>
        <button type="button" class="pager-btn" id="l-next"${pg.page < pg.pages - 1 ? "" : " disabled"}>Next</button></div>` : ""));
  const on = (id, key) => $(id).addEventListener("change", (e) => { L[key] = e.target.value; L.page = 0; renderLoose(); });
  on("#l-family", "family"); on("#l-ann", "announced"); on("#l-aspa", "aspa");
  $("#l-prev")?.addEventListener("click", () => { L.page--; renderLoose(); });
  $("#l-next")?.addEventListener("click", () => { L.page++; renderLoose(); });
  fillNames(box);
  fillIx(box);
}

// ---------- one AS ----------

const KIND = {
  lost: "ROA gone: the route was Valid and is now NotFound (its ROA disappeared or expired)",
  forged: "New route Valid only by maxLength, through an upstream not known to be its neighbour (the shape of a forged-origin hijack under a loose ROA)",
};

async function showCard(asn) {
  const out = $("#rov-card");
  if (!/^\d+$/.test(asn) || Number(asn) < 1 || Number(asn) > 4294967295) {
    out.innerHTML = '<p class="error">Enter an AS number, for example 4758.</p>';
    return;
  }
  out.innerHTML = `<p class="muted">Looking up AS${esc(asn)}…</p>`;
  let a;
  try {
    a = (await getJson(`${BASE}asn/${shardOf(asn)}.json`))[String(Number(asn))] || { loose: [], alerts: [] };
  } catch (e) {
    out.innerHTML = `<p class="error">Could not load the data (${esc(e.message)}). Try again in a minute.</p>`;
    return;
  }
  const { origin, against } = routesOfAs(state.rows, asn);
  const others = a.alerts.filter((x) => x[0] !== "invalid");
  const exposed = a.loose.filter((l) => l[2] === "exposed").length;
  const looseRows = a.loose.slice(0, LOOSE_SHOWN).map((l) => `<tr><td data-label="ROA">${esc(roaText(l[0], l[1]))}</td>
    <td data-label="Announced">${l[2] === "exposed" ? "yes" : '<span class="muted">no</span>'}</td>
    <td class="num" data-label="Exposed">${pct(l[3])} · ${esc(blocksText(l[4], l[1]))}</td>
    <td data-label="Examples" class="small">${(l[5] || []).slice(0, 3).map(prefixLink).join(", ") || "—"}</td></tr>`).join("");
  const section = (title, body) => `<h4>${title}</h4>${body}`;
  out.innerHTML = `<div class="h-card-box">
    <h3><span class="asn-w">${asChip(asn)}${whoisButton(asn)}</span></h3>
    ${section(`Invalid routes it originates (${int(origin.length)})`, origin.length ? invalidTable(origin)
      : `<p class="small">None: every route AS${esc(asn)} originates in our feeds is Valid or NotFound.</p>`)}
    ${section(`Invalid routes from other ASes, against its ROAs (${int(against.length)})`, against.length ? invalidTable(against)
      : '<p class="small">None: no other AS announces space that its ROAs cover.</p>')}
    ${others.length ? section("Other open ROV findings", `<ul class="small">${others.map((x) =>
      `<li>${prefixLink(x[1])} from AS${esc(x[2])}: ${esc(KIND[x[0]] || x[0])} · since ${esc(dayIST(x[6]))}</li>`).join("")}</ul>`) : ""}
    ${section(`Loose ROAs (${int(a.loose.length)})`, a.loose.length ? `<p class="small">A ROA with a maxLength longer than its prefix
        allows more-specific routes that this AS does not announce: someone can announce them with a forged path that ends
        in AS${esc(asn)}, and ROV says Valid. Fix: list exactly the prefixes announced (no maxLength), and publish an ASPA.
        ${exposed} of these have routes announced in or over them; for the others our feeds see nothing.</p>
      <table class="list stack"><thead><tr><th>ROA (prefix-maxLength)</th><th>AS announces in or over it</th><th class="num">Exposed (share · blocks)</th>
        <th>Exposed examples</th></tr></thead><tbody>${looseRows}</tbody></table>
      ${a.loose.length > LOOSE_SHOWN ? `<p class="muted small">The ${LOOSE_SHOWN} with the most exposed space; ${int(a.loose.length - LOOSE_SHOWN)} more.</p>` : ""}`
      : `<p class="small">None: no ROA naming AS${esc(asn)} allows prefixes it does not announce.</p>`)}
    <p class="small"><a href="/alerts/#asn=${esc(asn)}">Get alerts for AS${esc(asn)}</a> · <a href="/hygiene/#asn=${esc(asn)}">ASPA hygiene</a></p>
  </div>`;
  fillNames(out);
  fillIx(out);
}

$("#rov-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const asn = $("#r-asn").value.trim().replace(/^as/i, "") || DEFAULT_ASN;
  $("#r-asn").value = asn;
  hashSet({ asn });
  showCard(asn);
});
document.addEventListener("click", (e) => {
  const c = e.target.closest(".r-cc");
  if (c) {
    e.preventDefault();
    state.cc = c.dataset.cc; state.page = 0;
    hashSet({ rir: state.cc ? state.rir : "", cc: state.cc }, true);
    renderAll();
    $("#rov-controls").scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
window.addEventListener("popstate", () => { if (!state.doc) return; stateFromHash(); renderAll(); });
window.addEventListener("hashchange", () => {
  const asn = (location.hash.match(/asn=(?:AS)?(\d+)/i) || [])[1];
  if (asn && asn !== $("#r-asn").value) { $("#r-asn").value = asn; showCard(asn); }
});

(async function init() {
  wireWhois();
  const hashAsn = (location.hash.match(/asn=(?:AS)?(\d+)/i) || [])[1];
  try {
    state.doc = await getJson(`${BASE}summary.json`);
    state.rows = invalidRows(state.doc);
    if (!state.rows) throw new Error("unexpected format");
  } catch (e) {
    $("#rov-status").className = "banner stale";
    $("#rov-status").textContent = `The ROV data is not available right now (${e.message}). Please try again later.`;
    return;
  }
  renderStatus();
  renderGlobal();
  if (!RIRS.some(([k]) => k === state.rir)) state.rir = "apnic";
  stateFromHash();
  renderAll();
  if (hashAsn) { $("#r-asn").value = hashAsn; showCard(hashAsn); }
})();
