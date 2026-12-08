import { test } from "node:test";
import assert from "node:assert/strict";
import { summaryRows, inScope, groupCounts, byCountry, missingLists, notInAspa, pairEffects, shardOf, GROUPS, GROUP_ORDER, RIRS }
  from "../../site/assets/aspacheck.js";

const doc = {
  schema_version: 1, feeds_total: 16,
  fields: ["asn", "rir", "cc", "group", "evidence", "missing", "seen"],
  asns: [
    [141476, "apnic", "IN", "under_declared", "partial", 1, 2],
    [151704, "apnic", "IN", "match", null, 0, 3],
    [17747, "apnic", "IN", "under_and_over", "weak", 1, 4],
    [58717, "apnic", "BD", "as0", "strong", 2, 2],
    [3333, "ripencc", "NL", "over_declared_only", null, 0, 1],
    [64500, "arin", "ZZ", "not_visible", null, 0, 0],
  ],
  missing: {
    141476: [[45117, 10, 0.4651, "partial", "2026-11-28T20:08:08+05:30"]],
    17747: [[9498, 2, 0.02, "weak", "2026-11-28T20:08:08+05:30"]],
    58717: [[153759, 1, 0.1, "weak", null], [3491, 12, 0.6, "strong", null]],
  },
};

test("summaryRows and scope: registry, then country", () => {
  const rows = summaryRows(doc);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], { asn: 141476, rir: "apnic", cc: "IN", group: "under_declared", evidence: "partial", missing: 1, seen: 2 });
  assert.equal(inScope(rows, "apnic").length, 4);
  assert.equal(inScope(rows, "apnic", "IN").length, 3);
  assert.equal(inScope(rows, "all").length, 6);
  assert.equal(summaryRows({ ...doc, schema_version: 2 }), null);
  assert.equal(RIRS[0][0], "apnic"); // the page's default
  assert.deepEqual(Object.keys(GROUPS).sort(), [...GROUP_ORDER].sort());
});

test("groupCounts and byCountry", () => {
  const rows = inScope(summaryRows(doc), "apnic");
  const c = groupCounts(rows);
  assert.equal(c.total, 4);
  assert.equal(c.under_declared + c.under_and_over, 2);
  const ccs = byCountry(rows);
  assert.deepEqual(ccs.map((x) => [x.cc, x.total, x.missing, x.match]), [["IN", 3, 2, 1], ["BD", 1, 1, 0]]);
});

test("missingLists: weak-only cases apart; strongest evidence, then largest share first", () => {
  const { confirmed, weak } = missingLists(summaryRows(doc), doc.missing);
  assert.deepEqual(confirmed.map((i) => i.asn), [58717, 141476]); // strong before partial
  assert.deepEqual(confirmed[0].providers.map((p) => p.asn), [3491, 153759]); // strong provider listed first
  assert.deepEqual(weak.map((i) => i.asn), [17747]);
  assert.equal(confirmed[1].providers[0].feeds, 10);
  assert.equal(shardOf(141476), 76);
});

test("ASPA Look Up: upstreams seen but not in the ASPA, providers to add first", () => {
  const observed = [
    { asn: 1, rel: "provider", declared: true, share: 0.5, feeds: 17, evidence: "strong" },
    { asn: 2, rel: "provider", declared: false, share: 0.1, feeds: 3, evidence: "weak" },
    { asn: 3, rel: "provider", declared: false, share: 0.05, feeds: 17, evidence: "strong" },
    { asn: 4, rel: "unknown", declared: false, share: 0.2, feeds: 9, evidence: "partial" },
    { asn: 5, rel: "peer", declared: false, share: 0.01, feeds: 1, evidence: "weak" },
    { asn: 6, rel: "customer", declared: false, share: 0.3, feeds: 2, evidence: "weak" },
    { asn: 7, rel: "provider", declared: false, share: 0.2, feeds: 17, evidence: "strong" },
    { asn: 8, declared: false, share: 0.02, feeds: 1, evidence: "weak" },
  ];
  const r = notInAspa(observed, [1, 7]); // AS7 is in today's ASPA (BGPKIT), though that hour's check had it missing
  assert.deepEqual(r.add.map((o) => o.asn), [3, 2]);
  assert.deepEqual(r.check.map((o) => o.asn), [4, 8]);
  assert.deepEqual(r.other.map((o) => o.asn), [6, 5]);
  assert.deepEqual(r.ix, []);
  assert.deepEqual(notInAspa(undefined), { add: [], ix: [], check: [], other: [] });
  assert.deepEqual(notInAspa(observed.slice(0, 1)), { add: [], ix: [], check: [], other: [] });
  // IX route servers (PeeringDB) go to their own list, whatever CAIDA calls them
  const ix = notInAspa(observed, [1, 7], (a) => a === 3 || a === 5 || a === 8);
  assert.deepEqual(ix.ix.map((o) => o.asn), [3, 8, 5]);
  assert.deepEqual(ix.add.map((o) => o.asn), [2]);
  assert.deepEqual(ix.check.map((o) => o.asn), [4]);
  assert.deepEqual(ix.other.map((o) => o.asn), [6]);
  // Tier 1 providers to add come first, whatever their evidence; other lists keep their order
  const t1 = notInAspa(observed, [1, 7], undefined, (a) => a === 2);
  assert.deepEqual(t1.add.map((o) => o.asn), [2, 3]);
  assert.deepEqual(t1.check.map((o) => o.asn), [4, 8]);
});

test("pairEffects: prefixes behind each customer-provider pair, invalid paths without prefix counts", () => {
  const m = pairEffects([{ customer_asn: 17747, provider_asn: 45117, prefixes: 27, invalid_paths: 14 },
    { customer_asn: 1, provider_asn: 2, invalid_paths: 5 }]);
  assert.equal(m.get("17747-45117"), 27);
  assert.equal(m.get("1-2"), 5);
  assert.equal(m.get("2-1"), undefined);
  assert.equal(pairEffects(null).size, 0);
});
