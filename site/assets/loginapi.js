// Sign in with PeeringDB: browser side. The alerts Worker (private repo aspa-monitor/alerts, src/login.js) holds the
// PeeringDB client secret and signs the session; its address comes from /data/alerts/config.json (alertsapi.js).
import { alertsConfig } from "./alertsapi.js";
import { PKCE_KEY, PKCE_MAX_AGE_MS, SESSION_KEY, liveLogin } from "./accountdata.js";

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/** POST to the Worker -> {ok, status, ...}; network trouble becomes {ok: false, error}. */
export async function post(path, body) {
  const c = await alertsConfig();
  if (!c) return { ok: false, status: 0, error: "Sign-in is not available right now." };
  try {
    const r = await fetch(c.api + path, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), credentials: "omit", referrerPolicy: "no-referrer" });
    const d = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, status: r.status, ...d } : { ok: false, status: r.status, error: d.error || `The sign-in service answered ${r.status}.` };
  } catch {
    return { ok: false, status: 0, error: "Could not reach the sign-in service. Check your connection and try again." };
  }
}

/** The stored, unexpired sign-in {session, user, expires}, or null. */
export function currentLogin() {
  try { return liveLogin(JSON.parse(localStorage.getItem(SESSION_KEY) || "null")); } catch { return null; }
}
export function signOut() {
  try { localStorage.removeItem(SESSION_KEY); } catch { /* nothing kept */ }
}

/** Ask the Worker for PeeringDB's sign-in address (PKCE) and go there; resolves to an error text on failure. */
export async function startLogin() {
  const verifier = random(48), state = random(24);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const r = await post("/api/login/start", { challenge, state });
  if (!r.ok) return r.error;
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ state, verifier, at: Date.now() }));
  location.assign(r.url);
  return "";
}

/** On /login/callback/: check the state, swap the code for a session, keep it. Resolves to "" or an error text. */
export async function finishLogin(params) {
  let start = null;
  try { start = JSON.parse(sessionStorage.getItem(PKCE_KEY) || "null"); sessionStorage.removeItem(PKCE_KEY); } catch { /* none */ }
  if (params.get("error")) return params.get("error") === "access_denied" ? "You did not allow the sign-in." : "PeeringDB did not sign you in.";
  const code = params.get("code") || "";
  if (!code || !start || params.get("state") !== start.state || Date.now() - start.at > PKCE_MAX_AGE_MS) {
    return "This sign-in was not started here or took too long. Please sign in again.";
  }
  const r = await post("/api/login", { code, verifier: start.verifier });
  if (!r.ok) return r.error;
  localStorage.setItem(SESSION_KEY, JSON.stringify({ session: r.session, user: r.user, expires: r.expires }));
  return "";
}

/** Check the stored session with the Worker: "ok", "ended" (signed out here) or "unknown" (Worker unreachable). */
export async function checkLogin(login) {
  const r = await post("/api/me", { session: login.session });
  if (r.ok) return "ok";
  if (r.status === 401) { signOut(); return "ended"; }
  return "unknown";
}
