import { test } from "node:test";
import assert from "node:assert/strict";
import { invalidRows, inScope, byCountry, looseCounts, stateShares, pageOf, routesOfAs, roaText, shardOf, HOLDER_TEXT, REASONS }
  from "../../site/assets/rovdata.js";

const doc = {
  schema_version: 1, feeds: ["f0", "f1", "f2"],
  fields: ["prefix", "origin", "reason", "rir", "cc", "holder_check", "feeds", "vrps", "upstreams", "aspa"],
  invalid: [
    ["192.0.2.0/24", 64500, "asn", "apnic", "IN", "different_holder", [0, 2], [[64501, "192.0.2.0/23", 23]], [64510], false],
    ["198.51.100.0/25", 64501, "length", "apnic", "IN", "length", [1], [[64501, "198.51.100.0/24", 24]], [], true],
    ["203.0.113.0/24", 64502, "asn", "ripencc", "NL", "unknown", [0], [[0, "203.0.113.0/24", 24]], [], false],
  ],
  loose_fields: ["ta", "cc", "status", "n", "with_aspa"],
  loose: [["apnic", "IN", "exposed", 5, 2], ["apnic", "IN", "unannounced", 3, 0], ["apnic", "BD", "exposed", 1, 1], ["arin", "US", "exposed", 9, 9]],
};

test("invalidRows reads the compact rows", () => {
  const r = invalidRows(doc);
  assert.equal(r.length, 3);
  assert.deepEqual(r[0].feeds, ["f0", "f2"]);
  assert.equal(r[1].aspa, true);
  assert.equal(invalidRows({ schema_version: 2 }), null);
  assert.equal(invalidRows({ schema_version: 1, fields: ["prefix"], invalid: [] }), null);
});

test("scope, countries and loose counts", () => {
  const r = invalidRows(doc);
  assert.equal(inScope(r, "apnic").length, 2);
  assert.equal(inScope(r, "all", "NL").length, 1);
  assert.deepEqual(byCountry(r)[0], { cc: "IN", total: 2, asn: 1, length: 1 });
  assert.deepEqual(looseCounts(doc, "apnic"), { loose: 9, exposed: 6, unannounced: 3, with_aspa: 3 });
  assert.deepEqual(looseCounts(doc, "apnic", "IN"), { loose: 8, exposed: 5, unannounced: 3, with_aspa: 2 });
  assert.equal(looseCounts(doc, "all").loose, 18);
});

test("state shares count Valid by maxLength as Valid", () => {
  const s = stateShares({ routes: 10, routes_by_state: { valid: 5, valid_by_max_length: 1, notfound: 2, invalid: 2 } });
  assert.equal(s.valid, 6);
  assert.equal(s.valid_share, 0.6);
  assert.equal(s.invalid_share, 0.2);
});

test("pages stay in range", () => {
  const l = Array.from({ length: 23 }, (_, i) => i);
  assert.deepEqual(pageOf(l, 2).items, [20, 21, 22]);
  assert.equal(pageOf(l, 9).page, 2);
  assert.equal(pageOf([], 0).pages, 1);
});

test("an AS's own and others' Invalid routes", () => {
  const r = invalidRows(doc);
  const a = routesOfAs(r, "64501");
  assert.deepEqual(a.origin.map((x) => x.prefix), ["198.51.100.0/25"]);
  assert.deepEqual(a.against.map((x) => x.prefix), ["192.0.2.0/24"]);
});

test("texts and helpers", () => {
  assert.equal(roaText("192.0.2.0/24", 26), "192.0.2.0/24-26");
  assert.equal(roaText("192.0.2.0/24", 24), "192.0.2.0/24");
  assert.equal(shardOf(4758), 58);
  assert.equal(HOLDER_TEXT.unknown, "");
  assert.ok(!/hijack/i.test(Object.values(HOLDER_TEXT).join(" ")));
  assert.equal(REASONS.length.name, "too specific");
});
