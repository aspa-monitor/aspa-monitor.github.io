// ASPA page. Own data: the RPKI summary (rpki-aspa-data, data/rpki/summary.json), the ASPA Look Up (rpki-aspa-data by
// customer, data/rpki/aspas/<asn % 100>.json), and from aspa-validation the hourly check of each ASPA against the
// upstreams seen in our feeds (data/validation/hygiene/: summary.json for the tiles, the Incomplete ASPAs list and the
// country table; asn/<asn % 100>.json per AS for the Look Up) and the invalid pairs. One registry and country scope
// (#rir=&cc=, remembered) filters the tiles, the lists and the pairs. The free BGPKIT API (client and 30-minute cache
// in bgpkit.js) serves only the top pairs, when ours did not load.
import { asName, clipName, fillNames, shortName } from "./asnames.js";
import { api } from "./bgpkit.js";
import { OWN_INDEX, detailsKey, markHop, ownPairs, pageOf, pairsIn, prefixGroups, regionIndex, registryIndex }
  from "./pairregions.js";
import { CAIDA_REL_TH, GROUPS, RIRS, byCountry, groupCounts, inScope, missingLists, notInAspa, pairEffects, summaryRows }
  from "./aspacheck.js";
import { IX_TAG, fillIx, routeServers } from "./ixrs.js";
import { TIER1 } from "./peergroups.js";
import { formatIST } from "./timefmt.js";
import { showCustomers } from "./aspacustomers.js";
import { FAN, capNodes, renderFan, splitName } from "./aspafan.js";
import { download, fanPng } from "./fanpng.js";
import { whoisButton, whoisChip, wireWhois } from "./whois.js";
import { attachAsnSuggest, loadAsnList, suggest } from "./asnsuggest.js";

const RADAR = "https://radar.cloudflare.com/routing/aspa-validation?path=";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Number(n).toLocaleString(); // same grouping as the rest of the site
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const isTier1 = (asn) => TIER1.has(String(Number(asn)));
/** "Tier 1" tag after the AS name: our fixed Tier 1 list (TIER1 in peergroups.js, the one the path graph uses). */
const tier1Tag = (asn) => (isTier1(asn)
  ? '<span class="t1-tag" title="Tier 1 network (our fixed list: it buys no transit, so its ASPA should be AS0)">Tier 1</span>' : "");

/** An AS chip followed by its WHOIS button. */
const asChipWhois = (asn) => `<span class="asn-w">${asChip(asn)}${whoisButton(asn)}</span>`;
const fillChips = (root) => { fillNames(root); fillRegistry(root); fillIx(root); };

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

const TA_NAMES = { afrinic: "AFRINIC", apnic: "APNIC", arin: "ARIN", lacnic: "LACNIC", ripe: "RIPE NCC" };
const RIR_NAME = Object.fromEntries(RIRS);
const LATE_HOURS = 3; // the hourly check counts as late after this
let regionName;
try { regionName = new Intl.DisplayNames(["en"], { type: "region" }); } catch { regionName = null; }
const country = (cc) => (cc === "ZZ" || !cc ? "Unknown" : (regionName?.of(cc) || cc));
// What "country" means here (tooltip on the Country picker and the country table).
const CC_NOTE = "The country the AS is registered to, from the registries' delegation data (NRO combined statistics). " +
  "It is not where the AS's routes are seen: a network registered in one country can operate in others.";
const ccLabel = (text) => `<span class="has-note" title="${esc(CC_NOTE)}">${esc(text)}</span>`;
const evTag = (e) => (e ? `<span class="ev ${esc(e)}" title="evidence: share of our feeds that saw the hop">${esc(e)}</span>` : "");

// ---------- registry and country scope ----------

// The page address keeps what is shown: #asn=9829, and #rir=apnic&cc=IN for the scope, so a view can be shared and
// the Back button undoes a country picked from the table. The scope is also remembered (localStorage).
const SCOPE_KEY = "aspaScope";
const check = { doc: null, rows: [] }; // aspa-validation's hourly check (summary.json), rows from summaryRows
const scope = { rir: "apnic", cc: "IN" };
try { Object.assign(scope, JSON.parse(localStorage.getItem(SCOPE_KEY) || "{}")); } catch { /* storage blocked */ }
if (!RIRS.some(([k]) => k === scope.rir)) scope.rir = "apnic";

const hashGet = (k) => new URLSearchParams(location.hash.slice(1)).get(k);
function hashSet(changes, push = false) {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const [k, v] of Object.entries(changes)) { if (v) p.set(k, v); else p.delete(k); }
  const h = p.toString();
  history[push ? "pushState" : "replaceState"](null, "", h ? `#${h}` : location.pathname + location.search);
}
/** Registry and country from the address (when there and valid), into scope. */
function scopeFromHash() {
  const rir = hashGet("rir"), cc = hashGet("cc");
  if (rir && RIRS.some(([k]) => k === rir)) scope.rir = rir;
  if (cc !== null) scope.cc = /^[A-Z]{2}$/i.test(cc) ? cc.toUpperCase() : "";
}
function saveScope(push = false) {
  try { localStorage.setItem(SCOPE_KEY, JSON.stringify({ rir: scope.rir, cc: scope.cc })); } catch { /* storage blocked */ }
  hashSet({ rir: scope.rir, cc: scope.cc || "all" }, push);
}
/** "India", "APNIC" or "all registries": the scope in words. */
const scopeName = () => (scope.cc ? country(scope.cc) : scope.rir === "all" ? "all registries" : RIR_NAME[scope.rir]);

function renderScope() {
  const ccs = byCountry(inScope(check.rows, scope.rir));
  if (check.rows.length && scope.cc && !ccs.some((c) => c.cc === scope.cc)) scope.cc = "";
  $("#scope").innerHTML =
    `<label class="pairs-pick"><span class="muted small">Registry</span><select id="scope-rir">${RIRS.map(([k, t]) =>
      `<option value="${k}"${k === scope.rir ? " selected" : ""}>${t}</option>`).join("")}</select></label>
     <label class="pairs-pick"><span class="muted small">${ccLabel("Country")}</span><select id="scope-cc"><option value="">All countries</option>${ccs.map((c) =>
      `<option value="${esc(c.cc)}"${c.cc === scope.cc ? " selected" : ""}>${esc(country(c.cc))} (${int(c.total)})</option>`).join("")}</select></label>`;
  $("#scope-rir").addEventListener("change", (e) => { scope.rir = e.target.value; scope.cc = ""; saveScope(); renderScoped(); });
  $("#scope-cc").addEventListener("change", (e) => { scope.cc = e.target.value; saveScope(); renderScoped(); });
}

