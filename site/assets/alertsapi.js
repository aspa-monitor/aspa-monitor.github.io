// Email alerts: talks to the alerts Worker (private repo aspa-monitor/alerts). Its URL and the Turnstile site key
// come from /data/alerts/config.json, written at build time from repository variables, so the Worker's address is
// not in this repo. Without that file, email sign-up is simply not offered.

let config;

/** {api, turnstile_sitekey} or null when email alerts are not set up. */
export async function alertsConfig() {
  if (config !== undefined) return config;
  try {
    const r = await fetch("/data/alerts/config.json", { cache: "no-store" });
    const d = r.ok ? await r.json() : null;
    config = d && /^https:\/\//.test(d.api || "") ? { api: d.api.replace(/\/$/, ""), turnstile_sitekey: d.turnstile_sitekey || "" } : null;
  } catch { config = null; }
  return config;
}

/** POST a JSON body to the Worker -> {ok, ...} (network trouble becomes {ok: false, error}). */
export async function call(path, body) {
  const c = await alertsConfig();
  if (!c) return { ok: false, error: "Email alerts are not available right now." };
  try {
    const r = await fetch(c.api + path, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), credentials: "omit", referrerPolicy: "no-referrer" });
    const d = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, ...d } : { ok: false, error: d.error || `The alerts service answered ${r.status}. Please try again later.` };
  } catch {
    return { ok: false, error: "Could not reach the alerts service. Check your connection (some networks block it) and try again." };
  }
}

/** Load Cloudflare Turnstile once and render it into `el`; resolves to a widget handle {token(), reset()}. */
export function turnstile(el, sitekey) {
  let token = "";
  return new Promise((resolve) => {
    const render = () => {
      const id = window.turnstile.render(el, { sitekey, callback: (t) => { token = t; }, "expired-callback": () => { token = ""; },
        theme: document.documentElement.dataset.theme === "daylight" || document.documentElement.dataset.theme === "sand" ? "light" : "dark" });
      resolve({ token: () => token, reset: () => { token = ""; window.turnstile.reset(id); } });
    };
    if (window.turnstile) return render();
    window.onTurnstileLoad = render;
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
    s.async = true;
    s.onerror = () => resolve(null);
    document.head.append(s);
  });
}

/** The token after "#t=" in the page address (confirm and manage links). */
export const hashToken = () => new URLSearchParams(location.hash.slice(1)).get("t") || "";
