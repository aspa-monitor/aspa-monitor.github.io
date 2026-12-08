import json
import tempfile
import unittest
from pathlib import Path

from pipeline import rpki

MANIFEST = {"schema_version": 1, "generated_at": "2026-12-03T08:04:22+05:30", "as_of": "2026-12-03T08:02:47+05:30",
            "validator": {"name": "rpki-client", "version": "9.9",
                          "trust_anchors": ["afrinic", "apnic", "arin", "lacnic", "ripe"]},
            "counts": {"vrps": 1042356, "aspas": 4448}}


class TestRpkiSummary(unittest.TestCase):
    def test_summary_from_manifest(self):
        doc = rpki.summary_doc(MANIFEST)
        self.assertEqual((doc["aspas"], doc["vrps"], doc["as_of"]), (4448, 1042356, "2026-12-03T08:02:47+05:30"))
        self.assertEqual(doc["validator"], "rpki-client 9.9")
        self.assertEqual(len(doc["trust_anchors"]), 5)
        self.assertEqual(doc["per_ta"], {})  # no meta.json

    def test_per_ta_only_from_the_same_snapshot(self):
        meta = {"as_of": MANIFEST["as_of"], "per_ta": {"apnic": {"aspas": 801}, "ripe": {"aspas": 2457}, "afrinic": {"aspas": 0}}}
        self.assertEqual(rpki.summary_doc(MANIFEST, meta)["per_ta"], {"apnic": 801, "ripe": 2457, "afrinic": 0})
        self.assertEqual(rpki.summary_doc(MANIFEST, {**meta, "as_of": "2026-12-03T07:03:09+05:30"})["per_ta"], {})
        self.assertEqual(rpki.summary_doc(MANIFEST, {**meta, "per_ta": {"apnic": {"aspas": "x"}}})["per_ta"], {})

    def test_missing_wrong_schema_or_bad_count_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            work, out = Path(d) / "work", Path(d) / "out"
            self.assertFalse(rpki.build(work, out))
            self.assertFalse(rpki.build(None, out))
            work.mkdir()
            for bad in ({**MANIFEST, "schema_version": 2}, {**MANIFEST, "counts": {"aspas": 0}},
                        {**MANIFEST, "as_of": None}, {k: v for k, v in MANIFEST.items() if k != "counts"}):
                (work / "manifest.json").write_text(json.dumps(bad))
                self.assertFalse(rpki.build(work, out))
            self.assertFalse((out / "summary.json").exists())
            (work / "manifest.json").write_text(json.dumps(MANIFEST))
            self.assertTrue(rpki.build(work, out))
            self.assertEqual(json.loads((out / "summary.json").read_text())["aspas"], 4448)


class TestRpkiCustomers(unittest.TestCase):
    ASPAS = {"schema_version": 1, "as_of": MANIFEST["as_of"], "count": 3, "aspas": [
        {"customer_asn": 148000, "providers": [9829, 9885], "tas": ["apnic"]},
        {"customer_asn": 17747, "providers": [9885], "tas": ["apnic"]},
        {"customer_asn": 174, "providers": [0], "tas": ["arin"]}]}

    def test_reverse_index_sharded_by_provider(self):
        m = {**MANIFEST, "counts": {**MANIFEST["counts"], "aspas": 3}}
        shards = rpki.customer_shards(self.ASPAS, m)
        self.assertEqual(sorted(shards), [29, 85])
        self.assertEqual(shards[85]["customers"]["9885"], [[17747, ["apnic"]], [148000, ["apnic"]]])
        self.assertEqual(shards[29]["customers"], {"9829": [[148000, ["apnic"]]]})  # AS0 is not a provider
        self.assertEqual(shards[85]["as_of"], MANIFEST["as_of"])

    def test_other_snapshot_or_count_is_refused(self):
        m = {**MANIFEST, "counts": {**MANIFEST["counts"], "aspas": 3}}
        with self.assertRaises(ValueError):
            rpki.customer_shards({**self.ASPAS, "as_of": "2026-12-03T07:03:09+05:30"}, m)
        with self.assertRaises(ValueError):
            rpki.customer_shards(self.ASPAS, MANIFEST)  # manifest says 4448
        with tempfile.TemporaryDirectory() as d:
            self.assertFalse(rpki.build_customers(Path(d), Path(d) / "out"))


class TestRpkiAspas(unittest.TestCase):
    def test_per_customer_shards_with_history(self):
        m = {**MANIFEST, "counts": {**MANIFEST["counts"], "aspas": 2}}
        aspas = {"schema_version": 1, "as_of": MANIFEST["as_of"], "count": 2, "aspas": [
            {"customer_asn": 14789, "providers": [13335, 174], "tas": ["arin"]},
            {"customer_asn": 17747, "providers": [0], "tas": ["apnic"]}]}
        history = {"customers": {
            "14789": {"first_seen": "2026-04-27T05:38:15+05:30", "last_change": "2026-12-08T06:02:59+05:30", "present": True},
            "6989": {"first_seen": "2026-10-01T00:00:00+05:30", "last_seen": "2026-11-01T00:00:00+05:30", "present": False}}}
        shards = rpki.aspa_shards(aspas, m, history)
        self.assertEqual(shards[89]["aspas"]["14789"], {"providers": [174, 13335], "tas": ["arin"],
                         "first_seen": "2026-04-27T05:38:15+05:30", "last_change": "2026-12-08T06:02:59+05:30"})
        self.assertEqual(shards[47]["aspas"]["17747"]["first_seen"], None)  # not in the history
        self.assertEqual(shards[89]["withdrawn"], {"6989": "2026-11-01T00:00:00+05:30"})
        self.assertEqual(rpki.aspa_shards(aspas, m)[89]["withdrawn"], {})  # no history: no dates, nothing withdrawn
        with self.assertRaises(ValueError):
            rpki.aspa_shards(aspas, MANIFEST)  # manifest says 4448

    def test_every_shard_file_written(self):
        with tempfile.TemporaryDirectory() as d:
            work, out = Path(d) / "w", Path(d) / "o"
            work.mkdir()
            m = {**MANIFEST, "counts": {**MANIFEST["counts"], "aspas": 1}}
            (work / "manifest.json").write_text(json.dumps(m))
            (work / "aspas.json").write_text(json.dumps({"schema_version": 1, "as_of": m["as_of"], "count": 1,
                                                          "aspas": [{"customer_asn": 5, "providers": [7], "tas": ["ripe"]}]}))
            self.assertTrue(rpki.build_aspas(work, out))
            self.assertEqual(len(list((out / "aspas").glob("*.json"))), 100)
            self.assertEqual(json.loads((out / "aspas" / "39.json").read_text())["aspas"], {})


if __name__ == "__main__":
    unittest.main()