// Hover text for the "Incomplete ASPA" tile.
const INCOMPLETE_NOTE = "ASes whose ASPA leaves out a provider they actually use: our feeds see routes from the AS through an "
  + "upstream that CAIDA labels its provider, and the ASPA does not list it. Routes through that provider could be marked "
  + "ASPA-invalid. Listing extra providers we don't see (backup links) is allowed and is not counted here.";

/** Tiles for the scope: ASPAs, Incomplete ASPA, AS0 and invalid pairs; a line under them for ASPAs not checked. */
function renderTiles(rows, nPairs) {
  const c = groupCounts(rows);
  const incomplete = c.under_declared + c.under_and_over;
  const tile = (v, l, sub, note, warn) => `<div class="tile${warn ? " warn" : ""}"><div class="tile-value">${esc(v)}</div><div class="tile-label">${note
    ? `<span class="has-note" title="${esc(note)}">${esc(l)}</span>` : esc(l)}</div><div class="tile-sub muted small">${esc(sub)}</div></div>`;
  const share = (n) => (c.total ? `${Math.round((n / c.total) * 100)}% of these ASPAs` : "");
  $("#tiles").innerHTML = [
    tile(int(c.total), "ASPAs", scope.cc ? country(scope.cc) : scope.rir === "all" ? "All registries" : RIR_NAME[scope.rir]),
    tile(int(incomplete), "Incomplete ASPA", share(incomplete), INCOMPLETE_NOTE, incomplete > 0),
    tile(int(c.as0), "AS0 (no providers)", share(c.as0)),
    nPairs != null && tile(int(nPairs), "Invalid customer - provider pairs", `seen in BGP, customer in ${scopeName()}`),
  ].filter(Boolean).join("");
  const nc = $("#not-checked");
  nc.hidden = !c.not_visible;
  nc.textContent = `${int(c.not_visible)} more ASPA${c.not_visible === 1 ? "" : "s"} could not be checked: none of our feeds saw a route from ${
    c.not_visible === 1 ? "this AS" : "these ASes"} through an upstream.`;
}

/** Without the hourly check: the ASPA count from the RPKI summary only. */
function renderRpkiTile(rpki) {
  $("#tiles").innerHTML = `<div class="tile"><div class="tile-value">${esc(int(rpki.aspas))}</div><div class="tile-label">ASes with an ASPA</div>
    <div class="tile-sub muted small">valid now, all RIRs</div></div>`;
}

// The Incomplete ASPAs list on screen: its scope's rows and the page of each part (strong/partial, and low evidence).
const incState = { rows: [], page: { main: 1, weak: 1 } };

/** The Incomplete ASPAs list for the scope, with the invalid pairs each missing provider causes in BGP; 10 a page. */
function renderIncomplete(rows = incState.rows) {
  incState.rows = rows;
  const box = $("#incomplete");
  if (!check.doc) { box.innerHTML = '<p class="muted">The hourly ASPA check is not available right now.</p>'; return; }
  const { confirmed, weak } = missingLists(rows, check.doc.missing || {});
  const total = check.doc.feeds_total;
  const effects = pairEffects(pairsState.own);
  // "4 prefixes invalid via AS18229"; without the pairs' prefix counts, "20 invalid paths via AS18229".
  const unit = pairsState.own?.every((r) => r.prefixes != null) ? ["prefix invalid", "prefixes invalid"] : ["invalid path", "invalid paths"];
  const effect = (i) => i.providers.map((p) => {
    const n = effects.get(`${i.asn}-${p.asn}`);
    return n ? `<div class="small">${int(n)} ${unit[n === 1 ? 0 : 1]} via AS${esc(p.asn)}</div>` : "";
  }).join("") || '<span class="muted small">none in this hour\'s pairs</span>';
  const withCc = !scope.cc;
  const table = (all, part) => {
    const pg = pageOf(all, incState.page[part]);
    incState.page[part] = pg.page;
    return tableRows(pg.rows) + pager(pg, all.length, `data-list="inc-${part}"`);
  };
  const tableRows = (items) => `<table class="list stack"><thead><tr><th>AS</th>${withCc ? `<th>${ccLabel("Country")}</th>` : ""}
    <th>Provider seen, not in its ASPA</th><th>Evidence</th><th>Effect in BGP</th><th></th></tr></thead>
    <tbody>${items.map((i) => `<tr><td data-label="AS">${whoisChip(i.asn, asChip(i.asn))}</td>${withCc ? `<td data-label="Country">${esc(country(i.cc))}</td>` : ""}
      <td data-label="Provider not in ASPA">${i.providers.map((p) => `<div class="h-miss">${whoisChip(p.asn, asChip(p.asn))}
        <span class="muted small">seen by ${int(p.feeds)} of ${int(total)} feeds, ${shareText(p.share)} of its routes</span></div>`).join("")}</td>
      <td data-label="Evidence">${evTag(i.evidence)}</td><td data-label="Effect in BGP">${effect(i)}</td>
      <td><a href="#asn=${esc(i.asn)}" class="show-aspa" data-asn="${esc(i.asn)}">Look up</a></td></tr>`).join("")}</tbody></table>`;
  box.innerHTML = `<p class="small h-scope">Showing <strong>${esc(scopeName())}</strong>, as picked at the top of the page. Click any AS for its WHOIS record.</p>` +
    (confirmed.length ? table(confirmed, "main") : `<p class="muted">No incomplete ASPA with strong or partial evidence in ${esc(scopeName())}.</p>`) +
    (weak.length ? `<details class="h-weak"><summary>Low evidence: ${int(weak.length)} more, each seen by only a few feeds</summary>
      <p class="muted small">These hops were seen by fewer than a quarter of our feeds. They may be backup or regional links that
        most of the Internet never sees, and cannot be confirmed from collector data.</p>${table(weak, "weak")}</details>` : "");
  fillChips(box);
  for (const b of box.querySelectorAll('.pager-btn[data-list^="inc-"]')) {
    b.addEventListener("click", () => {
      const part = b.dataset.list.slice(4);
      incState.page[part] = Number(b.dataset.page);
      renderIncomplete();
      if (part === "weak") $("#incomplete .h-weak").open = true;
      (part === "weak" ? $("#incomplete .h-weak") : $("#incomplete-head")).scrollIntoView({ block: "start" });
    });
  }
}

