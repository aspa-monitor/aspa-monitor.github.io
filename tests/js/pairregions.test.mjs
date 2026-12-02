import { test } from "node:test";
import assert from "node:assert/strict";
import { regionIndex, pairsIn, ownPairs, OWN_INDEX, PAIR_REGIONS, markHop, detailsKey, pageOf, allocatedBy, PAGE_SIZE, prefixRows, registryIndex, prefixGroups, splitAtHop } from "../../site/assets/pairregions.js";

const doc = { cc: { IN: [[9583, 3], [133000, 10]], JP: [[173, 1]], AU: [[1221, 1]] } };
const row = (customer_asn) => ({ customer_asn });

test("regionIndex: India and the whole APNIC region from delegated ranges (BGPKIT fallback)", () => {
  const ix = regionIndex(doc);
  assert.equal(ix.IN(row(9585)), true);
  assert.equal(ix.IN(row(9586)), false);
  assert.equal(ix.IN(row("133009")), true);
  assert.equal(ix.AP(row(173)), true);
  assert.equal(ix.AP(row(1221)), true);
  assert.equal(ix.AP(row(7018)), false);
  assert.equal(regionIndex(null), null);
  assert.equal(regionIndex({ cc: {} }), null);
  assert.deepEqual(PAIR_REGIONS.map(([k]) => k), ["IN", "AP", "world"]);
});

test("pairsIn filters on the customer AS and sorts by invalid paths", () => {
  const rows = [
    { customer_asn: 7018, provider_asn: 1, invalid_paths: 900, invalid_observations: 1 },
    { customer_asn: 9583, provider_asn: 7018, invalid_paths: 5, invalid_observations: 9 }, // Indian customer, US provider
    { customer_asn: 133001, provider_asn: 2, invalid_paths: 50, invalid_observations: 1 },
    { customer_asn: 173, provider_asn: 9583, invalid_paths: 50, invalid_observations: 7 }, // Indian provider only
  ];
  const ix = regionIndex(doc);
  assert.deepEqual(pairsIn(rows, "IN", ix).map((r) => r.customer_asn), [133001, 9583]);
  assert.deepEqual(pairsIn(rows, "AP", ix).map((r) => r.customer_asn), [173, 133001, 9583]); // tie on paths: observations
  assert.deepEqual(pairsIn(rows, "world", ix).map((r) => r.customer_asn), [7018, 173, 133001, 9583]);
  assert.equal(pairsIn(rows, "IN", null).length, 4); // no region data: everything
});

test("ownPairs reads the portal's own file; regions come from the customer's country and registry", () => {
  const own = ownPairs({
    schema_version: 1, feeds_total: 16,
    fields: ["customer", "provider", "invalid_paths", "routes", "feeds", "first_observed", "customer_cc", "customer_rir"],
    pairs: [[58717, 153759, 762, 5163, 1, "2026-11-28T20:13:01+05:30", "BD", "apnic"],
      [153292, 140148, 15, 28, 9, "2026-11-28T20:13:01+05:30", "IN", "apnic"],
      [207841, 209735, 15, 90, 3, "2026-11-28T20:13:01+05:30", "DE", "ripencc"]],
  });
  assert.deepEqual(own[1], { customer_asn: 153292, provider_asn: 140148, invalid_paths: 15, routes: 28, feeds: 9,
    first_observed: "2026-11-28T20:13:01+05:30", cc: "IN", rir: "apnic" });
  assert.deepEqual(pairsIn(own, "IN", OWN_INDEX).map((r) => r.customer_asn), [153292]);
  assert.deepEqual(pairsIn(own, "AP", OWN_INDEX).map((r) => r.customer_asn), [58717, 153292]);
  assert.deepEqual(pairsIn(own, "world", OWN_INDEX).map((r) => r.customer_asn), [58717, 207841, 153292]); // tie: routes
  // With the breadth fields the build adds.
  const wide = ownPairs({ schema_version: 1, fields: ["customer", "provider", "invalid_paths", "routes", "feeds", "first_observed",
    "customer_cc", "customer_rir", "prefixes", "origins"], pairs: [[17747, 45117, 14, 160, 7, null, "IN", "apnic", 27, 2]] });
  assert.equal(wide[0].prefixes, 27);
  assert.equal(wide[0].origins, 2);
  assert.equal(ownPairs({ schema_version: 2, fields: [], pairs: [] }), null);
  assert.equal(ownPairs(null), null);
});

test("markHop marks the customer -> provider hop (provider directly left of the customer)", () => {
  const hops = markHop("151704 153759 58717 24342", 58717, 153759);
  assert.deepEqual(hops.map((h) => h.hop), [false, true, true, false]);
  assert.deepEqual(markHop("7018 174 140148 153292", 153292, 140148).map((h) => h.hop), [false, false, true, true]);
  // Customer not directly after the provider (should not happen): nothing marked rather than a wrong hop.
  assert.deepEqual(markHop("1 2 3", 3, 1).map((h) => h.hop), [false, false, false]);
  assert.deepEqual(markHop("", 1, 2), []);
  assert.deepEqual(detailsKey(58717, 153759), { shard: 17, key: "58717-153759" });
});

test("pageOf: 10 rows a page, page clamped", () => {
  const rows = Array.from({ length: 23 }, (_, i) => i);
  assert.equal(PAGE_SIZE, 10);
  assert.deepEqual(pageOf(rows, 1), { rows: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], page: 1, pages: 3 });
  assert.deepEqual(pageOf(rows, 3).rows, [20, 21, 22]);
  assert.equal(pageOf(rows, 9).page, 3);
  assert.equal(pageOf(rows, 0).page, 1);
  assert.deepEqual(pageOf([], 1), { rows: [], page: 1, pages: 1 });
});

