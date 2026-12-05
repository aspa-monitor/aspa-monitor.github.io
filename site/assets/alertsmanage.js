// /alerts/manage/#t=<token>: shows a subscription and changes it only when a button is pressed.
import { asnListText, kindsText, parseAsnList, pickKinds } from "./alertsdata.js";
import { call, hashToken } from "./alertsapi.js";

const $ = (s) => document.querySelector(s);
const token = hashToken();
const msg = (text, kind) => { const m = $("#m-msg"); m.textContent = text; m.className = `sub-msg ${kind}`; };
const status = (text, stale) => { const s = $("#m-status"); s.textContent = text; s.className = stale ? "banner stale" : "banner"; };

function show(d) {
  const kinds = pickKinds(d.kinds);
  $("#m-email").textContent = `${kindsText(kinds)} for ${d.email}`;
  $("#m-asns").value = asnListText(d.asns);
  for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === d.mode;
  // An older answer without kinds means ASPA only (the Worker's default).
  for (const c of document.querySelectorAll('input[name="kind"]')) c.checked = (kinds.length ? kinds : ["aspa"]).includes(c.value);
  // The weekly-summary choice is shown only when the Worker reports it.
  $("#m-weekly-row").hidden = typeof d.weekly !== "boolean";
  $("#m-weekly").checked = d.weekly !== false;
  $("#m-form").hidden = false;
}

async function main() {
  if (!token) return status("This link is incomplete. Use the manage link at the bottom of any alert email.", true);
  const d = await call("/api/manage", { token });
  if (!d.ok) return status(d.error, true);
  $("#m-status").hidden = true;
  show(d);
  $("#m-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { asns, bad } = parseAsnList($("#m-asns").value);
    if (bad.length) return msg(`Not an AS number: ${bad.join(", ")}`, "err");
    if (!asns.length) return msg("Keep at least one AS, or press Unsubscribe.", "err");
    if (asns.length > 20) return msg("At most 20 ASes.", "err");
    const kinds = pickKinds([...document.querySelectorAll('input[name="kind"]:checked')].map((c) => c.value));
    if (!kinds.length) return msg("Keep ASPA alerts, ROV alerts or both, or press Unsubscribe.", "err");
    $("#m-save").disabled = true;
    const r = await call("/api/manage/update", { token, asns, kinds, mode: document.querySelector('input[name="mode"]:checked')?.value || "daily",
      ...($("#m-weekly-row").hidden ? {} : { weekly: $("#m-weekly").checked }) });
    $("#m-save").disabled = false;
    if (!r.ok) return msg(r.error, "err");
    show(r);
    msg("Saved.", "ok");
  });
  $("#m-unsub").addEventListener("click", async (e) => {
    if (!e.isTrusted) return;
    $("#m-unsub").disabled = $("#m-save").disabled = true;
    const r = await call("/api/unsubscribe", { token });
    if (!r.ok) { $("#m-unsub").disabled = $("#m-save").disabled = false; return msg(r.error, "err"); }
    history.replaceState(null, "", location.pathname);
    $("#m-form").hidden = true;
    status("You are unsubscribed, and your address and ASes are deleted. You can subscribe again on the alerts page.");
    $("#m-status").hidden = false;
  });
}
main();
