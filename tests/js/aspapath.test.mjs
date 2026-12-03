import { test } from "node:test";
import assert from "node:assert/strict";
import { hop, verifyPath, parseAspas, pairFor, combineMarks } from "../../site/assets/aspapath.js";
import { groupPeers } from "../../site/assets/peergroups.js";

// ASPAs as {customer: [providers]}; paths are written peer first, origin last.
const A = (o) => parseAspas({ schema_version: 1, aspas: o }).map;
const v = (aspas, path) => verifyPath(A(aspas), path.split(" "));

test("pair check", () => {
  const a = A({ 1: [2], 5: [0] });
  assert.equal(hop(a, 1, 2), "P");
  assert.equal(hop(a, 1, 3), "N");
  assert.equal(hop(a, 9, 1), "U");
  assert.equal(hop(a, 5, 2), "N"); // AS0: no providers at all
});

test("climb only, and climb then descend, are valid", () => {
  assert.equal(v({ 1: [2], 2: [3], 3: [4] }, "4 3 2 1").verdict, "valid");
  assert.equal(v({ 1: [2], 3: [2] }, "3 2 1").verdict, "valid"); // 1 up to 2, 2 down to 3
  assert.equal(v({ 1: [2], 2: [3], 5: [4], 4: [3] }, "5 4 3 2 1").verdict, "valid"); // apex AS3
});

