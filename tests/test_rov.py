import gzip
import json
import tempfile
import unittest
from pathlib import Path

from pipeline import rov

AS_OF = "2026-12-05T17:45:00+05:30"
MANIFEST = {"schema_version": 1, "as_of": AS_OF, "generated_at": AS_OF, "feeds_total": 3,
            "inputs": {"rpki_as_of": "2026-12-05T17:30:00+05:30"},
            "counts": {"routes": 10, "routes_by_state": {"valid": 5, "valid_by_max_length": 1, "notfound": 2, "invalid": 2},
                       "invalid_by_reason": {"asn": 1, "length": 1}, "loose": {"loose": 2, "loose_asns": 2}}}
INVALIDS = {"schema_version": 1, "as_of": AS_OF, "inputs": {"feeds": ["f0", "f1", "f2"]}, "invalid_routes": [
    {"prefix": "192.0.2.0/24", "origin": 64500, "reason": "asn", "rir": "apnic", "cc": "IN", "holder_check": "different_holder",
     "feeds": ["f2", "f0"], "vrps": [[64501, "192.0.2.0/23", 23]], "upstreams": [64510], "aspa": False},
    {"prefix": "198.51.100.0/25", "origin": 64501, "reason": "length", "rir": "ripencc", "cc": "NL", "holder_check": "odd",
     "feeds": ["f1", "gone"], "vrps": [[64501, "198.51.100.0/24", 24]], "upstreams": [], "aspa": True}]}
LOOSE = {"schema_version": 1, "loose_roas": [
    {"asn": 64501, "prefix": "203.0.113.0/24", "max_length": 26, "tas": ["apnic"], "cc": "IN", "status": "unannounced",
     "exposed_share": 1.0, "exposed_blocks": 4, "exposed": ["203.0.113.0/24"], "aspa": True},
    {"asn": 64601, "prefix": "2001:db8::/32", "max_length": 48, "tas": ["apnic"], "cc": "IN", "status": "exposed",
     "exposed_share": 0.5, "exposed_blocks": 32768, "exposed": ["2001:db8:8000::/33"], "aspa": False}]}
ALERTS = {"schema_version": 1, "counts": {"open_by_kind": {"invalid": 1, "lost": 1}}, "open": [
    {"kind": "invalid", "prefix": "192.0.2.0/24", "origin": 64500, "asns": [64500, 64501], "feeds": 2, "rir": "apnic",
     "since": AS_OF, "reason": "asn", "holder_check": "different_holder"},
    {"kind": "lost", "prefix": "198.18.0.0/15", "origin": 64700, "asns": [64700], "feeds": 3, "rir": "arin", "since": AS_OF}],
    "events": [{"id": "invalid|192.0.2.0/24|64500|opened|202612051745", "type": "opened", "at": AS_OF, "kind": "invalid",
                "prefix": "192.0.2.0/24", "origin": 64500, "asns": [64500, 64501], "feeds": 2, "feeds_total": 3,
                "feed_names": ["f0", "f2"], "rir": "apnic", "reason": "asn"}]}
HOLDERS = {"schema_version": 1, "generated_at": AS_OF, "source": "RDAP",
           "asns": {"64500": {"name": "Example Telecom", "rir": "apnic", "src": "rdap"},
                    "64501": {"name": "Example Ltd", "rir": "apnic", "src": "rex"},
                    "64700": {"name": None, "rir": "arin", "src": "rdap"}},
           "blocks": {"192.0.2.0/23": {"name": "Example Ltd", "rir": "apnic", "src": "rdap"},
                      "198.18.0.0/15": {"name": "Mumbai", "rir": "arin", "src": "rdap_descr"}},
           "prefixes": {"192.0.2.0/24": "192.0.2.0/23", "198.18.0.0/15": "198.18.0.0/15"}}
ALERTS["open"][0]["vrps"] = [[64501, "192.0.2.0/23", 23], [64500, "192.0.2.0/23", 23]]
ALERTS["open"].append({"kind": "forged", "prefix": "203.0.113.128/25", "origin": 64501, "asns": [64501], "feeds": 1,
                       "rir": "apnic", "since": AS_OF, "vrps": [[64501, "203.0.113.0/24", 26]], "upstreams": [64999],
                       "unknown_upstreams": [64999]})


