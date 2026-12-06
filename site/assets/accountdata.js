// Sign in with PeeringDB and /account/: pure helpers (no DOM, no network). Tests in tests/js/accountdata.test.mjs.

export const SESSION_KEY = "pdbLogin";      // localStorage: {session, user, expires} from the Worker's /api/login
export const PKCE_KEY = "pdbLoginStart";    // sessionStorage: {state, verifier, at} between /login/ and the callback
export const PKCE_MAX_AGE_MS = 15 * 60e3;   // a sign-in started longer ago than this is refused
export const PDB_API = "https://www.peeringdb.com/api";
export const PDB_SITE = "https://www.peeringdb.com";
// PeeringDB network permissions are a bitmask; 2 = update (edit the network's record).
export const PDB_UPDATE = 2;

/** The stored sign-in when it has not expired, else null. */
export function liveLogin(stored, now = Date.now()) {
  if (!stored || typeof stored.session !== "string" || !stored.user) return null;
  const exp = Date.parse(stored.expires);
  return exp > now ? stored : null;
}

/** "Can edit" when the PeeringDB perms allow updating the network, else "Member". */
export const permsText = (perms) => ((Number(perms) & PDB_UPDATE) ? "Can edit in PeeringDB" : "Member");

const uniq = (xs) => [...new Set(xs.filter(Boolean))];

/** The parts of a PeeringDB net object (GET /api/net/<id>?depth=2) that /account/ shows. */
export function pdbSummary(net) {
  if (!net) return null;
  const ixs = uniq((net.netixlan_set || []).map((x) => x.name)).sort((a, b) => a.localeCompare(b));
  const facs = uniq((net.netfac_set || []).map((f) => [f.name, f.city].filter(Boolean).join(", "))).sort((a, b) => a.localeCompare(b));
  return {
    name: net.name || "", type: net.info_type || (net.info_types || []).join(", ") || "", orgId: net.org_id || null,
    irr: net.irr_as_set || "", policy: net.policy_general || "", website: /^https?:\/\//.test(net.website || "") ? net.website : "",
    prefixes4: Number(net.info_prefixes4) || 0, prefixes6: Number(net.info_prefixes6) || 0, ixs, facs,
  };
}

/** ASPA Monitor's own status of an AS for the account card: {aspa, aspaTone, open, rovAlerts, loose}.
 * hyg: the AS's entry in data/validation/hygiene/asn/<shard>.json (undefined: no ASPA; null: could not be read);
 * openRows: alerts.json "open" rows for it; rov: its entry in data/rov/asn/<shard>.json (undefined: nothing). */
export function ourStatus(hyg, openRows, rov, groups) {
  const g = hyg ? groups[hyg.group] : null;
  return {
    aspa: hyg === null ? "Could not be read" : !hyg ? "No ASPA published" : g ? g.name : hyg.group,
    aspaTone: hyg === null ? "info" : !hyg ? "warn" : g ? g.tone : "info",
    open: openRows == null ? null : openRows.length,
    rovAlerts: rov === null ? null : (rov?.alerts || []).length,
    loose: rov === null ? null : (rov?.loose || []).length,
  };
}

/** "1 thing" / "2 things". */
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

export const ROV_KIND = { invalid: "RPKI Invalid", lost: "ROA gone", forged: "Possible forged origin" };

/** Registry holder of an AS (type "as") or prefix (type "prefix") from a ROV shard entry's "names":
 * {name, descr} (descr: only a registry description, less reliable), or null when not known. */
export function holderOf(names, type, key) {
  const n = names?.[type]?.[String(key)];
  return Array.isArray(n) && typeof n[0] === "string" && n[0] ? { name: n[0], descr: n[1] === "rdap_descr" } : null;
}

/** The first `max` open ROV findings of a shard entry ([kind, prefix, origin, reason, holder_check, feeds, since,
 * [ROA AS, ...], [unknown upstream, ...]] rows, see pipeline/rov.py) for the account card, and how many more. */
export function rovFindings(rov, max = 5) {
  const rows = rov?.alerts || [];
  return {
    items: rows.slice(0, max).map((r) => ({ kind: ROV_KIND[r[0]] || r[0], prefix: r[1], origin: r[2],
      roa: r[7] || [], via: r[8] || [] })),
    more: Math.max(0, rows.length - max),
  };
}
