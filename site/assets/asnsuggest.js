// AS suggestions under a box that takes a list of AS numbers ("9885, 148000"): after 2 digits of the AS being typed
// (or 2 letters of its name), a list of matching ASes with their names; pick one with a click, or the arrow keys and
// Enter. The list is data/alerts/asns.json: every AS with an ASPA, which are the ASes alerts can be about. The ASPA
// Look Up box uses the same with one AS, its own list (data/rpki/lookup_asns.json) and 4 letters for a name.
// Pure helpers are exported for tests (tests/js/asnsuggest.test.mjs).
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const MAX_SHOWN = 10;

/** The AS being typed: the text after the last comma, space or semicolon before the cursor. {start, end, text} */
export function tokenAt(value, cursor = value.length) {
  const before = value.slice(0, cursor);
  const start = Math.max(before.lastIndexOf(","), before.lastIndexOf(";"), before.lastIndexOf(" ")) + 1;
  const m = value.slice(cursor).match(/^[^,;\s]*/);
  return { start, end: cursor + (m ? m[0].length : 0), text: value.slice(start, cursor + (m ? m[0].length : 0)) };
}

/**
 * Matches for what is typed: "98", "AS98" or "as 98" match AS numbers starting with those digits (shorter numbers
 * first); 2 or more letters match names containing them. Fewer than 2 characters: nothing. list: [[asn, name], ...];
 * skip: AS numbers already in the box, left out.
 */
export function suggest(list, typed, max = MAX_SHOWN, skip = new Set(), minLetters = 2) {
  const t = String(typed || "").trim().replace(/^as\s*/i, "");
  list = list.filter(([a]) => !skip.has(a));
  if (/^\d{2,}$/.test(t)) {
    return list.filter(([a]) => String(a).startsWith(t))
      .sort((x, y) => String(x[0]).length - String(y[0]).length || x[0] - y[0]).slice(0, max);
  }
  if (t.length >= minLetters && !/^\d+$/.test(t)) {
    const q = t.toLowerCase();
    return list.filter(([, n]) => n && n.toLowerCase().includes(q)).slice(0, max);
  }
  return [];
}

/** value with the token at [start, end) replaced by "AS<asn>, " (or "AS<asn>" with no comma when it is not last). */
export function insertAsn(value, tok, asn) {
  const rest = value.slice(tok.end).replace(/^[\s,;]+/, "");
  const head = value.slice(0, tok.start);
  const text = `${head}AS${asn}`;
  return rest ? { value: `${text}, ${rest}`, cursor: text.length } : { value: `${text}, `, cursor: text.length + 2 };
}

const lists = new Map();
/** The [[asn, name]] list at url, loaded once ([] when it does not load). */
export const loadAsnList = (url) => loadList(url);
const loadList = (url) => {
  if (!lists.has(url)) {
    lists.set(url, fetch(url).then((r) => (r.ok ? r.json() : null))
      .then((d) => (Array.isArray(d?.asns) ? d.asns : [])).catch(() => { lists.delete(url); return []; }));
  }
  return lists.get(url);
};

/**
 * Suggestions under input (an <input> inside a positioned label). Options: list (URL of the [[asn, name]] list),
 * minLetters (name letters before suggesting), and onPick(asn): a box for one AS; picking replaces the whole box
 * with the number and calls onPick, instead of adding to a list.
 */
export function attachAsnSuggest(input, { list: listUrl = "/data/alerts/asns.json", minLetters = 2, onPick = null } = {}) {
  const box = document.createElement("ul");
  box.className = "asn-suggest";
  box.id = `${input.id}-suggest`;
  box.setAttribute("role", "listbox");
  box.hidden = true;
  input.after(box);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", box.id);
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("autocomplete", "off");
  let items = [], active = -1, tok = null;

  const close = () => { box.hidden = true; items = []; active = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const mark = () => {
    [...box.children].forEach((li, i) => li.setAttribute("aria-selected", i === active));
    if (active >= 0) { input.setAttribute("aria-activedescendant", `${box.id}-${active}`); box.children[active]?.scrollIntoView({ block: "nearest" }); }
  };
  const pick = (i) => {
    if (onPick) {
      const asn = items[i][0];
      input.value = String(asn);
      close();
      onPick(asn);
      return;
    }
    const r = insertAsn(input.value, tok, items[i][0]);
    input.value = r.value;
    input.setSelectionRange(r.cursor, r.cursor);
    close();
    input.focus();
  };
  async function update() {
    const at = () => (onPick ? { start: 0, end: input.value.length, text: input.value }
      : tokenAt(input.value, input.selectionStart ?? input.value.length));
    tok = at();
    const list = await loadList(listUrl);
    const now = at();
    if (now.text !== tok.text) return; // typed on meanwhile; the next input event redraws
    // ASes already in the box (other than the one being typed) are not suggested again.
    const others = input.value.slice(0, tok.start) + " " + input.value.slice(tok.end);
    const skip = new Set((others.match(/\d+/g) || []).map(Number));
    items = suggest(list, tok.text, MAX_SHOWN, onPick ? new Set() : skip, minLetters);
    if (!items.length) return close();
    active = -1;
    box.innerHTML = items.map(([a, n], i) => `<li role="option" id="${box.id}-${i}" data-i="${i}" aria-selected="false">` +
      `<span class="asnum">AS${esc(a)}</span><span class="asname">${esc(n || "(no name)")}</span></li>`).join("");
    box.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  input.addEventListener("input", update);
  input.addEventListener("focus", () => { loadList(listUrl); });
  input.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % items.length; mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = (active - 1 + items.length) % items.length; mark(); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(active); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  input.addEventListener("blur", () => setTimeout(close, 150)); // after a click on an item
  box.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li) return;
    e.preventDefault(); // keep the focus in the box
    pick(Number(li.dataset.i));
  });
}
