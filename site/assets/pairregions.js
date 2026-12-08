// Registry and country scope for the /aspa/ page's invalid customer/provider pairs. The scope is about the customer
// AS, the network that published the ASPA; the provider can be anywhere.
// Main source: this portal's own pairs (data/validation/invalid_pairs.json, from aspa-validation over our RIS and
// RouteViews feeds), which carry the customer's country and registry. Fallback: BGPKIT's top 200 worldwide, placed
// with APNIC's delegated statistics (data/asregions/apnic.json), so only APNIC scopes can be filtered there. Pure
// functions; tests in tests/js/pairregions.test.mjs.

export const PAGE_SIZE = 10; // rows per page in the pairs list and its details tables

const sorted = (ranges) => ranges.map(([s, c]) => [s, s + c - 1]).sort((a, b) => a[0] - b[0]);

function inRanges(asn, ranges) {
  let lo = 0, hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (asn < ranges[mid][0]) hi = mid - 1;
    else if (asn > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * apnic.json -> scope test for BGPKIT rows (on customer_asn): (row, {rir, cc}) -> true / false, or null when the
 * scope can't be told from APNIC's data (another registry, or a country APNIC doesn't delegate to). null without data.
 */
export function regionIndex(doc) {
  if (!doc || !doc.cc || !Object.keys(doc.cc).length) return null;
  const byCc = Object.fromEntries(Object.entries(doc.cc).map(([cc, r]) => [cc, sorted(r)]));
  const all = sorted(Object.values(doc.cc).flat());
  return (r, { rir = "all", cc = "" } = {}) => {
    if (rir === "all" && !cc) return true;
    if (rir !== "all" && rir !== "apnic") return null;
    if (!cc) return inRanges(Number(r.customer_asn), all);
    return byCc[cc] ? inRanges(Number(r.customer_asn), byCc[cc]) : null;
  };
}

/** The portal's own pairs file -> rows in the same shape as BGPKIT's culprits, plus routes, feeds, cc, rir. */
export function ownPairs(doc) {
  if (!doc || doc.schema_version !== 1 || !Array.isArray(doc.pairs) || !Array.isArray(doc.fields)) return null;
  const at = Object.fromEntries(doc.fields.map((f, i) => [f, i]));
  return doc.pairs.map((p) => {
    const r = {
      customer_asn: p[at.customer], provider_asn: p[at.provider], invalid_paths: p[at.invalid_paths],
      routes: p[at.routes], feeds: p[at.feeds], first_observed: p[at.first_observed],
      cc: p[at.customer_cc], rir: p[at.customer_rir],
    };
    // Distinct prefixes and origin ASes behind the pair: only when the build had the details.
    if (at.prefixes != null) r.prefixes = p[at.prefixes];
    if (at.origins != null) r.origins = p[at.origins];
    return r;
  });
}

/** Scope test on the own rows' customer registry and country (the same values as the ASPA check's rows). */
export const OWN_INDEX = (r, { rir = "all", cc = "" } = {}) => (rir === "all" || r.rir === rir) && (!cc || r.cc === cc);

/**
 * Rows whose customer is in the scope ({rir, cc}; rir "all", cc "" for every country). Own rows with prefix counts:
 * most prefixes first, then feeds, then origin ASes (these don't grow just because feeds are added). Otherwise most
 * invalid paths first (then routes, or BGPKIT's observations). No index: every row.
 */
export function pairsIn(rows, scope, index) {
  const keep = !index ? rows : rows.filter((r) => index(r, scope) === true);
  const second = (r) => r.routes ?? r.invalid_observations ?? 0;
  const byBreadth = (a, b) => b.prefixes - a.prefixes || b.feeds - a.feeds || b.origins - a.origins || b.invalid_paths - a.invalid_paths;
  const byPaths = (a, b) => b.invalid_paths - a.invalid_paths || second(b) - second(a);
  return [...keep].sort(keep.every((r) => r.prefixes != null) && keep.length ? byBreadth : byPaths);
}

/**
 * A pair's details as one row per prefix: [{prefix, seenInvalid: [seen, invalid] | null, feeds: [...],
 * paths: [path, ...]}], in the details' route order (by path, then prefix), each prefix once.
 */
export function prefixRows(d) {
  const by = new Map();
  for (const [prefix, feed, i] of d.routes) {
    if (!by.has(prefix)) by.set(prefix, { prefix, seenInvalid: d.prefixes?.[prefix] || null, feeds: [], paths: [] });
    const row = by.get(prefix);
    if (!row.feeds.includes(feed)) row.feeds.push(feed);
    const path = d.paths[i]?.[0];
    if (path && !row.paths.includes(path)) row.paths.push(path);
  }
  return [...by.values()];
}

/**
 * prefixRows grouped by the set of AS paths through the pair: prefixes behind the same paths (usually one origin's
 * whole block list) share one group, so the paths are listed once. Groups with the most prefixes first (ties keep
 * the data's order); each group: {prefixes: [{prefix, seenInvalid, feeds}], paths, feeds (all feeds of its prefixes)}.
 */
export function prefixGroups(d) {
  const by = new Map();
  for (const r of prefixRows(d)) {
    const key = [...r.paths].sort().join("|");
    if (!by.has(key)) by.set(key, { prefixes: [], paths: r.paths, feeds: [] });
    const g = by.get(key);
    g.prefixes.push({ prefix: r.prefix, seenInvalid: r.seenInvalid, feeds: r.feeds });
    for (const f of r.feeds) if (!g.feeds.includes(f)) g.feeds.push(f);
  }
  return [...by.values()].sort((a, b) => b.prefixes.length - a.prefixes.length);
}

/**
 * An AS path ("peer ... origin", as aspa-validation verified it) split into hops, marking the customer -> provider
 * hop where the path breaks ASPA: the provider is the AS directly left of the customer.
 */
export function markHop(path, customer, provider) {
  const asns = String(path || "").split(/\s+/).filter(Boolean);
  const c = asns.findIndex((a, i) => i > 0 && a === String(customer) && asns[i - 1] === String(provider));
  return asns.map((asn, i) => ({ asn, hop: c >= 0 && (i === c || i === c - 1) }));
}

/** Shard file and key for a pair's details (data/validation/pairs/<customer % 100>.json). */
export const detailsKey = (customer, provider) => ({ shard: Number(customer) % 100, key: `${customer}-${provider}` });

/** One page of rows: {rows, page (clamped, 1-based), pages}. */
export function pageOf(rows, page, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(1, Number(page) || 1), pages);
  return { rows: rows.slice((p - 1) * size, p * size), page: p, pages };
}

const RIR_NAMES = { afrinic: "AFRINIC", apnic: "APNIC", arin: "ARIN", lacnic: "LACNIC", ripencc: "RIPE NCC" };

/**
 * An index that names each ASN's allocating registry: an APNIC NIR (IRINN, JPNIC, ...) from apnic.json "nir" first,
 * else the RIR from rir.json (NRO combined stats). Returns (asn) -> {name, nir} | null (not delegated / no data).
 */
export function registryIndex(rirDoc, apnicDoc) {
  const nirs = Object.entries(apnicDoc?.nir || {}).map(([name, r]) => [name, sorted(r)]);
  const rirs = Object.entries(rirDoc?.rir || {}).map(([rir, r]) => [RIR_NAMES[rir] || rir.toUpperCase(), sorted(r)]);
  if (!nirs.length && !rirs.length) return null;
  return (asn) => {
    const a = Number(asn);
    for (const [name, r] of nirs) if (inRanges(a, r)) return { name, nir: true };
    for (const [name, r] of rirs) if (inRanges(a, r)) return { name, nir: false };
    return null;
  };
}
