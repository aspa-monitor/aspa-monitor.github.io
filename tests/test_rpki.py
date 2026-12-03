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


if __name__ == "__main__":
    unittest.main()
