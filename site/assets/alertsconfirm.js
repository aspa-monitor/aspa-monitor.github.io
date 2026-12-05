// /alerts/confirm/#t=<token>: one button that confirms an email sign-up (nothing happens on page load).
import { asnListText, kindsText } from "./alertsdata.js";
import { call, hashToken } from "./alertsapi.js";

const $ = (s) => document.querySelector(s);
const token = hashToken();
const msg = (text, kind) => { const m = $("#c-msg"); m.textContent = text; m.className = `sub-msg ${kind}`; };

if (!token) {
  $("#c-go").disabled = true;
  msg("This link is incomplete. Open the link from the email again, or subscribe on the alerts page.", "err");
}
$("#c-go").addEventListener("click", async (e) => {
  if (!e.isTrusted) return;
  $("#c-go").disabled = true;
  msg("Confirming…", "");
  const r = await call("/api/confirm", { token });
  if (!r.ok) { msg(r.error, "err"); return; }
  history.replaceState(null, "", location.pathname);   // the confirm token is used up; don't keep it in history
  $("#c-text").textContent = `Done: ${r.email} gets ${kindsText(r.kinds)} for ${asnListText(r.asns)}, ` +
    (r.mode === "daily" ? "as a daily digest after 09:00 IST on days with a change." : "as soon as a change is seen.") +
    (typeof r.weekly === "boolean" ? ` Weekly summary of findings still open: ${r.weekly ? "on (Mondays after 09:00 IST)" : "off"}.` : "") +
    " A first email with what is open now is on its way.";
  $("#c-go").hidden = true;
  const a = document.createElement("a");
  a.href = `/alerts/manage/#t=${encodeURIComponent(r.manage)}`;
  a.textContent = "Change ASes, alert kinds or unsubscribe";
  $("#c-msg").replaceWith(a);
});
