// ASPA statistics page. Interim: everything comes live from the free BGPKIT API (CORS-enabled, no key),
// until aspa-validation publishes this site's own verdicts (client and 30-minute cache in bgpkit.js).
import { fillNames } from "./asnames.js";
import { api } from "./bgpkit.js";
import { OWN_INDEX, PAGE_SIZE, PAIR_REGIONS, allocatedBy, detailsKey, markHop, ownPairs, pageOf, pairsIn, prefixRows, regionIndex,
  registryIndex }
  from "./pairregions.js";
import { notInAspa } from "./hygienedata.js";
import { IX_TAG, fillIx, routeServers } from "./ixrs.js";
import { TIER1 } from "./peergroups.js";
import { formatIST } from "./timefmt.js";

const RADAR = "https://radar.cloudflare.com/routing/aspa-validation?path=";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Number(n).toLocaleString(); // same grouping as the rest of the site
const pct = (x, digits = 1) => `${(x * 100).toFixed(digits)}%`;
const small = (x) => (x * 100 < 0.1 ? `${(x * 100).toFixed(3)}%` : x * 100 < 1 ? `${(x * 100).toFixed(2)}%` : pct(x));
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const isTier1 = (asn) => TIER1.has(String(Number(asn)));
/** "Tier 1" tag after the AS name: our fixed Tier 1 list (TIER1 in peergroups.js, the one the path graph uses). */
const tier1Tag = (asn) => (isTier1(asn)
  ? '<span class="t1-tag" title="Tier 1 network (our fixed list: it buys no transit, so its ASPA should be AS0)">Tier 1</span>' : "");

function asChip(asn) {
  return `<span class="asn" data-asn="${esc(asn)}">` +
    `<span class="asnum">AS${esc(asn)}</span><span class="asname"></span><span class="reg-tag" hidden></span>${tier1Tag(asn)}${IX_TAG}</span>`;
}

// Registry tag after AS names: who allocated the ASN (an APNIC NIR such as IRINN, or the RIR).
const registriesP = Promise.all([getJson("/data/asregions/rir.json"), getJson("/data/asregions/apnic.json")])
  .then(([rir, apnic]) => registryIndex(rir, apnic));

async function fillRegistry(root) {
  const reg = await registriesP;
  if (!reg) return;
  for (const t of root.querySelectorAll(".asn > .reg-tag[hidden]")) {
    const r = reg(t.parentElement.dataset.asn);
    if (!r) continue;
    t.textContent = r.name;
    t.className = `reg-tag${r.nir ? " nir" : ""}`;
    t.title = r.nir ? `allocated by ${r.name}, a National Internet Registry under APNIC` : `allocated by ${r.name}`;
    t.hidden = false;
  }
}

// BGPKIT's five path buckets, in their order. Text labels always go with the colour.
const BUCKETS = {
  no_aspa_evidence: { name: "No ASPA evidence", tone: "none",
    text: "No AS on the path has an ASPA that applies, so ASPA cannot judge it." },
  potentially_valid_partial: { name: "Potentially valid, partial", tone: "partial",
    text: "Nothing on the path contradicts ASPA, but some hops are not covered." },
  potentially_valid_full_coverage: { name: "Potentially valid, full coverage", tone: "full",
    text: "ASPA covers every hop and nothing contradicts it." },
  definitely_valid: { name: "Definitely valid", tone: "valid",
    text: "ASPA proves the path valid." },
  definitely_invalid: { name: "Definitely invalid", tone: "invalid",
    text: "At least one hop contradicts a published ASPA. A lower bound, not a leak rate." },
};

const bucket = (day, label) => day.buckets.find((b) => b.label === label) || { paths: 0, path_share: 0, observations: 0 };

function renderTiles(summary, day) {
  const evidence = 1 - bucket(day, "no_aspa_evidence").path_share;
  const invalid = bucket(day, "definitely_invalid");
  const tiles = [
    [int(summary.aspa_customers), "ASes with an ASPA", `RPKI snapshot ${fmtDate(summary.snapshot_date)}`],
    [int(day.totals.paths), "AS paths checked", `distinct paths seen on ${fmtDate(day.snapshot_date)}`],
    [pct(evidence), "Paths with ASPA evidence", "at least one hop covered by ASPA"],
    [int(invalid.paths), "Definitely invalid paths", `${small(invalid.path_share)} of paths`],
  ];
  $("#tiles").innerHTML = tiles.map(([v, l, s]) =>
    `<div class="tile"><div class="tile-value">${esc(v)}</div><div class="tile-label">${esc(l)}</div>` +
    `<div class="tile-sub muted small">${esc(s)}</div></div>`).join("");
}

