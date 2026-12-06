/**
 * The provider fan on /aspa/: an AS at the bottom, the providers its ASPA lists above it, one line to each.
 * Line width = that provider's share of the routes the AS sends upstream (our feeds). Green: listed and seen;
 * amber dashed: listed, not seen; red: seen as a CAIDA provider but not in the ASPA. The table below keeps the details.
 *
 * Wide screens, by number of providers:
 * - up to FAN_C.over: named boxes, one row up to FAN.rowMax, else two rows (the nearer one shifted half a box so the
 *   top row's lines pass through its gaps); past FAN.max boxes the smallest seen ones fold into "+N more".
 * - more than FAN_C.over: not-seen providers become name-less chips in columns beside the AS box.
 * - more than FAN_S.over: seen providers under FAN_S.minShare keep their own line but get a narrow upright box with
 *   no name (ASN and share), in the gaps under one row of named boxes; not-seen ones join them upright when the gaps
 *   have room for all, else they stay chips.
 * Phones get one column with every provider named. Every AS box (the AS's own too) carries data-whois: a click opens
 * its WHOIS record (whois.js).
 */

export const FAN = { boxW: 106, boxH: 58, gap: 10, top: 8, rowGap: 92, custW: 170, custH: 46, rowMax: 8, max: 13,
  nameMax: 15 };
/** Two rows: top boxes FAN2.topW wide every FAN2.pitch px, near boxes FAN2.nearW wide between them. */
export const FAN2 = { topW: 116, nearW: 100, pitch: 128, rowGap: 36 };
/** Chips (not seen, no name) beside the AS box: past `over` providers, in columns of up to rowsMax, at most `max`. */
export const FAN_C = { over: 12, w: 66, h: 22, gx: 6, gy: 5, gap: 14, rowsMax: 4, max: 32 };
/** Upright boxes: past `over` providers, for seen ones under minShare; w x h, up to perGap side by side per gap. */
export const FAN_S = { over: 16, minShare: 0.05, w: 30, h: 74, gx: 6, perGap: 3, rowGap: 30 };

const KIND_RANK = { seen: 0, missing: 1, "not-seen": 2, nodata: 3 };
const quiet = (x) => x.kind === "not-seen" || x.kind === "nodata";

/** Order nodes (seen by share, then missing by share, then not seen). Past FAN.max boxes the smallest seen providers
 *  fold into a last "+N more" box; missing and not-seen ones are always drawn. Returns {shown, more}. */
export function fanNodes(nodes, max = FAN.max) {
  const sorted = [...nodes].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || (b.share ?? 0) - (a.share ?? 0)
    || a.asn - b.asn);
  if (sorted.length <= max) return { shown: sorted, more: 0 };
  const problems = sorted.filter((x) => x.kind !== "seen");
  const keepSeen = Math.max(0, max - 1 - problems.length);
  const seen = sorted.filter((x) => x.kind === "seen");
  const shown = [...seen.slice(0, keepSeen), ...problems].slice(0, max - 1);
  return { shown, more: sorted.length - shown.length };
}

/**
 * Which providers the wide drawing shows how: {named, chips, slim}. named go through fanNodes (boxes with names),
 * chips sit beside the AS box, slim are the upright boxes (seen under FAN_S.minShare first, then any not seen).
 */
export function fanPlan(nodes) {
  let chips = nodes.length > FAN_C.over ? nodes.filter(quiet).sort((a, b) => a.asn - b.asn).slice(0, FAN_C.max) : [];
  let named = nodes.filter((x) => !chips.includes(x)), slim = [];
  if (nodes.length > FAN_S.over) {
    const small = named.filter((x) => x.kind === "seen" && (x.share ?? 0) < FAN_S.minShare);
    const big = named.length - small.length;
    if (big >= 2 && big <= FAN.rowMax && small.length) {
      slim = small.sort((a, b) => (b.share ?? 0) - (a.share ?? 0) || a.asn - b.asn);
      if (slim.length + chips.length <= (big - 1) * FAN_S.perGap) { slim = [...slim, ...chips]; chips = []; }
      named = named.filter((x) => !slim.includes(x));
    }
  }
  return { named, chips, slim };
}

/** Line width in px for a share of upstream routes (0..1): 1.5 px at least, 12 px for 50% or more. */
export const lineWidth = (share) => Math.min(12, Math.max(1.5, (share ?? 0) * 24));

