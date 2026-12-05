// Alerts page: opened / cleared "provider seen, not in the ASPA" findings from aspa-validation
// (data/validation/alerts.json), ROV findings from rov-validation (data/rov/alerts.json: RPKI Invalid routes, lost
// ROAs, possible forged-origin hijacks), and the Atom feeds to follow them (/alerts/feed.xml, /alerts/AS<n>.xml).
import { fillNames } from "./asnames.js";
import { IX_TAG, fillIx } from "./ixrs.js";
import { formatIST } from "./timefmt.js";
import { RIRS } from "./hygienedata.js";
import { KINDS, REASONS, ROV_REASONS, ROV_TOPIC, SOURCES, asnListText, durationText, eventCounts, feedPath, filterEvents,
  hoursBetween, mergeEvents, openCounts, parseAsn, parseAsnList, pickKinds, rovOpenCounts } from "./alertsdata.js";
import { HOLDER_TEXT, REASONS as ROV_WHY, roaText, shardOf } from "./rovdata.js";
import { alertsConfig, call, turnstile } from "./alertsapi.js";
import { attachAsnSuggest } from "./asnsuggest.js";

const DATA = "/data/validation/alerts.json";
const ROV_DATA = "/data/rov/alerts.json";
const LATE_HOURS = 3;
const PAGE = 20;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Number(n).toLocaleString();
const pct = (x) => (x == null ? "—" : x < 0.01 ? "<1%" : `${Math.round(x * 100)}%`);
const ist = (t) => formatIST(new Date(t)).slice(0, 16) + " IST";
const RIR_NAME = Object.fromEntries(RIRS);
const asChip = (asn) => `<span class="asn" data-asn="${esc(asn)}"><span class="asnum">AS${esc(asn)}</span><span class="asname"></span>${IX_TAG}</span>`;
const evTag = (e) => (e ? `<span class="ev ${esc(e)}" title="evidence: share of our feeds that saw the hop">${esc(e)}</span>` : "");

// Same remembered registry as /hygiene/ (APNIC by default).
const state = { doc: null, rov: null, events: [], rir: "apnic", kind: "all", source: "all", asn: null, page: 0 };
try { state.rir = localStorage.getItem("hygieneRir") || "apnic"; } catch { /* storage blocked */ }

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function renderStatus() {
  const d = state.doc, late = (Date.now() - new Date(d.as_of)) / 3.6e6 > LATE_HOURS;
  const s = $("#alerts-status");
  s.className = late ? "banner stale" : "banner";
  s.innerHTML = `Routing data as of <strong>${esc(ist(d.as_of))}</strong>, ${int(d.feeds_total)} feeds. ` +
    `Alerts kept for ${int(d.rules.keep_days)} days` + (d.seeded_at ? `, since ${esc(ist(d.seeded_at).slice(0, 10))}` : "") + "." +
    (state.rov ? ` ROV: RPKI data checked against routes as of ${esc(ist(state.rov.as_of))}.` : " ROV alerts are not available right now.") +
    (d.run?.feeds_changed || state.rov?.run?.feeds_changed ? " Our feed list changed in the last run, so no new alerts opened in it." : "") +
    (d.run?.unusual ? " The last run had more changes than usual; some wait for the next run." : "") +
    (late ? " The hourly update seems to be late." : "");
}

// How far back the event list goes: ASPA and ROV keep their events for different numbers of days.
function keptText() {
  const a = state.doc.rules.keep_days, r = state.rov?.rules?.keep_days;
  if (state.source === "rov" && r) return `last ${r} days`;
  if (state.source === "aspa" || !r || r === a) return `last ${a} days`;
  return `last ${a} days (ASPA), ${r} days (ROV)`;
}

function renderTiles() {
  const d = state.doc, ev = eventCounts(filterEvents(state.events, { rir: state.rir, source: state.source }));
  const op = openCounts(d.open, state.rir), rop = rovOpenCounts(state.rov?.open_by_rir, state.rir);
  const aspaOn = state.source !== "rov", rovOn = state.source !== "aspa" && state.rov;
  const open = (aspaOn ? op.open : 0) + (rovOn ? rop.open : 0);
  const openSub = [aspaOn ? `${int(op.open)} ASPA (${int(op.customers)} ASes)` : "", rovOn ? `${int(rop.open)} ROV` : ""]
    .filter(Boolean).join(", ");
  const tile = (v, l, s) => `<div class="tile"><div class="tile-value">${esc(v)}</div><div class="tile-label">${esc(l)}</div>` +
    `<div class="tile-sub muted small">${esc(s)}</div></div>`;
  $("#alerts-tiles").innerHTML = [
    tile(int(open), "Open now", `${openSub}; ${RIR_NAME[state.rir]}`),
    tile(int(ev.opened), "Opened", keptText()),
    tile(int(ev.cleared), "Cleared", keptText()),
  ].join("");
}

