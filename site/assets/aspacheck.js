// The /aspa/ page's check of each published ASPA against the upstreams seen in our feeds: pure helpers over
// data/validation/hygiene/ (built by pipeline/validation.py from aspa-validation's hygiene.json.gz, the name of its
// data file). Also used by /account/, /alerts/ and /rov/. No DOM; tests in tests/js/aspacheck.test.mjs.

/** Hover text for the "CAIDA relationship" column header (in /aspa/'s ASPA Look Up). */
export const CAIDA_REL_NOTE = [
  "CAIDA relationship: the business link between the two networks, as inferred by CAIDA (UC San Diego) from AS paths",
  "seen by public route collectors (RIPE RIS, RouteViews); monthly AS Relationships data.",
  "",
  "provider: this upstream sells the AS transit, so it belongs in the AS's ASPA.",
  "peer: the two swap their own customers' traffic, often without payment. Not a provider: no ASPA entry.",
  "customer: this upstream buys transit from the AS. No ASPA entry.",
  "not known: CAIDA has no label for this pair (a new link, or one public collectors don't see). Check it.",
  "",
  "The labels are inferred, not real contracts, and can be wrong or up to a month old.",
].join("\n");

/** A table header cell with that hover text. */
export const CAIDA_REL_TH = `<th><span class="has-note" title="${CAIDA_REL_NOTE.replace(/"/g, "&quot;")}">CAIDA relationship</span></th>`;

export const RIRS = [["apnic", "APNIC"], ["afrinic", "AFRINIC"], ["arin", "ARIN"], ["lacnic", "LACNIC"],
  ["ripencc", "RIPE NCC"], ["all", "All registries"]];

// What each group means, in neutral words: this describes routing data, not intent.
export const GROUPS = {
  under_declared: { name: "Incomplete ASPA", tone: "warn",
    text: "An upstream that CAIDA labels a provider was seen in our feeds, and the ASPA does not list it." },
  under_and_over: { name: "Incomplete ASPA (also lists a provider not seen)", tone: "warn",
    text: "As above, and the ASPA also lists a provider that was not seen (allowed; often a backup)." },
  as0: { name: "ASPA says no providers (AS0)", tone: "info",
    text: "The ASPA lists only AS0, meaning the AS has no providers. Upstreams seen are still shown." },
  over_declared_only: { name: "Lists providers not seen", tone: "ok",
    text: "Every provider seen is in the ASPA; it also lists some that were not seen (allowed; often backups)." },
  match: { name: "Matches what we see", tone: "ok",
    text: "The ASPA lists exactly the providers seen in our feeds." },
  not_visible: { name: "No upstream seen", tone: "info",
    text: "None of our feeds saw a route from this AS through an upstream, so there is nothing to compare." },
};
export const GROUP_ORDER = ["under_declared", "under_and_over", "as0", "over_declared_only", "match", "not_visible"];
const EVIDENCE_RANK = { strong: 0, partial: 1, weak: 2 };

/** summary.json -> rows [{asn, rir, cc, group, evidence, missing, seen}]; null if it isn't a version-1 summary. */
export function summaryRows(doc) {
  if (!doc || doc.schema_version !== 1 || !Array.isArray(doc.asns) || !Array.isArray(doc.fields)) return null;
  const at = Object.fromEntries(doc.fields.map((f, i) => [f, i]));
  return doc.asns.map((r) => ({ asn: r[at.asn], rir: r[at.rir], cc: r[at.cc], group: r[at.group],
    evidence: r[at.evidence], missing: r[at.missing], seen: r[at.seen] }));
}

export const inScope = (rows, rir, cc = "") =>
  rows.filter((r) => (rir === "all" || r.rir === rir) && (!cc || r.cc === cc));

/** Count of each group, plus total. */
export function groupCounts(rows) {
  const out = Object.fromEntries(GROUP_ORDER.map((g) => [g, 0]));
  for (const r of rows) if (r.group in out) out[r.group]++;
  out.total = rows.length;
  return out;
}

