// ROV page: pure helpers over data/rov/ (built by pipeline/rov.py from rov-validation's files).
// No DOM; tests in tests/js/rovdata.test.mjs. (rov.js is the BGPKIT ROV badge on /lookup/, a different thing.)

// Why a route is Invalid, in a few words.
export const REASONS = {
  asn: { name: "wrong AS", text: "A ROA covers this prefix, but none names this origin AS." },
  length: { name: "too specific", text: "A ROA names this origin AS, but allows only shorter prefixes (maxLength)." },
};

// rov-validation's holder check (registry holder IDs of all five RIRs), in the same neutral words as the alert emails.
export const HOLDER_TEXT = {
  length: "the ROA allows only shorter prefixes",
  sibling_as: "announced from another AS of the same organisation (registry data)",
  same_holder: "same holder: the ROA is probably outdated",
  different_holder: "different holder: please check",
  unknown: "",
};

/** Summary rows ([...] in doc.fields order) as objects; feeds as names. null if the format is not known. */
export function invalidRows(doc) {
  if (!doc || doc.schema_version !== 1 || !Array.isArray(doc.fields) || !Array.isArray(doc.invalid)) return null;
  const at = Object.fromEntries(doc.fields.map((f, i) => [f, i]));
  if (!["prefix", "origin", "reason", "rir", "cc", "feeds"].every((f) => f in at)) return null;
  const feeds = doc.feeds || [];
  return doc.invalid.map((r) => ({
    prefix: r[at.prefix], origin: r[at.origin], reason: r[at.reason], rir: r[at.rir] || "unknown", cc: r[at.cc] || "ZZ",
    holder_check: r[at.holder_check] || "unknown", feeds: (r[at.feeds] || []).map((i) => feeds[i] ?? String(i)),
    vrps: r[at.vrps] || [], upstreams: r[at.upstreams] || [], aspa: !!r[at.aspa],
  }));
}

/** Rows of a registry ("all" for every one) and, if given, a country. */
export const inScope = (rows, rir, cc = "") =>
  rows.filter((r) => (rir === "all" || r.rir === rir) && (!cc || r.cc === cc));

/** Invalid routes per country, most first: [{cc, total, asn, length}]. */
export function byCountry(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.cc)) m.set(r.cc, { cc: r.cc, total: 0, asn: 0, length: 0 });
    const c = m.get(r.cc);
    c.total++;
    if (r.reason in REASONS) c[r.reason]++;
  }
  return [...m.values()].sort((a, b) => b.total - a.total || a.cc.localeCompare(b.cc));
}

/** Loose ROA counts in a registry (by trust anchor) and country: {loose, exposed, unannounced, with_aspa}. */
export function looseCounts(doc, rir, cc = "") {
  const at = Object.fromEntries((doc.loose_fields || []).map((f, i) => [f, i]));
  const out = { loose: 0, exposed: 0, unannounced: 0, with_aspa: 0 };
  for (const r of doc.loose || []) {
    if ((rir !== "all" && r[at.ta] !== rir) || (cc && r[at.cc] !== cc)) continue;
    out.loose += r[at.n];
    out[r[at.status]] = (out[r[at.status]] || 0) + r[at.n];
    out.with_aspa += r[at.with_aspa];
  }
  return out;
}

/** Every route checked, and the share of each ROV state (Valid includes Valid by maxLength). */
export function stateShares(counts) {
  const s = counts?.routes_by_state || {};
  const valid = (s.valid || 0) + (s.valid_by_max_length || 0);
  const total = counts?.routes || valid + (s.invalid || 0) + (s.notfound || 0);
  const share = (n) => (total ? n / total : null);
  return { total, valid, invalid: s.invalid || 0, notfound: s.notfound || 0,
    valid_share: share(valid), invalid_share: share(s.invalid || 0), notfound_share: share(s.notfound || 0) };
}

/** One page of a list: {items, page, pages} (page from 0, kept in range). */
export function pageOf(list, page, per = 10) {
  const pages = Math.max(1, Math.ceil(list.length / per));
  const p = Math.min(Math.max(0, page | 0), pages - 1);
  return { items: list.slice(p * per, (p + 1) * per), page: p, pages };
}

/** For one AS: the Invalid routes it originates, and those of others that its ROAs make Invalid. */
export function routesOfAs(rows, asn) {
  const n = Number(asn);
  return {
    origin: rows.filter((r) => r.origin === n),
    against: rows.filter((r) => r.origin !== n && r.vrps.some((v) => v[0] === n)),
  };
}

/** "203.0.113.0/24-28": a VRP's prefix with its maxLength when longer than the prefix. */
export function roaText(prefix, maxLength) {
  const len = Number(String(prefix).split("/")[1]);
  return maxLength != null && maxLength !== len ? `${prefix}-${maxLength}` : String(prefix);
}

/** Bucket file of an AS (as pipeline/rov.py writes them). */
export const shardOf = (asn) => Number(asn) % 100;

// ---------- loose ROAs (data/rov/loose/<registry>.json) ----------

/** A loose ROA list file's rows as objects; null if the format is not known. */
export function looseRows(doc) {
  if (!doc || doc.schema_version !== 1 || !Array.isArray(doc.fields) || !Array.isArray(doc.rows)) return null;
  const at = Object.fromEntries(doc.fields.map((f, i) => [f, i]));
  if (!["asn", "prefix", "max_length", "status"].every((f) => f in at)) return null;
  return doc.rows.map((r) => ({ asn: r[at.asn], prefix: r[at.prefix], max_length: r[at.max_length], status: r[at.status],
    share: r[at.exposed_share], blocks: r[at.exposed_blocks], aspa: !!r[at.aspa], cc: r[at.cc] || "ZZ" }));
}

/** Same order as pipeline/rov.py writes (IPv4 first, most exposed blocks first), for lists of several registries. */
export const looseOrder = (a, b) => (a.prefix.includes(":") - b.prefix.includes(":")) || (b.blocks - a.blocks) ||
  (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0) || a.asn - b.asn;

/** Loose ROAs matching a country, IP version ("all", "4", "6"), announced ("all", "yes", "no") and ASPA ("all",
 * "yes", "no"). */
export function filterLoose(rows, { cc = "", family = "all", announced = "all", aspa = "all" } = {}) {
  return rows.filter((r) => (!cc || r.cc === cc) && (family === "all" || (r.prefix.includes(":") ? "6" : "4") === family) &&
    (announced === "all" || (r.status === "exposed") === (announced === "yes")) &&
    (aspa === "all" || r.aspa === (aspa === "yes")));
}

/** "4 × /26", or "2^20 × /48" when very many. */
export function blocksText(blocks, maxLength) {
  const n = Number(blocks) || 0;
  return `${n >= 1e6 ? `2^${Math.round(Math.log2(n))}` : n.toLocaleString("en-US")} × /${maxLength}`;
}

/** What to change, in a few words. */
export function looseFix(r) {
  const len = String(r.prefix).split("/")[1];
  const roa = r.status === "exposed" ? "ROAs for the announced prefixes only, no maxLength"
    : `nothing announced: remove the ROA, or set maxLength to /${len}`;
  return `${roa[0].toUpperCase()}${roa.slice(1)}${r.aspa ? "" : "; publish an ASPA"}`;
}
