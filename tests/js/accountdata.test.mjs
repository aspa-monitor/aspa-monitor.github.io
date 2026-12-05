import { test } from "node:test";
import assert from "node:assert/strict";
import { liveLogin, ourStatus, pdbSummary, permsText, plural } from "../../site/assets/accountdata.js";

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
