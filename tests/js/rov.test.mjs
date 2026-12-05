import { test } from "node:test";
import assert from "node:assert/strict";
import { rovView, invalidReason, rovSlot, rovBlock, ourView, rovSource } from "../../site/assets/rov.js";

const roa = (prefix, origin_asn) => ({ prefix, origin_asn, ta: "apnic" });

test("ROV verdicts map to badges", () => {
  assert.equal(rovView("valid", 13335).tone, "valid");
  assert.equal(rovView("unknown", 64512).label, "Not found");
  assert.equal(rovView("invalid", 13335, [roa("1.1.1.0/24", 13335)]).tone, "invalid");
  assert.equal(rovView("weird", 1).tone, "none");
});

test("invalid reasons", () => {
  assert.match(invalidReason(13335, [roa("1.1.1.0/24", 13335)]), /more specific than its maxLength/);
  assert.equal(invalidReason(13335, [roa("8.8.8.0/24", 15169), roa("8.8.0.0/16", 15169)]),
    "The covering ROAs authorise AS15169, not AS13335.");
  assert.match(invalidReason(65000, [roa("10.0.0.0/8", 0)]), /AS0 ROA/);
  assert.equal(invalidReason(65000, [roa("10.0.0.0/8", 0), roa("10.0.0.0/16", 2)]),
    "The covering ROAs authorise AS2, not AS65000.");
  assert.match(invalidReason(65000, []), /No ROA authorises/);
});

test("no check for an AS_SET origin", () => {
  assert.match(rovSlot("1.0.0.0/24", null), /AS_SET/);
  assert.match(rovSlot("1.0.0.0/24", 13335), /data-asn="13335"/);
});

test("our ROV data: block names match the pipeline", () => {
  assert.equal(rovBlock("103.129.0.0/24"), "v4/678-10");
  assert.equal(rovBlock("103.0.0.0/8"), "v4/root");
  assert.equal(rovBlock("2001:db8::/32"), "v6/20010");
  assert.equal(rovBlock("2001::/16"), "v6/root");
});

test("our ROV rows to badges", () => {
  assert.equal(ourView([13335, "V"], 13335).tone, "valid");
  assert.match(ourView([13335, "M"], 13335).text, /maxLength allows this one/);
  assert.equal(ourView([64512, "N"], 64512).label, "Not found");
  const wrong = ourView([4758, "A", [[55824, "45.118.48.0/21", 21], [55824, "45.118.52.0/22", 24]], "different_holder"], 4758);
  assert.equal(wrong.tone, "invalid");
  assert.equal(wrong.text, "The covering ROAs authorise AS55824, not AS4758. Registry data: different holder: please check.");
  assert.match(ourView([4758, "L", [[4758, "2001:4408:6200::/40", 40]], "length"], 4758).text,
    /AS4758 for 2001:4408:6200::\/40, but this route is more specific/);
  assert.match(ourView([1, "A", [[0, "10.0.0.0/8", 8]], "unknown"], 1).text, /AS0 ROA/);
  assert.match(rovSource({ date: "2026-12-05" }), /via BGPKIT/);
  assert.match(rovSource({ ours: true, rpki_as_of: "2026-12-05T19:03:10+05:30" }), /this project's validator/);
});
