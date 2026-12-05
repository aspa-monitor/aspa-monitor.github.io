import json
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from pipeline import alerts

A = "{http://www.w3.org/2005/Atom}"
OPENED = {"id": "7642-174-opened-202612031350", "type": "opened", "at": "2026-12-03T14:20:00+05:30",
          "as_of": "2026-12-03T13:50:00+05:30", "customer": 7642, "provider": 174, "evidence": "partial", "feeds": 6,
          "feeds_total": 17, "share": 0.25, "as0": False, "rir": "apnic", "cc": "IN"}
CLEARED = {**OPENED, "id": "7642-174-cleared-202612032045", "type": "cleared", "at": "2026-12-03T21:20:00+05:30",
           "as_of": "2026-12-03T20:45:00+05:30", "reason": "added_to_aspa", "since": "2026-12-03T14:20:00+05:30"}
DOC = {"schema_version": 1, "generated_at": "2026-12-04T13:20:00+05:30", "as_of": "2026-12-04T12:45:00+05:30",
       "seeded_at": "2026-12-01T10:20:00+05:30", "run_key": "x", "feeds": ["a"], "feeds_total": 19, "rules": {"keep_days": 30},
       "counts": {"open": 2}, "run": {}, "pending": {"1-2": 1},
       "open": [{"customer": 4492, "provider": 4601, "evidence": "strong", "feeds": 16, "share": 1.0,
                 "routes": 28, "as0": True, "rir": "ripencc", "cc": "GR", "since": "2026-11-28T20:08:08+05:30",
                 "fading": False, "seeded": True}],
       "events": [CLEARED, OPENED]}
NAMES = {7642: "ALI-AS - Example Net, IN", 174: "COGENT-174 - Cogent Communications, US", 4492: "ASPA-INVALID Someone"}


class TestAlerts(unittest.TestCase):
    def test_short_name_matches_the_page_rule(self):
        self.assertEqual([alerts.short_name(n) for n in NAMES.values()],
                         ["Example Net", "Cogent Communications", "ASPA-INVALID Someone"])
        self.assertEqual(alerts.short_name(None), "")

    def test_clip_name_matches_the_page_rule(self):
        self.assertEqual(alerts.clip_name("DHIVEHI RAAJJEYGE GULHUN PLC"), "DHIVEHI RAAJJEYGE GULHUN PLC")
        self.assertEqual(alerts.clip_name("Telekomunikasi Indonesia International"), "Telekomunikasi Indonesia…")

    def test_feeds_per_as_and_all(self):
        files = alerts.feeds(DOC, {7642, 4492, 64500}, NAMES, {})
        self.assertEqual(sorted(files), ["AS4492.xml", "AS64500.xml", "AS7642.xml", "feed.xml"])
        for xml in files.values():
            ET.fromstring(xml)   # well-formed
        all_ = ET.fromstring(files["feed.xml"])
        titles = [e.find(A + "title").text for e in all_.iter(A + "entry")]
        self.assertEqual(titles, ["Cleared: AS7642 Example Net: AS174 Cogent Communications now listed in the ASPA",
                                  "AS7642 Example Net: provider AS174 Cogent Communications seen, not in its ASPA"])
        self.assertEqual(all_.find(A + "updated").text, CLEARED["at"])
        ids = [e.find(A + "id").text for e in all_.iter(A + "entry")]
        self.assertEqual(ids[1], f"{alerts.TAG}alert/7642-174-opened-202612031350")
        self.assertIn("starts empty", all_.find(A + "subtitle").text)   # only the all-ASes feed says so
        self.assertNotIn("starts empty", ET.fromstring(files["AS7642.xml"]).find(A + "subtitle").text)

    def test_open_findings_from_before_the_window_are_entries(self):
        files = alerts.feeds(DOC, {4492}, NAMES, {"4601": "x"})
        f = ET.fromstring(files["AS4492.xml"])
        (entry,) = f.iter(A + "entry")
        self.assertIn("open since 2026-11-28", entry.find(A + "title").text)
        self.assertEqual(entry.find(A + "updated").text, "2026-11-28T20:08:08+05:30")
        body = entry.find(A + "content").text
        self.assertIn("lists only AS0", body)
        self.assertIn("IX route server", body)
        self.assertIn("/hygiene/#asn=4492", body)
        self.assertEqual(f.find(A + "updated").text, "2026-11-28T20:08:08+05:30")

    def test_empty_feed_for_an_aspa_without_findings(self):
        f = ET.fromstring(alerts.feeds(DOC, {64500}, {}, {})["AS64500.xml"])
        self.assertEqual(list(f.iter(A + "entry")), [])
        self.assertEqual(f.find(A + "updated").text, DOC["seeded_at"])
        self.assertEqual(f.find(A + "title").text, "ASPA Monitor: ASPA alerts for AS64500")

    def test_build_writes_page_data_without_state(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "work").mkdir()
            (d / "work" / "alerts.json").write_text(json.dumps(DOC))
            self.assertTrue(alerts.build(d / "work", d / "data", d / "site", NAMES, {}, {7642}))
            page = json.loads((d / "data" / "alerts.json").read_text())
            self.assertNotIn("pending", page)
            self.assertEqual(len(page["events"]), 2)
            self.assertTrue((d / "site" / "alerts" / "AS7642.xml").exists())

    def test_missing_or_bad_file_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            self.assertFalse(alerts.build(d, d / "data", d / "site", {}, {}, set()))
            (d / "alerts.json").write_text(json.dumps({**DOC, "schema_version": 2}))
            self.assertFalse(alerts.build(d, d / "data", d / "site", {}, {}, set()))
            (d / "alerts.json").write_text(json.dumps({**DOC, "events": [{**OPENED, "type": "x"}]}))
            self.assertFalse(alerts.build(d, d / "data", d / "site", {}, {}, set()))
            self.assertFalse((d / "data").exists())


