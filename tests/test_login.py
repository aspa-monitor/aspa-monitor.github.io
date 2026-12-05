"""Sign in with PeeringDB pages (/login/, /login/callback/, /account/): private pages, kept out of search and the
sitemap, built with the portal address filled in."""
import re
import shutil
import tempfile
import unittest
from pathlib import Path

from pipeline.build_site import REPO, stamp_portal

PAGES = ["login/index.html", "login/callback/index.html", "account/index.html"]


class TestLoginPages(unittest.TestCase):
    def test_pages_are_noindex_and_no_referrer(self):
        for p in PAGES:
            text = (REPO / "site" / p).read_text()
            with self.subTest(page=p):
                self.assertIn('<meta name="robots" content="noindex">', text)
                self.assertIn('<meta name="referrer" content="no-referrer">', text)

    def test_every_nav_has_login_and_theme_js_switches_it(self):
        for p in sorted((REPO / "site").rglob("*.html")):
            text = p.read_text()
            if "<nav>" not in text:
                continue
            with self.subTest(page=str(p.relative_to(REPO))):
                self.assertRegex(text, r'<a href="/login/"( aria-current="page")?>Login</a></nav>')
                self.assertIn('src="/assets/theme.js"', text)
        theme = (REPO / "site/assets/theme.js").read_text()
        key = re.search(r'SESSION_KEY = "(\w+)"', (REPO / "site/assets/accountdata.js").read_text()).group(1)
        self.assertIn(f'localStorage.getItem("{key}")', theme, "theme.js checks the same key the sign-in uses")

    def test_not_in_sitemap(self):
        sitemap = (REPO / "site" / "sitemap.xml").read_text()
        for path in ("/login/", "/account/"):
            self.assertNotIn(path, sitemap)

    def test_canonical_and_og_url_use_the_portal_address(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "site"
            shutil.copytree(REPO / "site", out)
            stamp_portal(out, "https://portal.example")
            for p in PAGES:
                text = (out / p).read_text()
                path = "/" + p.removesuffix("index.html")
                with self.subTest(page=p):
                    self.assertRegex(text, rf'<link rel="canonical" href="https://portal.example{re.escape(path)}">')
                    self.assertIn(f'<meta property="og:url" content="https://portal.example{path}">', text)

    def test_callback_path_matches_the_worker(self):
        # The alerts Worker (private repo) sends PeeringDB back to <portal>/login/callback/; the page must exist there.
        self.assertTrue((REPO / "site" / "login" / "callback" / "index.html").is_file())
        self.assertIn('src="/assets/login.js"', (REPO / "site" / "login" / "callback" / "index.html").read_text())


if __name__ == "__main__":
    unittest.main()
