// /account/: the signed-in person's PeeringDB networks, each with PeeringDB's record (read live from PeeringDB's
// public API) and ASPA Monitor's own data for the AS. Everything about the person stays in this browser.
import { PDB_API, PDB_SITE, ourStatus, pdbSummary, permsText, plural } from "./accountdata.js";
import { GROUPS, shardOf } from "./hygienedata.js";
import { formatIST } from "./timefmt.js";
import { checkLogin, currentLogin, signOut } from "./loginapi.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const FIRST = 10;   // networks read from PeeringDB at once (its API limits anonymous use)

const getJson = async (url) => {
  const r = await fetch(url, { referrerPolicy: "no-referrer", credentials: "omit" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const memo = new Map();
const once = (url) => { if (!memo.has(url)) memo.set(url, getJson(url).catch(() => null)); return memo.get(url); };

async function pdbNet(id) {
  const d = await once(`${PDB_API}/net/${id}?depth=2`);
  const s = pdbSummary(d?.data?.[0]);
  if (s?.orgId) s.org = (await once(`${PDB_API}/org/${s.orgId}`))?.data?.[0]?.name || "";
  return s;
}

async function ours(asn) {
  const [hyg, open, rov] = await Promise.all([once(`/data/validation/hygiene/asn/${shardOf(asn)}.json`),
    once("/data/validation/alerts.json"), once(`/data/rov/asn/${shardOf(asn)}.json`)]);
  return ourStatus(hyg ? hyg[asn] : null, open ? (open.open || []).filter((r) => r.customer === asn) : null,
    rov ? rov[asn] : null, GROUPS);
}

const row = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${v}</dd>` : "");
const list = (items, one, many) => (items.length ? `<details><summary>${plural(items.length, one, many)}</summary><ul class="small">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : "None");
const count = (n, one) => (n == null ? "Could not be read" : plural(n, one));

function cardHtml(net, p, o) {
  const pdb = p ? `<dl class="acct-dl">
      ${row("Organisation", esc(p.org))}${row("Type", esc(p.type))}${row("IRR as-set", p.irr ? `<code>${esc(p.irr)}</code>` : "")}
      ${row("Peering policy", esc(p.policy))}${row("Prefixes (IPv4 / IPv6)", `${p.prefixes4.toLocaleString("en-IN")} / ${p.prefixes6.toLocaleString("en-IN")}`)}
      ${row("Exchanges", list(p.ixs, "exchange"))}${row("Facilities", list(p.facs, "facility", "facilities"))}
    </dl>` : `<p class="muted small">Could not read this network from PeeringDB right now.</p>`;
  return `<h2>AS${net.asn} · ${esc(p?.name || net.name || "")}</h2>
    <p class="small"><span class="tag">${esc(permsText(net.perms))}</span></p>
    ${pdb}
    <h3>ASPA Monitor</h3>
    <dl class="acct-dl">
      <dt>ASPA</dt><dd><span class="h-group ${esc(o.aspaTone)}">${esc(o.aspa)}</span></dd>
      <dt>Open ASPA findings</dt><dd>${esc(count(o.open, "finding"))}</dd>
      <dt>Open ROV findings</dt><dd>${esc(count(o.rovAlerts, "finding"))}</dd>
      <dt>Loose ROAs</dt><dd>${esc(count(o.loose, "ROA"))}</dd>
    </dl>
    <p class="small"><a href="/hygiene/#asn=${net.asn}">ASPA hygiene</a> · <a href="/rov/#asn=${net.asn}">ROV</a> ·
      <a href="/alerts/#asn=${net.asn}">Alerts</a> · <a href="${PDB_SITE}/net/${net.id}" rel="noopener noreferrer">PeeringDB record</a></p>`;
}

async function showNet(net, box) {
  const card = document.createElement("section");
  card.className = "sub-card acct-net";
  card.innerHTML = `<h2>AS${net.asn} · ${esc(net.name || "")}</h2><p class="muted small">Loading…</p>`;
  box.append(card);
  const [p, o] = await Promise.all([pdbNet(net.id), ours(net.asn)]);
  card.innerHTML = cardHtml(net, p, o);
}

async function showNets(nets) {
  const box = $("#a-nets");
  if (!nets.length) {
    box.innerHTML = `<p class="banner">Your PeeringDB account is not linked to any network. In PeeringDB, ask to be
      affiliated with your organisation, then sign in again.</p>`;
    return;
  }
  const more = $("#a-more");
  let shown = 0;
  const next = async () => {
    more.hidden = true;
    const part = nets.slice(shown, shown + FIRST);
    shown += part.length;
    for (const n of part) await showNet(n, box);   // one at a time: PeeringDB limits anonymous API use
    if (shown < nets.length) { more.textContent = `Show ${plural(nets.length - shown, "more network")}`; more.hidden = false; }
  };
  more.addEventListener("click", next);
  await next();
}

async function main() {
  const login = currentLogin();
  if (!login) {
    $("#a-status").innerHTML = 'You are not signed in. <a href="/login/">Sign in with PeeringDB</a>.';
    return;
  }
  const u = login.user;
  $("#a-name").textContent = u.name || "Your account";
  $("#a-email").textContent = u.email ? `${u.email}${u.verified_email ? "" : " (not verified in PeeringDB)"}` : "";
  $("#a-until").textContent = `Signed in until ${formatIST(new Date(login.expires))}.`;
  $("#a-signout").addEventListener("click", () => { signOut(); location.assign("/login/"); });
  $("#a-status").hidden = true;
  $("#a-who").hidden = false;
  const check = checkLogin(login);
  showNets(u.networks || []);
  const state = await check;
  if (state === "ended") {
    $("#a-who").hidden = true;
    $("#a-nets").innerHTML = "";
    $("#a-more").hidden = true;
    $("#a-status").innerHTML = 'Your sign-in has ended. <a href="/login/">Sign in again</a>.';
    $("#a-status").hidden = false;
  }
}
main();