/** Countries of the picked registry (most ASPAs first, 30 at most); a country's name sets the scope to it. */
function renderCountries() {
  const box = $("#countries");
  if (!check.doc) { box.innerHTML = '<p class="muted">The hourly ASPA check is not available right now.</p>'; return; }
  const all = byCountry(inScope(check.rows, scope.rir));
  const ccs = all.slice(0, 30);
  box.innerHTML = !ccs.length ? '<p class="muted">No ASPAs here.</p>' :
    `<p class="small h-scope">Countries in <strong>${esc(scope.rir === "all" ? "all registries" : RIR_NAME[scope.rir])}</strong>; pick one to
      show only its ASPAs above.</p>
    <table class="list stack"><thead><tr><th>${ccLabel("Country")}</th><th class="num">ASPAs</th><th class="num">Incomplete ASPA</th>
      <th class="num">AS0</th><th class="num">Not checked</th></tr></thead>
      <tbody>${ccs.map((c) => `<tr${c.cc === scope.cc ? ' class="is-picked"' : ""}><td data-label="Country"><a href="#cc=${esc(c.cc)}" class="scope-cc"
        data-cc="${esc(c.cc)}" title="Show only ${esc(country(c.cc))}'s ASPAs">${esc(country(c.cc))}</a></td>
        <td class="num" data-label="ASPAs">${int(c.total)}</td><td class="num" data-label="Incomplete ASPA">${int(c.under_declared + c.under_and_over)}</td>
        <td class="num" data-label="AS0">${int(c.as0)}</td><td class="num" data-label="Not checked">${int(c.not_visible)}</td></tr>`).join("")}</tbody></table>` +
    (all.length > 30 ? '<p class="muted small">The 30 countries with the most ASPAs; pick another under Country at the top.</p>' : "");
}

/** Everything the scope filters: tiles, Incomplete ASPAs, pairs, countries. */
function renderScoped() {
  if (check.doc) {
    renderScope();
    const rows = inScope(check.rows, scope.rir, scope.cc);
    renderTiles(rows, pairsState.own ? pairsIn(pairsState.own, scope, OWN_INDEX).length : null);
    incState.page = { main: 1, weak: 1 };
    renderIncomplete(rows);
  }
  renderCountries();
  pairsState.page = 1;
  renderPairs();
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

// An AS path drawn as boxes (AS number, short name under it) joined by arrows, read left to right: the feed's peer
// reaches the prefix through these ASes. The hop that breaks ASPA has its two boxes highlighted and a red ✗ arrow.
const BOX_NAME = 20; // name characters in a path box (full name in the tooltip)
const pbox = (h, feeds) => `<span class="pbox${h.hop ? " hop" : ""}" data-pasn="${esc(h.asn)}"${feeds ? ` data-feeds="${esc(feeds)}"` : ""}>
  <span class="pbox-num">AS${esc(h.asn)}</span><span class="pbox-name"></span></span>`;

/** {head, tail}: the path's boxes before the provider of the breaking hop, and from it on (tail is "" without one). */
function pathParts(path, c, p, feeds = "") {
  const hops = markHop(path, c, p);
  const parts = hops.map((h, i) => {
    if (!i) return pbox(h, feeds);
    const bad = hops[i - 1].hop && h.hop;
    const arrow = bad ? `<span class="parr bad" title="AS${esc(c)} passed the route to AS${esc(p)}, which its ASPA does not list">→<b>✗</b></span>`
      : '<span class="parr" aria-hidden="true">→</span>';
    return `<span class="pstep">${arrow}${pbox(h)}</span>`; // the arrow wraps with its box
  });
  const k = hops.findIndex((h) => h.hop);
  return k < 0 ? { head: parts.join(""), tail: "" } : { head: parts.slice(0, k).join(""), tail: parts.slice(k).join("") };
}

function pathHtml(path, c, p, feeds) {
  const { head, tail } = pathParts(path, c, p, feeds);
  return `<span class="pboxes">${head}${tail}</span>`;
}

/** Names into the path boxes under root (short, clipped; full name and the feeds in the tooltip). */
function fillPathNames(root) {
  for (const b of root.querySelectorAll(".pbox:not([data-done])")) {
    b.dataset.done = "1";
    const asn = b.dataset.pasn;
    const feeds = b.dataset.feeds ? `\nfeed: ${b.dataset.feeds}` : "";
    b.title = `AS${asn}${feeds}`;
    asName(Number(asn)).then(({ name }) => {
      if (!name) return;
      b.querySelector(".pbox-name").textContent = clipName(shortName(name), BOX_NAME);
      b.title = `AS${asn} ${name}${feeds}`;
    });
  }
}
const READ_PATH = '<p class="muted small path-read">Read each path left to right: the feed\'s peer reaches the prefix through these networks, the origin last (the route itself was passed the other way, right to left).</p>';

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
    return `${READ_PATH}<div class="detail-scroll"><table class="list detail"><thead><tr><th>AS path (collector peer first, origin last)</th><th class="num">Routes</th><th>Feeds</th></tr></thead>
      <tbody>${pg.rows.map(([path, routes, feeds]) => `<tr><td data-label="AS path">${pathHtml(path, c, p, feeds.map((f) => feedNames?.[f] || f).join(", "))}</td><td class="num" data-label="Routes">${int(routes)}</td>
        <td data-label="Feeds">${feeds.map(feedLabel).join(", ")}</td></tr>`).join("")}</tbody></table></div>${pager(pg, d.paths.length, data)}`;
  }
  // Prefixes behind the same AS paths share one block: the prefixes as links (with "invalid/seen" distinct paths,
  // all feeds), then those paths once, lined up on the hop that breaks ASPA. Each path starts with the feed's peer,
  // so the feed name is the path's tooltip instead of a column.
  const groups = prefixGroups(d);
  const pg = pageOf(groups, page);
  const pathFeeds = new Map(d.paths.map(([path, , feeds]) => [path, feeds]));
  const ratio = (x) => x.seenInvalid ? `<span class="pg-ratio" title="distinct AS paths for this prefix, all feeds: ASPA invalid / seen">${int(x.seenInvalid[1])}/${int(x.seenInvalid[0])}</span>` : "";
  const link = (x) => `<a class="pg-prefix" href="/lookup/?q=${encodeURIComponent(x.prefix)}&amp;source=${encodeURIComponent(x.feeds[0])}">${esc(x.prefix)}${ratio(x)}</a>`;
  const SHOW = 12; // prefixes shown before "+N more"
  const block = (g) => {
    const more = g.prefixes.length - SHOW;
    const list = g.prefixes.map((x, i) => (i < SHOW ? link(x) : link(x).replace("<a ", "<a hidden "))).join("")
      + (more > 0 ? `<button type="button" class="pg-more">+${int(more)} more</button>` : "");
    const rows = g.paths.map((path) => {
      const feeds = (pathFeeds.get(path) || []).map((f) => feedNames?.[f] || f).join(", ");
      const { head, tail } = pathParts(path, c, p, feeds);
      return `<span class="pg-row"><span class="pg-head">${head}</span><span class="pg-tail">${tail}</span></span>`;
    }).join("");
    return `<div class="pgroup"><div class="pg-prefixes"><span class="muted small">${int(g.prefixes.length)} prefix${g.prefixes.length === 1 ? "" : "es"} ·
      ${int(g.paths.length)} path${g.paths.length === 1 ? "" : "s"} · ${int(g.feeds.length)} feed${g.feeds.length === 1 ? "" : "s"}</span>${list}</div>
      <div class="detail-scroll"><div class="pg-paths">${rows}</div></div></div>`;
  };
  return `${READ_PATH}${groups.length > 1 ? `<p class="muted small">${int(groups.length)} groups of prefixes; prefixes behind the same AS paths are grouped.</p>` : ""}
    ${pg.rows.map(block).join("")}${pager(pg, groups.length, data)}`;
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
    cell.innerHTML = `<p class="small">${title} behind AS${esc(c)} → AS${esc(p)}.
      <span class="muted">The highlighted hop breaks ASPA: AS${esc(c)} passed the route to AS${esc(p)}, but AS${esc(c)}'s ASPA
        does not list AS${esc(p)} as one of its providers. Possible reasons: AS${esc(c)} forgot to add AS${esc(p)} to its
        ASPA; or AS${esc(p)} is only a peer of AS${esc(c)}, not its provider, and passed the route on to its own upstreams
        by mistake (a route leak); or the AS${esc(c)} → AS${esc(p)} link in the path is forged (a hijack).</span></p>
      ${detailTable(d, view, c, p, page)}`;
    fillPathNames(cell);
  } catch (e) {
    cell.innerHTML = `<p class="error">Could not load the details (${esc(e.message)}). Try again in a minute.</p>`;
  }
}

