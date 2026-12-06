/**
 * Save the provider diagram as a PNG: the wide-screen SVG with its theme colours written in, a title above
 * (AS, name, registry), and below it the key, the RPKI line, the provider counts and "ASPA Monitor · <date>".
 * Drawn at 2x for sharp text. Everything is local: no request leaves the page.
 */
const PROPS = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "opacity", "font-family",
  "font-size", "font-weight", "letter-spacing", "text-anchor"];

/** A copy of svg with each element's computed style written in (CSS variables resolved), hover/underline left out. */
function inlineSvg(svg) {
  const copy = svg.cloneNode(true);
  const src = svg.querySelectorAll("*"), dst = copy.querySelectorAll("*");
  src.forEach((el, i) => {
    const cs = getComputedStyle(el), d = dst[i];
    if (d.tagName === "title") { d.remove(); return; }
    d.setAttribute("style", PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(";"));
    d.removeAttribute("class");
  });
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return copy;
}

const loadImg = (url) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });

/**
 * root: the element holding the diagram (its wide-screen SVG is drawn, also on phones). info: { asn, name, registry,
 * rpki, counts: [[text, colour]...], key: [[kind ("seen"|"box"|"not-seen"|"missing"), text]...], date }.
 * Returns a PNG Blob.
 */
export async function fanPng(root, info) {
  const svg = root.querySelector("svg.aspa-fan.h"), card = root;
  const cs = getComputedStyle(card), v = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const bg = cs.backgroundColor, fg = v("--fg"), muted = v("--muted"), font = getComputedStyle(document.body).fontFamily;
  const w = Number(svg.getAttribute("width")), h = Number(svg.getAttribute("height"));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(inlineSvg(svg))], { type: "image/svg+xml" }));
  const img = await loadImg(url);
  URL.revokeObjectURL(url);

  const pad = 24, head = 54, foot = 96, W = Math.max(w + 2 * pad, 640), H = head + h + foot, S = 2;
  const c = document.createElement("canvas");
  c.width = W * S; c.height = H * S;
  const g = c.getContext("2d");
  g.scale(S, S);
  g.fillStyle = bg; g.fillRect(0, 0, W, H);

  // title
  g.textBaseline = "alphabetic";
  g.fillStyle = v("--accent"); g.font = `700 18px ${v("--mono") || "monospace"}`;
  g.fillText(`AS${info.asn}`, pad, 30);
  let x = pad + g.measureText(`AS${info.asn}`).width + 10;
  g.fillStyle = fg; g.font = `600 16px ${font}`;
  g.fillText(info.name || "", x, 30);
  g.fillStyle = muted; g.font = `13px ${font}`;
  g.fillText(`Providers in its ASPA${info.registry ? ` · ASN allocated by ${info.registry}` : ""}`, pad, 48);

  g.drawImage(img, (W - w) / 2, head, w, h);

  // key
  let y = head + h + 22;
  g.font = `12px ${font}`;
  const items = info.key.map(([kind, text]) => [kind, text, 30 + g.measureText(text).width]);
  const total = items.reduce((t, [, , iw]) => t + iw, 0) + 18 * (items.length - 1);
  x = (W - total) / 2;
  for (const [kind, text, iw] of items) {
    g.save();
    if (kind === "box") { g.strokeStyle = v("--v-valid"); g.lineWidth = 1.5; g.strokeRect(x + 8, y - 12, 8, 15); }
    else {
      g.strokeStyle = kind === "seen" ? v("--v-valid") : kind === "missing" ? v("--v-invalid") : v("--warn");
      g.lineWidth = kind === "seen" ? 4 : 2;
      if (kind !== "seen") g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 22, y - 4); g.stroke();
    }
    g.restore();
    g.fillStyle = muted; g.fillText(text, x + 30, y);
    x += iw + 18;
  }

  // RPKI line, counts, source
  y += 22;
  g.textAlign = "center"; g.fillStyle = muted;
  g.fillText(info.rpki, W / 2, y);
  y += 24; g.textAlign = "left"; g.font = `600 13px ${font}`;
  x = pad;
  info.counts.forEach(([text, color], i) => {
    if (i) { g.fillStyle = muted; g.fillText(" · ", x, y); x += g.measureText(" · ").width; }
    g.fillStyle = color || fg; g.fillText(text, x, y); x += g.measureText(text).width;
  });
  g.textAlign = "right"; g.fillStyle = muted; g.font = `11px ${font}`;
  g.fillText(`ASPA Monitor · ${info.date}`, W - pad, y);

  return new Promise((ok) => c.toBlob(ok, "image/png"));
}

/** Save blob as filename (a download from memory; nothing is fetched). */
export function download(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
