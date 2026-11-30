import json
import tempfile
import unittest
from pathlib import Path

from pipeline import asregions

SAMPLE = """# comments
2|apnic|20261128|89899|19830613|20261127|+1000
apnic|*|asn|*|5|summary
apnic|IN|asn|9583|1|20020801|allocated
apnic|IN|asn|9584|2|20020801|allocated
apnic|JP|asn|173|1|20020801|allocated
apnic|IN|asn|133000|10|20150101|assigned
apnic|AU|asn|1221|1|20020801|allocated
apnic||asn|64000|1|20020801|reserved
apnic|IN|ipv4|1.6.0.0|1024|20020801|allocated
"""


class TestAsRegions(unittest.TestCase):
    def test_parse_merges_consecutive_ranges_per_economy(self):
        got = asregions.parse(SAMPLE)
        self.assertEqual(got["date"], "20261128")
        self.assertEqual(got["cc"]["IN"], [[9583, 3], [133000, 10]])
        self.assertEqual(got["cc"]["JP"], [[173, 1]])
        self.assertEqual(got["asns"], 15)  # reserved and IPv4 rows left out
        self.assertNotIn("", got["cc"])

    def test_build_writes_file_or_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            src, out = Path(d) / "delegated", Path(d) / "out"
            self.assertFalse(asregions.build(src, out))  # missing
            src.write_text(SAMPLE)
            self.assertFalse(asregions.build(src, out))  # too few ASNs to be the real file
            self.assertFalse((out / "apnic.json").exists())
            big = SAMPLE + "".join(f"apnic|CN|asn|{200000 + i}|1|20200101|allocated\n" for i in range(0, 40000, 2))
            src.write_text(big)
            self.assertTrue(asregions.build(src, out))
            doc = json.loads((out / "apnic.json").read_text())
            self.assertEqual(doc["cc"]["IN"], [[9583, 3], [133000, 10]])
            self.assertTrue(doc["built"].endswith("+05:30"))


class TestNir(unittest.TestCase):
    def test_nir_blocks_from_the_extended_file(self):
        lines = ["2|apnic|20261129|9|19830613|20261128|+1000"]
        lines += [f"apnic|IN|asn|{153203 + 100 * i}|100|20200101|allocated|A918EDB2" for i in range(25)]  # IRINN's blocks
        lines += ["apnic|IN|asn|9829|1|20020801|allocated|A9197CED", "apnic|JP|asn|2497|32|20020801|allocated|A91A7381"]
        got = asregions.parse("\n".join(lines))
        self.assertEqual(got["nir"], {"IRINN": [[153203, 2500]]})  # JPNIC has too few records here to be sure
        self.assertNotIn("JPNIC", got["nir"])


class TestNro(unittest.TestCase):
    def test_registry_ranges_from_nro_stats(self):
        text = "\n".join([
            "2|nro|20261128|776791|19821213|20261128|+0000",
            "nro|*|asn|*|117861|summary",
            "iana|ZZ|asn|0|1|20140311|reserved|ietf|iana",
            "arin|US|asn|1|1|20010920|assigned|x|e-stats",
            "arin|US|asn|2|2|20010920|assigned|x|e-stats",
            "ripencc|NL|asn|3333|1|19930901|allocated|x|e-stats",
            "apnic|IN|asn|9829|1|20020801|allocated|x|e-stats",
            "lacnic|BR|asn|28000|1|20020801|available|x|e-stats",
            "arin|US|ipv4|8.0.0.0|16777216|19921201|allocated|x|e-stats",
        ])
        got = asregions.parse_nro(text)
        self.assertEqual(got["date"], "20261128")
        self.assertEqual(got["rir"], {"arin": [[1, 3]], "ripencc": [[3333, 1]], "apnic": [[9829, 1]]})
        self.assertEqual(got["asns"], 5)


if __name__ == "__main__":
    unittest.main()


class TestIxrs(unittest.TestCase):
    DOC = {"data": [
        {"asn": 24029, "name": "NIXI Route Servers", "info_types": ["Route Server"]},
        {"asn": 64500, "name": "Mixed", "info_types": ["NSP", "Route Server"]},
        {"asn": 64501, "name": "Old field", "info_type": "Route Server"},
        {"asn": 64502, "name": "Transit", "info_types": ["NSP"]},
        {"asn": "x", "name": "Bad", "info_types": ["Route Server"]},
    ]}

    def test_route_server_types_only(self):
        self.assertEqual(asregions.parse_ixrs(self.DOC),
                         {"24029": "NIXI Route Servers", "64500": "Mixed", "64501": "Old field"})
        self.assertEqual(asregions.parse_ixrs({}), {})

    def test_build_writes_file_or_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            src, out = Path(d) / "rs.json", Path(d) / "out"
            src.write_text(json.dumps(self.DOC))
            self.assertFalse(asregions.build_ixrs(src, out))  # too few: looks wrong
            self.assertFalse((out / "ixrs.json").exists())
            many = {"data": [{"asn": 1000 + i, "name": f"RS {i}", "info_types": ["Route Server"]} for i in range(400)]}
            src.write_text(json.dumps(many))
            self.assertTrue(asregions.build_ixrs(src, out))
            doc = json.loads((out / "ixrs.json").read_text())
            self.assertEqual(doc["count"], 400)
            self.assertEqual(doc["rs"]["1000"], "RS 0")
            self.assertFalse(asregions.build_ixrs(Path(d) / "missing.json", Path(d) / "out2"))
            src.write_text("not json")
            self.assertFalse(asregions.build_ixrs(src, Path(d) / "out3"))
