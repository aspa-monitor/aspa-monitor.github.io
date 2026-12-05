// Pure helpers for the /alerts/ page (no DOM), tested in tests/js/alertsdata.test.mjs.

export const REASONS = {
  added_to_aspa: "added to the ASPA",
  not_seen: "no longer seen in our feeds",
  not_provider: "CAIDA no longer labels it a provider",
  aspa_gone: "ASPA no longer published",
};

export const KINDS = [["all", "Opened and cleared"], ["opened", "Opened"], ["cleared", "Cleared"]];

/** Alert types on the page: ASPA (aspa-validation) and ROV (rov-validation). */
export const SOURCES = [["all", "ASPA and ROV"], ["aspa", "ASPA"], ["rov", "ROV"]];

// ROV: why a finding cleared, and what each kind is (the alert emails' words).
export const ROV_REASONS = {
  withdrawn: "no longer seen in our feeds",
  now_valid: "now RPKI Valid",
  now_notfound: "no longer covered by any ROA (NotFound)",
  valid_again: "RPKI Valid again",
  now_invalid: "now RPKI Invalid (a separate alert)",
  not_max_length: "no longer Valid only by the ROA's maxLength",
  upstream_known: "its upstream is now a known neighbour",
};
export const ROV_TOPIC = { invalid: "RPKI Invalid", lost: "lost its ROA", forged: "possible forged-origin hijack" };

/** ASPA and ROV events in one list, newest first, each tagged with its source ("aspa" / "rov"). */
export function mergeEvents(aspa, rov) {
  return [...(aspa || []).map((e) => ({ ...e, source: "aspa" })), ...(rov || []).map((e) => ({ ...e, source: "rov" }))]
    .sort((a, b) => new Date(b.at) - new Date(a.at));
}

/** The ASes an event concerns: ASPA customer and provider; ROV origin and the ASes its covering ROAs name. */
export const eventAsns = (e) => (e.source === "rov" ? (e.asns?.length ? e.asns : [e.origin]) : [e.customer, e.provider]);

/** "AS7642", "as 7642", "7642" -> 7642; anything else -> null. */
export function parseAsn(text) {
  const m = String(text ?? "").trim().match(/^(?:as\s*)?(\d{1,10})$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n < 2 ** 32 ? n : null;
}

/** Events matching the registry ("all" or a registry), the kind ("all", "opened", "cleared"), the source ("all",
 * "aspa", "rov"; untagged events are ASPA) and an AS (any AS the event concerns; null for any). Order is kept. */
export function filterEvents(events, { rir = "all", kind = "all", asn = null, source = "all" } = {}) {
  return events.filter((e) => (rir === "all" || e.rir === rir) && (kind === "all" || e.type === kind) &&
    (source === "all" || (e.source || "aspa") === source) && (asn == null || eventAsns(e).includes(asn)));
}

/** Counts over a list of events: {opened, cleared, customers (distinct)}. */
export function eventCounts(events) {
  return {
    opened: events.filter((e) => e.type === "opened").length,
    cleared: events.filter((e) => e.type === "cleared").length,
    customers: new Set(events.map((e) => e.customer ?? e.origin)).size,
  };
}

/** Open findings in a registry: {open, customers, fading}. */
export function openCounts(open, rir = "all") {
  const rows = open.filter((r) => rir === "all" || r.rir === rir);
  return { open: rows.length, customers: new Set(rows.map((r) => r.customer)).size,
    fading: rows.filter((r) => r.fading).length };
}

/** ROV open findings in a registry, from data/rov/alerts.json open_by_rir: {open, asns}. */
export function rovOpenCounts(byRir, rir = "all") {
  const rows = Object.entries(byRir || {}).filter(([k]) => rir === "all" || k === rir).map(([, v]) => v);
  return { open: rows.reduce((n, v) => n + (v.open || 0), 0), asns: rows.reduce((n, v) => n + (v.asns || 0), 0) };
}

/** Hours between two ISO times, rounded down (for "open for 7 h"). */
export function hoursBetween(a, b) {
  return Math.floor((new Date(b) - new Date(a)) / 3.6e6);
}

/** Short duration text from hours: "5 h", "3 days". */
export function durationText(h) {
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

export const feedPath = (asn) => (asn == null ? "/alerts/feed.xml" : `/alerts/AS${asn}.xml`);

/** "9885, AS148000 as 7642" -> {asns: [7642, 9885, 148000], bad: []}; words that are not AS numbers go to bad. */
export function parseAsnList(text) {
  const words = String(text ?? "").replace(/\bas\s+(?=\d)/gi, "AS").split(/[\s,;]+/).filter(Boolean);
  const asns = new Set(), bad = [];
  for (const w of words) { const n = parseAsn(w); if (n == null) bad.push(w); else asns.add(n); }
  return { asns: [...asns].sort((a, b) => a - b), bad };
}

/** Text for an AS list box: "AS9885, AS148000". */
export const asnListText = (asns) => asns.map((a) => `AS${a}`).join(", ");

/** Alert kinds an email subscriber can choose (the alerts Worker's KINDS). */
export const ALERT_KINDS = ["aspa", "rov"];

/** The chosen kinds in a fixed order, unknown and repeated ones dropped: ["rov", "x", "aspa"] -> ["aspa", "rov"]. */
export const pickKinds = (kinds) => ALERT_KINDS.filter((k) => (kinds || []).includes(k));

/** ["aspa", "rov"] -> "ASPA and ROV alerts"; ["rov"] -> "ROV alerts"; nothing known -> "ASPA alerts" (the Worker's
 * default for older subscriptions). */
export function kindsText(kinds) {
  const k = pickKinds(kinds);
  return `${(k.length ? k : ["aspa"]).map((x) => x.toUpperCase()).join(" and ")} alerts`;
}