class RovTest(unittest.TestCase):
    def test_summary_rows(self):
        s = rov.summary_doc(MANIFEST, INVALIDS, LOOSE, ALERTS)
        self.assertEqual(s["fields"][:3], ["prefix", "origin", "reason"])
        self.assertEqual(s["invalid"][0][:7], ["192.0.2.0/24", 64500, "asn", "apnic", "IN", "different_holder", [0, 2]])
        self.assertEqual(s["invalid"][1][5], "unknown")  # holder check not known -> unknown
        self.assertEqual(s["invalid"][1][6], [1])  # feed not in the list dropped
        self.assertEqual(s["loose"], [["apnic", "IN", "exposed", 1, 0], ["apnic", "IN", "unannounced", 1, 1]])
        self.assertEqual(s["alerts"], [["forged", "apnic", 1], ["invalid", "apnic", 1], ["lost", "arin", 1]])
        self.assertEqual(s["rpki_as_of"], "2026-12-05T17:30:00+05:30")

    def test_wrong_run_refused(self):
        with self.assertRaises(ValueError):
            rov.summary_doc(MANIFEST, {**INVALIDS, "as_of": "2026-12-05T16:45:00+05:30"}, LOOSE, ALERTS)
        with self.assertRaises(ValueError):
            rov.summary_doc({**MANIFEST, "schema_version": 2}, INVALIDS, LOOSE, ALERTS)

    def test_asn_docs(self):
        b = rov.asn_docs(LOOSE, ALERTS)
        a = b[64501 % 100]["64501"]
        self.assertEqual(a["loose"][0][:3], ["203.0.113.0/24", 26, "unannounced"])
        self.assertEqual([x[0] for x in a["alerts"]], ["invalid", "forged"])  # the VRP holder gets the invalid alert too
        self.assertEqual(b[0]["64700"]["alerts"][0][0], "lost")
        self.assertEqual(a["alerts"][0][7:], [[64501], []])   # ROA ASes other than the origin; no unknown upstream
        self.assertEqual(a["alerts"][1][7:], [[], [64999]])
        self.assertNotIn("names", a)   # no holder_names.json: no names

    def test_holder_names(self):
        b = rov.asn_docs(LOOSE, ALERTS, HOLDERS)
        self.assertEqual(b[0]["64500"]["names"], {
            "as": {"64500": ["Example Telecom", "rdap"], "64501": ["Example Ltd", "rex"]},
            "prefix": {"192.0.2.0/24": ["Example Ltd", "rdap"]}})   # prefix -> its block's holder
        # null name and unknown AS 64999 left out; a registry description keeps its src
        self.assertEqual(b[0]["64700"]["names"], {"prefix": {"198.18.0.0/15": ["Mumbai", "rdap_descr"]}})
        self.assertNotIn("names", b[1]["64601"])   # loose ROAs only, AS not in holder_names
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            self.assertIsNone(rov.load_holders(t))
            self.assertIsNone(rov.load_holders(None))
            (t / "holder_names.json").write_text(json.dumps({**HOLDERS, "schema_version": 2}))
            self.assertIsNone(rov.load_holders(t))
            (t / "holder_names.json").write_text(json.dumps({**HOLDERS, "blocks": None}))
            self.assertIsNone(rov.load_holders(t))
            (t / "holder_names.json").write_text(json.dumps(HOLDERS))
            self.assertEqual(rov.load_holders(t)["asns"]["64500"]["name"], "Example Telecom")

    def test_loose_lists(self):
        d = rov.loose_docs(LOOSE, AS_OF)
        self.assertEqual(sorted(d), list(rov.TAS))
        self.assertEqual(d["apnic"]["fields"][:4], ["asn", "prefix", "max_length", "status"])
        # IPv4 first, then IPv6; most exposed blocks first within each
        self.assertEqual([r[1] for r in d["apnic"]["rows"]], ["203.0.113.0/24", "2001:db8::/32"])
        self.assertEqual(d["apnic"]["rows"][0][6:], [1, "IN"])
        self.assertEqual(d["arin"]["rows"], [])

    def test_route_blocks_and_rows(self):
        self.assertEqual(rov.route_block("103.129.0.0/24"), ("v4", "678-10"))   # 103.128/10, as the page names it
        self.assertEqual(rov.route_block("103.0.0.0/8"), ("v4", "root"))
        self.assertEqual(rov.route_block("2001:db8::/32"), ("v6", "20010"))
        self.assertEqual(rov.route_block("2001::/16"), ("v6", "root"))
        tsv = ("prefix\torigin_asn\tstate\tdetail\tfeeds\n192.0.2.0/24\t64500\tinvalid\tasn\t2\n"
               "192.0.2.0/24\t64501\tvalid\t\t3\n198.51.100.0/25\t64501\tinvalid\tlength\t1\n"
               "203.0.113.0/24\t64502\tvalid\tmax_length\t5\n2001:db8::/32\t64503\tnotfound\t\t1\n")
        b = rov.route_docs(tsv, INVALIDS)
        self.assertEqual(b[("v4", rov.route_block("192.0.2.0/24")[1])]["192.0.2.0/24"],
                         [[64500, "A", [[64501, "192.0.2.0/23", 23]], "different_holder"], [64501, "V"]])
        self.assertEqual(b[("v4", rov.route_block("198.51.100.0/25")[1])]["198.51.100.0/25"][0][3], "unknown")
        self.assertEqual(b[("v4", rov.route_block("203.0.113.0/24")[1])]["203.0.113.0/24"], [[64502, "M"]])
        self.assertEqual(b[("v6", "20010")]["2001:db8::/32"], [[64503, "N"]])
        with self.assertRaises(ValueError):
            rov.route_docs("prefix\torigin_asn\tstate\tdetail\tfeeds\n1.0.0.0/24\t1\tweird\t\t1\n", INVALIDS)

    def test_alerts_doc(self):
        d = rov.alerts_doc(ALERTS)
        self.assertEqual(d["open_by_rir"]["apnic"], {"open": 2, "asns": 2, "by_kind": {"invalid": 1, "forged": 1}})
        self.assertNotIn("feed_names", d["events"][0])
        with self.assertRaises(ValueError):
            rov.check_alerts({**ALERTS, "events": [{**ALERTS["events"][0], "type": "odd"}]})
        with tempfile.TemporaryDirectory() as t:
            self.assertIsNone(rov.load_alerts(Path(t)))
            (Path(t) / "rov_alerts.json").write_text(json.dumps(ALERTS))
            self.assertEqual(len(rov.load_alerts(Path(t))["open"]), 3)

    def test_build_and_missing(self):
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            work, out = t / "work", t / "out"
            self.assertFalse(rov.build(work, out))
            self.assertFalse(out.exists())
            work.mkdir()
            (work / "manifest.json").write_text(json.dumps(MANIFEST))
            (work / "rov_invalids.json.gz").write_bytes(gzip.compress(json.dumps(INVALIDS).encode()))
            (work / "loose_roas.json.gz").write_bytes(gzip.compress(json.dumps(LOOSE).encode()))
            (work / "rov_alerts.json").write_text(json.dumps(ALERTS))
            self.assertTrue(rov.build(work, out))
            self.assertEqual(len(list((out / "asn").glob("*.json"))), rov.BUCKETS)
            self.assertIn("64601", json.loads((out / "asn" / "1.json").read_text()))
            self.assertNotIn("names", json.loads((out / "asn" / "0.json").read_text())["64500"])
            (work / "holder_names.json").write_text("{not json")   # a bad optional file: built without names
            self.assertTrue(rov.build(work, out))
            (work / "holder_names.json").write_text(json.dumps(HOLDERS))
            self.assertTrue(rov.build(work, out))
            self.assertEqual(json.loads((out / "asn" / "0.json").read_text())["64500"]["names"]["as"]["64500"],
                             ["Example Telecom", "rdap"])
            self.assertEqual(len(json.loads((out / "alerts.json").read_text())["events"]), 1)
            self.assertEqual(len(json.loads((out / "loose" / "apnic.json").read_text())["rows"]), 2)
            self.assertFalse((out / "routes").exists())   # no rov_routes.tsv.gz: no route blocks, the rest is built
            (work / "rov_routes.tsv.gz").write_bytes(gzip.compress(b"prefix\torigin_asn\tstate\tdetail\tfeeds\n192.0.2.0/24\t64500\tinvalid\tasn\t2\n"))
            self.assertTrue(rov.build(work, out))
            blk = json.loads((out / "routes" / "v4" / f"{rov.route_block('192.0.2.0/24')[1]}.json").read_text())
            self.assertEqual(blk["routes"]["192.0.2.0/24"][0][:2], [64500, "A"])
            self.assertFalse(rov.build(None, t / "out2"))


if __name__ == "__main__":
    unittest.main()