/** Box x positions and the drawing's size for n boxes in a row (wide screens). */
export function fanLayout(n) {
  const { boxW, gap, top, boxH, rowGap, custH, custW } = FAN;
  const width = Math.max(custW, n * boxW + (n - 1) * gap) + 4;
  const x0 = (width - (n * boxW + (n - 1) * gap)) / 2;
  const xs = Array.from({ length: n }, (_, i) => x0 + i * (boxW + gap));
  const custY = top + boxH + rowGap;
  return { width, height: custY + custH + 4, xs, custX: (width - custW) / 2, custY };
}

/** Two rows for n boxes: the first `top` boxes (largest shares) in the top row, the rest in the near row.
 *  Returns box rects [{x, y, w}], the drawing's size and the AS box's y. */
export function fanLayout2(n) {
  const { topW, nearW, pitch, rowGap } = FAN2;
  const top = Math.ceil((n + 1) / 2), near = n - top;
  const width = top * pitch - (pitch - topW) + 4, x0 = 2;
  const nearY = FAN.top + FAN.boxH + rowGap, custY = nearY + FAN.boxH + 70;
  const boxes = [
    ...Array.from({ length: top }, (_, i) => ({ x: x0 + i * pitch, y: FAN.top, w: topW })),
    ...Array.from({ length: near }, (_, i) => ({ x: x0 + topW / 2 + pitch / 2 + i * pitch - nearW / 2, y: nearY, w: nearW })),
  ];
  return { width, height: custY + FAN.custH + 4, boxes, nearY, custY };
}

/** One row of T named boxes with `count` upright boxes in the gaps under them, spread evenly (extra slots at the
 *  ends when the gaps are full). Returns named box rects, upright box rects in order, the size and the rows' y. */
export function fanLayoutSlim(T, count) {
  const { topW, pitch } = FAN2, { w, h, gx, perGap, rowGap } = FAN_S;
  const gaps = Math.max(0, T - 1), extra = Math.max(0, Math.ceil(count / perGap) - gaps);
  const eL = Math.ceil(extra / 2), eR = extra - eL, nSlots = Math.max(1, gaps + extra);
  const c0 = 2 + eL * pitch + topW / 2, width = (T - 1 + eL + eR) * pitch + topW + 4;
  const slots = [...Array.from({ length: eL }, (_, j) => c0 - pitch / 2 - (eL - 1 - j) * pitch),
    ...Array.from({ length: gaps }, (_, i) => c0 + pitch / 2 + i * pitch),
    ...Array.from({ length: eR }, (_, j) => c0 + (T - 1) * pitch + pitch / 2 + j * pitch)];
  const sy = FAN.top + FAN.boxH + rowGap, custY = sy + h + 70;
  const slim = [];
  slots.forEach((cx, i) => {
    const m = Math.floor(count / nSlots) + (i < count % nSlots ? 1 : 0), span = m * w + (m - 1) * gx;
    for (let j = 0; j < m; j++) slim.push({ x: cx - span / 2 + j * (w + gx), y: sy, w });
  });
  const boxes = Array.from({ length: T }, (_, i) => ({ x: c0 - topW / 2 + i * pitch, y: FAN.top, w: topW }));
  return { width, height: custY + FAN.custH + 4, boxes, slim, sy, custY };
}

/** Phones: the AS on the left, the providers in a column on the right (FAN_V.width fits a 305 px card). */
export const FAN_V = { width: 300, custW: 100, gap: 8 };

