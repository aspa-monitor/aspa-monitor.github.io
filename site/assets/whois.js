// WHOIS for an AS, in a pop-up panel on the page: the registry's RDAP record (the JSON successor of WHOIS), fetched live
// from rdap.org, which forwards to the RIR that holds the AS (APNIC, RIPE NCC, ARIN, LACNIC or AFRINIC). Shown: the
// AS name and number range, the holder organisation, country, status, dates, the description and the abuse contact.
// People's names, phone numbers and addresses are left out (a holder that is a private person shows as such); the
// full record is one click away at the RIR. whoisButton(asn) goes after an AS chip; one click handler serves the page.
const RDAP = "https://rdap.org/autnum/";
const TIMEOUT_MS = 15000;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** The small "WHOIS" button that opens the WHOIS panel for asn. */
export const whoisButton = (asn) => `<button type="button" class="whois-btn" data-whois="${esc(asn)}"
  title="WHOIS record of AS${esc(asn)}" aria-label="WHOIS record of AS${esc(asn)}">WHOIS</button>`;

/** An AS chip that opens the WHOIS panel when clicked (no separate button); hover still shows the chip's tooltip. */
export const whoisChip = (asn, chipHtml) => `<button type="button" class="whois-chip" data-whois="${esc(asn)}"
  aria-label="WHOIS record of AS${esc(asn)}">${chipHtml}</button>`;

// ---- RDAP parsing (pure) ----

const vcard = (e) => {
  const out = {};
  for (const [k, , , v] of e?.vcardArray?.[1] || []) {
    if (k === "fn") out.fn = v;
    else if (k === "kind") out.kind = v;
    else if (k === "email" && !out.email) out.email = v;
  }
  return out;
};

/** Every entity in the record, nested ones too, each with its roles. */
function entities(rec) {
  const all = [];
  const walk = (list) => { for (const e of list || []) { all.push(e); walk(e.entities); } };
  walk(rec.entities);
  return all;
}

// registro.br is NIC.br, the national registry under LACNIC that holds Brazil's ASNs.
const RIRS = [["apnic", "APNIC"], ["ripe", "RIPE NCC"], ["arin", "ARIN"], ["lacnic", "LACNIC"], ["registro.br", "NIC.br (LACNIC)"],
  ["afrinic", "AFRINIC"]];

/** The RIR that answered, from the record's links or port43 server. */
export function rirOf(rec, url = "") {
  const hay = [url, rec.port43, ...(rec.links || []).map((l) => l.href)].join(" ").toLowerCase();
  return (RIRS.find(([k]) => hay.includes(k)) || [null, ""])[1];
}

/** A web page at the RIR for the AS (opens in a new tab). */
export function rirPage(rir, asn) {
  const q = encodeURIComponent(`AS${asn}`);
  return {
    "APNIC": `https://wq.apnic.net/static/search.html?query=${q}`,
    "RIPE NCC": `https://apps.db.ripe.net/db-web-ui/query?searchtext=${q}`,
    "ARIN": `https://search.arin.net/rdap/?query=${q}`,
    "LACNIC": `https://query.milacnic.lacnic.net/search?id=${q}`,
    "AFRINIC": `https://afrinic.net/whois?searchtext=${q}`,
  }[rir] || `https://stat.ripe.net/AS${encodeURIComponent(asn)}#tabId=database`;
}

/**
 * The fields the panel shows, from an RDAP autnum record:
 * {name, range, holder, holderPerson, country, status, registered, changed, description, abuse, sponsor, rir}.
 */
export function summarise(rec, url = "") {
  const ents = entities(rec);
  const role = (r) => ents.filter((e) => (e.roles || []).includes(r));
  // RIPE also lists the maintainers as registrants: the holder is the one of kind "org" when there is one.
  const regs = role("registrant");
  const reg = regs.find((e) => vcard(e).kind === "org") || regs[0];
  const holder = reg ? vcard(reg) : {};
  const abuse = role("abuse").map(vcard).find((v) => v.email);
  const sponsor = role("sponsor").map(vcard)[0] || role("reseller").map(vcard)[0];
  const ev = (a) => (rec.events || []).find((e) => e.eventAction === a)?.eventDate || "";
  const range = rec.startAutnum != null && rec.endAutnum != null && rec.startAutnum !== rec.endAutnum
    ? `AS${rec.startAutnum} – AS${rec.endAutnum}` : "";
  const description = (rec.remarks || []).filter((r) => !/^(status|terms)/i.test(r.title || ""))
    .flatMap((r) => r.description || []).filter(Boolean).slice(0, 4);
  return {
    name: rec.name || "", range, rir: rirOf(rec, url),
    holder: holder.kind === "individual" ? "" : holder.fn || "", holderPerson: holder.kind === "individual",
    country: rec.country || "", status: (rec.status || []).join(", "),
    registered: ev("registration"), changed: ev("last changed"), description,
    abuse: abuse?.email || "", sponsor: sponsor?.kind === "individual" ? "" : sponsor?.fn || "",
  };
}