ROV_OPENED = {"id": "invalid|192.0.2.0/24|64500|opened|202612051745", "type": "opened", "at": "2026-12-05T18:21:46+05:30",
              "as_of": "2026-12-05T17:45:00+05:30", "kind": "invalid", "prefix": "192.0.2.0/24", "origin": 64500,
              "asns": [64500, 7642], "reason": "asn", "vrps": [[7642, "192.0.2.0/23", 24]], "as0": False, "feeds": 9,
              "feeds_total": 19, "upstreams": [174], "rir": "apnic", "cc": "IN", "holder_check": "different_holder"}
ROV = {"schema_version": 1, "feeds_total": 19, "events": [ROV_OPENED], "open": [
    {**{k: v for k, v in ROV_OPENED.items() if k not in ("id", "type", "at", "as_of")}, "since": ROV_OPENED["at"]},
    {"kind": "lost", "prefix": "198.51.100.0/24", "origin": 4492, "asns": [4492], "feeds": 17, "rir": "ripencc",
     "since": "2026-12-05T13:25:40+05:30"}]}


class TestRovInFeeds(unittest.TestCase):
    def test_rov_events_and_open_findings(self):
        files = alerts.feeds(DOC, {7642, 4492}, NAMES, {}, ROV)
        self.assertIn("AS64500.xml", files)   # an AS with a ROV finding gets a feed, ASPA or not
        for xml in files.values():
            ET.fromstring(xml)
        all_ = ET.fromstring(files["feed.xml"])
        self.assertEqual(all_.find(A + "title").text, "ASPA Monitor: ASPA and ROV alerts (all ASes)")
        first = next(all_.iter(A + "entry"))   # newest first: the ROV event
        self.assertEqual(first.find(A + "title").text, "192.0.2.0/24 from AS64500 is RPKI Invalid (wrong AS)")
        self.assertEqual(first.find(A + "id").text, f"{alerts.TAG}rov/{ROV_OPENED['id']}")
        body = first.find(A + "content").text
        self.assertIn("different organisation", body)
        self.assertIn("/rov/#asn=64500", body)
        self.assertNotIn("hijack", body.split("registry data")[0].lower())
        # the ROA holder's feed has it too, seen from that AS; the open copy is not repeated
        mine = [e.find(A + "title").text for e in ET.fromstring(files["AS7642.xml"]).iter(A + "entry")]
        self.assertIn("AS7642: 192.0.2.0/24 from AS64500 is RPKI Invalid (wrong AS)", mine)
        self.assertEqual(sum("192.0.2.0/24" in t for t in mine), 1)
        # an open finding from before the events window
        lost = [e for e in ET.fromstring(files["AS4492.xml"]).iter(A + "entry") if "lost its ROA" in e.find(A + "title").text]
        self.assertEqual(len(lost), 1)
        self.assertIn("Open since 2026-12-05 13:25 IST", lost[0].find(A + "content").text)

    def test_no_rov_keeps_aspa_titles(self):
        f = ET.fromstring(alerts.feeds(DOC, {64500}, {}, {}, None)["AS64500.xml"])
        self.assertEqual(f.find(A + "title").text, "ASPA Monitor: ASPA alerts for AS64500")


class TestAlertsConfig(unittest.TestCase):
    def test_on_only_for_an_https_url(self):
        from pipeline.build_site import write_alerts_config
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            for api, key in (("", ""), ("http://x.example", ""), ("https://x.example", "bad key!")):
                self.assertFalse(write_alerts_config(api, key, d / "a"))
                self.assertEqual(json.loads((d / "a" / "config.json").read_text()), {"api": None})
            self.assertTrue(write_alerts_config("https://w.example.workers.dev/", "0x4AAAAAAA_b-c", d / "a"))
            self.assertEqual(json.loads((d / "a" / "config.json").read_text()),
                             {"api": "https://w.example.workers.dev", "turnstile_sitekey": "0x4AAAAAAA_b-c"})


class TestSuggest(unittest.TestCase):
    def test_suggest_doc(self):
        names = {13335: "CLOUDFLARENET - Cloudflare, Inc., US", 9829: "BSNL-NIB - National Internet Backbone, IN"}
        doc = alerts.suggest_doc({13335, 9829, 64500}, names, "2026-12-05T10:00:00+05:30")
        self.assertEqual(doc["asns"], [[9829, "National Internet Backbone"], [13335, "Cloudflare, Inc."], [64500, ""]])


if __name__ == "__main__":
    unittest.main()
