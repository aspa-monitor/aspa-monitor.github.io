import gzip
import json
import tempfile
import unittest
from pathlib import Path

from pipeline import validation

RAW = {"schema_version": 1, "generated_at": "2026-11-28T20:13:01+05:30", "as_of": "2026-11-28T19:45:00+05:30",
       "feeds_total": 16, "counts": {"paths_verified": 2488137},
       "invalid_pairs": [
           {"customer": 151704, "provider": 153759, "side": "peer", "invalid_paths": 879, "routes": 5589, "feeds": 1,
            "first_observed": "2026-11-28T20:13:01+05:30", "customer_cc": "IN", "customer_rir": "apnic"},
           {"customer": 153292, "provider": 140148, "side": "origin", "invalid_paths": 15, "routes": 28, "feeds": 9,
            "first_observed": "2026-11-28T20:13:01+05:30", "customer_cc": "IN", "customer_rir": "apnic"},
           {"customer": 58717, "provider": 153759, "side": "origin", "invalid_paths": 762, "routes": 5163, "feeds": 1,
            "first_observed": "2026-11-28T20:13:01+05:30", "customer_cc": "BD", "customer_rir": "apnic"},
       ]}


class TestValidationPairs(unittest.TestCase):
    def test_keeps_origin_side_sorted_by_invalid_paths(self):
        doc = validation.pairs_doc(RAW)
        self.assertEqual([p[0] for p in doc["pairs"]], [58717, 153292])  # the peer-side pair is left out
        self.assertEqual(doc["pairs"][1], [153292, 140148, 15, 28, 9, "2026-11-28T20:13:01+05:30", "IN", "apnic"])
        self.assertEqual(doc["fields"][6:], ["customer_cc", "customer_rir"])
        self.assertEqual((doc["pairs_total"], doc["feeds_total"], doc["paths_verified"]), (3, 16, 2488137))

    def test_unknown_schema_or_missing_file_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            work, out = Path(d) / "work", Path(d) / "out"
            self.assertFalse(validation.build(work, out))
            work.mkdir()
            (work / "invalid_pairs.json.gz").write_bytes(gzip.compress(json.dumps({**RAW, "schema_version": 2}).encode()))
            self.assertFalse(validation.build(work, out))
            self.assertFalse((out / "invalid_pairs.json").exists())
            (work / "invalid_pairs.json.gz").write_bytes(gzip.compress(json.dumps(RAW).encode()))
            self.assertTrue(validation.build(work, out))
            self.assertEqual(len(json.loads((out / "invalid_pairs.json").read_text())["pairs"]), 2)


HYGIENE = {"schema_version": 1, "generated_at": "2026-11-28T20:13:01+05:30", "as_of": "2026-11-28T19:45:00+05:30",
           "feeds_total": 16, "evidence_thresholds": {"strong": 0.667, "partial": 0.25},
           "inputs": {"caida_citation": "The CAIDA AS Relationships Dataset, 2026-11, https://www.caida.org/catalog/datasets/as-relationships/",
                      "caida_file": "20261101.as-rel2", "ris_as_of": "2026-11-28T19:45:00+05:30",
                      "rpki_as_of": "2026-11-28T20:03:01+05:30", "aspa_history_as_of": None},
           "counts": {}, "asns": [
               {"asn": 141476, "rir": "apnic", "cc": "IN", "tas": ["apnic"], "group": "under_declared", "evidence": "partial",
                "declared": [{"asn": 9829, "rel": "provider", "seen": True}],
                "observed": [{"asn": 9829, "rel": "provider", "declared": True, "routes": 23, "share": 0.5349, "feeds": 15,
                              "evidence": "strong", "first_observed": "2026-11-28T20:08:08+05:30"},
                             {"asn": 45117, "rel": "provider", "declared": False, "routes": 20, "share": 0.4651, "feeds": 10,
                              "evidence": "partial", "first_observed": "2026-11-28T20:08:08+05:30"}],
                "missing": [45117], "missing_unknown_rel": [], "declared_not_seen": [], "origin_routes": 43, "aspa": None},
               {"asn": 3333, "rir": "ripencc", "cc": "NL", "tas": ["ripencc"], "group": "match", "evidence": None,
                "declared": [], "observed": [], "missing": [], "missing_unknown_rel": [], "declared_not_seen": [],
                "origin_routes": 5, "aspa": None}]}