document.addEventListener("click", (e) => {
  const more = e.target.closest(".pg-more");
  if (more) { // "+N more" prefixes in a group: show them all
    more.parentElement.querySelectorAll(".pg-prefix[hidden]").forEach((a) => { a.hidden = false; });
    more.remove();
    return;
  }
  const b = e.target.closest(".pair-open, .pager-btn[data-c], .detail-view");
  if (!b) return;
  e.preventDefault();
  showDetails(b, b.classList.contains("pager-btn") ? Number(b.dataset.page) : 1);
});

// Invalid pairs whose customer AS is in the page's scope. Main source: every pair from this portal's own RIS and
// RouteViews feeds (aspa-validation, data/validation/invalid_pairs.json). Fallback when that file is missing: BGPKIT's
// top 200 worldwide for the day, placed with APNIC's delegated statistics (APNIC scopes only).
const pairsState = { own: null, ownDoc: null, bgpkit: null, index: null, apnic: null, apnicDate: null, page: 1 };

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
    `<tr data-pair="${esc(r.customer_asn)}-${esc(r.provider_asn)}"><td data-label="Customer">${asChipWhois(r.customer_asn)}</td><td data-label="Provider">${asChipWhois(r.provider_asn)}</td>
      ${cells(r)}
      <td data-label="Check"><a href="#asn=${esc(r.customer_asn)}" class="show-aspa" data-asn="${esc(r.customer_asn)}">ASPA</a> ·
        <a href="${RADAR}${esc(r.provider_asn)}-${esc(r.customer_asn)}" target="_blank" rel="noopener">Radar</a></td></tr>`).join("")}
    </tbody></table>`;
}

function renderPairs() {
  const own = !!pairsState.own;
  if (!own && !pairsState.bgpkit) { $("#pairs").innerHTML = '<p class="error">Not available right now.</p>'; return; }
  const all = own ? pairsState.own : pairsState.bgpkit.culprits || [];
  // BGPKIT's rows can only be placed for APNIC scopes (APNIC's delegations): otherwise every row, said so below.
  let index = own ? OWN_INDEX : pairsState.index;
  const unplaced = !own && (!index || (all.length && index(all[0], scope) === null));
  if (unplaced) index = null;
  const rows = pairsIn(all, scope, index);
  const pg = pageOf(rows, pairsState.page);
  pairsState.page = pg.page;
  const where = unplaced || (scope.rir === "all" && !scope.cc) ? "" : scope.cc ? ` with a customer AS registered in ${country(scope.cc)}`
    : ` with a customer AS delegated by ${RIR_NAME[scope.rir]}`;
  let about;
  if (own) {
    const d = pairsState.ownDoc;
    about = `${int(rows.length)} pairs${esc(where)}, from every path in this portal's ${int(d.feeds_total)} RIS and RouteViews feeds ` +
      `(${int(d.paths_verified)} paths verified), routing data as of ${esc(formatIST(new Date(d.as_of)))}. ` +
      "A pair is listed where the customer sent the route to a provider its ASPA doesn't list, and that is where the path " +
      "breaks ASPA. " + (rows.every((r) => r.prefixes != null)
        ? "Most prefixes first: \"Prefixes\" counts the distinct prefixes whose paths break at this hop and \"Origin ASes\" the networks that originate them; neither grows just because the portal adds feeds. Click a number of prefixes for the prefixes and AS paths."
        : "Most invalid paths first; \"Routes\" counts each prefix seen by each feed.");
  } else {
    about = `${int(rows.length)} of BGPKIT's top ${int(all.length)} pairs worldwide for ${esc(fmtDate(pairsState.bgpkit.snapshot_date))}${esc(where)}, ` +
      "ordered by invalid paths. This portal's own list did not load, so these are BGPKIT's." +
      (unplaced ? " They can only be filtered for APNIC and its countries, so every pair is shown." : "") +
      (!unplaced && pairsState.apnicDate ? ` Placed with APNIC's delegated statistics of ${esc(pairsState.apnicDate)}.` : "");
  }
  const table = !rows.length ? `<p class="muted">No invalid pair has a customer AS in ${esc(scopeName())}${own ? " in this hour's data" : ` in BGPKIT's top ${int(all.length)} for this day`}.</p>`
    : pairsTable(pg.rows, own) + pager(pg, rows.length, 'data-list="pairs"');
  $("#pairs").innerHTML = `${table}<p class="muted small">${about} "Radar" checks the two-hop path on Cloudflare Radar's ASPA validator.</p>`;
  for (const b of $("#pairs").querySelectorAll('.pager-btn[data-list="pairs"]')) {
    b.addEventListener("click", () => { pairsState.page = Number(b.dataset.page); renderPairs(); $("#pairs-head").scrollIntoView({ block: "start" }); });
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
  // APNIC's delegations: the fallback's regions.
  const [doc, apnic] = await Promise.all([getJson("/data/validation/invalid_pairs.json"), getJson("/data/asregions/apnic.json")]);
  const own = ownPairs(doc);
  if (own) { pairsState.own = own; pairsState.ownDoc = doc; return; }
  pairsState.index = regionIndex(apnic);
  if (apnic && /^\d{8}$/.test(apnic.date || "")) {
    pairsState.apnicDate = fmtDate(`${apnic.date.slice(0, 4)}-${apnic.date.slice(4, 6)}-${apnic.date.slice(6)}`);
  }
}

