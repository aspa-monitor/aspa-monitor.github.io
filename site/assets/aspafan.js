/**
 * The provider fan on /aspa/: an AS at the bottom, the providers its ASPA lists above it, one line to each. Up to
 * FAN.rowMax boxes sit in one row; more go in two rows, the nearer one shifted half a box so the top row's lines pass
 * through its gaps.
 * Line width = that provider's share of the routes the AS sends upstream (our feeds). Green: listed and seen;
 * grey dashed: listed, not seen; red: seen as a CAIDA provider but not in the ASPA. The table below keeps the details.
 */

export const FAN = { boxW: 106, boxH: 58, gap: 10, top: 8, rowGap: 92, custW: 170, custH: 40, rowMax: 8, max: 13,
  nameMax: 15 };
/** Two rows: top boxes FAN2.topW wide every FAN2.pitch px, near boxes FAN2.nearW wide between them. */
export const FAN2 = { topW: 116, nearW: 100, pitch: 128, rowGap: 36 };

const KIND_RANK = { seen: 0, missing: 1, "not-seen": 2, nodata: 3 };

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
  const height = n * (boxH + gap) - gap + 4;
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
  const { boxH, custH } = FAN;
  const lines = shown.map((node, i) => {
    const w = node.kind === "seen" || node.kind === "missing" ? lineWidth(node.share) : 1.5;
    return `<path class="fan-line ${node.kind}" d="${line(i)}" stroke-width="${w.toFixed(1)}"/>`;
  });
  const boxes = shown.map((node, i) => {
    const { x, y, w } = pos[i], mx = x + w / 2;
    return `<g class="fan-box ${node.kind}"><title>AS${esc(node.asn)}: ${esc(SUB[node.kind](node))}</title>
      <rect x="${x}" y="${y}" width="${w}" height="${boxH}" rx="8"/>
      <text class="fan-asn" x="${mx}" y="${y + 17}">AS${esc(node.asn)}</text>
      <text class="fan-name" data-asn="${esc(node.asn)}" data-max="${Math.floor(w / 7)}" x="${mx}" y="${y + 33}"></text>
      <text class="fan-sub" x="${mx}" y="${y + 49}">${esc(SUB[node.kind](node))}</text></g>`;
  });
  if (more) {
    const { x, y, w } = pos[n - 1];
    boxes.push(`<g class="fan-box more"><rect x="${x}" y="${y}" width="${w}" height="${boxH}" rx="8"/>
      <text class="fan-asn" x="${x + w / 2}" y="${y + 26}">+${more} more</text>
      <text class="fan-sub" x="${x + w / 2}" y="${y + 43}">in the table</text></g>`);
  }
  return `<svg class="aspa-fan ${vertical ? "v" : "h"}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"
    role="img" aria-label="AS${esc(asn)} and the providers in its ASPA">${lines.join("")}${boxes.join("")}
    <g class="fan-box cust"><rect x="${cust.x}" y="${cust.y}" width="${cust.w}" height="${custH}" rx="8"/>
      <text class="fan-asn" x="${cust.x + cust.w / 2}" y="${cust.y + custH / 2 + 5}">AS${esc(asn)}</text></g></svg>`;
}
