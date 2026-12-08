// ASPA hygiene page: each published ASPA compared with the upstreams seen in this portal's feeds, from
// aspa-validation (data/validation/hygiene/: summary.json for lists and counts, asn/<asn % 100>.json per AS).
// The page computes nothing new: it filters, counts and shows what aspa-validation published.
import { fillNames } from "./asnames.js";
import { IX_TAG, fillIx } from "./ixrs.js";
import { TIER1 } from "./peergroups.js";
import { formatIST } from "./timefmt.js";
import { showCustomers } from "./aspacustomers.js";
import { whoisButton, wireWhois } from "./whois.js";
import { CAIDA_REL_TH, GROUPS, GROUP_ORDER, RIRS, byCountry, groupCounts, inScope, missingLists, shardOf, summaryRows }
  from "./hygienedata.js";

const BASE = "/data/validation/hygiene/";
const LATE_HOURS = 3;
const DEFAULT_ASN = "148000"; // the box's example; Check with an empty box looks it up
const RADAR = "https://radar.cloudflare.com/routing/aspa-validation?path=";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Number(n).toLocaleString();
const pct = (x) => (x == null ? "—" : x < 0.001 ? "<0.1%" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const dayIST = (t) => (t ? new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");
let regionName;
try { regionName = new Intl.DisplayNames(["en"], { type: "region" }); } catch { regionName = null; }
const country = (cc) => (cc === "ZZ" || !cc ? "Unknown" : (regionName?.of(cc) || cc));
const RIR_NAME = Object.fromEntries(RIRS);
const asChip = (asn) => `<span class="asn" data-asn="${esc(asn)}"><span class="asnum">AS${esc(asn)}</span><span class="asname"></span>${TIER1.has(String(Number(asn)))
  ? '<span class="t1-tag" title="Tier 1 network (our fixed list: it buys no transit, so its ASPA should be AS0)">Tier 1</span>' : ""}${IX_TAG}</span>`;
const evTag = (e) => (e ? `<span class="ev ${esc(e)}" title="evidence: share of our feeds that saw the hop">${esc(e)}</span>` : "");

const state = { doc: null, rows: [], rir: "apnic", cc: "" };
try { state.rir = localStorage.getItem("hygieneRir") || "apnic"; } catch { /* storage blocked */ }

// The page address keeps what is shown: #asn=9829, and #rir=apnic&cc=AU for a picked country, so a view can be
// shared and the Back button undoes a country picked from the table.
const hashGet = (k) => new URLSearchParams(location.hash.slice(1)).get(k);
function hashSet(changes, push = false) {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const [k, v] of Object.entries(changes)) { if (v) p.set(k, v); else p.delete(k); }
  const h = p.toString();
  history[push ? "pushState" : "replaceState"](null, "", h ? `#${h}` : location.pathname + location.search);
}
/** Registry and country from the address (when valid), into state. */
function stateFromHash() {
  const rir = hashGet("rir"), cc = hashGet("cc");
  if (rir && RIRS.some(([k]) => k === rir)) state.rir = rir;
  state.cc = cc && /^[A-Z]{2}$/i.test(cc) ? cc.toUpperCase() : "";
}
// What "country" means on this page (tooltip on the Country picker and the table's Country column).
const CC_NOTE = "The country the AS is registered to, from the registries' delegation data (NRO combined statistics). " +
  "It is not where the AS's routes are seen: a network registered in one country can operate in others.";
const ccLabel = (text) => `<span class="has-note" title="${esc(CC_NOTE)}">${esc(text)}</span>`;
const countrySection = () => $("#hygiene-controls").parentElement.querySelector("h2") || $("#hygiene-controls");

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function renderStatus() {
  const d = state.doc, asOf = new Date(d.as_of);
  const late = (Date.now() - asOf) / 3.6e6 > LATE_HOURS;
  const s = $("#hygiene-status");
  s.className = late ? "banner stale" : "banner";
  s.innerHTML = `Routing data as of <strong>${esc(formatIST(asOf))}</strong>, ASPAs as of ${esc(formatIST(new Date(d.inputs.rpki_as_of)))}, ` +
    `${int(d.feeds_total)} feeds, ${int(state.rows.length)} ASPAs.` + (late ? " The hourly update seems to be late." : "");
}

function renderControls() {
  const inRir = inScope(state.rows, state.rir);
  const ccs = byCountry(inRir);
  if (state.cc && !ccs.some((c) => c.cc === state.cc)) state.cc = "";
  $("#hygiene-controls").innerHTML =
    `<label class="pairs-pick"><span class="muted small">Registry</span><select id="h-rir">${RIRS.map(([k, t]) =>
      `<option value="${k}"${k === state.rir ? " selected" : ""}>${t}</option>`).join("")}</select></label>
     <label class="pairs-pick"><span class="muted small">${ccLabel("Country")}</span><select id="h-cc"><option value="">All countries</option>${ccs.map((c) =>
      `<option value="${esc(c.cc)}"${c.cc === state.cc ? " selected" : ""}>${esc(country(c.cc))} (${int(c.total)})</option>`).join("")}</select></label>`;
  $("#h-rir").addEventListener("change", (e) => {
    state.rir = e.target.value; state.cc = "";
    try { localStorage.setItem("hygieneRir", state.rir); } catch { /* storage blocked */ }
    hashSet({ rir: "", cc: "" });
    renderAll();
  });
  $("#h-cc").addEventListener("change", (e) => {
    state.cc = e.target.value;
    hashSet({ rir: state.cc ? state.rir : "", cc: state.cc });
    renderAll();
  });
}

// Hover text for the "Incomplete ASPA" tile.
const MISSING_NOTE = "ASes whose ASPA leaves out a provider they actually use: our feeds see routes from the AS through an "
  + "upstream that CAIDA labels its provider, and the ASPA does not list it. Routes through that provider could be marked "
  + "ASPA-invalid. Listing extra providers we don't see (backup links) is allowed and is not counted here.";

function renderTiles(rows) {
  const c = groupCounts(rows);
  const tile = (v, l, s, note, warn) => `<div class="tile${warn ? " warn" : ""}"><div class="tile-value">${esc(v)}</div><div class="tile-label">${note
    ? `<span class="has-note" title="${esc(note)}">${esc(l)}</span>` : esc(l)}</div>` +
    `<div class="tile-sub muted small">${esc(s)}</div></div>`;
  const share = (n) => (c.total ? `${Math.round((n / c.total) * 100)}% of these ASPAs` : "");
  $("#hygiene-tiles").innerHTML = [
    tile(int(c.total), "ASPAs", state.cc ? country(state.cc) : RIR_NAME[state.rir]),
    tile(int(c.under_declared + c.under_and_over), "Incomplete ASPA", share(c.under_declared + c.under_and_over), MISSING_NOTE,
      c.under_declared + c.under_and_over > 0),
    tile(int(c.match), "Match what we see", share(c.match)),
    tile(int(c.over_declared_only), "List providers not seen", share(c.over_declared_only)),
    tile(int(c.as0), "AS0 (no providers)", share(c.as0)),
    tile(int(c.not_visible), "No upstream seen", share(c.not_visible)),
  ].join("");
}

function renderCountries(rows) {
  const ccs = byCountry(rows).slice(0, state.cc ? 1 : 30);
  $("#hygiene-countries").innerHTML = !ccs.length ? '<p class="muted">No ASPAs here.</p>' :
    `<table class="list stack"><thead><tr><th>${ccLabel("Country")}</th><th class="num">ASPAs</th><th class="num">Incomplete ASPA</th>
      <th class="num">Match</th><th class="num">Lists providers not seen</th><th class="num">AS0</th><th class="num">No upstream seen</th></tr></thead>
      <tbody>${ccs.map((c) => `<tr><td data-label="Country">${state.cc ? `<strong>${esc(country(c.cc))}</strong>
          <a href="#" class="h-cc h-cc-all small" data-cc="" title="Back to every country">Show all countries</a>`
        : `<a href="#cc=${esc(c.cc)}" class="h-cc" data-cc="${esc(c.cc)}" title="Show only ${esc(country(c.cc))}'s ASPAs">${esc(country(c.cc))}</a>`}</td>
        <td class="num" data-label="ASPAs">${int(c.total)}</td><td class="num" data-label="Incomplete ASPA">${int(c.under_declared + c.under_and_over)}</td>
        <td class="num" data-label="Match">${int(c.match)}</td><td class="num" data-label="Lists providers not seen">${int(c.over_declared_only)}</td>
        <td class="num" data-label="AS0">${int(c.as0)}</td><td class="num" data-label="No upstream seen">${int(c.not_visible)}</td></tr>`).join("")}</tbody></table>` +
    (!state.cc && byCountry(rows).length > 30 ? '<p class="muted small">The 30 countries with the most ASPAs; pick another under Country.</p>' : "");
}

function missingTable(items) {
  const total = state.doc.feeds_total;
  return `<table class="list stack"><thead><tr><th>AS</th><th>Country</th><th>Missing provider (seen, not in ASPA)</th><th>Evidence</th><th></th></tr></thead>
    <tbody>${items.map((i) => `<tr><td data-label="AS">${asChip(i.asn)}</td><td data-label="Country">${esc(country(i.cc))}</td>
      <td data-label="Missing provider">${i.providers.map((p) => `<div class="h-miss">${asChip(p.asn)}
        <span class="muted small">seen by ${int(p.feeds)} of ${int(total)} feeds, ${pct(p.share)} of its routes</span></div>`).join("")}</td>
      <td data-label="Evidence">${evTag(i.evidence)}</td>
      <td><a href="#asn=${esc(i.asn)}" class="h-card" data-asn="${esc(i.asn)}">Details</a></td></tr>`).join("")}</tbody></table>`;
}

function renderMissing(rows) {
  const { confirmed, weak } = missingLists(rows, state.doc.missing || {});
  // The list follows the registry and country picked above: say so, so it isn't read as every AS.
  const where = state.cc ? `<strong>${esc(country(state.cc))}</strong> (${esc(RIR_NAME[state.rir] || state.rir)})`
    : `<strong>${esc(RIR_NAME[state.rir] || state.rir)}</strong>, all countries`;
  $("#hygiene-missing").innerHTML = `<p class="small h-scope">Showing ${where}, as picked under By registry and country${state.cc
    ? ` · <a href="#" class="h-cc" data-cc="" title="Back to every country">Show all countries</a>` : ""}.</p>` + (confirmed.length ? missingTable(confirmed)
    : '<p class="muted">None with strong or partial evidence here.</p>') +
    (weak.length ? `<details class="h-weak"><summary>Low evidence: ${int(weak.length)} more, each seen by only a few feeds</summary>
      <p class="muted small">These hops were seen by fewer than a quarter of our feeds. They may be backup or regional links that
        most of the Internet never sees, and cannot be confirmed from collector data.</p>${missingTable(weak)}</details>` : "");
  fillNames($("#hygiene-missing"));
  fillIx($("#hygiene-missing"));
}

function renderAll() {
  const rows = inScope(state.rows, state.rir, state.cc);
  renderControls();
  renderTiles(rows);
  renderCountries(inScope(state.rows, state.rir, state.cc));
  renderMissing(rows);
}

// ---------- one AS ----------

const REL = { provider: "provider", peer: "peer", customer: "customer", unknown: "not known", as0: "AS0" };

async function showCard(asn) {
  const out = $("#hygiene-card");
  if (!/^\d+$/.test(asn) || Number(asn) < 1 || Number(asn) > 4294967295) {
    out.innerHTML = '<p class="error">Enter an AS number, for example 148000.</p>';
    return;
  }
  out.innerHTML = `<p class="muted">Looking up AS${esc(asn)}…</p>`;
  let a;
  try {
    a = (await getJson(`${BASE}asn/${shardOf(asn)}.json`))[String(Number(asn))];
  } catch (e) {
    out.innerHTML = `<p class="error">Could not load the data (${esc(e.message)}). Try again in a minute.</p>`;
    return;
  }
  if (!a) {
    out.innerHTML = `<div class="h-card-box"><h3><span class="asn-w">${asChip(asn)}${whoisButton(asn)}</span></h3>
      <p>AS${esc(asn)} has no ASPA in this hour's data, so there is nothing to compare.
      <a href="/aspa/#asn=${esc(asn)}">Check its ASPA on the ASPA page</a>.</p>
      <div class="h-customers"></div></div>`;
    fillNames(out);
    fillIx(out);
    showCustomers(out.querySelector(".h-customers"), asn, asChip, (el) => { fillNames(el); fillIx(el); }, "h4");
    return;
  }
  const g = GROUPS[a.group] || { name: a.group, text: "", tone: "info" };
  const total = state.doc?.feeds_total;
  // Upstreams seen in our feeds that the ASPA does not list (the listed ones are in the providers table).
  const seenAll = a.observed || [];
  const notListed = seenAll.filter((o) => !o.declared);
  const observed = notListed.map((o) => `<tr class="h-not">
    <td data-label="Upstream">${asChip(o.asn)}</td><td data-label="CAIDA">${esc(REL[o.rel] || o.rel)}</td>
    <td class="num" data-label="Share of routes">${pct(o.share)}</td>
    <td class="num" data-label="Feeds">${int(o.feeds)}${total ? ` of ${int(total)}` : ""}</td><td data-label="Evidence">${evTag(o.evidence)}</td>
    <td data-label="First seen">${esc(dayIST(o.first_observed))}</td></tr>`).join("");
  // The ASPA's providers, with how much our feeds saw each one (from the same hour's observed list).
  const seenBy = new Map(seenAll.map((o) => [o.asn, o]));
  const declared = (a.declared || []).map((d) => {
    const o = seenBy.get(d.asn);
    return `<tr><td data-label="Provider">${d.asn === 0 ? "AS0 (no providers)" : asChip(d.asn)}</td>
    <td data-label="CAIDA">${esc(REL[d.rel] || d.rel)}</td>
    <td data-label="In our feeds">${d.asn === 0 ? "—" : !d.seen ? '<span class="muted">not seen (allowed; often a backup link)</span>'
      : o ? `seen · ${pct(o.share)} of routes · ${int(o.feeds)}${total ? ` of ${int(total)}` : ""} feeds · since ${esc(dayIST(o.first_observed))}`
      : "seen as an upstream"}</td></tr>`;
  }).join("");
  const unclassified = (a.missing_unknown_rel || []).length
    ? `<p class="muted small">Not in the ASPA and not classified by CAIDA (shown as unclassified; it does not change the result):
      ${a.missing_unknown_rel.map((x) => `AS${esc(x)}`).join(", ")}.</p>` : "";
  const age = a.aspa ? `<p class="muted small">ASPA first seen ${esc(dayIST(a.aspa.first_seen))}, last changed ${esc(dayIST(a.aspa.last_change))},
      ${int(a.aspa.changes)} change(s).</p>` : "";
  out.innerHTML = `<div class="h-card-box">
    <h3><span class="asn-w">${asChip(a.asn)}${whoisButton(a.asn)}</span></h3>
    <p class="muted small">${esc(country(a.cc))} · registry ${esc(RIR_NAME[a.rir] || a.rir)} · ASPA published under
      ${esc((a.tas || []).map((t) => RIR_NAME[t] || t).join(", ") || "—")} · ${int(a.origin_routes)} routes originated in our feeds</p>
    <p><span class="h-group ${esc(g.tone)}">${esc(g.name)}</span>${a.evidence ? ` ${evTag(a.evidence)}` : ""}</p>
    <p class="muted small">${esc(g.text)}</p>
    <h4>Providers in the ASPA</h4>
    <table class="list stack"><thead><tr><th>Provider</th>${CAIDA_REL_TH}<th>In our feeds</th></tr></thead><tbody>${declared}</tbody></table>
    ${age}
    <h4>Upstreams seen in our feeds, not in the ASPA</h4>
    ${observed ? `<table class="list stack"><thead><tr><th>Upstream</th>${CAIDA_REL_TH}<th class="num">Share of routes</th>
      <th class="num">Feeds</th><th>Evidence</th><th>First seen</th></tr></thead><tbody>${observed}</tbody></table>`
      : seenAll.length ? `<p class="small">Every upstream our feeds saw AS${esc(a.asn)} send routes to is in its ASPA.</p>`
      : '<p class="muted">None of our feeds saw a route from this AS through an upstream.</p>'}
    ${unclassified}
    <div class="h-customers"></div>
    <p class="small"><a href="/aspa/#asn=${esc(a.asn)}">ASPA page</a>${(a.missing || []).length ? ` · Radar: ${a.missing.map((m) =>
      `<a href="${RADAR}${esc(m)}-${esc(a.asn)}" target="_blank" rel="noopener">AS${esc(m)} → AS${esc(a.asn)}</a>`).join(", ")}` : ""}</p>
  </div>`;
  fillNames(out);
  fillIx(out);
  showCustomers(out.querySelector(".h-customers"), a.asn, asChip, (el) => { fillNames(el); fillIx(el); }, "h4");
}

$("#hygiene-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const asn = $("#h-asn").value.trim().replace(/^as/i, "") || DEFAULT_ASN;
  $("#h-asn").value = asn; // show what was looked up (the default too)
  hashSet({ asn });
  showCard(asn);
});
document.addEventListener("click", (e) => {
  const a = e.target.closest(".h-card");
  if (a) {
    e.preventDefault();
    $("#h-asn").value = a.dataset.asn;
    hashSet({ asn: a.dataset.asn });
    showCard(a.dataset.asn);
    $("#hygiene-form").scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  const c = e.target.closest(".h-cc");
  if (c) {
    // Filter to that country (as the Country list above does), and bring the list and the tiles into view.
    e.preventDefault();
    state.cc = c.dataset.cc;
    hashSet({ rir: state.cc ? state.rir : "", cc: state.cc }, true);
    renderAll();
    countrySection().scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
// Back / Forward after a country pick.
window.addEventListener("popstate", () => { if (!state.doc) return; stateFromHash(); renderAll(); });

// A link or a typed URL that changes only #asn= shows that AS without reloading the page.
window.addEventListener("hashchange", () => {
  const asn = (location.hash.match(/asn=(?:AS)?(\d+)/i) || [])[1];
  if (asn && asn !== $("#h-asn").value) { $("#h-asn").value = asn; showCard(asn); }
});

(async function init() {
  wireWhois();
  const hashAsn = (location.hash.match(/asn=(?:AS)?(\d+)/i) || [])[1];
  try {
    state.doc = await getJson(`${BASE}summary.json`);
    state.rows = summaryRows(state.doc);
    if (!state.rows) throw new Error("unexpected format");
  } catch (e) {
    $("#hygiene-status").className = "banner stale";
    $("#hygiene-status").textContent = `The hygiene data is not available right now (${e.message}). Please try again later.`;
    return;
  }
  renderStatus();
  $("#hygiene-citation").textContent = state.doc.inputs.caida_citation;
  if (!RIRS.some(([k]) => k === state.rir)) state.rir = "apnic";
  stateFromHash();
  renderAll();
  if (hashAsn) { $("#h-asn").value = hashAsn; showCard(hashAsn); }
})();
