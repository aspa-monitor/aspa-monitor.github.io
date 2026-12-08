import { test } from "node:test";
import assert from "node:assert/strict";
import { FAN, FAN2, FAN_C, FAN_CAP, FAN_S, FAN_V, capNodes, fanLayout, fanLayout2, fanLayoutSlim, fanNodes, fanPlan, lineWidth, phoneColumn,
  renderFan, splitName }
  from "../../site/assets/aspafan.js";

test("seen first by share, then missing, then not seen", () => {
  const { shown, more } = fanNodes([
    { asn: 5, kind: "not-seen" }, { asn: 4, kind: "missing", share: 0.3 }, { asn: 3, kind: "seen", share: 0.1 },
    { asn: 2, kind: "seen", share: 0.2 }]);
  assert.deepEqual(shown.map((n) => n.asn), [2, 3, 4, 5]);
  assert.equal(more, 0);
});

test("more than FAN.max providers: the last box says +N more", () => {
  const nodes = Array.from({ length: FAN.max + 3 }, (_, i) => ({ asn: i + 1, kind: "seen", share: 0.01 }));
  const { shown, more } = fanNodes(nodes);
  assert.equal(shown.length + 1, FAN.max);
  assert.equal(more, 4);
  assert.match(renderFan(1, nodes), /\+4 more/);
});

test("line width grows with share and stays readable", () => {
  assert.equal(lineWidth(0), 1.5);
  assert.equal(lineWidth(0.25), 6);
  assert.equal(lineWidth(0.9), 12);
});

test("boxes do not overlap and fit the drawing", () => {
  for (const n of [1, 2, 8, FAN.max]) {
    const { width, xs } = fanLayout(n);
    xs.forEach((x, i) => {
      assert.ok(x >= 0 && x + FAN.boxW <= width);
      if (i) assert.ok(x - xs[i - 1] >= FAN.boxW + FAN.gap - 1e-9);
    });
  }
});