function renderVerdicts(day) {
  $("#verdicts-title").textContent = `How observed paths verify on ${fmtDate(day.snapshot_date)}`;
  const max = Math.max(...day.buckets.map((b) => b.path_share));
  $("#verdicts").innerHTML = `<div class="barlist">${day.buckets.map((b) => {
    const info = BUCKETS[b.label] || { name: b.label, tone: "none", text: "" };
    const w = Math.max(0.6, (b.path_share / max) * 100);
    return `<div class="bar-row" title="${esc(`${info.name}: ${int(b.paths)} paths, ${int(b.observations)} observations`)}">
      <div class="bar-head"><span class="bar-name"><i class="dot ${info.tone}"></i>${esc(info.name)}</span>
        <span class="bar-num"><strong>${small(b.path_share)}</strong> <span class="muted">${int(b.paths)} paths</span></span></div>
      <div class="bar-track"><div class="bar-fill ${info.tone}" style="width:${w.toFixed(2)}%"></div></div>
      <div class="muted small">${esc(info.text)}</div>
    </div>`;
  }).join("")}</div>
  <p class="muted small">Buckets and counts as published by BGPKIT for paths seen by public route collectors.
    "Observations" count each path once per peer that saw it.</p>`;
}

// ---------- pair details (own data only) ----------

const detailCache = new Map(); // shard -> Promise of {as_of, pairs}
let feedNames = null; // source name -> "AT&T (AS7018)", from the RIS manifest

function loadShard(shard) {
  if (!detailCache.has(shard)) {
    detailCache.set(shard, fetch(`/data/validation/pairs/${shard}.json`).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }));
  }
  return detailCache.get(shard).catch((e) => { detailCache.delete(shard); throw e; });
}

async function loadFeedNames() {
  if (feedNames) return feedNames;
  feedNames = {};
  try {
    const m = await (await fetch("/data/ris/manifest.json")).json();
    for (const s of m.sources || []) feedNames[s.name] = s.display_name ? `${s.display_name} (AS${s.peer_asn})` : s.name;
  } catch { /* raw source names then */ }
  return feedNames;
}
const feedLabel = (f) => esc(feedNames?.[f] || f);

function pathHtml(path, c, p) {
  return `<span class="aspath">${markHop(path, c, p).map((h) =>
    `<span class="${h.hop ? "hop" : ""}">${esc(h.asn)}</span>`).join(" ")}</span>`;
}

/** "‹ Previous · Page 2 of 5 · Next ›" for a list of `total` rows; buttons carry data-page and the given data. */
function pager(pg, total, data) {
  if (pg.pages <= 1) return "";
  const btn = (page, label, off) => `<button type="button" class="pager-btn" ${data} data-page="${page}"${off ? " disabled" : ""}>${label}</button>`;
  return `<nav class="pager" aria-label="Pages">${btn(pg.page - 1, "‹ Previous", pg.page <= 1)}
    <span class="muted small">Page ${int(pg.page)} of ${int(pg.pages)} · ${int(total)} in all</span>${btn(pg.page + 1, "Next ›", pg.page >= pg.pages)}</nav>`;
}