test("allocatedBy: an NIR under APNIC (IRINN) or the registry itself", () => {
  const apnic = { nir: { IRINN: [[153203, 100], [133230, 90]] } };
  assert.deepEqual(allocatedBy(153292, "apnic", apnic), { name: "IRINN", nir: true });
  assert.deepEqual(allocatedBy(9829, "apnic", apnic), { name: "APNIC", nir: false });
  assert.deepEqual(allocatedBy(3333, "ripencc", apnic), { name: "RIPE NCC", nir: false });
  assert.deepEqual(allocatedBy(153292, "apnic", null), { name: "APNIC", nir: false }); // no APNIC file
});

test("pairsIn sorts on prefixes, then feeds, then origin ASes when the counts are there", () => {
  const rows = [
    { customer_asn: 1, invalid_paths: 757, prefixes: 40, feeds: 1, origins: 3 },
    { customer_asn: 2, invalid_paths: 18, prefixes: 40, feeds: 10, origins: 1 },
    { customer_asn: 3, invalid_paths: 900, prefixes: 5, feeds: 17, origins: 9 },
  ];
  assert.deepEqual(pairsIn(rows, "world", null).map((r) => r.customer_asn), [2, 1, 3]);
  // Without prefix counts (details didn't load): invalid paths as before.
  const old = rows.map(({ prefixes, ...r }) => r);
  assert.deepEqual(pairsIn(old, "world", null).map((r) => r.customer_asn), [3, 1, 2]);
});

test("prefixRows: one row per prefix with its feeds, invalid/seen and paths through the pair", () => {
  const d = { paths: [["7018 174 140148 153292", 3, ["rrc00_AS7018"]], ["174 140148 153292", 2, ["route-views8_AS174"]]],
    routes: [["161.248.124.0/24", "rrc00_AS7018", 0], ["161.248.125.0/24", "rrc00_AS7018", 0], ["161.248.124.0/24", "route-views8_AS174", 1]],
    prefixes: { "161.248.124.0/24": [16, 7], "161.248.125.0/24": [16, 7] } };
  const rows = prefixRows(d);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { prefix: "161.248.124.0/24", seenInvalid: [16, 7], feeds: ["rrc00_AS7018", "route-views8_AS174"],
    paths: ["7018 174 140148 153292", "174 140148 153292"] });
  assert.equal(prefixRows({ ...d, prefixes: undefined })[1].seenInvalid, null);
});

test("prefixGroups: prefixes behind the same set of paths share one group, biggest first", () => {
  const d = { paths: [["7018 6453 45117 17747", 1, ["rrc00_AS7018"]], ["174 6453 45117 17747", 1, ["route-views8_AS174"]],
    ["174 45117 17747", 1, ["route-views8_AS174"]]],
    routes: [["10.0.0.0/24", "rrc00_AS7018", 0], ["10.0.0.0/24", "route-views8_AS174", 1],
      ["10.0.2.0/24", "rrc00_AS7018", 2],
      ["10.0.1.0/24", "route-views8_AS174", 1], ["10.0.1.0/24", "rrc00_AS7018", 0]],
    prefixes: { "10.0.0.0/24": [17, 7], "10.0.1.0/24": [17, 6] } };
  const g = prefixGroups(d);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0], { prefixes: [{ prefix: "10.0.0.0/24", seenInvalid: [17, 7], feeds: ["rrc00_AS7018", "route-views8_AS174"] },
    { prefix: "10.0.1.0/24", seenInvalid: [17, 6], feeds: ["route-views8_AS174", "rrc00_AS7018"] }],
    paths: ["7018 6453 45117 17747", "174 6453 45117 17747"], feeds: ["rrc00_AS7018", "route-views8_AS174"] });
  assert.deepEqual(g[1], { prefixes: [{ prefix: "10.0.2.0/24", seenInvalid: null, feeds: ["rrc00_AS7018"] }],
    paths: ["174 45117 17747"], feeds: ["rrc00_AS7018"] });
});

test("splitAtHop: head before the provider, tail from the provider on", () => {
  const { head, tail } = splitAtHop("3320 6453 4755 45117 17747", 17747, 45117);
  assert.deepEqual(head.map((h) => h.asn), ["3320", "6453", "4755"]);
  assert.deepEqual(tail, [{ asn: "45117", hop: true }, { asn: "17747", hop: true }]);
  assert.deepEqual(splitAtHop("1 2 3", 9, 8), { head: [{ asn: "1", hop: false }, { asn: "2", hop: false }, { asn: "3", hop: false }], tail: [] });
});

test("registryIndex: an APNIC NIR first, then the RIR", () => {
  const reg = registryIndex({ rir: { apnic: [[9829, 1], [153203, 100]], ripencc: [[3333, 1]], arin: [[7018, 1]] } },
    { nir: { IRINN: [[153203, 100]] } });
  assert.deepEqual(reg(153292), { name: "IRINN", nir: true });
  assert.deepEqual(reg(9829), { name: "APNIC", nir: false });
  assert.deepEqual(reg("3333"), { name: "RIPE NCC", nir: false });
  assert.deepEqual(reg(7018), { name: "ARIN", nir: false });
  assert.equal(reg(64512), null); // not delegated (private use)
  assert.equal(registryIndex(null, null), null);
  // Without the NRO file, only the NIR tags.
  assert.deepEqual(registryIndex(null, { nir: { IRINN: [[153203, 100]] } })(153292), { name: "IRINN", nir: true });
});
