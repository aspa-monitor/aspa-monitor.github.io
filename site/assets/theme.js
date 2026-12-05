// Colour theme picker. The choice is kept in localStorage; "auto" follows the system light/dark setting.
// A tiny inline script in each page's <head> applies the saved theme before first paint (no flash).
// Every page loads this file, so it also turns the nav's Login link into Account when this browser is signed in.

export const THEMES = {
  auto: "Auto (system)",
  daylight: "Daylight",
  midnight: "Midnight",
  ocean: "Ocean",
  sand: "Sand",
};
const KEY = "theme";
const dark = window.matchMedia("(prefers-color-scheme: dark)");

function saved() {
  try {
    const t = localStorage.getItem(KEY);
    return t in THEMES ? t : "auto";
  } catch {
    return "auto";
  }
}

export function apply(choice) {
  const resolved = choice === "auto" ? (dark.matches ? "midnight" : "daylight") : choice;
  document.documentElement.dataset.theme = resolved;
}

function choose(choice) {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    /* private mode: theme lasts for this page only */
  }
  apply(choice);
}

function mountPicker() {
  const header = document.querySelector("header.top");
  if (!header || header.querySelector(".theme-pick")) return;
  const label = document.createElement("label");
  label.className = "theme-pick";
  label.innerHTML = `<span>Theme</span><select aria-label="Colour theme">${Object.entries(THEMES)
    .map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>`;
  const select = label.querySelector("select");
  select.value = saved();
  select.addEventListener("change", () => choose(select.value));
  header.appendChild(label);
}

/** Signed in (an unexpired sign-in kept in this browser): the nav's Login link becomes Account. Nothing is sent. */
// Loaded on its own (dynamic import) so the theme still works if it cannot be.
async function navLogin() {
  const a = document.querySelector('nav a[href="/login/"]');
  if (!a) return;
  try {
    const stored = localStorage.getItem("pdbLogin");
    if (!stored) return;   // never signed in here: no need to load anything
    const { SESSION_KEY, liveLogin } = await import("./accountdata.js");
    if (liveLogin(JSON.parse(localStorage.getItem(SESSION_KEY) || "null"))) { a.textContent = "Account"; a.href = "/account/"; }
  } catch { /* stays Login */ }
}

apply(saved());
dark.addEventListener("change", () => saved() === "auto" && apply("auto"));
mountPicker();
navLogin();