function detailTable(d, view, c, p, page) {
  const data = `data-c="${esc(c)}" data-p="${esc(p)}" data-view="${view}"`;
  if (view === "paths") {
    const pg = pageOf(d.paths, page);
    return `<div class="detail-scroll"><table class="list detail"><thead><tr><th>AS path (collector peer first, origin last)</th><th class="num">Routes</th><th>Feeds</th></tr></thead>
      <tbody>${pg.rows.map(([path, routes, feeds]) => `<tr><td data-label="AS path">${pathHtml(path, c, p)}</td><td class="num" data-label="Routes">${int(routes)}</td>
        <td data-label="Feeds">${feeds.map(feedLabel).join(", ")}</td></tr>`).join("")}</tbody></table></div>${pager(pg, d.paths.length, data)}`;
  }
  // One row per prefix: how many of its distinct paths (all feeds) are ASPA invalid, which feeds saw it break here,
  // and the invalid paths through this pair.
  const rows = prefixRows(d);
  const pg = pageOf(rows, page);
  const pp = rows.some((r) => r.seenInvalid);
  return `<div class="detail-scroll"><table class="list detail"><thead><tr><th>Prefix</th>${pp ? '<th class="num" title="distinct AS paths seen for this prefix in all feeds that are ASPA invalid">Paths ASPA invalid</th>' : ""}<th>Feeds</th><th>AS paths through this pair</th></tr></thead>
    <tbody>${pg.rows.map((r) => `<tr><td data-label="Prefix"><a href="/lookup/?q=${encodeURIComponent(r.prefix)}&amp;source=${encodeURIComponent(r.feeds[0])}">${esc(r.prefix)}</a></td>
      ${pp ? `<td class="num" data-label="Paths ASPA invalid">${r.seenInvalid ? `${int(r.seenInvalid[1])}/${int(r.seenInvalid[0])}` : "—"}</td>` : ""}
      <td data-label="Feeds">${r.feeds.map(feedLabel).join(", ")}</td>
      <td data-label="AS paths">${r.paths.map((x) => `<div>${pathHtml(x, c, p)}</div>`).join("")}</td></tr>`).join("")}</tbody></table></div>${pager(pg, rows.length, data)}`;
}

/** Open (or switch, or close) the details row under a pair's row. */
async function showDetails(btn, page = 1) {
  const { c, p, view } = btn.dataset;
  const tr = btn.closest("tbody").querySelector(`tr[data-pair="${c}-${p}"]`);
  let row = tr.nextElementSibling?.classList.contains("pair-detail") ? tr.nextElementSibling : null;
  const buttons = tr.querySelectorAll(".pair-open");
  if (row && btn.classList.contains("pair-open")) { // the row's number again: close, whichever view is showing
    row.remove();
    buttons.forEach((b) => b.setAttribute("aria-expanded", "false"));
    return;
  }
  if (!row) {
    row = document.createElement("tr");
    row.className = "pair-detail";
    row.innerHTML = `<td colspan="${tr.children.length}"></td>`;
    tr.after(row);
  }
  row.dataset.view = view;
  buttons.forEach((b) => b.setAttribute("aria-expanded", String(b.dataset.view === view)));
  const cell = row.firstElementChild;
  cell.innerHTML = '<p class="muted small">Loading…</p>';
  try {
    const { shard, key } = detailsKey(c, p);
    const [doc] = await Promise.all([loadShard(shard), loadFeedNames()]);
    const d = doc.pairs[key];
    if (!d) { cell.innerHTML = '<p class="muted">No details for this pair in this hour\'s data.</p>'; return; }
    const nPrefixes = new Set(d.routes.map((r) => r[0])).size;
    const tabs = [["prefixes", `${int(nPrefixes)} prefix${nPrefixes === 1 ? "" : "es"}`], ["paths", `${int(d.paths.length)} AS path${d.paths.length === 1 ? "" : "s"}`]]
      .map(([v, t]) => `<button type="button" class="detail-view${v === view ? " on" : ""}" data-c="${esc(c)}" data-p="${esc(p)}" data-view="${v}"
        aria-pressed="${v === view}">${t}</button>`).join("");
    const title = `<span class="detail-tabs">${tabs}</span>`;
    const own = pairsState.own?.find((r) => String(r.customer_asn) === c && String(r.provider_asn) === p);
    const alloc = allocatedBy(c, own?.rir, pairsState.apnic);
    cell.innerHTML = `<p class="small">${title} behind AS${esc(c)} → AS${esc(p)}.
      <span class="alloc-tag" title="who allocated AS${esc(c)}: an NIR (National Internet Registry) under APNIC, or the registry itself">Allocated by
        <strong>${esc(alloc.name)}</strong>${alloc.nir ? " (NIR, under APNIC)" : ""}</span>
      <span class="muted">The highlighted hop is where AS${esc(c)} sent the route to AS${esc(p)}, which its ASPA does not list.</span></p>
      ${detailTable(d, view, c, p, page)}`;
  } catch (e) {
    cell.innerHTML = `<p class="error">Could not load the details (${esc(e.message)}). Try again in a minute.</p>`;
  }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest(".pair-open, .pager-btn[data-c], .detail-view");
  if (!b) return;
  e.preventDefault();
  showDetails(b, b.classList.contains("pager-btn") ? Number(b.dataset.page) : 1);
});