test("one line and one box per provider, plus the AS itself, in both layouts; nothing for no providers", () => {
  const html = renderFan(148000, [{ asn: 45117, kind: "seen", share: 0.23 }, { asn: 9, kind: "not-seen" }]);
  const svgs = html.match(/<svg[\s\S]*?<\/svg>/g);
  assert.deepEqual(svgs.map((s) => s.match(/aspa-fan (\w)/)[1]), ["h", "v"]);
  for (const s of svgs) assert.equal((s.match(/class="fan-line /g) || []).length, 2);
  const svg = svgs[0];
  assert.match(svg, /AS148000/);
  assert.match(svg, /23%/);
  assert.match(svg, /not seen/);
  assert.equal(renderFan(1, []), "");
});

test("the phone column fits its width and stacks boxes without overlap", () => {
  const nodes = Array.from({ length: FAN.max }, (_, i) => ({ asn: i + 1, kind: "seen", share: 0.1 }));
  const v = renderFan(1, nodes).match(/<svg class="aspa-fan v"[\s\S]*?<\/svg>/)[0];
  assert.match(v, new RegExp(`width="${FAN_V.width}"`));
  const ys = [...v.matchAll(new RegExp(`<rect x="([\\d.]+)" y="([\\d.]+)" width="${FAN_V.boxW}"`, "g"))].map((m) => [+m[1], +m[2]]);
  assert.equal(ys.length, FAN.max);
  ys.forEach(([x, y], i) => {
    assert.ok(x >= FAN_V.custW && x + FAN_V.boxW <= FAN_V.width);
    if (i) assert.ok(y - ys[i - 1][1] >= FAN.boxH);
  });
});

test("folding into +N more drops the smallest seen providers, never missing or not-seen ones", () => {
  const nodes = [...Array.from({ length: FAN.max }, (_, i) => ({ asn: i + 1, kind: "seen", share: (i + 1) / 100 })),
    { asn: 900, kind: "missing", share: 0.0001 }, { asn: 901, kind: "not-seen" }];
  const { shown, more } = fanNodes(nodes);
  assert.equal(shown.length + 1, FAN.max);
  assert.equal(more, 3);
  assert.deepEqual(shown.slice(-2).map((n) => n.asn), [900, 901]);
  assert.equal(shown[0].asn, FAN.max); // the biggest share stays
});

test("up to rowMax boxes: one row; more: two rows, top-row lines clear of the near row", () => {
  const one = renderFan(1, Array.from({ length: FAN.rowMax }, (_, i) => ({ asn: i + 1, kind: "seen", share: 0.1 })));
  assert.equal(new Set([...one.match(/<svg class="aspa-fan h"[\s\S]*?<\/svg>/)[0].matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="106"/g)].map((m) => m[1])).size, 1);
  for (let n = FAN.rowMax + 1; n <= FAN.max; n++) {
    const { width, boxes } = fanLayout2(n);
    const top = boxes.filter((b) => b.y === FAN.top), near = boxes.filter((b) => b.y !== FAN.top);
    assert.equal(top.length + near.length, n);
    assert.ok(near.length < top.length && width <= 940);
    for (const b of boxes) assert.ok(b.x >= 0 && b.x + b.w <= width);
    for (const t of top) { // each top line drops straight down at the box centre: at least 14 px from any near box
      const cx = t.x + t.w / 2;
      for (const b of near) assert.ok(cx <= b.x - 14 || cx >= b.x + b.w + 14, `n=${n} line at ${cx}`);
    }
  }
});

// AS9829's ASPA as of 2026-12-06: 13 seen (7 at 5% or more), 6 not seen.
const AS9829 = [...[[9498, 0.35], [4755, 0.15], [174, 0.12], [55836, 0.098], [45489, 0.064], [6453, 0.062], [2914, 0.06],
  [3491, 0.03], [1299, 0.023], [1273, 0.018], [6762, 0.015], [3257, 0.007], [5580, 0.002]]
  .map(([asn, share]) => ({ asn, kind: "seen", share })),
...[24029, 24457, 24470, 24508, 40009, 59200].map((asn) => ({ asn, kind: "not-seen" }))];
const wide = (html) => html.match(/<svg class="aspa-fan h"[\s\S]*?<\/svg>/)[0];

test("up to FAN_C.over providers: every one in a named box, no chips or upright boxes", () => {
  const nodes = AS9829.slice(7, 19); // 6 seen, 6 not seen = 12
  assert.equal(nodes.length, FAN_C.over);
  assert.deepEqual(fanPlan(nodes), { named: nodes, chips: [], slim: [] });
  assert.doesNotMatch(renderFan(1, nodes), /fan-box (chip|slim)/);
});

test("13 to 16 providers: not-seen ones become chips beside the AS box, sorted by ASN", () => {
  const nodes = [...AS9829.slice(0, 10), ...AS9829.slice(13, 18)]; // 10 seen, 5 not seen
  const plan = fanPlan(nodes);
  assert.deepEqual(plan.chips.map((x) => x.asn), [24029, 24457, 24470, 24508, 40009]);
  assert.equal(plan.slim.length, 0);
  const h = wide(renderFan(1, nodes));
  assert.equal((h.match(/class="fan-box chip not-seen"/g) || []).length, 5);
  assert.equal((h.match(/class="chip-frame"/g) || []).length, 2);
});

test("more than 16: seen under 5% upright with their own lines; not seen upright too when the gaps have room", () => {
  const plan = fanPlan(AS9829);
  assert.deepEqual(plan.named.map((x) => x.asn), [9498, 4755, 174, 55836, 45489, 6453, 2914]);
  assert.deepEqual(plan.slim.map((x) => x.asn), [3491, 1299, 1273, 6762, 3257, 5580, 24029, 24457, 24470, 24508, 40009, 59200]);
  assert.equal(plan.chips.length, 0);
  const h = wide(renderFan(9829, AS9829));
  assert.equal((h.match(/class="fan-box slim seen"/g) || []).length, 6);
  assert.equal((h.match(/class="fan-box slim not-seen"/g) || []).length, 6);
  assert.equal((h.match(/class="fan-line /g) || []).length, 19); // one line per provider
  assert.doesNotMatch(h, /more<\/text>/);
  assert.match(h, /3\.0%/);
});

test("more than 16 and the gaps are full: not-seen ones fall back to chips", () => {
  const many = [...AS9829, ...Array.from({ length: 8 }, (_, i) => ({ asn: 65000 + i, kind: "not-seen" }))];
  const plan = fanPlan(many);
  assert.equal(plan.slim.length, 6);
  assert.equal(plan.chips.length, 14);
});

test("upright boxes do not overlap each other and keep clear of the named boxes' lines", () => {
  for (const [T, count] of [[7, 12], [7, 18], [3, 14], [2, 9]]) {
    const { width, boxes, slim } = fanLayoutSlim(T, count);
    assert.equal(slim.length, count);
    slim.forEach((b, i) => {
      assert.ok(b.x >= 0 && b.x + b.w <= width, `T=${T} n=${count} box ${i} inside`);
      if (i) assert.ok(b.x >= slim[i - 1].x + FAN_S.w + FAN_S.gx - 1e-9, `T=${T} n=${count} box ${i} overlaps`);
      for (const t of boxes) {
        const cx = t.x + t.w / 2;
        assert.ok(cx <= b.x - 8 || cx >= b.x + b.w + 8, `T=${T} n=${count} line at ${cx} hits box ${i}`);
      }
    });
  }
});

test("every AS box opens WHOIS, the AS's own included; '+N more' does not", () => {
  const h = wide(renderFan(9829, AS9829));
  const boxes = h.match(/<g class="fan-box [^"]*"[^>]*>/g);
  for (const b of boxes) assert.match(b, /data-whois="\d+" tabindex="0" role="button"/);
  assert.match(h, /<g class="fan-box cust" data-whois="9829"/);
  const folded = renderFan(1, Array.from({ length: FAN.max + 2 }, (_, i) => ({ asn: i + 1, kind: "seen", share: 0.5 - i / 100 })));
  assert.match(folded, /<g class="fan-box more"><rect/);
});

test("the AS box carries its name line and, where it fits, the registry tag", () => {
  const html = renderFan(9829, AS9829, { registry: { name: "APNIC", nir: false } });
  const h = wide(html), v = html.match(/<svg class="aspa-fan v"[\s\S]*?<\/svg>/)[0];
  assert.match(h, /class="fan-reg"><rect[^>]*\/><text[^>]*>APNIC<\/text>/);
  assert.match(h, /<text class="fan-name" data-asn="9829"/);
  assert.match(v, /<rect x="2" y="[\d.]+" width="100" height="78"[\s\S]*class="fan-reg"[\s\S]*>APNIC</); // phone: own line
  assert.doesNotMatch(renderFan(9829, AS9829), /fan-reg/); // no registry known: no tag
  assert.match(renderFan(1, AS9829.slice(0, 2), { registry: { name: "IRINN", nir: true } }), /class="fan-reg nir"/);
});

const phone = (html) => html.match(/<svg class="aspa-fan v"[\s\S]*?<\/svg>/)[0];

test("phones: every provider is drawn, never '+N more'", () => {
  const v = phone(renderFan(9829, AS9829));
  assert.doesNotMatch(v, /more<\/text>/);
  assert.equal((v.match(/<g class="fan-box (seen|not-seen|pline)[^"]*"/g) || []).length, 19);
  assert.equal((v.match(/class="fan-line /g) || []).length, 19);
  const many = Array.from({ length: 40 }, (_, i) => ({ asn: i + 1, kind: "seen", share: 0.02 }));
  assert.equal((phone(renderFan(1, many)).match(/class="fan-line /g) || []).length, 40);
});

test("phones past 12 providers: 5%+ in full boxes, then under 5% by share, then not seen by ASN, in one-line boxes", () => {
  const col = phoneColumn(AS9829);
  assert.deepEqual(col.filter((c) => !c.line).map((c) => c.node.asn), [9498, 4755, 174, 55836, 45489, 6453, 2914]);
  assert.deepEqual(col.filter((c) => c.line).map((c) => c.node.asn),
    [3491, 1299, 1273, 6762, 3257, 5580, 24029, 24457, 24470, 24508, 40009, 59200]);
  const v = phone(renderFan(9829, AS9829));
  assert.equal((v.match(/class="fan-box pline seen"/g) || []).length, 6);
  assert.equal((v.match(/class="fan-box pline not-seen"/g) || []).length, 6);
  const ys = [...v.matchAll(/<rect x="178" y="([\d.]+)" width="120" height="(\d+)"/g)].map((m) => [+m[1], +m[2]]);
  assert.equal(ys.length, 19);
  ys.forEach(([y, h], i) => { if (i) assert.ok(y >= ys[i - 1][0] + ys[i - 1][1] + 6 - 1e-9, `box ${i} overlaps`); });
});

test("phones up to 12 providers: full boxes for all, as before", () => {
  const nodes = AS9829.slice(7, 19);
  assert.ok(phoneColumn(nodes).every((c) => !c.line));
  assert.doesNotMatch(phone(renderFan(1, nodes)), /pline/);
});

test("the phone AS box splits its name over two lines at a word break", () => {
  assert.deepEqual(splitName("National Internet Backbone", 17), ["National Internet", "Backbone"]);
  assert.deepEqual(splitName("BHARTI Airtel Ltd.", 17), ["BHARTI Airtel", "Ltd."]);
  assert.deepEqual(splitName("Cogent", 17), ["Cogent", ""]);
  assert.deepEqual(splitName("Bharat Sanchar Nigam Limited Telecom Services", 17), ["Bharat Sanchar", "Nigam Limited…"]);
  assert.deepEqual(splitName("Supercalifragilisticexpialidocious", 10), ["Supercalif", "ragilisti…"]);
  // A short first word still breaks at the space, never inside the next word (AS153262).
  assert.deepEqual(splitName("RASHI COMMUNICATION PRIVATE LIMITED", 17), ["RASHI", "COMMUNICATION…"]);
  assert.deepEqual(splitName("ABC Broadband Services", 17), ["ABC Broadband", "Services"]);
  assert.match(phone(renderFan(9829, AS9829)), /data-split="17"[\s\S]*class="fan-name fan-name2"/);
});

test("capNodes: a large ASPA keeps FAN_CAP listed providers (biggest first) and every missing one", () => {
  const nodes = [...Array.from({ length: 40 }, (_, i) => ({ asn: i + 1, kind: "seen", share: (i + 1) / 1000 })),
    ...Array.from({ length: 5 }, (_, i) => ({ asn: 100 + i, kind: "not-seen" })), { asn: 999, kind: "missing", share: 0.2 }];
  const { nodes: kept, extra } = capNodes(nodes);
  assert.equal(extra, 45 - FAN_CAP);
  assert.equal(kept.filter((x) => x.kind !== "missing").length, FAN_CAP);
  assert.ok(kept.some((x) => x.asn === 999) && kept.some((x) => x.asn === 40) && !kept.some((x) => x.asn === 1));
  assert.deepEqual(capNodes(nodes.slice(0, 3)), { nodes: nodes.slice(0, 3), extra: 0 });
  const html = renderFan(1, kept, { extra });
  assert.match(html, new RegExp(`\\+${extra} more`));
});
