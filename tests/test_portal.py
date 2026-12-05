import re
import shutil
import tempfile
import unittest
from pathlib import Path

from pipeline import alerts, aspa, portal
from pipeline.build_site import REPO, stamp_portal
from pipeline.ris import fetch


class TestPortalSetting(unittest.TestCase):
    """The portal's own address is one setting (pipeline/portal.py); a domain move changes only that value."""

    def test_setting_shape(self):
        self.assertRegex(portal.PORTAL_URL, r"^https://[a-z0-9.-]+$")  # https, no path, no trailing slash
        self.assertEqual(portal.HOST, portal.PORTAL_URL.removeprefix("https://"))

    def test_derived_values_follow_the_setting(self):
        self.assertEqual(alerts.SITE, portal.PORTAL_URL)
        self.assertEqual(alerts.TAG, f"tag:{portal.HOST},2026:")
        self.assertIn(portal.PORTAL_URL, fetch.USER_AGENT)
        self.assertEqual(aspa.USER_AGENT, fetch.USER_AGENT)
        self.assertTrue(portal.LIVE_MANIFEST_URL.startswith(portal.PORTAL_URL + "/data/"))
        self.assertTrue(portal.LIVE_ASPA_URL.startswith(portal.PORTAL_URL + "/data/"))

    def test_domain_not_hard_coded_elsewhere(self):
        # The README documents the live address; everything else must take it from pipeline/portal.py.
        allowed = {REPO / "pipeline" / "portal.py", REPO / "README.md"}
        found = []
        for top in ("site", "pipeline", "tests", ".github"):
            for f in (REPO / top).rglob("*"):
                if f.is_file() and f not in allowed and f.suffix in (".html", ".xml", ".txt", ".js", ".css",
                                                                      ".py", ".yml", ".json", ".svg"):
                    if portal.HOST in f.read_text(errors="replace"):
                        found.append(str(f.relative_to(REPO)))
        self.assertEqual(found, [])

    def test_built_pages_get_the_address(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "site"
            shutil.copytree(REPO / "site", out)
            stamp_portal(out, "https://portal.example")
            canon = {}
            for f in out.rglob("*"):
                if f.is_file() and f.suffix in (".html", ".xml", ".txt"):
                    text = f.read_text()
                    self.assertNotIn(portal.PLACEHOLDER, text, f)
                    m = re.search(r'<link rel="canonical" href="([^"]+)"', text)
                    if m:
                        canon[str(f.relative_to(out))] = m.group(1)
            self.assertEqual(canon["index.html"], "https://portal.example/")
            self.assertEqual(canon["alerts/manage/index.html"], "https://portal.example/alerts/manage/")
            self.assertIn("Sitemap: https://portal.example/sitemap.xml", (out / "robots.txt").read_text())
            self.assertIn("<loc>https://portal.example/lookup/</loc>", (out / "sitemap.xml").read_text())


if __name__ == "__main__":
    unittest.main()