/** Per country: [{cc, total, missing (ASes with an incomplete ASPA: a provider seen, not listed), ...groups}], most ASPAs first. */
export function byCountry(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.cc)) m.set(r.cc, { cc: r.cc, ...groupCounts([]), missing: 0 });
    const c = m.get(r.cc);
    c.total++;
    if (r.group in c) c[r.group]++;
    if (r.missing) c.missing++;
  }
  return [...m.values()].sort((a, b) => b.total - a.total || b.missing - a.missing || a.cc.localeCompare(b.cc));
}

/**
 * ASes with an observed provider not in their ASPA, with those providers ({asn, feeds, share, evidence, first}).
 * Returns {confirmed, weak}: weak = only weak evidence (seen by few feeds; cannot be confirmed from collector data).
 * Each list: strongest evidence first, then the largest share of routes through a missing provider.
 */
export function missingLists(rows, missingByAsn) {
  const items = rows.filter((r) => r.missing).map((r) => {
    const providers = (missingByAsn[String(r.asn)] || []).map(([asn, feeds, share, evidence, first]) =>
      ({ asn, feeds, share, evidence, first }))
      .sort((a, b) => (EVIDENCE_RANK[a.evidence] ?? 3) - (EVIDENCE_RANK[b.evidence] ?? 3) || (b.share ?? 0) - (a.share ?? 0));
    return { ...r, providers, top: Math.max(0, ...providers.map((p) => p.share ?? 0)) };
  });
  const order = (a, b) => (EVIDENCE_RANK[a.evidence] ?? 3) - (EVIDENCE_RANK[b.evidence] ?? 3) || b.top - a.top || a.asn - b.asn;
  return {
    confirmed: items.filter((i) => i.evidence === "strong" || i.evidence === "partial").sort(order),
    weak: items.filter((i) => i.evidence !== "strong" && i.evidence !== "partial").sort(order),
  };
}

/**
 * Upstreams our feeds saw for one AS (its entry's observed[] in data/validation/hygiene/asn/) that its ASPA does not list, for /aspa/'s
 * "ASPA Look Up". providers: the ASPA's providers as shown there (an upstream in it is never listed here).
 * isRouteServer(asn): true for an IX route server (PeeringDB); those go to ix, whatever CAIDA calls them.
 * isTier1(asn): true for a Tier 1 network; Tier 1 providers come first in add (a Tier 1 only sells transit).
 * Returns {add, ix, check, other}: add = CAIDA calls the upstream a provider (add it to the ASPA); check = CAIDA has no
 * relationship for the pair; other = CAIDA calls it a peer or customer (usually no ASPA change). Each list: strongest
 * evidence first, then the largest share of routes, then the AS number.
 */
export function notInAspa(observed, providers = [], isRouteServer = () => false, isTier1 = () => false) {
  const listed = new Set(providers.map(Number));
  const seen = (observed || []).filter((o) => !o.declared && !listed.has(Number(o.asn)));
  const ix = seen.filter((o) => isRouteServer(o.asn));
  const rows = seen.filter((o) => !isRouteServer(o.asn));
  const order = (a, b) => (EVIDENCE_RANK[a.evidence] ?? 3) - (EVIDENCE_RANK[b.evidence] ?? 3) || (b.share ?? 0) - (a.share ?? 0)
    || a.asn - b.asn;
  const other = (o) => o.rel === "peer" || o.rel === "customer";
  return {
    add: rows.filter((o) => o.rel === "provider").sort((a, b) => isTier1(b.asn) - isTier1(a.asn) || order(a, b)),
    ix: ix.sort(order),
    check: rows.filter((o) => o.rel !== "provider" && !other(o)).sort(order),
    other: rows.filter(other).sort(order),
  };
}

export const shardOf = (asn) => Number(asn) % 100;

/**
 * Invalid pairs (ownPairs rows) -> Map "customer-provider" -> distinct prefixes whose paths break at that hop (or the
 * invalid paths when the build had no prefix counts): the BGP effect of a provider missing from an ASPA.
 */
export function pairEffects(pairs) {
  return new Map((pairs || []).map((r) => [`${r.customer_asn}-${r.provider_asn}`, r.prefixes ?? r.invalid_paths]));
}
