import { test } from "node:test";
import assert from "node:assert/strict";
import { durationText, eventCounts, feedPath, filterEvents, hoursBetween, kindsText, mergeEvents, openCounts, parseAsn,
  pickKinds, rovOpenCounts }
  from "../../site/assets/alertsdata.js";

const events = [
  { type: "opened", customer: 7642, provider: 174, rir: "apnic", at: "2026-12-04T10:20:00+05:30" },
  { type: "cleared", customer: 21034, provider: 3257, rir: "ripencc", at: "2026-12-04T09:20:00+05:30" },
  { type: "opened", customer: 21034, provider: 7642, rir: "ripencc", at: "2026-12-04T08:20:00+05:30" },
];

test("parseAsn takes AS numbers with or without AS", () => {
  assert.deepEqual(["AS7642", "as 7642", " 7642 ", "0", "AS", "12x", "", null, "4294967296"].map(parseAsn),
    [7642, 7642, 7642, null, null, null, null, null, null]);
});

test("filterEvents by registry, kind and AS (either side), order kept", () => {
  assert.deepEqual(filterEvents(events).map((e) => e.customer), [7642, 21034, 21034]);
  assert.deepEqual(filterEvents(events, { rir: "ripencc" }).map((e) => e.type), ["cleared", "opened"]);
  assert.deepEqual(filterEvents(events, { kind: "opened" }).map((e) => e.customer), [7642, 21034]);
  assert.deepEqual(filterEvents(events, { asn: 7642 }).map((e) => e.provider), [174, 7642]);
  assert.deepEqual(filterEvents(events, { rir: "arin" }), []);
});

test("counts", () => {
  assert.deepEqual(eventCounts(events), { opened: 2, cleared: 1, customers: 2 });
  const open = [{ customer: 1, rir: "apnic", fading: false }, { customer: 1, rir: "apnic", fading: true },
    { customer: 2, rir: "arin", fading: false }];
  assert.deepEqual(openCounts(open), { open: 3, customers: 2, fading: 1 });
  assert.deepEqual(openCounts(open, "apnic"), { open: 2, customers: 1, fading: 1 });
});

test("durations and feed paths", () => {
  assert.equal(hoursBetween("2026-12-03T13:50:00+05:30", "2026-12-03T20:45:00+05:30"), 6);
  assert.deepEqual([0, 47, 48, 100].map(durationText), ["0 h", "47 h", "2 days", "4 days"]);
  assert.equal(feedPath(null), "/alerts/feed.xml");
  assert.equal(feedPath(7642), "/alerts/AS7642.xml");
});

test("AS lists for the email form", async () => {
  const { parseAsnList, asnListText } = await import("../../site/assets/alertsdata.js");
  assert.deepEqual(parseAsnList("9885, AS148000 as 7642;9885"), { asns: [7642, 9885, 148000], bad: [] });
  assert.deepEqual(parseAsnList("AS0 foo 12"), { asns: [12], bad: ["AS0", "foo"] });
  assert.deepEqual(parseAsnList(""), { asns: [], bad: [] });
  assert.equal(asnListText([9885, 148000]), "AS9885, AS148000");
});

test("pickKinds keeps known kinds in a fixed order", () => {
  assert.deepEqual(pickKinds(["rov", "x", "aspa", "rov"]), ["aspa", "rov"]);
  assert.deepEqual(pickKinds(["rov"]), ["rov"]);
  assert.deepEqual(pickKinds([]), []);
  assert.deepEqual(pickKinds(undefined), []);
});

test("kindsText names the chosen kinds, ASPA when none is known", () => {
  assert.equal(kindsText(["rov", "aspa"]), "ASPA and ROV alerts");
  assert.equal(kindsText(["rov"]), "ROV alerts");
  assert.equal(kindsText(["aspa"]), "ASPA alerts");
  assert.equal(kindsText(undefined), "ASPA alerts");
});

test("ASPA and ROV events merged, newest first, filtered by type and any AS concerned", () => {
  const rov = [{ type: "opened", at: "2026-12-05T18:21:46+05:30", kind: "invalid", prefix: "192.0.2.0/24", origin: 64500,
    asns: [64500, 7642], rir: "apnic" }];
  const all = mergeEvents(events, rov);
  assert.equal(all[0].source, "rov");
  assert.equal(all.length, events.length + 1);
  assert.deepEqual(filterEvents(all, { source: "rov" }).map((e) => e.prefix), ["192.0.2.0/24"]);
  assert.equal(filterEvents(all, { source: "aspa" }).length, events.length);
  assert.equal(filterEvents(all, { asn: 64500 }).length, 1);
  assert.equal(filterEvents(all, { asn: 7642, source: "rov" }).length, 1); // the ROA's AS
  assert.equal(eventCounts(filterEvents(all, { source: "rov" })).customers, 1);
  assert.equal(filterEvents(events, { source: "aspa" }).length, events.length); // untagged = ASPA
});

test("rovOpenCounts per registry", () => {
  const by = { apnic: { open: 5, asns: 3 }, arin: { open: 2, asns: 1 } };
  assert.deepEqual(rovOpenCounts(by, "apnic"), { open: 5, asns: 3 });
  assert.deepEqual(rovOpenCounts(by, "all"), { open: 7, asns: 4 });
  assert.deepEqual(rovOpenCounts(null, "apnic"), { open: 0, asns: 0 });
});
