/**
 * The provider fan on /aspa/: an AS at the bottom, the providers its ASPA lists in a row above, one line to each.
 * Line width = that provider's share of the routes the AS sends upstream (our feeds). Green: listed and seen;
 * grey dashed: listed, not seen; red: seen as a CAIDA provider but not in the ASPA. The table below keeps the details.
 */

export const FAN = { boxW: 106, boxH: 58, gap: 10, top: 8, rowGap: 92, custW: 170, custH: 40, max: 8, nameMax: 15 };

const KIND_RANK = { seen: 0, missing: 1, "not-seen": 2, nodata: 3 };

/** Order nodes (seen by share, then missing by share, then not seen) and cut to FAN.max boxes, the last one
 *  becoming "+N more" when there are more. Returns {shown, more}. */
export function fanNodes(nodes, max = FAN.max) {
  const sorted = [...nodes].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || (b.share ?? 0) - (a.share ?? 0)
    || a.asn - b.asn);
  if (sorted.length <= max) return { shown: sorted, more: 0 };
  return { shown: sorted.slice(0, max - 1), more: sorted.length - (max - 1) };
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

/** Phones: the AS on the left, the providers in a column on the right (FAN_V.width fits a 305 px card). */
export const FAN_V = { width: 300, custW: 100, gap: 8 };

/** Positions for one orientation: provider boxes [{x, y}], the AS box, and each line's start, end and bend. */
function geometry(n, vertical) {
  const { boxW, boxH, custH } = FAN;
  if (!vertical) {
    const { width, height, xs, custX, custY } = fanLayout(n);
    const cx = width / 2, spread = Math.min(FAN.custW - 40, n * 14); // lines leave the AS box side by side
    const mid = (FAN.top + boxH + custY) / 2;
    return { width, height, cust: { x: custX, y: custY, w: FAN.custW }, boxes: xs.map((x) => ({ x, y: FAN.top })),
      line: (i) => {
        const sx = n > 1 ? cx - spread / 2 + (spread * i) / (n - 1) : cx, px = xs[i] + boxW / 2;
        return `M${sx.toFixed(1)} ${custY} C${sx.toFixed(1)} ${mid} ${px} ${mid} ${px} ${FAN.top + boxH}`;
      } };
  }
  const { width, custW, gap } = FAN_V;
  const height = n * (boxH + gap) - gap + 4;
  const bx = width - boxW - 2, custY = (height - custH) / 2, mid = (custW + 2 + bx) / 2;
  const spread = Math.min(custH - 12, n * 4);
  return { width, height, cust: { x: 2, y: custY, w: custW }, boxes: Array.from({ length: n }, (_, i) => ({ x: bx, y: 2 + i * (boxH + gap) })),
    line: (i) => {
      const sy = n > 1 ? height / 2 - spread / 2 + (spread * i) / (n - 1) : height / 2, ey = 2 + i * (boxH + gap) + boxH / 2;
      return `M${custW + 2} ${sy.toFixed(1)} C${mid} ${sy.toFixed(1)} ${mid} ${ey} ${bx} ${ey}`;
    } };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pct = (x) => (x == null ? "" : x < 0.001 ? "<0.1%" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const SUB = { seen: (n) => pct(n.share), missing: (n) => `missing · ${pct(n.share)}`, "not-seen": () => "not seen",
  nodata: () => "no data" };

/**
 * SVG markup for the fan, twice: a row for wide screens (.h) and a column for phones (.v); CSS shows one.
 * nodes: [{asn, kind: "seen"|"missing"|"not-seen"|"nodata", share}]. Box name lines are <text class="fan-name" data-asn>
 * left empty for the caller to fill with AS names.
 */
export function renderFan(asn, nodes) {
  const { shown, more } = fanNodes(nodes);
  const n = shown.length + (more ? 1 : 0);
  if (!n) return "";
  return `<div class="fan-wrap">${fanSvg(asn, shown, more, false)}${fanSvg(asn, shown, more, true)}</div>`;
}

function fanSvg(asn, shown, more, vertical) {
  const n = shown.length + (more ? 1 : 0);
  const { width, height, cust, boxes: pos, line } = geometry(n, vertical);
  const { boxW, boxH, custH } = FAN;
  const lines = shown.map((node, i) => {
    const w = node.kind === "seen" || node.kind === "missing" ? lineWidth(node.share) : 1.5;
    return `<path class="fan-line ${node.kind}" d="${line(i)}" stroke-width="${w.toFixed(1)}"/>`;
  });
  const boxes = shown.map((node, i) => {
    const { x, y } = pos[i], mx = x + boxW / 2;
    return `<g class="fan-box ${node.kind}"><title>AS${esc(node.asn)}: ${esc(SUB[node.kind](node))}</title>
      <rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="8"/>
      <text class="fan-asn" x="${mx}" y="${y + 17}">AS${esc(node.asn)}</text>
      <text class="fan-name" data-asn="${esc(node.asn)}" x="${mx}" y="${y + 33}"></text>
      <text class="fan-sub" x="${mx}" y="${y + 49}">${esc(SUB[node.kind](node))}</text></g>`;
  });
  if (more) {
    const { x, y } = pos[n - 1];
    boxes.push(`<g class="fan-box more"><rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="8"/>
      <text class="fan-asn" x="${x + boxW / 2}" y="${y + 26}">+${more} more</text>
      <text class="fan-sub" x="${x + boxW / 2}" y="${y + 43}">in the table</text></g>`);
  }
  return `<svg class="aspa-fan ${vertical ? "v" : "h"}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"
    role="img" aria-label="AS${esc(asn)} and the providers in its ASPA">${lines.join("")}${boxes.join("")}
    <g class="fan-box cust"><rect x="${cust.x}" y="${cust.y}" width="${cust.w}" height="${custH}" rx="8"/>
      <text class="fan-asn" x="${cust.x + cust.w / 2}" y="${cust.y + custH / 2 + 5}">AS${esc(asn)}</text></g></svg>`;
}