test("one peering link at the top is allowed", () => {
  // 1 up to 2; 2-3 neither lists the other (a peer link); 3 down to 4.
  const r = v({ 1: [2], 2: [9], 3: [8], 4: [3] }, "4 3 2 1");
  assert.equal(r.verdict, "valid");
  assert.match(r.reason, /up to AS2, which passed the route sideways to AS3, and comes down from AS3 to the peer/);
  assert.match(r.reason, /\(AS3's ASPA does not list AS2; AS2's ASPA does not list AS3\), so ASPA counts it as a peering link/);
  // Peer at the top (no down-ramp), the far side without an ASPA: the Bharat Datacenter case.
  const t = v({ 1: [2], 2: [3], 4: [8] }, "4 3 2 1");
  assert.equal(t.verdict, "valid");
  assert.match(t.reason, /up to AS3, which passed the route sideways to AS4, the peer\. No ASPA makes AS3 – AS4/);
  assert.match(t.reason, /\(AS4's ASPA does not list AS3; AS3 has no ASPA\)/);
  // The origin itself at the top: 1 peers with 2, 2 comes down to the peer 3.
  const o = v({ 1: [9], 3: [2] }, "3 2 1");
  assert.equal(o.verdict, "valid");
  assert.match(o.reason, /^The origin AS1 passed the route sideways to AS2, and comes down from AS2 to the peer/);
  assert.match(o.reason, /\(AS2 has no ASPA; AS1's ASPA does not list AS2\)/);
  assert.match(v({ 1: [2], 2: [3], 3: [4] }, "4 3 2 1").reason, /^Every pair is authorised/);
  assert.match(r.pairs.find((p) => p.far === "2").text, /peering link at the top/);
});

test("a valley is invalid, with both breaking pairs named", () => {
  // 1 up to 2; 2 sends to 3 (not 2's provider); 4 sends to... from the peer side 4's ASPA lacks 3.
  const r = v({ 1: [2], 2: [9], 5: [4], 4: [8] }, "5 4 3 2 1");
  assert.equal(r.verdict, "invalid");
  assert.match(r.reason, /AS2's ASPA does not list AS3/);
  assert.match(r.reason, /AS4's ASPA does not list AS3/);
  assert.deepEqual(r.pairs.filter((p) => p.mark === "bad").map((p) => `${p.near}<${p.far}`), ["4<3", "3<2"]);
  assert.doesNotMatch(r.pairs.find((p) => p.mark === "bad").text, /fine only/);
});

test("same pair blocking both ways (two peering links) is invalid", () => {
  // 2-3 and 3-4 both look like peer links: only one is allowed.
  assert.equal(v({ 1: [2], 2: [9], 3: [9], 4: [9], 5: [4] }, "5 4 3 2 1").verdict, "invalid");
});

test("AS0: an AS that says it has no providers", () => {
  const r = v({ 1: [0], 3: [9] }, "3 2 1");
  assert.equal(r.verdict, "invalid");
  assert.match(r.reason, /AS1's ASPA says it has no providers/);
  assert.match(r.pairs.find((p) => p.far === "1").text, /AS1's ASPA says it has no providers/);
});

test("unknown when ASPAs are missing, valid for short paths, invalid with AS_SET", () => {
  const r = v({ 1: [2] }, "4 3 2 1");
  assert.equal(r.verdict, "unknown");
  assert.match(r.reason, /no ASPA from AS2, AS3, AS4/);
  assert.equal(v({}, "7018 13335").verdict, "valid");
  assert.equal(v({}, "13335").verdict, "valid");
  assert.equal(v({ 1: [2] }, "4 3 {5,6}").verdict, "invalid");
});

test("pairs come in path order with directions", () => {
  const r = v({ 1: [2], 3: [2] }, "3 2 1");
  assert.deepEqual(r.pairs.map((p) => [p.near, p.far, p.up, p.down, p.mark]),
    [["3", "2", "U", "P", "ok"], ["2", "1", "P", "U", "ok"]]);
  assert.equal(r.pairs[0].text, "AS3 lists AS2 as a provider (route sent down)");
  assert.equal(r.pairs[1].text, "AS1 lists AS2 as a provider (route sent up)");
});

test("peers with different verdicts are not merged", () => {
  const e = (path, split) => ({ prefix: "p", path, split });
  assert.equal(groupPeers([e("7018 3356 9", "valid"), e("6453 3356 9", "unknown")]).length, 2);
  assert.equal(groupPeers([e("7018 3356 9", "valid"), e("6453 3356 9", "valid")]).length, 1);
});

test("parseAspas rejects an unexpected file", () => {
  assert.throws(() => parseAspas({ schema_version: 2, aspas: {} }));
  assert.throws(() => parseAspas(null));
});

test("graph marks: one per line, combining merged peers", () => {
  const r = v({ 1: [2], 2: [9], 5: [4], 4: [8] }, "5 4 3 2 1"); // invalid at 3<2 and 4<3
  assert.equal(pairFor(r.pairs, "3", "2").mark, "bad");
  assert.equal(pairFor(r.pairs, "2", "1").mark, "ok");
  assert.equal(pairFor(r.pairs, "2", "3"), null); // direction matters
  const ok = { mark: "ok", text: "a" }, none = { mark: "none", text: "b" }, bad = { mark: "bad", text: "c" };
  assert.deepEqual(combineMarks([ok, ok]), { mark: "ok", texts: ["a"], provider: null }); // no up/down given
  assert.equal(combineMarks([ok, none]).mark, "none"); // a merged box: every member must be authorised
  assert.equal(combineMarks([ok, bad, null]).mark, "bad");
  assert.equal(combineMarks([null]).mark, "none");
});

test("combineMarks says which side of an authorised pair is the provider", async () => {
  const { providerSide } = await import("../../site/assets/aspapath.js");
  const up = { mark: "ok", up: "P", down: "U", text: "u" }, down = { mark: "ok", up: "N", down: "P", text: "d" };
  const both = { mark: "ok", up: "P", down: "P", text: "b" };
  assert.equal(providerSide(up), "near");
  assert.equal(providerSide(down), "far");
  assert.equal(providerSide(both), "both");
  assert.equal(combineMarks([up, up]).provider, "near");
  assert.equal(combineMarks([up, down]).provider, null); // merged peers disagree: no arrow
  assert.equal(combineMarks([{ mark: "bad", up: "N", down: "N" }]).provider, null);
});
