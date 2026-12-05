// RPKI Route Origin Validation (RFC 6811) badge for each route on /lookup/: is the origin AS authorised by a
// ROA for this prefix? First from this project's own hourly validation (rov-validation, data/rov/routes/: every
// route in our feeds, with the covering ROAs of Invalid ones); a route not in that data (another hour, or the data
// is missing) is checked live with the BGPKIT API (daily RPKI snapshot), as before.
import { api } from "./bgpkit.js";
import { nodeId, parsePrefix } from "./prefix.js";
import { formatIST } from "./timefmt.js";
import { HOLDER_TEXT, roaText } from "./rovdata.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const asList = (asns) => asns.map((a) => `AS${a}`).join(", ");

// Why a route is invalid, from the ROAs that cover its prefix. BGPKIT does not return maxLength, but if a
// ROA for the same origin covers the prefix and the route is still invalid, the route is longer than every
// such ROA's maxLength allows.
export function invalidReason(asn, roas) {
  const same = roas.filter((r) => r.origin_asn === asn);
  if (same.length) {
    return `A ROA authorises AS${asn} for ${[...new Set(same.map((r) => r.prefix))].join(", ")}, ` +
      "but this route is more specific than its maxLength allows.";
  }
  const origins = [...new Set(roas.map((r) => r.origin_asn))].sort((a, b) => a - b);
  if (!origins.length) return `No ROA authorises AS${asn} for this prefix.`;
  if (origins.length === 1 && origins[0] === 0) return "An AS0 ROA covers this prefix: it should not be announced at all.";
  return `The covering ROAs authorise ${asList(origins.filter((a) => a !== 0))}, not AS${asn}.`;
}

// {tone, label, text} for a BGPKIT /rov result ("valid" | "invalid" | "unknown").
export function rovView(result, asn, roas = []) {
  if (result === "valid") return { tone: "valid", label: "Valid", text: `A ROA authorises AS${asn} to originate this prefix.` };
  if (result === "invalid") return { tone: "invalid", label: "Invalid", text: invalidReason(asn, roas) };
  if (result === "unknown") return { tone: "none", label: "Not found", text: "No ROA covers this prefix, so RPKI cannot judge it." };
  return { tone: "none", label: result || "?", text: "Unexpected answer from BGPKIT." };
}

// ---- our own validation ----

const DEPTH = { 4: 10, 6: 20 };
/** Path of the file holding a prefix's routes (must match pipeline/rov.py route_block). */
export function rovBlock(prefix) {
  const p = parsePrefix(prefix);
  return `v${p.afi}/${p.len < DEPTH[p.afi] ? "root" : nodeId(p.afi, p.net, DEPTH[p.afi])}`;
}

/** {tone, label, text} for one of our rows [origin, state, vrps, holder_check] (see pipeline/rov.py). */
export function ourView(row, asn) {
  const [, state, vrps = [], holder] = row;
  if (state === "V") return { tone: "valid", label: "Valid", text: `A ROA authorises AS${asn} to originate this prefix.` };
  if (state === "M") return { tone: "valid", label: "Valid",
    text: `A ROA authorises AS${asn} for a shorter prefix, and its maxLength allows this one.` };
  if (state === "N") return { tone: "none", label: "Not found", text: "No ROA covers this prefix, so RPKI cannot judge it." };
  if (state === "A" || state === "L") {
    const roas = vrps.map(([a, p, ml]) => ({ origin_asn: a, prefix: roaText(p, ml) }));
    const h = HOLDER_TEXT[holder];
    return { tone: "invalid", label: "Invalid",
      text: invalidReason(asn, roas) + (h ? ` Registry data: ${h}.` : "") };
  }
  return { tone: "none", label: state || "?", text: "Unexpected value in our ROV data." };
}

const blocks = new Map(); // one fetch per block file; null when there is none
function loadBlock(path) {
  if (!blocks.has(path)) {
    blocks.set(path, fetch(`/data/rov/routes/${path}.json`).then((r) => (r.ok ? r.json() : null))
      .then((d) => (d?.schema_version === 1 && d.routes ? d : null), () => { blocks.delete(path); return null; }));
  }
  return blocks.get(path);
}

/** Our verdict for (prefix, origin), or null when the route is not in our data. */
export async function ourRov(prefix, asn) {
  let doc;
  try { doc = await loadBlock(rovBlock(prefix)); } catch { return null; }
  const row = doc?.routes?.[prefix]?.find((r) => r[0] === asn);
  return row ? { view: ourView(row, asn), ours: true, as_of: doc.as_of, rpki_as_of: doc.rpki_as_of } : null;
}

// One check per (prefix, origin), shared by every route card, source and the path graph on the page.
const pending = new Map();
export function checkRov(prefix, asn) {
  const key = `${prefix} ${asn}`;
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const mine = await ourRov(prefix, asn);
      if (mine) return mine;
      const q = `prefix=${encodeURIComponent(prefix)}`;
      const rov = await api(`rov?${q}&asn=${asn}`);
      const roas = rov.result === "invalid" ? (await api(`roas?${q}&include_covering=true`)).data || [] : [];
      return { view: rovView(rov.result, asn, roas), date: rov.date };
    })());
    pending.get(key).catch(() => pending.delete(key)); // retry on the next lookup
  }
  return pending.get(key);
}

// Placeholder that fillRov() replaces.
export function rovSlot(prefix, origin) {
  if (origin == null) return '<span class="muted">cannot check: the origin is an AS_SET</span>';
  return `<span class="rov-slot" data-prefix="${esc(prefix)}" data-asn="${esc(origin)}"><span class="muted">checking…</span></span>`;
}

export const rovDate = fmtDate;

/** Where a checkRov() answer came from, in a few words (for tooltips). */
export const rovSource = (r) => (r.ours ? `RPKI data of ${formatIST(new Date(r.rpki_as_of))}, this project's validator`
  : `RPKI data of ${fmtDate(r.date)}, via BGPKIT`);

export function fillRov(root) {
  for (const el of root.querySelectorAll(".rov-slot")) {
    const asn = Number(el.dataset.asn);
    checkRov(el.dataset.prefix, asn).then(({ view, date, ours, as_of: asOf, rpki_as_of: rpkiAsOf }) => {
      el.innerHTML = `<span class="rov ${view.tone}">${esc(view.label)}</span> ${esc(view.text)} ` + (ours
        ? `<span class="muted small">(this project's RPKI validator: RPKI data of ${esc(formatIST(new Date(rpkiAsOf)))}, ` +
          `routes of ${esc(formatIST(new Date(asOf)))}; <a href="/rov/#asn=${esc(asn)}">ROV page</a>)</span>`
        : `<span class="muted small">(RPKI data of ${esc(fmtDate(date))}, via <a href="https://bgpkit.com/api">BGPKIT</a>)</span>`);
    }, (e) => {
      el.innerHTML = `<span class="muted">could not check: BGPKIT did not answer (${esc(e.message)})</span>`;
    });
  }
}
