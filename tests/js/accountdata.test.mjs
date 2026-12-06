import { test } from "node:test";
import assert from "node:assert/strict";
import { holderOf, liveLogin, ourStatus, pdbSummary, permsText, plural, rovFindings } from "../../site/assets/accountdata.js";

const GROUPS = { match: { name: "Matches what we see", tone: "ok" }, under_declared: { name: "Observed provider not in ASPA", tone: "warn" } };

test("liveLogin keeps only a complete, unexpired sign-in", () => {
  const now = Date.parse("2026-12-05T10:00:00Z");
  const s = { session: "a.b", user: { id: 1 }, expires: "2026-12-05T12:00:00Z" };
  assert.equal(liveLogin(s, now), s);
  assert.equal(liveLogin({ ...s, expires: "2026-12-05T09:59:59Z" }, now), null);
  assert.equal(liveLogin({ ...s, session: undefined }, now), null);
  assert.equal(liveLogin({ ...s, user: undefined }, now), null);
  assert.equal(liveLogin({ ...s, expires: "junk" }, now), null);
  assert.equal(liveLogin(null, now), null);
});

test("permsText: the update bit means the person can edit the network in PeeringDB", () => {
  assert.deepEqual([15, 2, 3, 1, 0, undefined].map(permsText),
    ["Can edit in PeeringDB", "Can edit in PeeringDB", "Can edit in PeeringDB", "Member", "Member", "Member"]);
});

test("pdbSummary picks the shown fields, unique sorted exchanges and facilities, safe website", () => {
  const net = { name: "Example", info_type: "NSP", org_id: 9, irr_as_set: "AS-EX", policy_general: "Open", website: "javascript:x",
    info_prefixes4: "120", info_prefixes6: 30,
    netixlan_set: [{ name: "NIXI Mumbai" }, { name: "DE-CIX Mumbai" }, { name: "NIXI Mumbai" }],
    netfac_set: [{ name: "Equinix MB1", city: "Mumbai" }, { name: "Yotta", city: "" }] };
  assert.deepEqual(pdbSummary(net), { name: "Example", type: "NSP", orgId: 9, irr: "AS-EX", policy: "Open", website: "",
    prefixes4: 120, prefixes6: 30, ixs: ["DE-CIX Mumbai", "NIXI Mumbai"], facs: ["Equinix MB1, Mumbai", "Yotta"] });
  assert.equal(pdbSummary({ website: "https://x.example" }).website, "https://x.example");
  assert.equal(pdbSummary({ info_types: ["NSP", "Content"] }).type, "NSP, Content");
  assert.equal(pdbSummary(undefined), null);
});

test("ourStatus: ASPA group, open findings, ROV counts; null means the file could not be read", () => {
  assert.deepEqual(ourStatus({ group: "match" }, [{}, {}], { alerts: [["invalid"]], loose: [1, 2, 3] }, GROUPS),
    { aspa: "Matches what we see", aspaTone: "ok", open: 2, rovAlerts: 1, loose: 3 });
  assert.deepEqual(ourStatus(undefined, [], undefined, GROUPS),
    { aspa: "No ASPA published", aspaTone: "warn", open: 0, rovAlerts: 0, loose: 0 });
  assert.deepEqual(ourStatus(null, null, null, GROUPS),
    { aspa: "Could not be read", aspaTone: "info", open: null, rovAlerts: null, loose: null });
  assert.equal(ourStatus({ group: "new_group" }, [], {}, GROUPS).aspa, "new_group");
});

test("plural", () => {
  assert.deepEqual([plural(1, "finding"), plural(0, "finding"), plural(1200, "facility", "facilities")],
    ["1 finding", "0 findings", "1,200 facilities"]);
});

test("holderOf: name and whether it is only a registry description; null when not known", () => {
  const names = { as: { 64500: ["Example Telecom", "rdap"], 64501: ["Mumbai", "rdap_descr"] }, prefix: { "192.0.2.0/24": ["Example Ltd", "rex"] } };
  assert.deepEqual(holderOf(names, "as", 64500), { name: "Example Telecom", descr: false });
  assert.deepEqual(holderOf(names, "as", "64501"), { name: "Mumbai", descr: true });
  assert.deepEqual(holderOf(names, "prefix", "192.0.2.0/24"), { name: "Example Ltd", descr: false });
  assert.equal(holderOf(names, "as", 64999), null);
  assert.equal(holderOf({ as: { 1: [null, "rdap"] } }, "as", 1), null);
  assert.equal(holderOf(undefined, "as", 1), null);
});

test("rovFindings: first rows with kind label, ROA ASes and unknown upstreams, and the rest counted", () => {
  const row = (kind, prefix, roa, via) => [kind, prefix, 64500, "asn", "different_holder", 3, "2026-12-06T10:00:00+05:30", roa, via];
  const rov = { alerts: [row("invalid", "192.0.2.0/24", [64501], []), row("forged", "203.0.113.128/25", [], [64999]),
    row("lost", "198.18.0.0/15", [], []), ["invalid", "10.0.0.0/8", 1, "asn", "x", 1, "t"]] };
  assert.deepEqual(rovFindings(rov, 3), { more: 1, items: [
    { kind: "RPKI Invalid", prefix: "192.0.2.0/24", origin: 64500, roa: [64501], via: [] },
    { kind: "Possible forged origin", prefix: "203.0.113.128/25", origin: 64500, roa: [], via: [64999] },
    { kind: "ROA gone", prefix: "198.18.0.0/15", origin: 64500, roa: [], via: [] }] });
  // rows from before the ROA / upstream columns
  assert.deepEqual(rovFindings(rov, 5).items[3], { kind: "RPKI Invalid", prefix: "10.0.0.0/8", origin: 1, roa: [], via: [] });
  assert.deepEqual(rovFindings(undefined), { items: [], more: 0 });
  assert.deepEqual(rovFindings(null), { items: [], more: 0 });
});