// Invalid pairs, with an India / AP region / World choice on the customer AS. Main source: every pair from this
// portal's own RIS and RouteViews feeds (aspa-validation, data/validation/invalid_pairs.json). Fallback when that
// file is missing: BGPKIT's top 200 worldwide for the day, with regions from APNIC's delegated statistics.
const REGION_KEY = "aspaPairsRegion";
const pairsState = { own: null, ownDoc: null, bgpkit: null, index: null, apnic: null, apnicDate: null, region: "IN", page: 1 };
try { pairsState.region = localStorage.getItem(REGION_KEY) || "IN"; } catch { /* storage blocked */ }

function pairsTable(rows, own) {
  // Own data with prefix counts: Prefixes (opens the details), Origin ASes and Feeds, none of which grows just
  // because feeds are added. Without them (details didn't load): invalid paths and routes. BGPKIT: its counts.
  const breadth = own && rows.every((r) => r.prefixes != null);
  const open = (r, n) => `<button type="button" class="pair-open" data-c="${esc(r.customer_asn)}" data-p="${esc(r.provider_asn)}"
    data-view="prefixes" aria-expanded="false" title="Show the prefixes and AS paths behind this pair">${int(n)} <span aria-hidden="true">▸</span></button>`;
  const feeds = (r) => `<td class="num" data-label="Feeds" title="feeds that saw at least one of these invalid paths">${int(r.feeds)} of ${int(pairsState.ownDoc.feeds_total)}</td>`;
  const head = breadth ? '<th class="num" title="distinct prefixes whose paths break at this hop">Prefixes</th><th class="num" title="distinct origin ASes of those prefixes">Origin ASes</th><th class="num">Feeds</th>'
    : own ? '<th class="num">Invalid paths</th><th class="num">Routes</th><th class="num">Feeds</th>'
      : '<th class="num">Invalid paths</th><th class="num">Observations</th>';
  const cells = (r) => (breadth ? `<td class="num" data-label="Prefixes">${open(r, r.prefixes)}</td><td class="num" data-label="Origin ASes">${int(r.origins)}</td>${feeds(r)}`
    : own ? `<td class="num" data-label="Invalid paths">${int(r.invalid_paths)}</td><td class="num" data-label="Routes">${int(r.routes)}</td>${feeds(r)}`
      : `<td class="num" data-label="Invalid paths">${int(r.invalid_paths)}</td><td class="num" data-label="Observations">${int(r.invalid_observations)}</td>`);
  return `<table class="list stack pairs-table"><thead><tr><th>Customer AS</th><th>Provider AS seen</th>${head}<th>Check</th></tr></thead><tbody>${rows.map((r) =>
    `<tr data-pair="${esc(r.customer_asn)}-${esc(r.provider_asn)}"><td data-label="Customer">${asChip(r.customer_asn)}</td><td data-label="Provider">${asChip(r.provider_asn)}</td>
      ${cells(r)}
      <td data-label="Check"><a href="#asn=${esc(r.customer_asn)}" class="show-aspa" data-asn="${esc(r.customer_asn)}">ASPA</a> ·
        <a href="${RADAR}${esc(r.provider_asn)}-${esc(r.customer_asn)}" target="_blank" rel="noopener">Radar</a></td></tr>`).join("")}
    </tbody></table>`;
}

