import { test } from "node:test";
import assert from "node:assert/strict";
import { FAN, FAN_V, fanLayout, fanNodes, lineWidth, renderFan } from "../../site/assets/aspafan.js";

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
  const ys = [...v.matchAll(new RegExp(`<rect x="([\\d.]+)" y="([\\d.]+)" width="${FAN.boxW}"`, "g"))].map((m) => [+m[1], +m[2]]);
  assert.equal(ys.length, FAN.max);
  ys.forEach(([x, y], i) => {
    assert.ok(x >= FAN_V.custW && x + FAN.boxW <= FAN_V.width);
    if (i) assert.ok(y - ys[i - 1][1] >= FAN.boxH);
  });
});