function renderControls() {
  $("#alerts-controls").innerHTML =
    `<label class="pairs-pick"><span class="muted small">Registry of the AS</span><select id="a-rir">${RIRS.map(([k, t]) =>
      `<option value="${k}"${k === state.rir ? " selected" : ""}>${t}</option>`).join("")}</select></label>
     <label class="pairs-pick"><span class="muted small">Type</span><select id="a-source">${SOURCES.map(([k, t]) =>
      `<option value="${k}"${k === state.source ? " selected" : ""}>${t}</option>`).join("")}</select></label>
     <label class="pairs-pick"><span class="muted small">Show</span><select id="a-kind">${KINDS.map(([k, t]) =>
      `<option value="${k}"${k === state.kind ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
  $("#a-rir").addEventListener("change", (e) => {
    state.rir = e.target.value; state.page = 0;
    try { localStorage.setItem("hygieneRir", state.rir); } catch { /* storage blocked */ }
    renderTiles(); renderEvents();
  });
  $("#a-kind").addEventListener("change", (e) => { state.kind = e.target.value; state.page = 0; renderEvents(); });
  $("#a-source").addEventListener("change", (e) => { state.source = e.target.value; state.page = 0; renderTiles(); renderEvents(); });
}

const srcTag = (src) => `<span class="tag" title="${src === "rov" ? "RPKI route origin validation" : "ASPA: providers missing from the ASPA"}">${src === "rov" ? "ROV" : "ASPA"}</span>`;
const prefixLink = (p) => `<a href="/lookup/?q=${encodeURIComponent(p)}">${esc(p)}</a>`;

function rovRow(e) {
  let what;
  if (e.type === "cleared") {
    what = `<span class="alert-kind cleared">Cleared</span> ${prefixLink(e.prefix)} (${esc(ROV_TOPIC[e.kind] || e.kind)}): ` +
      `${esc(ROV_REASONS[e.reason] || e.reason)} <span class="muted small">(open ${esc(durationText(hoursBetween(e.since, e.at)))})</span>`;
  } else if (e.kind === "lost") {
    what = `<span class="alert-kind opened">Opened</span> ${prefixLink(e.prefix)} lost its ROA <span class="muted small">(was Valid, now NotFound)</span>`;
  } else if (e.kind === "forged") {
    const ups = (e.unknown_upstreams?.length ? e.unknown_upstreams : e.upstreams || []);
    what = `<span class="alert-kind opened">Opened</span> possible forged-origin hijack of ${prefixLink(e.prefix)}` +
      ` <span class="muted small">Valid only by maxLength${e.vrps?.[0] ? ` (${esc(roaText(e.vrps[0][1], e.vrps[0][2]))})` : ""}` +
      `${ups.length ? `, via an unknown upstream: ` : ""}</span>${ups.slice(0, 2).map(asChip).join(" ")}`;
  } else {
    const roas = (e.vrps || []).filter((v) => v[0] !== e.origin).map((v) => v[0]);
    what = `<span class="alert-kind opened">Opened</span> ${prefixLink(e.prefix)} RPKI Invalid ` +
      `<span class="h-group warn" title="${esc(ROV_WHY[e.reason]?.text || "")}">${esc(ROV_WHY[e.reason]?.name || e.reason)}</span>` +
      (e.as0 ? ' <span class="muted small">(AS0 ROA: should not be routed)</span>'
        : roas.length ? ` <span class="muted small">ROA names</span> ${[...new Set(roas)].slice(0, 2).map(asChip).join(" ")}` : "") +
      (HOLDER_TEXT[e.holder_check] ? `<div class="muted small">${esc(HOLDER_TEXT[e.holder_check][0].toUpperCase() + HOLDER_TEXT[e.holder_check].slice(1))}</div>` : "");
  }
  return `<tr><td data-label="When">${esc(ist(e.at))}</td><td data-label="AS">${asChip(e.origin)}</td>
    <td data-label="Alert"><div>${srcTag("rov")} ${what}</div></td>
    <td data-label="Feeds"><span class="muted small">${int(e.feeds)}/${int(e.feeds_total)} feeds</span></td>
    <td data-label=""><a href="/rov/#asn=${esc(e.origin)}">Check</a></td></tr>`;
}

function eventRow(e) {
  if (e.source === "rov") return rovRow(e);
  const what = e.type === "opened"
    ? `<span class="alert-kind opened">Opened</span> provider ${asChip(e.provider)} seen, not in the ASPA` +
      (e.as0 ? ' <span class="muted small" title="An AS0-only ASPA says the AS has no providers at all">(ASPA is AS0 only)</span>' : "")
    : `<span class="alert-kind cleared">Cleared</span> ${asChip(e.provider)}: ${esc(REASONS[e.reason] || e.reason)}` +
      ` <span class="muted small">(open ${esc(durationText(hoursBetween(e.since, e.at)))})</span>`;
  return `<tr><td data-label="When">${esc(ist(e.at))}</td><td data-label="AS">${asChip(e.customer)}</td>
    <td data-label="Alert"><div>${srcTag("aspa")} ${what}</div></td>
    <td data-label="Feeds">${evTag(e.evidence)} <span class="muted small">${int(e.feeds)}/${int(e.feeds_total)} feeds, ${pct(e.share)} of routes</span></td>
    <td data-label=""><a href="/hygiene/#asn=${esc(e.customer)}">Check</a></td></tr>`;
}

function renderEvents() {
  const rows = filterEvents(state.events, { rir: state.rir, kind: state.kind, asn: state.asn, source: state.source });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  state.page = Math.min(state.page, pages - 1);
  const shown = rows.slice(state.page * PAGE, (state.page + 1) * PAGE);
  const box = $("#alerts-events");
  if (!rows.length) {
    box.innerHTML = `<p class="muted">No ${state.source === "all" ? "" : `${state.source.toUpperCase()} `}alerts${state.asn ? ` for AS${esc(state.asn)}` : ""} in the ${esc(keptText())}` +
      `${state.rir !== "all" ? ` in ${esc(RIR_NAME[state.rir])}` : ""}.</p>`;
    return;
  }
  box.innerHTML = `<table class="list stack"><thead><tr><th>When</th><th>AS</th><th>Alert</th><th>Evidence</th><th></th></tr></thead>
    <tbody>${shown.map(eventRow).join("")}</tbody></table>` +
    (pages > 1 ? `<div class="pager"><button type="button" class="pager-btn" id="a-prev"${state.page ? "" : " disabled"}>Previous</button>
      <span class="muted small">Page ${state.page + 1} of ${pages} (${int(rows.length)} alerts)</span>
      <button type="button" class="pager-btn" id="a-next"${state.page < pages - 1 ? "" : " disabled"}>Next</button></div>` : "");
  $("#a-prev")?.addEventListener("click", () => { state.page--; renderEvents(); });
  $("#a-next")?.addEventListener("click", () => { state.page++; renderEvents(); });
  fillNames(box);
  fillIx(box);
}

async function renderFeedBox() {
  const out = $("#alerts-feed");
  const url = new URL(feedPath(state.asn), location.origin).href;
  if (state.asn == null) {
    out.innerHTML = `<p>All ASes: <a href="${esc(url)}"><code>${esc(url)}</code></a></p>` +
      `<p class="muted small">This feed lists only changes: it starts empty and gets an entry each time an alert opens or ` +
      `clears. An AS's own feed also lists what is open now.</p>`;
    return;
  }
  let exists = false;
  try { exists = (await fetch(feedPath(state.asn), { method: "HEAD" })).ok; } catch { /* offline */ }
  const open = (state.doc?.open || []).filter((r) => r.customer === state.asn);
  let rovOpen = [];
  if (state.rov) {
    try { rovOpen = (await getJson(`/data/rov/asn/${shardOf(state.asn)}.json`))[String(state.asn)]?.alerts || []; } catch { /* offline */ }
  }
  const ROV_SHOWN = 10;
  const rovList = rovOpen.length ? `<p>Open ROV findings for AS${esc(state.asn)} (${int(rovOpen.length)}): ${rovOpen.slice(0, ROV_SHOWN).map((r) =>
    `${prefixLink(r[1])} from AS${esc(r[2])} <span class="muted small">(${esc(r[0] === "invalid" ? `RPKI Invalid, ${ROV_WHY[r[3]]?.name || r[3]}`
      : ROV_TOPIC[r[0]] || r[0])})</span>`).join("; ")}${rovOpen.length > ROV_SHOWN ? `; <a href="/rov/#asn=${esc(state.asn)}">all on the ROV page</a>` : ""}</p>` : "";
  const openList = !state.doc ? "" : (open.length
    ? `<p>Open ASPA findings for AS${esc(state.asn)}: ${open.map((r) => `provider ${asChip(r.provider)} ${evTag(r.evidence)}` +
        ` <span class="muted small">since ${esc(ist(r.since).slice(0, 10))}${r.fading ? ", now weak evidence" : ""}${r.as0 ? ", ASPA is AS0 only" : ""}</span>`).join("; ")}</p>`
    : "") + rovList || `<p class="muted small">No open findings for AS${esc(state.asn)} now.</p>`;
  out.innerHTML = exists
    ? `<p>Feed for ${asChip(state.asn)}: <a href="${esc(url)}"><code>${esc(url)}</code></a>
       <button type="button" id="a-copy">Copy link</button></p>${openList}
       <p class="muted small">The feed lists this AS's alerts and its findings that are open now, dated when they opened.</p>`
    : `<p>${asChip(state.asn)} has no feed yet: it has no published ASPA and no ROV finding in our data.
       Email alerts (above) cover it from the moment something happens. The all-ASes feed is <a href="/alerts/feed.xml"><code>${esc(new URL("/alerts/feed.xml", location.origin).href)}</code></a>.</p>`;
  $("#a-copy")?.addEventListener("click", async (e) => {
    try { await navigator.clipboard.writeText(url); e.target.textContent = "Copied"; } catch { e.target.textContent = "Copy failed"; }
  });
  fillNames(out);
  fillIx(out);
}

// --- email sign-up (the alerts Worker; only when /data/alerts/config.json says where it is)
async function setupEmail() {
  const cfg = await alertsConfig();
  const form = $("#email-form");
  if (!cfg) { $("#email-off").hidden = false; return; }
  form.hidden = false;
  attachAsnSuggest($("#e-asns"));
  if (state.asn != null && !$("#e-asns").value) $("#e-asns").value = `AS${state.asn}`;
  const widget = cfg.turnstile_sitekey ? await turnstile($("#e-turnstile"), cfg.turnstile_sitekey) : null;
  const msg = (text, kind) => { const m = $("#e-msg"); m.textContent = text; m.className = `sub-msg ${kind}`; };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { asns, bad } = parseAsnList($("#e-asns").value);
    if (bad.length) return msg(`Not an AS number: ${bad.join(", ")}`, "err");
    if (!asns.length || asns.length > 20) return msg("Give 1 to 20 AS numbers.", "err");
    const kinds = pickKinds([...form.querySelectorAll('input[name="kind"]:checked')].map((c) => c.value));
    if (!kinds.length) return msg("Choose ASPA alerts, ROV alerts or both.", "err");
    if (cfg.turnstile_sitekey && !widget?.token()) return msg("Please wait for the bot check to finish, then press Subscribe again.", "err");
    $("#e-submit").disabled = true;
    msg("Sending…", "");
    const r = await call("/api/subscribe", { email: $("#e-email").value.trim(), asns, kinds,
      mode: form.querySelector('input[name="mode"]:checked').value, weekly: $("#e-weekly").checked, turnstile: widget?.token() || "" });
    $("#e-submit").disabled = false;
    widget?.reset();
    if (r.ok) { msg(r.message || "Check your inbox for the confirmation link.", "ok"); $("#e-asns").value = asnListText(asns); }
    else msg(r.error, "err");
  });
}