/** {byAsn: Map provider -> seen, feeds, asOf, group, evidence} from this hour's check of this customer, or null. */
async function seenProviders(asn) {
  try {
    const [shard, rs] = await Promise.all([getJson(`/data/validation/hygiene/asn/${Number(asn) % 100}.json`), routeServers()]);
    const a = shard?.[String(Number(asn))];
    if (!a) return null;
    const summary = check.doc;
    const observed = new Map((a.observed || []).map((o) => [o.asn, o]));
    return { byAsn: new Map((a.declared || []).map((d) => [d.asn, !!d.seen])), observed, all: a.observed || [], rs, feeds: summary?.feeds_total ?? "",
      asOf: summary?.as_of ? formatIST(new Date(summary.as_of)) : "", group: a.group, evidence: a.evidence };
  } catch { return null; }
}

/** The AS's result in this hour's check, as a tag (its meaning in the tooltip). */
function groupLine(seen) {
  const g = seen && GROUPS[seen.group];
  return g ? `<p class="group-line"><span class="h-group ${esc(g.tone)}" title="${esc(g.text)}">${esc(g.name)}</span>${seen.evidence ? ` ${evTag(seen.evidence)}` : ""}</p>` : "";
}

const shareText = (x) => (x == null ? "" : x < 0.001 ? "under 0.1%" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const REL = { provider: "provider", peer: "peer", customer: "customer", unknown: "not known" };

/**
 * Upstreams our feeds saw this AS send routes to that its ASPA does not list (from this hour's check), so the
 * holder can see which ASes to add. One table: CAIDA providers first ("Add to ASPA"), IX route servers, pairs CAIDA
 * can't classify ("Check"), then peers and customers (usually no ASPA entry).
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
  const head = `<thead><tr><th>Upstream</th>${CAIDA_REL_TH}<th>In our feeds</th><th>Suggestion</th></tr></thead>`;
  const all = [...add, ...ix, ...check, ...other];
  const parts = [add.length && `${int(add.length)} provider${add.length === 1 ? "" : "s"} to add`,
    ix.length && `${int(ix.length)} IX route server${ix.length === 1 ? "" : "s"}`,
    check.length && `${int(check.length)} to check`, other.length && `${int(other.length)} peer${other.length === 1 ? "" : "s"} or customer${other.length === 1 ? "" : "s"}`]
    .filter(Boolean);
  return `<h3 class="prov-summary">Seen in our feeds, not in the ASPA</h3>
    ${!all.length ? `<p class="small"><span class="seen-badge yes">✓</span> Every upstream our feeds saw AS${esc(asn)}
      send routes to is in its ASPA.</p>` : `<p class="small">${parts.join(" · ")}</p>`}
    ${all.length ? `<table class="list stack prov-table miss-table">${head}<tbody>${all.map(row).join("")}</tbody></table>` : ""}
    <p class="muted small">Relationships are CAIDA's AS relationship inference; "IX" marks ASNs PeeringDB lists as an IX route
      server (self-declared there, so check it). A route server that leaves its AS out of the path never shows up here. An upstream seen by few feeds (weak evidence) may be a
      short-lived or leaked path, so check it before adding.</p>`;
}

/** The provider fan above the table (aspafan.js): providers from the ASPA, plus CAIDA providers our feeds saw that the
 *  ASPA leaves out (red), with a one-line key. */
function providersFan(asn, providers, seen, registry) {
  const nodes = providers.map((p) => {
    if (!seen || !seen.byAsn.has(p)) return { asn: p, kind: "nodata" };
    return seen.byAsn.get(p) ? { asn: p, kind: "seen", share: seen.observed.get(p)?.share ?? 0 } : { asn: p, kind: "not-seen" };
  });
  if (seen) {
    for (const o of notInAspa(seen.all, providers, (a) => seen.rs?.has(String(a)), isTier1).add) {
      nodes.push({ asn: o.asn, kind: "missing", share: o.share });
    }
  }
  const { nodes: drawn, extra } = capNodes(nodes); // the table below lists every provider
  const svg = renderFan(asn, drawn, { registry, extra });
  if (!svg) return "";
  const key = fanKey(drawn, svg);
  const item = ([cls, text, only]) => `<span class="key-item${only ? ` key-${only}` : ""}"><span class="key-${cls === "box" ? "box" : "line"} ${
    cls}"></span>${text}</span>`;
  return `${svg}<p class="muted small fan-key">${key.map(item).join("")}</p>`;
}

/** The fan's key as [kind, text, only] for the page and the PNG: only what the drawing shows; only "h" or "v" is an entry
 * for the wide or the phone drawing alone. */
function fanKey(nodes, svg) {
  return [["seen", "seen in our feeds (wider line: more routes)"],
    svg.includes('class="fan-box slim seen"') && ["box", "upright box: seen, under 5% (hover for name)", "h"],
    svg.includes('class="fan-box pline seen"') && ["box", "small box: seen, under 5% (tap for WHOIS)", "v"],
    nodes.some((x) => x.kind === "not-seen") && ["not-seen", "amber: in the ASPA, not seen"],
    nodes.some((x) => x.kind === "missing") && ["missing", "seen, a CAIDA provider, not in the ASPA"]].filter(Boolean);
}

/** Save the card's fan as a PNG (fanpng.js): title, drawing, key, RPKI line and counts, drawn in the browser. */
async function saveFanPng(card, asn, registry, rpki) {
  const name = shortName((await asName(Number(asn))).name || "");
  const key = [...card.querySelectorAll(".fan-key .key-item:not(.key-v)")].map((k) => [
    k.querySelector(".key-box") ? "box" : ["seen", "not-seen", "missing"].find((c) => k.querySelector(`.key-line.${c}`)) || "seen",
    k.textContent.replace(" (hover for name)", "").trim()]);
  const sum = card.querySelector(".prov-summary");
  const counts = sum ? sum.textContent.split(" · ").map((t, i) => [t.trim(), i === 1 ? getComputedStyle(document.documentElement)
    .getPropertyValue("--v-valid").trim() : ""]) : [];
  const now = new Date(), opt = { timeZone: "Asia/Kolkata" };
  const blob = await fanPng(card, { asn, name, registry: registry?.name, rpki, key, counts,
    date: now.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", ...opt }) });
  if (blob) download(blob, `aspa-AS${asn}-${now.toLocaleDateString("en-CA", opt)}.png`);
}

/** Cut a drawn name further until it fits w px (wide capitals); a hidden drawing measures 0 and keeps the cut by count. */
function fitText(t, full, w) {
  if (!w || !t.getComputedTextLength) return;
  let n = t.textContent.replace(/…$/, "").length;
  while (n > 3 && t.getComputedTextLength() > w) t.textContent = clipName(full, --n);
}

/** Make a drawn line's font smaller (down to 8.5 px) until it fits w px: the phone AS box's two name lines. */
function shrinkText(t, w) {
  const len = t?.getComputedTextLength?.();
  if (!w || !len || len <= w) return;
  const px = parseFloat(getComputedStyle(t).fontSize);
  t.style.fontSize = `${Math.max(8.5, Math.floor((px * w * 10) / len) / 10)}px`;
}

/** Fill the fan boxes' name lines (short AS names, cut to fit a box) and their tooltips (short name in full). */
function fillFanNames(root) {
  for (const t of root.querySelectorAll(".fan-name[data-asn]")) {
    asName(Number(t.dataset.asn)).then(({ name }) => {
      if (!name) return;
      if (t.dataset.split) { // the phone AS box: the name on two lines
        const [a, b] = splitName(shortName(name), Number(t.dataset.split));
        t.textContent = a;
        const next = t.nextElementSibling;
        if (next?.classList.contains("fan-name2")) next.textContent = b;
        for (const line of [t, next]) shrinkText(line, Number(t.dataset.w));
      } else {
        const full = shortName(name);
        t.textContent = clipName(full, Number(t.dataset.max) || FAN.nameMax);
        fitText(t, full, Number(t.dataset.w));
      }
    });
  }
  for (const t of root.querySelectorAll(".aspa-fan title[data-asn]")) {
    asName(Number(t.dataset.asn)).then(({ name }) => {
      if (name) t.textContent = `AS${t.dataset.asn} ${shortName(name)}: ${t.dataset.tail}`;
    });
  }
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
  provState = { asn, rows, seen };
  const nSeen = rows.filter((r) => r.rank === 0).length;
  const big = rows.length > PROV_PAGE;
  return `<p class="prov-summary"><strong>${int(providers.length)} authorised provider${providers.length === 1 ? "" : "s"} as per ASPA records</strong>${seen
    ? ` · <span class="seen-count">${int(nSeen)} seen in our feeds</span>${nSeen < providers.length ? ` · ${int(providers.length - nSeen)} not seen by us` : ""}` : ""}</p>
    ${big ? `<div class="prov-find"><label class="field"><span>Is an AS a provider of AS${esc(asn)}?</span>
      <input type="search" class="prov-search" placeholder="AS number or name" autocomplete="off"></label></div>
      <p class="prov-verdict small" aria-live="polite" hidden></p>` : ""}
    <div class="prov-list">${provPageHtml(rows, 1)}</div>`;
}

// Paging and search for a long provider table (more than PROV_PAGE rows); state of the table on screen.
const PROV_PAGE = 20;
let provState = null;
const provRow = (r) => `<tr class="${r.rank === 0 ? "is-seen" : r.rank === 1 ? "not-seen" : ""}"><td data-label="Provider">${asChip(r.p)}</td>
  <td data-label="In our feeds"><div class="seen-cell">${r.html}</div></td></tr>`;

/** One page of provider rows as a table, with a pager when there is more than one page. */
function provPageHtml(rows, page, note = "") {
  if (!rows.length) return `<p class="muted small">${note || "No provider matches."}</p>`;
  const pages = Math.max(1, Math.ceil(rows.length / PROV_PAGE)), p = Math.min(Math.max(1, page), pages);
  const btn = (to, label, off) => `<button type="button" class="pager-btn prov-page" data-page="${to}"${off ? " disabled" : ""}>${label}</button>`;
  return `<table class="list stack prov-table"><thead><tr><th>Provider</th><th>In our feeds</th></tr></thead><tbody>${
    rows.slice((p - 1) * PROV_PAGE, p * PROV_PAGE).map(provRow).join("")}</tbody></table>${pages > 1
    ? `<nav class="pager" aria-label="Provider pages">${btn(p - 1, "‹ Previous", p <= 1)}<span class="muted small">Page ${int(p)} of ${
      int(pages)}${note ? ` · ${esc(note)}` : ""}</span>${btn(p + 1, "Next ›", p >= pages)}</nav>` : ""}`;
}

/**
 * The provider rows matching a search: "13335" / "AS13335" match AS numbers starting with those digits, 2+ letters
 * match names (names: Map asn -> short name). exact: the AS number typed, when it is a whole number.
 */
export function filterProviders(rows, typed, names = new Map()) {
  const t = String(typed || "").trim().replace(/^as\s*/i, "");
  if (!t) return { rows, exact: null };
  if (/^\d+$/.test(t)) return { rows: rows.filter((r) => String(r.p).startsWith(t)), exact: Number(t) };
  if (t.length < 2) return { rows, exact: null };
  const q = t.toLowerCase();
  return { rows: rows.filter((r) => (names.get(r.p) || "").toLowerCase().includes(q)), exact: null };
}

let provNames = null; // Map asn -> short name of the providers on screen, loaded on the first name search
async function drawProviders(root, page = 1) {
  const st = provState, list = root.querySelector(".prov-list"), box = root.querySelector(".prov-search");
  if (!st || !list) return;
  const typed = box?.value || "";
  if (/[a-z]/i.test(typed.replace(/^as\s*\d*$/i, "")) && !provNames) {
    const asn = st.asn;
    const pairs = await Promise.all(st.rows.map((r) => asName(r.p).then(({ name }) => [r.p, shortName(name || "")])));
    if (provState?.asn !== asn) return;
    provNames = new Map(pairs);
    if ((box?.value || "") !== typed) return; // typed on meanwhile; that input redraws
  }
  const { rows, exact } = filterProviders(st.rows, typed, provNames || new Map());
  const verdict = root.querySelector(".prov-verdict");
  if (verdict) {
    const hit = exact != null && st.rows.find((r) => r.p === exact);
    const up = exact != null && !hit && st.seen?.all?.find?.((o) => o.asn === exact);
    verdict.hidden = exact == null;
    verdict.innerHTML = exact == null ? "" : hit
      ? `<span class="seen-badge yes">✓</span> AS${esc(exact)} is an authorised provider of AS${esc(st.asn)}${hit.rank === 0
        ? ", and our feeds see it as an upstream" : hit.rank === 1 ? ", but our feeds don't see it as an upstream" : ""}.`
      : `<span class="seen-badge no">✗</span> AS${esc(exact)} is not in AS${esc(st.asn)}'s ASPA${up
        ? `, though our feeds see AS${esc(st.asn)} send routes to it: see "Seen in our feeds, not in the ASPA" below` : ""}.`;
  }
  const note = typed.trim() ? `${int(rows.length)} of ${int(st.rows.length)} providers match` : "";
  list.innerHTML = provPageHtml(rows, page, note);
  fillChips(list);
}

function wireProviders(root) {
  provNames = null;
  const box = root.querySelector(".prov-search");
  if (!box) return;
  box.addEventListener("input", () => drawProviders(root, 1));
  root.querySelector(".prov-list").addEventListener("click", (e) => {
    const b = e.target.closest(".prov-page[data-page]");
    if (!b || b.disabled) return;
    drawProviders(root, Number(b.dataset.page));
    root.querySelector(".prov-summary")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

// This portal's ASPAs by customer, from its own rpki-client run: one file per asn % 100, loaded once.
const aspaShards = new Map();
function loadAspa(asn) {
  const n = Number(asn) % 100;
  if (!aspaShards.has(n)) {
    aspaShards.set(n, fetch(`/data/rpki/aspas/${n}.json`).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }).catch((e) => { aspaShards.delete(n); throw e; }));
  }
  return aspaShards.get(n).then((d) => ({ aspa: d.aspas?.[asn] || null, withdrawn: d.withdrawn?.[asn] || null }));
}

const LOOKUP_ASNS = "/data/rpki/lookup_asns.json"; // the Look Up box's suggestions: ASes it has something for
let lookupNo = 0; // a newer lookup (hash change, click) wins over one still loading
async function showAspa(asn) {
  const out = $("#aspa-result");
  const no = ++lookupNo;
  if (!/^\d+$/.test(asn) || Number(asn) < 1 || Number(asn) > 4294967295) {
    out.innerHTML = '<p class="error">Enter an AS number, for example 148000.</p>';
    return;
  }
  out.innerHTML = `<p class="muted">Looking up the ASPA of AS${esc(asn)}…</p>`;
  try {
    const { aspa, withdrawn } = await loadAspa(asn);
    if (no !== lookupNo) return;
    if (!aspa) {
      const old = withdrawn ? ` (it did until ${fmtDate(withdrawn.slice(0, 10))})` : "";
      out.innerHTML = `<div class="aspa-card"><div class="aspa-head">${asChipWhois(asn)}</div>
        <p class="notice">AS${esc(asn)} publishes no ASPA today${old}.
        Paths through it cannot be checked with ASPA.${isTier1(asn) ? ` As a Tier 1 network it buys no transit, so its ASPA
        would be AS0 only (no providers).` : ""}</p><div class="aspa-customers"></div></div>`;
      fillChips(out);
      showCustomers(out.querySelector(".aspa-customers"), asn, asChip, fillChips);
      return;
    }
    const providers = [...new Set(aspa.providers)].sort((a, b) => a - b);
    // Was each provider seen as this AS's upstream in our own feeds? (aspa-validation's hourly check.)
    const seen = await seenProviders(asn);
    if (no !== lookupNo) return;
    const as0 = providers.length === 1 && providers[0] === 0;
    const registry = (await registriesP)?.(asn) || null;
    if (no !== lookupNo) return;
    const fan = as0 ? "" : providersFan(asn, providers.filter((p) => p !== 0), seen, registry);
    const taNames = [...new Set((aspa.tas || []).map((t) => TA_NAMES[t] || String(t).toUpperCase()))].join(" and ");
    const rpki = `ASPA record is ${taNames ? `under the ${taNames} RPKI hierarchy` : "in the RPKI"}${
      aspa.first_seen ? ` · since ${fmtDate(aspa.first_seen.slice(0, 10))}` : ""}`;
    // With a fan, the AS's number, name, registry and WHOIS live in its box; without one, in the chip on top.
    out.innerHTML = `<div class="aspa-card${fan ? " has-fan" : ""}">
      ${groupLine(seen)}
      ${fan ? `<button type="button" class="png-btn" title="Save this diagram as a PNG image">⤓ Save as PNG</button>`
        : `<div class="aspa-head">${asChipWhois(asn)} <span class="muted small">${esc(rpki)}</span></div>`}
      ${isTier1(asn) ? `<p class="t1-note ${as0 ? "ok" : "warn"}">${as0
        ? `<strong>Tier 1:</strong> AS0 is what a Tier 1 network is expected to publish, since it buys no transit.`
        : `<strong>Tier 1:</strong> a Tier 1 network buys no transit, so its ASPA is expected to be AS0 only. This one lists
          providers; check whether they are really providers (paid transit) or peers.`}</p>` : ""}
      ${as0 ? `<p><strong>AS0 only:</strong> AS${esc(asn)} declares that it has no upstream providers, so any path where
        it appears to have a provider is invalid.</p>${seen ? missingTable(asn, [], seen) : ""}`
        : `${fan}${fan ? `<p class="muted small fan-rpki">${esc(rpki)} · click any AS for its WHOIS record</p>` : ""}${
          providersTable(asn, providers.filter((p) => p !== 0), seen)}
          ${seen ? `<p class="muted small">"Seen": our ${int(seen.feeds)} RIS and RouteViews feeds saw at least one route that
            AS${esc(asn)} sent to that provider (its own prefixes or ones it carries), routing data as of ${esc(seen.asOf)}.</p>
            ${missingTable(asn, providers, seen)}` : ""}`}
      <div class="aspa-customers"></div>
      <p class="muted small"><a href="${RADAR}${esc(asn)}" target="_blank" rel="noopener">Check paths through AS${esc(asn)} on Cloudflare Radar →</a></p>
    </div>`;
    fillChips(out);
    fillFanNames(out);
    wireProviders(out);
    const png = out.querySelector(".png-btn");
    png?.addEventListener("click", () => {
      png.disabled = true;
      saveFanPng(out.querySelector(".aspa-card"), asn, registry, rpki).finally(() => { png.disabled = false; });
    });
    showCustomers(out.querySelector(".aspa-customers"), asn, asChip, fillChips);
  } catch (e) {
    if (no !== lookupNo) return;
    out.innerHTML = `<p class="error">This portal's ASPA data did not load (${esc(e.message)}). Try again in a minute.</p>`;
  }
}

$("#aspa-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  let asn = $("#asn").value.trim().replace(/^as\s*/i, "") || "148000"; // empty box: the example AS
  if (!/^\d+$/.test(asn)) { // a name: the first AS the suggestions would offer
    const [hit] = suggest(await loadAsnList(LOOKUP_ASNS), asn, 1, new Set(), 4);
    if (hit) asn = String(hit[0]);
    else {
      $("#aspa-result").innerHTML = `<p class="error">No AS with an ASPA, or listed as a provider in one, has a name with
        "${esc(asn)}". Enter an AS number, for example 148000.</p>`;
      return;
    }
  }
  $("#asn").value = asn;
  hashSet({ asn });
  showAspa(asn);
});
document.addEventListener("click", (e) => {
  const a = e.target.closest(".show-aspa");
  if (!a) return;
  e.preventDefault();
  $("#asn").value = a.dataset.asn;
  hashSet({ asn: a.dataset.asn });
  showAspa(a.dataset.asn);
  $("#aspa-form").scrollIntoView({ behavior: "smooth", block: "start" });
});
// A country's name in the country table: show only that country (Back undoes it).
document.addEventListener("click", (e) => {
  const c = e.target.closest(".scope-cc");
  if (!c) return;
  e.preventDefault();
  saveScope(); // the current scope into this history entry, so Back returns to it
  scope.cc = c.dataset.cc;
  saveScope(true);
  renderScoped();
  $("#scope").scrollIntoView({ behavior: "smooth", block: "start" });
});
addEventListener("popstate", () => { scopeFromHash(); renderScoped(); });

/** The banner: when the RPKI data and the hourly check are from, amber when either is missing or the check is late. */
function renderStatus(rpki) {
  const status = $("#aspa-status");
  const d = check.doc;
  const parts = [];
  if (rpki?.as_of) {
    parts.push(`RPKI data as of <strong>${esc(formatIST(new Date(rpki.as_of)))}</strong> (${esc(rpki.validator || "an RPKI validator")}${
      rpki.trust_anchors?.length ? `, ${rpki.trust_anchors.length} RIR trust anchors` : ""})`);
  }
  const late = d && (Date.now() - new Date(d.as_of)) / 3.6e6 > LATE_HOURS;
  if (d) parts.push(`routing data as of <strong>${esc(formatIST(new Date(d.as_of)))}</strong>, ${int(d.feeds_total)} feeds`);
  status.className = rpki?.as_of && d && !late ? "banner" : "banner stale";
  status.innerHTML = `${parts.join(" · ")}${parts.length ? "." : ""}${!rpki?.as_of ? " This portal's RPKI summary did not load; try reloading." : ""}${
    !d ? " The hourly ASPA check did not load, so only the ASPA count and the pairs are shown." : ""}${late ? " The hourly update seems to be late." : ""}`;
}

(async function init() {
  wireWhois();
  // Suggestions under the box: 2 digits or 4 letters; a pick looks the AS up at once.
  attachAsnSuggest($("#asn"), { list: LOOKUP_ASNS, minLetters: 4, onPick: (asn) => {
    hashSet({ asn: String(asn) });
    showAspa(String(asn));
  } });
  scopeFromHash();
  // An #asn= link or edit on this page (no reload): look that AS up. The form and clicks set the hash with
  // replaceState, which fires no hashchange.
  addEventListener("hashchange", () => {
    const a = (location.hash.match(/asn=(?:AS)?(\d+)/i) || [])[1];
    if (!a) return;
    $("#asn").value = a;
    showAspa(a);
  });
  const [rpki, doc] = await Promise.all([getJson("/data/rpki/summary.json"), getJson("/data/validation/hygiene/summary.json"),
    loadPairs().catch(() => null)]);
  const rows = summaryRows(doc);
  if (rows) { check.doc = doc; check.rows = rows; }
  if (doc?.inputs?.caida_citation) $("#caida-citation").textContent = doc.inputs.caida_citation;
  // The Look Up after the check loaded, so its card can show the AS's result in it.
  const hashAsn = (location.hash.match(/asn=(?:AS)?(\d+)/i) || [])[1];
  if (hashAsn) { $("#asn").value = hashAsn; showAspa(hashAsn); }
  // BGPKIT is asked only when this portal's own pairs did not load (no call to it on a normal visit).
  if (!pairsState.own) pairsState.bgpkit = await api("aspa/invalid-pairs?limit=200").catch(() => null);
  if (!check.doc && rpki?.aspas) renderRpkiTile(rpki);
  renderScoped();
  renderStatus(rpki);
})();
