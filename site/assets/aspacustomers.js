// ASPA customers of an AS: the ASes whose ASPA lists it as a provider, from this portal's RPKI data
// (data/rpki/customers/<provider % 100>.json, built from rpki-aspa-data's aspas.json by pipeline/rpki.py).
// Only customers that publish an ASPA appear; most customers of any network publish none. Used by ASPA Look Up
// (/aspa/) and the hygiene card (/hygiene/).
import { formatIST } from "./timefmt.js";
import { whoisChip } from "./whois.js";

export const PAGE = 24;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Number(n).toLocaleString();

const shards = new Map();
/** {asOf, list: [[customer, [ta, ...]], ...]} for asn (list empty when none), or null when the data did not load. */
export async function loadCustomers(asn) {
  const n = Number(asn) % 100;
  if (!shards.has(n)) {
    shards.set(n, fetch(`/data/rpki/customers/${n}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  const doc = await shards.get(n);
  if (!doc) { shards.delete(n); return null; }
  return { asOf: doc.as_of, list: doc.customers?.[String(Number(asn))] || [] };
}

/** One page of the list (1-based, clamped) and the page count. */
export function customersPage(list, page) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const p = Math.min(Math.max(1, Number(page) || 1), pages);
  return { rows: list.slice((p - 1) * PAGE, p * PAGE), page: p, pages };
}

/**
 * The section's HTML: heading, the customers as a wrap of AS chips (chip(asn) from the page, which carries the
 * registry tag), a pager, and a note on what the list is. Heading level h3 or h4 to fit the page.
 */
export function customersHtml(asn, data, chip, page = 1, h = "h3") {
  if (!data) return "";
  const head = `<${h} class="prov-summary">ASPA customers</${h}>`;
  if (!data.list.length) {
    return `${head}<p class="small">No published ASPA lists AS${esc(asn)} as a provider.</p>
      <p class="muted small">Its customers may still exist: most networks publish no ASPA. RPKI data as of
        ${esc(formatIST(new Date(data.asOf)))}.</p>`;
  }
  const pg = customersPage(data.list, page);
  const btn = (to, label, off) => `<button type="button" class="pager-btn cust-page" data-cust="${esc(asn)}" data-page="${to}"${off ? " disabled" : ""}>${label}</button>`;
  return `${head}
    <p class="small"><strong>${int(data.list.length)} AS${data.list.length === 1 ? "" : "es"}</strong> list AS${esc(asn)} as a
      provider in their ASPA.</p>
    <div class="cust-list">${pg.rows.map(([c]) => whoisChip(c, chip(c))).join("")}</div>
    <p class="muted small">Click an AS for its WHOIS record.</p>
    ${pg.pages > 1 ? `<nav class="pager" aria-label="Customer pages">${btn(pg.page - 1, "‹ Previous", pg.page <= 1)}
      <span class="muted small">Page ${int(pg.page)} of ${int(pg.pages)}</span>${btn(pg.page + 1, "Next ›", pg.page >= pg.pages)}</nav>` : ""}
    <p class="muted small">Only customers that publish an ASPA are listed; most networks publish none, so this is not the
      full customer list. RPKI data as of ${esc(formatIST(new Date(data.asOf)))}.</p>`;
}

/**
 * Render the section into el and keep its pager working; after(el) runs after every render (to fill AS names, tags).
 */
export async function showCustomers(el, asn, chip, after = () => {}, h = "h3") {
  if (!el) return;
  const data = await loadCustomers(asn);
  const draw = (page) => { el.innerHTML = customersHtml(asn, data, chip, page, h); after(el); };
  draw(1);
  el.onclick = (e) => {
    const b = e.target.closest(".cust-page[data-page]");
    if (!b || b.disabled) return;
    draw(Number(b.dataset.page));
    el.scrollIntoView({ block: "nearest" });
  };
}