function applyAsn(asn) {
  state.asn = asn; state.page = 0;
  const p = new URLSearchParams(location.hash.slice(1));
  if (asn == null) p.delete("asn"); else p.set("asn", asn);
  const h = p.toString();
  history.replaceState(null, "", h ? `#${h}` : location.pathname);
  renderFeedBox();
  if (state.doc) renderEvents();
}

async function main() {
  const fromHash = parseAsn(new URLSearchParams(location.hash.slice(1)).get("asn"));
  if (fromHash != null) { state.asn = fromHash; $("#a-asn").value = `AS${fromHash}`; }
  $("#alerts-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("#a-asn").value.trim();
    const asn = parseAsn(text);
    $("#a-asn").setCustomValidity(text && asn == null ? "Type an AS number, e.g. 148000 or AS148000" : "");
    if (text && asn == null) { $("#a-asn").reportValidity(); return; }
    applyAsn(asn);
  });
  window.addEventListener("hashchange", () => {
    const asn = parseAsn(new URLSearchParams(location.hash.slice(1)).get("asn"));
    if (asn === state.asn) return;
    $("#a-asn").value = asn == null ? "" : `AS${asn}`;
    applyAsn(asn);
  });
  renderFeedBox();
  setupEmail();
  const rov = getJson(ROV_DATA).catch(() => null);
  try {
    state.doc = await getJson(DATA);
    state.rov = await rov;
    if (state.rov && (state.rov.schema_version !== 1 || !Array.isArray(state.rov.events))) state.rov = null;
    state.events = mergeEvents(state.doc.events, state.rov?.events);
  } catch {
    $("#alerts-status").className = "banner stale";
    $("#alerts-status").textContent = "The alerts data is not available right now. Please try again later.";
    return;
  }
  if (!RIR_NAME[state.rir]) state.rir = "apnic";
  renderStatus();
  renderControls();
  renderTiles();
  renderEvents();
  if (state.asn != null) renderFeedBox(); // again, now with the AS's open findings
}

main();
