// ASPA alerts page: opened / cleared "provider seen, not in the ASPA" findings from aspa-validation
// (data/validation/alerts.json), and the Atom feeds to follow them (/alerts/feed.xml, /alerts/AS<n>.xml).
import { fillNames } from "./asnames.js";
import { IX_TAG, fillIx } from "./ixrs.js";
import { formatIST } from "./timefmt.js";
import { RIRS } from "./hygienedata.js";
import { KINDS, REASONS, asnListText, durationText, eventCounts, feedPath, filterEvents, hoursBetween, openCounts, parseAsn,
  parseAsnList, pickKinds } from "./alertsdata.js";
import { alertsConfig, call, turnstile } from "./alertsapi.js";
import { attachAsnSuggest } from "./asnsuggest.js";

const DATA = "/data/validation/alerts.json";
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
const state = { doc: null, rir: "apnic", kind: "all", asn: null, page: 0 };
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
    (d.run?.feeds_changed ? " Our feed list changed in the last run, so no new alerts opened in it." : "") +
    (d.run?.unusual ? " The last run had more changes than usual; some wait for the next run." : "") +
    (late ? " The hourly update seems to be late." : "");
}

function renderTiles() {
  const d = state.doc, ev = eventCounts(filterEvents(d.events, { rir: state.rir }));
  const op = openCounts(d.open, state.rir);
  const tile = (v, l, s) => `<div class="tile"><div class="tile-value">${esc(v)}</div><div class="tile-label">${esc(l)}</div>` +
    `<div class="tile-sub muted small">${esc(s)}</div></div>`;
  $("#alerts-tiles").innerHTML = [
    tile(int(op.open), "Open now", `${int(op.customers)} ASes, ${RIR_NAME[state.rir]}`),
    tile(int(ev.opened), "Opened", `last ${d.rules.keep_days} days`),
    tile(int(ev.cleared), "Cleared", `last ${d.rules.keep_days} days`),
  ].join("");
}

function renderControls() {
  $("#alerts-controls").innerHTML =
    `<label class="pairs-pick"><span class="muted small">Registry of the AS</span><select id="a-rir">${RIRS.map(([k, t]) =>
      `<option value="${k}"${k === state.rir ? " selected" : ""}>${t}</option>`).join("")}</select></label>
     <label class="pairs-pick"><span class="muted small">Show</span><select id="a-kind">${KINDS.map(([k, t]) =>
      `<option value="${k}"${k === state.kind ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
  $("#a-rir").addEventListener("change", (e) => {
    state.rir = e.target.value; state.page = 0;
    try { localStorage.setItem("hygieneRir", state.rir); } catch { /* storage blocked */ }
    renderTiles(); renderEvents();
  });
  $("#a-kind").addEventListener("change", (e) => { state.kind = e.target.value; state.page = 0; renderEvents(); });
}

function eventRow(e) {
  const what = e.type === "opened"
    ? `<span class="alert-kind opened">Opened</span> provider ${asChip(e.provider)} seen, not in the ASPA` +
      (e.as0 ? ' <span class="muted small" title="An AS0-only ASPA says the AS has no providers at all">(ASPA is AS0 only)</span>' : "")
    : `<span class="alert-kind cleared">Cleared</span> ${asChip(e.provider)}: ${esc(REASONS[e.reason] || e.reason)}` +
      ` <span class="muted small">(open ${esc(durationText(hoursBetween(e.since, e.at)))})</span>`;
  return `<tr><td data-label="When">${esc(ist(e.at))}</td><td data-label="AS">${asChip(e.customer)}</td>
    <td data-label="Alert">${what}</td>
    <td data-label="Feeds">${evTag(e.evidence)} <span class="muted small">${int(e.feeds)}/${int(e.feeds_total)} feeds, ${pct(e.share)} of routes</span></td>
    <td data-label=""><a href="/hygiene/#asn=${esc(e.customer)}">Check</a></td></tr>`;
}

function renderEvents() {
  const rows = filterEvents(state.doc.events, { rir: state.rir, kind: state.kind, asn: state.asn });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  state.page = Math.min(state.page, pages - 1);
  const shown = rows.slice(state.page * PAGE, (state.page + 1) * PAGE);
  const box = $("#alerts-events");
  if (!rows.length) {
    box.innerHTML = `<p class="muted">No alerts${state.asn ? ` for AS${esc(state.asn)}` : ""} in the last ${esc(state.doc.rules.keep_days)} days` +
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
  const openList = !state.doc ? "" : open.length
    ? `<p>Open now for AS${esc(state.asn)}: ${open.map((r) => `provider ${asChip(r.provider)} ${evTag(r.evidence)}` +
        ` <span class="muted small">since ${esc(ist(r.since).slice(0, 10))}${r.fading ? ", now weak evidence" : ""}${r.as0 ? ", ASPA is AS0 only" : ""}</span>`).join("; ")}</p>`
    : `<p class="muted small">No open findings for AS${esc(state.asn)} now.</p>`;
  out.innerHTML = exists
    ? `<p>Feed for ${asChip(state.asn)}: <a href="${esc(url)}"><code>${esc(url)}</code></a>
       <button type="button" id="a-copy">Copy link</button></p>${openList}
       <p class="muted small">The feed lists this AS's alerts and its findings that are open now, dated when they opened.</p>`
    : `<p>${asChip(state.asn)} has no feed: there is no published ASPA for it, so there is nothing to alert about.
       The all-ASes feed is <a href="/alerts/feed.xml"><code>${esc(new URL("/alerts/feed.xml", location.origin).href)}</code></a>.</p>`;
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
  try {
    state.doc = await getJson(DATA);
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
