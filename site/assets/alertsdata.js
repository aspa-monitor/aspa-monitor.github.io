// Pure helpers for the /alerts/ page (no DOM), tested in tests/js/alertsdata.test.mjs.

export const REASONS = {
  added_to_aspa: "added to the ASPA",
  not_seen: "no longer seen in our feeds",
  not_provider: "CAIDA no longer labels it a provider",
  aspa_gone: "ASPA no longer published",
};

export const KINDS = [["all", "Opened and cleared"], ["opened", "Opened"], ["cleared", "Cleared"]];

/** "AS7642", "as 7642", "7642" -> 7642; anything else -> null. */
export function parseAsn(text) {
  const m = String(text ?? "").trim().match(/^(?:as\s*)?(\d{1,10})$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n < 2 ** 32 ? n : null;
}

/** Events matching the registry ("all" or a registry), the kind ("all", "opened", "cleared") and an AS (customer or
 * provider; null for any). Order is kept (newest first, as aspa-validation writes them). */
export function filterEvents(events, { rir = "all", kind = "all", asn = null } = {}) {
  return events.filter((e) => (rir === "all" || e.rir === rir) && (kind === "all" || e.type === kind) &&
    (asn == null || e.customer === asn || e.provider === asn));
}

/** Counts over a list of events: {opened, cleared, customers (distinct)}. */
export function eventCounts(events) {
  return {
    opened: events.filter((e) => e.type === "opened").length,
    cleared: events.filter((e) => e.type === "cleared").length,
    customers: new Set(events.map((e) => e.customer)).size,
  };
}

/** Open findings in a registry: {open, customers, fading}. */
export function openCounts(open, rir = "all") {
  const rows = open.filter((r) => rir === "all" || r.rir === rir);
  return { open: rows.length, customers: new Set(rows.map((r) => r.customer)).size,
    fading: rows.filter((r) => r.fading).length };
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
