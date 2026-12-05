// ROV page: pure helpers over data/rov/ (built by pipeline/rov.py from rov-validation's files).
// No DOM; tests in tests/js/rovdata.test.mjs. (rov.js is the BGPKIT ROV badge on /lookup/, a different thing.)

// Why a route is Invalid, in a few words.
export const REASONS = {
  asn: { name: "wrong AS", text: "A ROA covers this prefix, but none names this origin AS." },
  length: { name: "too specific", text: "A ROA names this origin AS, but allows only shorter prefixes (maxLength)." },
};

// rov-validation's holder check (APNIC only so far), in the same neutral words as the alert emails.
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