class TestHygiene(unittest.TestCase):
    def test_summary_rows_missing_details_and_shards(self):
        summary, buckets = validation.hygiene_docs(HYGIENE)
        self.assertEqual(summary["asns"][0], [141476, "apnic", "IN", "under_declared", "partial", 1, 2])
        self.assertEqual(summary["missing"], {"141476": [[45117, 10, 0.4651, "partial", "2026-11-28T20:08:08+05:30"]]})
        self.assertIn("CAIDA", summary["inputs"]["caida_citation"])
        self.assertEqual(buckets[76]["141476"]["origin_routes"], 43)
        self.assertEqual(buckets[33]["3333"]["group"], "match")

    def test_citation_is_required_and_files_written(self):
        with self.assertRaises(ValueError):
            validation.hygiene_docs({**HYGIENE, "inputs": {}})
        with tempfile.TemporaryDirectory() as d:
            work, out = Path(d) / "work", Path(d) / "out"
            work.mkdir()
            (work / "hygiene.json.gz").write_bytes(gzip.compress(json.dumps(HYGIENE).encode()))
            self.assertTrue(validation.build_hygiene(work, out))
            self.assertTrue((out / "hygiene" / "summary.json").exists())
            self.assertEqual(len(list((out / "hygiene" / "asn").glob("*.json"))), 100)


class TestPairDetails(unittest.TestCase):
    PAIRS = {"as_of": "2026-11-28T20:45:00+05:30",
             "pairs": [[58717, 153759, 2, 3, 1, None, "BD", "apnic"], [153292, 140148, 1, 1, 1, None, "IN", "apnic"]]}
    RAW = {"schema_version": 1, "as_of": "2026-11-28T20:45:00+05:30", "side": "origin", "pairs": {
        "58717-153759": {"paths": [{"path": "151704 153759 58717 24342", "routes": 2, "feeds": ["route-views8_AS151704"]},
                                   {"path": "151704 153759 58717", "routes": 1, "feeds": ["route-views8_AS151704"]}],
                         "routes": [["115.127.0.0/17", "route-views8_AS151704", 0], ["115.127.0.0/18", "route-views8_AS151704", 0],
                                    ["103.1.0.0/24", "route-views8_AS151704", 1]]},
        "153292-140148": {"paths": [{"path": "174 140148 153292", "routes": 1, "feeds": ["route-views8_AS174"]}],
                          "routes": [["1.2.3.0/24", "route-views8_AS174", 0]]}}}

    def test_sharded_by_customer_and_checked_against_pairs(self):
        b = validation.details_docs(self.RAW, self.PAIRS, 0)
        self.assertEqual(sorted(b), [17, 92])
        self.assertEqual(b[17]["pairs"]["58717-153759"]["paths"][0], ["151704 153759 58717 24342", 2, ["route-views8_AS151704"]])
        self.assertEqual(len(b[92]["pairs"]["153292-140148"]["routes"]), 1)

    def test_breadth_counts_and_order(self):
        b = validation.details_docs(self.RAW, self.PAIRS, 0)
        pairs = validation.add_breadth({**self.PAIRS, "fields": list(validation.FIELDS)}, b)
        self.assertEqual(pairs["fields"][-2:], ["prefixes", "origins"])
        by = {(p[0], p[1]): p for p in pairs["pairs"]}
        self.assertEqual(by[(58717, 153759)][-2:], [3, 2])  # 3 distinct prefixes; origins 24342 and 58717
        self.assertEqual(by[(153292, 140148)][-2:], [1, 1])
        self.assertEqual(pairs["pairs"][0][0], 58717)  # most prefixes first

    def test_prefix_counts_kept_only_when_sane(self):
        raw = json.loads(json.dumps(self.RAW))
        raw["pairs"]["58717-153759"]["prefixes"] = {"115.127.0.0/17": [4, 3], "115.127.0.0/18": [1, 1], "103.1.0.0/24": [2, 1]}
        b = validation.details_docs(raw, self.PAIRS, 0)
        self.assertEqual(b[17]["pairs"]["58717-153759"]["prefixes"]["115.127.0.0/17"], [4, 3])
        self.assertNotIn("prefixes", b[92]["pairs"]["153292-140148"])  # not provided for this pair
        self.assertNotIn("prefixes", validation.details_docs(raw, self.PAIRS, 0, 2)[17]["pairs"]["58717-153759"])  # their check failed
        raw["pairs"]["58717-153759"]["prefixes"]["103.1.0.0/24"] = [1, 2]  # invalid > seen
        self.assertNotIn("prefixes", validation.details_docs(raw, self.PAIRS, 0)[17]["pairs"]["58717-153759"])

    def test_refused_when_mismatched_or_not_matching_the_pairs(self):
        with self.assertRaises(ValueError):
            validation.details_docs(self.RAW, self.PAIRS, 1)  # aspa-validation's own check failed
        with self.assertRaises(ValueError):
            validation.details_docs(self.RAW, {**self.PAIRS, "as_of": "2026-11-28T19:45:00+05:30"}, 0)  # other run
        with self.assertRaises(ValueError):
            bad = {"as_of": self.PAIRS["as_of"], "pairs": [[58717, 153759, 5, 3, 1, None, "BD", "apnic"]]}
            validation.details_docs(self.RAW, bad, 0)  # counts differ


if __name__ == "__main__":
    unittest.main()