/** Positions for one orientation: provider boxes [{x, y}], the AS box, and each line's start, end and bend. */
function geometry(n, vertical) {
  const { boxW, boxH, custH } = FAN;
  if (!vertical && n > FAN.rowMax) {
    const { width, height, boxes, nearY, custY } = fanLayout2(n);
    const cx = width / 2, custX = (width - FAN.custW) / 2;
    const order = boxes.map((b, i) => [b.x + b.w / 2, i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
    const spread = FAN.custW - 30;
    const start = (i) => cx - spread / 2 + (spread * order.indexOf(i)) / (n - 1); // left to right, never crossing
    const bend = (custY + nearY + boxH) / 2;
    return { width, height, cust: { x: custX, y: custY, w: FAN.custW }, boxes,
      line: (i) => {
        const b = boxes[i], px = b.x + b.w / 2, sx = start(i).toFixed(1);
        return b.y === FAN.top
          ? `M${sx} ${custY} C${sx} ${bend} ${px} ${bend} ${px} ${nearY + boxH + 10} L${px} ${FAN.top + boxH}`
          : `M${sx} ${custY} C${sx} ${bend} ${px} ${bend} ${px} ${nearY + boxH}`;
      } };
  }
  if (!vertical) {
    const { width, height, xs, custX, custY } = fanLayout(n);
    const cx = width / 2, spread = Math.min(FAN.custW - 40, n * 14); // lines leave the AS box side by side
    const mid = (FAN.top + boxH + custY) / 2;
    return { width, height, cust: { x: custX, y: custY, w: FAN.custW }, boxes: xs.map((x) => ({ x, y: FAN.top, w: boxW })),
      line: (i) => {
        const sx = n > 1 ? cx - spread / 2 + (spread * i) / (n - 1) : cx, px = xs[i] + boxW / 2;
        return `M${sx.toFixed(1)} ${custY} C${sx.toFixed(1)} ${mid} ${px} ${mid} ${px} ${FAN.top + boxH}`;
      } };
  }
  const { width, custW, gap } = FAN_V;
  const height = Math.max(n * (boxH + gap) - gap, custH) + 4;
  const bx = width - boxW - 2, custY = (height - custH) / 2, mid = (custW + 2 + bx) / 2;
  const spread = Math.min(custH - 12, n * 4);
  return { width, height, cust: { x: 2, y: custY, w: custW }, boxes: Array.from({ length: n }, (_, i) => ({ x: bx, y: 2 + i * (boxH + gap), w: boxW })),
    line: (i) => {
      const sy = n > 1 ? height / 2 - spread / 2 + (spread * i) / (n - 1) : height / 2, ey = 2 + i * (boxH + gap) + boxH / 2;
      return `M${custW + 2} ${sy.toFixed(1)} C${mid} ${sy.toFixed(1)} ${mid} ${ey} ${bx} ${ey}`;
    } };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pct = (x) => (x == null ? "" : x < 0.001 ? "<0.1%" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const SUB = { seen: (n) => pct(n.share), missing: (n) => `missing · ${pct(n.share)}`, "not-seen": () => "not seen",
  nodata: () => "no data" };

/** Attributes that make an AS box open its WHOIS record (click, or Enter / Space when focused). */
const whois = (asn) => `data-whois="${esc(asn)}" tabindex="0" role="button" aria-label="WHOIS record of AS${esc(asn)}"`;
/** Tooltip: the caller adds the AS name after the number (data-asn); the rest stays. */
const tip = (node) => `<title data-asn="${esc(node.asn)}" data-tail="${esc(SUB[node.kind](node))} · click for WHOIS">AS${
  esc(node.asn)}: ${esc(SUB[node.kind](node))} · click for WHOIS</title>`;

/**
 * SVG markup for the fan, twice: wide screens (.h) and a column for phones (.v); CSS shows one.
 * nodes: [{asn, kind: "seen"|"missing"|"not-seen"|"nodata", share}]. opts.registry: {name, nir} for the tag in the AS
 * box. Name lines (<text class="fan-name" data-asn>) and tooltips (<title data-asn>) are for the caller to fill.
 */
export function renderFan(asn, nodes, opts = {}) {
  const { shown, more } = fanNodes(nodes);
  if (!shown.length) return "";
  const plan = fanPlan(nodes);
  const h = plan.chips.length || plan.slim.length
    ? (() => { const m = fanNodes(plan.named); return fanSvg(asn, m.shown, m.more, false, { ...opts, chips: plan.chips, slim: plan.slim }); })()
    : fanSvg(asn, shown, more, false, opts);
  return `<div class="fan-wrap">${h}${fanSvg(asn, shown, more, true, opts)}</div>`;
}

function namedBox(node, { x, y, w }) {
  const mx = x + w / 2;
  return `<g class="fan-box ${node.kind}" ${whois(node.asn)}>${tip(node)}
      <rect x="${x}" y="${y}" width="${w}" height="${FAN.boxH}" rx="8"/>
      <text class="fan-asn" x="${mx}" y="${y + 17}">AS${esc(node.asn)}</text>
      <text class="fan-name" data-asn="${esc(node.asn)}" data-max="${Math.floor(w / 7)}" x="${mx}" y="${y + 33}"></text>
      <text class="fan-sub" x="${mx}" y="${y + 49}">${esc(SUB[node.kind](node))}</text></g>`;
}

/** Upright box: ASN and share (or "not seen") read bottom to top, no name. */
function slimBox(node, { x, y, w }) {
  const mx = x + w / 2, my = y + FAN_S.h / 2, sub = node.kind === "seen" ? pct(node.share) : SUB[node.kind](node);
  return `<g class="fan-box slim ${node.kind}" ${whois(node.asn)}>${tip(node)}
      <rect x="${x}" y="${y}" width="${w}" height="${FAN_S.h}" rx="6"/>
      <text class="fan-asn" transform="rotate(-90 ${mx - 5} ${my})" x="${mx - 5}" y="${my + 4}">AS${esc(node.asn)}</text>
      <text class="fan-sub" transform="rotate(-90 ${mx + 7} ${my})" x="${mx + 7}" y="${my + 4}">${esc(sub)}</text></g>`;
}

/** The AS's own box: number and registry tag on top, name below. Where the tag does not fit beside the number (the
 *  narrow phone box), it goes on a third line and the box grows upward. */
function custBox(asn, cust, registry) {
  const cx = cust.x + cust.w / 2, aw = (String(asn).length + 2) * 7.6;
  const tw = registry?.name ? registry.name.length * 6.4 + 14 : 0, beside = tw && aw + 6 + tw <= cust.w - 8;
  const third = tw && !beside, y0 = third ? cust.y - 8 : cust.y, h = FAN.custH + (third ? 16 : 0), y = y0 + 19;
  const pill = (x, py) => `<g class="fan-reg${registry.nir ? " nir" : ""}"><rect x="${x.toFixed(1)}" y="${py - 12}" width="${
    tw.toFixed(1)}" height="16" rx="8"/><text x="${(x + tw / 2).toFixed(1)}" y="${py}">${esc(registry.name)}</text></g>`;
  const x0 = cx - (aw + 6 + tw) / 2;
  const top = beside
    ? `<text class="fan-asn" x="${(x0 + aw / 2).toFixed(1)}" y="${y}">AS${esc(asn)}</text>${pill(x0 + aw + 6, y)}`
    : `<text class="fan-asn" x="${cx}" y="${y}">AS${esc(asn)}</text>${third ? pill(cx - tw / 2, y0 + 54) : ""}`;
  return `<g class="fan-box cust" ${whois(asn)}><title>AS${esc(asn)} · click for WHOIS</title>
      <rect x="${cust.x}" y="${y0}" width="${cust.w}" height="${h}" rx="8"/>${top}
      <text class="fan-name" data-asn="${esc(asn)}" data-max="${Math.floor(cust.w / 6)}" x="${cx}" y="${y0 + 36}"></text></g>`;
}

/** Not-seen chips in columns, half on each side of the AS box, joined to it by a dashed line. Grows the drawing. */
function chipGroups(chips, cust, size) {
  const { w, h, gx, gy, gap } = FAN_C;
  const rows = Math.min(FAN_C.rowsMax, Math.max(Math.min(2, chips.length), Math.ceil(chips.length / 8)));
  const left = chips.slice(0, Math.ceil(chips.length / 2)), right = chips.slice(left.length);
  const cols = (list) => Math.ceil(list.length / rows), gw = (c) => (c ? c * w + (c - 1) * gx + 16 : 0);
  const need = FAN.custW + 2 * (gap + Math.max(gw(cols(left)), gw(cols(right)))) + 4;
  const dx = need > size.width ? (need - size.width) / 2 : 0;
  size.width += 2 * dx;
  const cx = cust.x + dx, cy = cust.y, gh = rows * h + (rows - 1) * gy + 16, mid = cy + FAN.custH / 2;
  size.height = Math.max(size.height, cy + gh + 18);
  const group = (list, fx) => list.length ? `<rect class="chip-frame" x="${fx}" y="${cy}" width="${gw(cols(list))}" height="${gh}" rx="10"/>${
    list.map((c, i) => {
      const x = fx + 8 + Math.floor(i / rows) * (w + gx), y = cy + 8 + (i % rows) * (h + gy);
      return `<g class="fan-box chip ${c.kind}" ${whois(c.asn)}>${tip(c)}<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6"/>
        <text class="fan-asn" x="${x + w / 2}" y="${y + h / 2 + 4.5}">AS${esc(c.asn)}</text></g>`;
    }).join("")}` : "";
  const fl = cx - gap - gw(cols(left)), fr = cx + cust.w + gap;
  const path = `${left.length ? `M${fl + gw(cols(left))} ${mid} L${cx} ${mid}` : ""}${right.length ? ` M${cx + cust.w} ${mid} L${fr} ${mid}` : ""}`;
  return { dx, svg: `<path class="fan-line not-seen" d="${path.trim()}" stroke-width="1.5"/>${group(left, fl)}${group(right, fr)}` };
}

function fanSvg(asn, shown, more, vertical, opts = {}) {
  const chips = opts.chips || [], slim = opts.slim || [];
  const n = shown.length + (more ? 1 : 0);
  let { width, height, cust, boxes: pos, line } = geometry(n, vertical);
  let slimSvg = "";
  if (slim.length) {
    const g = fanLayoutSlim(n, slim.length);
    ({ width, height } = g);
    pos = g.boxes;
    cust = { x: (width - FAN.custW) / 2, y: g.custY, w: FAN.custW };
    const custY = g.custY, low = g.sy + FAN_S.h, bend = (custY + low) / 2, cxm = width / 2, spread = FAN.custW - 24;
    // every line leaves the AS box in the left-to-right order of where it goes, so none cross at the box
    const ends = [...pos.map((b, i) => ({ px: b.x + b.w / 2, named: i })), ...g.slim.map((b, i) => ({ px: b.x + b.w / 2, slim: i }))]
      .sort((a, b) => a.px - b.px);
    const start = (e) => (ends.length > 1 ? cxm - spread / 2 + (spread * ends.indexOf(e)) / (ends.length - 1) : cxm).toFixed(1);
    const byNamed = new Map(ends.filter((e) => e.named !== undefined).map((e) => [e.named, e]));
    line = (i) => { const e = byNamed.get(i), sx = start(e);
      return `M${sx} ${custY} C${sx} ${bend} ${e.px} ${bend} ${e.px} ${low + 10} L${e.px} ${FAN.top + FAN.boxH}`; };
    slimSvg = ends.filter((e) => e.slim !== undefined).map((e) => {
      const node = slim[e.slim], sx = start(e), w = node.kind === "seen" ? lineWidth(node.share) : 1.5;
      return `<path class="fan-line ${node.kind}" d="M${sx} ${custY} C${sx} ${bend} ${e.px} ${bend} ${e.px} ${low}" stroke-width="${
        w.toFixed(1)}"/>${slimBox(node, g.slim[e.slim])}`;
    }).join("");
  }
  let dx = 0, chipSvg = "";
  if (chips.length) {
    const size = { width, height };
    ({ dx, svg: chipSvg } = chipGroups(chips, cust, size));
    ({ width, height } = size);
  }
  const lines = shown.map((node, i) => {
    const w = node.kind === "seen" || node.kind === "missing" ? lineWidth(node.share) : 1.5;
    return `<path class="fan-line ${node.kind}" d="${line(i)}" stroke-width="${w.toFixed(1)}"/>`;
  });
  const boxes = shown.map((node, i) => namedBox(node, pos[i]));
  if (more) {
    const { x, y, w } = pos[n - 1];
    boxes.push(`<g class="fan-box more"><rect x="${x}" y="${y}" width="${w}" height="${FAN.boxH}" rx="8"/>
      <text class="fan-asn" x="${x + w / 2}" y="${y + 26}">+${more} more</text>
      <text class="fan-sub" x="${x + w / 2}" y="${y + 43}">in the table</text></g>`);
  }
  return `<svg class="aspa-fan ${vertical ? "v" : "h"}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"
    role="group" aria-label="AS${esc(asn)} and the providers in its ASPA">${chipSvg}<g transform="translate(${dx} 0)">${slimSvg}${
    lines.join("")}${boxes.join("")}${custBox(asn, cust, opts.registry)}</g></svg>`;
}