function renderPairs() {
  const own = !!pairsState.own;
  if (!own && !pairsState.bgpkit) { $("#pairs").innerHTML = '<p class="error">Not available right now.</p>'; return; }
  const index = own ? OWN_INDEX : pairsState.index;
  const all = own ? pairsState.own : pairsState.bgpkit.culprits || [];
  const choices = index ? PAIR_REGIONS : PAIR_REGIONS.filter(([k]) => k === "world");
  if (!choices.some(([k]) => k === pairsState.region)) pairsState.region = choices[0][0];
  const region = pairsState.region, label = PAIR_REGIONS.find(([k]) => k === region)[1];
  const rows = pairsIn(all, region, index);
  const pg = pageOf(rows, pairsState.page);
  pairsState.page = pg.page;
  const picker = `<label class="pairs-pick"><span class="muted small">Customer AS from</span><select id="pairs-region">${choices.map(([k, t]) =>
    `<option value="${k}"${k === region ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
  const where = region === "IN" ? " with a customer AS registered in India" : region === "AP" ? " with a customer AS delegated by APNIC" : "";
  let about;
  if (own) {
    const d = pairsState.ownDoc;
    about = `${int(rows.length)} pairs${where}, from every path in this portal's ${int(d.feeds_total)} RIS and RouteViews feeds ` +
      `(${int(d.paths_verified)} paths verified), routing data as of ${esc(formatIST(new Date(d.as_of)))}. ` +
      "A pair is listed where the customer sent the route to a provider its ASPA doesn't list, and that is where the path " +
      "breaks ASPA. " + (rows.every((r) => r.prefixes != null)
        ? "Most prefixes first: \"Prefixes\" counts the distinct prefixes whose paths break at this hop and \"Origin ASes\" the networks that originate them; neither grows just because the portal adds feeds. Click a number of prefixes for the prefixes and AS paths."
        : "Most invalid paths first; \"Routes\" counts each prefix seen by each feed.");
  } else {
    about = `${int(rows.length)} of BGPKIT's top ${int(all.length)} pairs worldwide for ${esc(fmtDate(pairsState.bgpkit.snapshot_date))}${where}, ` +
      "ordered by invalid paths. This portal's own list did not load, so these are BGPKIT's." +
      (region !== "world" && pairsState.apnicDate ? ` Regions from APNIC's delegated statistics of ${esc(pairsState.apnicDate)}.` : "") +
      (index ? "" : " (The region list did not load either, so only World is offered.)");
  }
  const table = !rows.length ? `<p class="muted">No invalid pair has a customer AS from ${esc(label)}${own ? " in this hour's data" : ` in BGPKIT's top ${int(all.length)} for this day`}.</p>`
    : pairsTable(pg.rows, own) + pager(pg, rows.length, 'data-list="pairs"');
  $("#pairs").innerHTML = `${picker}${table}<p class="muted small">${about} "Radar" checks the two-hop path on Cloudflare Radar's ASPA validator.</p>`;
  $("#pairs-region").addEventListener("change", (e) => {
    pairsState.region = e.target.value; pairsState.page = 1;
    try { localStorage.setItem(REGION_KEY, pairsState.region); } catch { /* storage blocked */ }
    renderPairs();
  });
  for (const b of $("#pairs").querySelectorAll('.pager-btn[data-list="pairs"]')) {
    b.addEventListener("click", () => { pairsState.page = Number(b.dataset.page); renderPairs(); $("#pairs").scrollIntoView({ block: "start" }); });
  }
  fillNames($("#pairs"));
  fillIx($("#pairs"));
  fillRegistry($("#pairs"));
}

async function getJson(url) {
  try {
    const r = await fetch(url);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** This portal's own pairs; else (fallback) APNIC regions for BGPKIT's list. */
async function loadPairs() {
  // APNIC's delegations: who allocated each customer (APNIC or an NIR such as IRINN), and the fallback's regions.
  const [doc, apnic] = await Promise.all([getJson("/data/validation/invalid_pairs.json"), getJson("/data/asregions/apnic.json")]);
  pairsState.apnic = apnic;
  const own = ownPairs(doc);
  if (own) { pairsState.own = own; pairsState.ownDoc = doc; return; }
  pairsState.index = regionIndex(apnic);
  if (apnic && /^\d{8}$/.test(apnic.date || "")) {
    pairsState.apnicDate = fmtDate(`${apnic.date.slice(0, 4)}-${apnic.date.slice(4, 6)}-${apnic.date.slice(6)}`);
  }
}

/** {byAsn: Map provider -> seen, feeds, asOf} from the hygiene data for this customer, or null. */
async function seenProviders(asn) {
  try {
    const [shard, summary, rs] = await Promise.all([
      getJson(`/data/validation/hygiene/asn/${Number(asn) % 100}.json`), getJson("/data/validation/hygiene/summary.json"),
      routeServers()]);
    const a = shard?.[String(Number(asn))];
    if (!a) return null;
    const observed = new Map((a.observed || []).map((o) => [o.asn, o]));
    return { byAsn: new Map((a.declared || []).map((d) => [d.asn, !!d.seen])), observed, all: a.observed || [], rs, feeds: summary?.feeds_total ?? "",
      asOf: summary?.as_of ? formatIST(new Date(summary.as_of)) : "" };
  } catch { return null; }
}

const shareText = (x) => (x == null ? "" : x < 0.001 ? "under 0.1%" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const REL = { provider: "provider", peer: "peer", customer: "customer", unknown: "not known" };

/**
 * Upstreams our feeds saw this AS send routes to that its ASPA does not list (from the hygiene data), so the
 * holder can see which ASes to add. CAIDA providers first ("Add to ASPA"), then pairs CAIDA can't classify
 * ("Check"); peers and customers are folded away, since they usually need no ASPA entry.
 */
function missingTable(asn, providers, seen) {
  const { add, ix, check, other } = notInAspa(seen.all, providers, (a) => seen.rs?.has(String(a)), isTier1);
  const advice = (o) => {
    if (seen.rs?.has(String(o.asn))) {
      return `<span class="seen-badge ixrs">IX route server</span> <span class="muted small">not a transit provider. If AS${esc(asn)}
        peers through this route server, list it: it puts its own AS in the path, so routes through it are ASPA invalid
        without it. If it sells AS${esc(asn)} transit, add it as a provider.</span>`;
    }
    if (o.rel === "provider" && isTier1(o.asn)) {
      return `<span class="seen-badge add">Add to ASPA</span> <span class="muted small">a Tier 1 network only sells transit, so it is
        AS${esc(asn)}'s provider${o.evidence === "weak" ? " (seen by few feeds: check the link is still in use)" : ""}</span>`;
    }
    if (o.rel === "provider") {
      return o.evidence === "weak"
        ? '<span class="seen-badge add weak">Add to ASPA?</span> <span class="muted small">seen by few feeds; check it is a provider</span>'
        : '<span class="seen-badge add">Add to ASPA</span> <span class="muted small">a provider not listed: routes through it are ASPA invalid</span>';
    }
    if (o.rel === "peer" || o.rel === "customer") {
      return `<span class="muted small">usually no change: a ${isTier1(o.asn) ? `Tier 1 ${esc(o.rel)}` : esc(o.rel)} needs no ASPA entry</span>`;
    }
    return '<span class="seen-badge check">Check</span> <span class="muted small">relationship not known; add it if it is a provider</span>';
  };
  const row = (o) => `<tr class="${seen.rs?.has(String(o.asn)) ? "is-ixrs" : o.rel === "provider" ? "is-missing" : ""}"><td data-label="Upstream">${asChip(o.asn)}</td>
    <td data-label="CAIDA relationship">${esc(REL[o.rel] || o.rel || "not known")}</td>
    <td data-label="In our feeds"><span class="small">by ${int(o.feeds)} of ${int(seen.feeds)} feeds · ${shareText(o.share)} of the routes
      AS${esc(asn)} sends upstream</span></td>
    <td data-label="Suggestion"><div class="seen-cell">${advice(o)}</div></td></tr>`;
  const head = '<thead><tr><th>Upstream</th><th>CAIDA relationship</th><th>In our feeds</th><th>Suggestion</th></tr></thead>';
  const main = [...add, ...ix, ...check];
  const parts = [add.length && `${int(add.length)} provider${add.length === 1 ? "" : "s"} to add`,
    ix.length && `${int(ix.length)} IX route server${ix.length === 1 ? "" : "s"}`,
    check.length && `${int(check.length)} to check`, other.length && `${int(other.length)} peer${other.length === 1 ? "" : "s"} or customer${other.length === 1 ? "" : "s"}`]
    .filter(Boolean);
  return `<h3 class="prov-summary">Seen in our feeds, not in the ASPA</h3>
    ${!main.length && !other.length ? `<p class="small"><span class="seen-badge yes">✓</span> Every upstream our feeds saw AS${esc(asn)}
      send routes to is in its ASPA.</p>` : `<p class="small">${parts.join(" · ")}</p>`}
    ${main.length ? `<table class="list stack prov-table miss-table">${head}<tbody>${main.map(row).join("")}</tbody></table>` : ""}
    ${other.length ? `<details class="miss-other"><summary>${int(other.length)} upstream${other.length === 1 ? "" : "s"} CAIDA calls a peer or
      customer (usually no change)</summary><table class="list stack prov-table miss-table">${head}<tbody>${other.map(row).join("")}</tbody></table></details>` : ""}
    <p class="muted small">Relationships are CAIDA's AS relationship inference; "IX RS" marks ASNs PeeringDB lists as a route
      server (self-declared there, so check it). A route server that leaves its AS out of the path never shows up here. An upstream seen by few feeds (weak evidence) may be a
      short-lived or leaked path, so check it before adding.</p>`;
}

/** The providers of an ASPA as a table: provider, and whether our feeds saw it as the AS's upstream (with how much). */
function providersTable(asn, providers, seen) {
  const share = shareText;
  const info = (p) => {
    if (!seen || !seen.byAsn.has(p)) return { rank: 2, html: '<span class="muted small">no data this hour</span>' };
    if (!seen.byAsn.get(p)) {
      return { rank: 1, html: `<span class="seen-badge no">Not seen</span>
        <span class="muted small">allowed; often a backup link, or one our feeds don't see</span>` };
    }
    const o = seen.observed.get(p);
    return { rank: 0, share: o?.share ?? 0, html: `<span class="seen-badge yes">✓ Seen</span>
      ${o ? `<span class="small">by ${int(o.feeds)} of ${int(seen.feeds)} feeds · ${share(o.share)} of the routes AS${esc(asn)} sends upstream</span>` : ""}` };
  };
  const rows = providers.map((p) => ({ p, ...info(p) })).sort((a, b) => a.rank - b.rank || (b.share ?? 0) - (a.share ?? 0) || a.p - b.p);
  const nSeen = rows.filter((r) => r.rank === 0).length;
  return `<p class="prov-summary"><strong>${int(providers.length)} authorised provider${providers.length === 1 ? "" : "s"}</strong>${seen
    ? ` · <span class="seen-count">${int(nSeen)} seen in our feeds</span>${nSeen < providers.length ? ` · ${int(providers.length - nSeen)} not seen` : ""}` : ""}</p>
    <table class="list stack prov-table"><thead><tr><th>Provider</th><th>In our feeds</th></tr></thead><tbody>${rows.map((r) =>
      `<tr class="${r.rank === 0 ? "is-seen" : r.rank === 1 ? "not-seen" : ""}"><td data-label="Provider">${asChip(r.p)}</td>
        <td data-label="In our feeds"><div class="seen-cell">${r.html}</div></td></tr>`).join("")}</tbody></table>`;
}

async function showAspa(asn) {
  const out = $("#aspa-result");
  if (!/^\d+$/.test(asn) || Number(asn) < 1 || Number(asn) > 4294967295) {
    out.innerHTML = '<p class="error">Enter an AS number, for example 148000.</p>';
    return;
  }
  out.innerHTML = `<p class="muted">Looking up the ASPA of AS${esc(asn)}…</p>`;
  try {
    const res = await api(`aspa/provider-sets?customer=${asn}&limit=500`);
    const current = (res.data || []).filter((r) => r.last_seen == null);
    if (!current.length) {
      const old = (res.data || []).length;
      out.innerHTML = `<p class="notice">AS${esc(asn)} publishes no ASPA today${old ? " (it did earlier)" : ""}.
        Paths through it cannot be checked with ASPA.${isTier1(asn) ? ` As a Tier 1 network it buys no transit, so its ASPA
        would be AS0 only (no providers).` : ""}</p>`;
      return;
    }
    const providers = [...new Set(current.map((r) => r.provider_asn))].sort((a, b) => a - b);
    // Was each provider seen as this AS's upstream in our own feeds? (aspa-validation's hygiene, same hour's data.)
    const seen = await seenProviders(asn);
    const tas = [...new Set(current.map((r) => r.ta))].join(", ");
    const since = current.map((r) => r.first_seen).sort()[0];
    const as0 = providers.length === 1 && providers[0] === 0;
    out.innerHTML = `<div class="aspa-card">
      <div class="aspa-head">${asChip(asn)} <span class="muted small">ASPA in the ${esc(tas)} RPKI · since ${esc(fmtDate(since))}</span></div>
      ${isTier1(asn) ? `<p class="t1-note ${as0 ? "ok" : "warn"}">${as0
        ? `<strong>Tier 1:</strong> AS0 is what a Tier 1 network is expected to publish, since it buys no transit.`
        : `<strong>Tier 1:</strong> a Tier 1 network buys no transit, so its ASPA is expected to be AS0 only. This one lists
          providers; check whether they are really providers (paid transit) or peers.`}</p>` : ""}
      ${as0 ? `<p><strong>AS0 only:</strong> AS${esc(asn)} declares that it has no upstream providers, so any path where
        it appears to have a provider is invalid.</p>${seen ? missingTable(asn, [], seen) : ""}`
        : `${providersTable(asn, providers.filter((p) => p !== 0), seen)}
          ${seen ? `<p class="muted small">"Seen": our ${int(seen.feeds)} RIS and RouteViews feeds saw at least one route that
            AS${esc(asn)} sent to that provider (its own prefixes or ones it carries), routing data as of ${esc(seen.asOf)}.
            <a href="/hygiene/#asn=${esc(asn)}">Full comparison on the hygiene page →</a></p>
            ${missingTable(asn, providers, seen)}` : ""}`}
      <p class="muted small"><a href="${RADAR}${esc(asn)}" target="_blank" rel="noopener">Check paths through AS${esc(asn)} on Cloudflare Radar →</a></p>
    </div>`;
    fillNames(out);
    fillRegistry(out);
    fillIx(out);
  } catch (e) {
    out.innerHTML = `<p class="error">BGPKIT did not answer (${esc(e.message)}). Try again in a minute.</p>`;
  }
}

$("#aspa-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const asn = $("#asn").value.trim().replace(/^as/i, "") || "148000"; // empty box: the example AS
  $("#asn").value = asn;
  history.replaceState(null, "", `#asn=${asn}`);
  showAspa(asn);
});
document.addEventListener("click", (e) => {
  const a = e.target.closest(".show-aspa");
  if (!a) return;
  e.preventDefault();
  $("#asn").value = a.dataset.asn;
  history.replaceState(null, "", `#asn=${a.dataset.asn}`);
  showAspa(a.dataset.asn);
  $("#aspa-form").scrollIntoView({ behavior: "smooth", block: "start" });
});

(async function init() {
  const status = $("#aspa-status");
  const hashAsn = (location.hash.match(/asn=(\d+)/) || [])[1];
  if (hashAsn) { $("#asn").value = hashAsn; showAspa(hashAsn); }
  const [summary, counts, pairs] = await Promise.allSettled([
    api("summary"), api("aspa/verdict-counts"), api("aspa/invalid-pairs?limit=200"), loadPairs(),
  ]);
  const failed = [summary, counts, pairs].filter((r) => r.status === "rejected");
  if (counts.status === "fulfilled" && summary.status === "fulfilled") renderTiles(summary.value, counts.value);
  if (counts.status === "fulfilled") renderVerdicts(counts.value);
  else $("#verdicts").innerHTML = '<p class="error">Path verdicts are not available right now.</p>';
  if (pairs.status === "fulfilled") pairsState.bgpkit = pairs.value;
  renderPairs(); // this portal's own pairs, or BGPKIT's when ours did not load
  if (failed.length === 3) {
    status.className = "banner stale";
    status.textContent = `BGPKIT did not answer (${failed[0].reason.message}). The ASPA statistics will be back when it does.`;
  } else {
    const day = counts.status === "fulfilled" ? counts.value.snapshot_date : null;
    status.className = failed.length ? "banner stale" : "banner";
    status.innerHTML = (day ? `ASPA path data for <strong>${esc(fmtDate(day))}</strong> (UTC day), ` : "") +
      `live from <a href="https://bgpkit.com/api">BGPKIT</a>.` + (failed.length ? " Some parts did not load; try reloading." : "");
  }
})();