// ---- panel ----

let dialog;
function panel() {
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.className = "whois-dialog";
  dialog.setAttribute("aria-labelledby", "whois-title");
  dialog.innerHTML = `<div class="whois-head"><h3 id="whois-title">WHOIS</h3>
    <button type="button" class="whois-close" aria-label="Close">✕</button></div><div class="whois-body"></div>`;
  dialog.querySelector(".whois-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // click outside the panel
  document.body.append(dialog);
  return dialog;
}

const day = (t) => (t ? new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");
const cache = new Map();

async function fetchRecord(asn) {
  if (!cache.has(asn)) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    cache.set(asn, fetch(RDAP + asn, { signal: ctl.signal, headers: { Accept: "application/rdap+json" } })
      .then(async (r) => {
        if (r.status === 404) return { missing: true };
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return { rec: await r.json(), url: r.url };
      })
      .catch((e) => { cache.delete(asn); throw new Error(e.name === "AbortError" ? "no answer within 15 s" : e.message); })
      .finally(() => clearTimeout(timer)));
  }
  return cache.get(asn);
}

function render(asn, s, url) {
  const row = (k, v) => (v ? `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>` : "");
  return `<table class="whois-table"><tbody>
      ${row("AS number", `AS${esc(asn)}${s.range ? ` <span class="muted small">(block ${esc(s.range)})</span>` : ""}`)}
      ${row("AS name", esc(s.name))}
      ${row("Holder", s.holderPerson ? '<span class="muted">a private person (name not shown here)</span>' : esc(s.holder))}
      ${row("Country", esc(s.country))}
      ${row("Registry", esc(s.rir))}
      ${row("Sponsoring LIR", esc(s.sponsor))}
      ${row("Status", esc(s.status))}
      ${row("Registered", esc(day(s.registered)))}
      ${row("Last changed", esc(day(s.changed)))}
      ${row("Description", s.description.map(esc).join("<br>"))}
      ${row("Abuse contact", s.abuse ? `<a href="mailto:${esc(s.abuse)}">${esc(s.abuse)}</a>` : "")}
    </tbody></table>
    <p class="whois-links small"><a href="${esc(rirPage(s.rir, asn))}" target="_blank" rel="noopener">Full record at ${esc(s.rir || "RIPEstat")} ↗</a>
      · <a href="${esc(url || RDAP + asn)}" target="_blank" rel="noopener">RDAP JSON ↗</a></p>
    <p class="muted small">Live from the registry's RDAP service (via rdap.org). Names, phone numbers and addresses of
      people are not shown here.</p>`;
}

export async function openWhois(asn) {
  const d = panel();
  d.querySelector("#whois-title").textContent = `WHOIS · AS${asn}`;
  const body = d.querySelector(".whois-body");
  body.innerHTML = '<p class="muted">Asking the registry…</p>';
  if (!d.open) d.showModal();
  try {
    const r = await fetchRecord(asn);
    if (d.querySelector("#whois-title").textContent !== `WHOIS · AS${asn}`) return; // another AS was opened meanwhile
    body.innerHTML = r.missing ? `<p>No registry holds a record for AS${esc(asn)} (not delegated, or a private / reserved AS number).</p>`
      : render(asn, summarise(r.rec, r.url), r.url);
  } catch (e) {
    body.innerHTML = `<p class="error">The registry did not answer (${esc(e.message)}).</p>
      <p class="small"><a href="${esc(rirPage("", asn))}" target="_blank" rel="noopener">Try RIPEstat ↗</a></p>`;
  }
}

let wired = false;
const WHOIS_TARGETS = ".whois-btn[data-whois], .whois-chip[data-whois], .aspa-fan [data-whois]";

/** One click handler for every .whois-btn on the page, every AS chip made clickable with whoisChip, and every AS box
 *  in a provider fan (SVG boxes, so Enter and Space open them too). */
export function wireWhois() {
  if (wired) return;
  wired = true;
  document.addEventListener("click", (e) => {
    const b = e.target.closest(WHOIS_TARGETS);
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    openWhois(b.dataset.whois);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const b = e.target.closest?.(".aspa-fan [data-whois]");
    if (!b) return;
    e.preventDefault();
    openWhois(b.dataset.whois);
  });
}
