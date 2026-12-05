"""The portal's own address: the one value to change when the portal moves to another domain.

Everything in this repo that names the portal's address comes from PORTAL_URL:
  - pages in site/ (canonical, og:url, og:image, JSON-LD url), sitemap.xml and robots.txt, through the
    {{PORTAL_URL}} placeholder that build_site.stamp_portal fills in;
  - the Atom feeds' links and entry ids (alerts.SITE, alerts.TAG; a new TAG makes feed readers show every entry
    as new once);
  - the User-Agent of the pipeline's downloads;
  - the live site's files the build reads back (manifest for "is there new data", ASPA file as a fallback).
A domain move also needs steps outside this repo: see the README, "Setup".
"""
from urllib.parse import urlsplit

PORTAL_URL = "https://aspa-monitor.gauravkansal.in"  # https, no trailing slash

HOST = urlsplit(PORTAL_URL).hostname
PLACEHOLDER = "{{PORTAL_URL}}"
USER_AGENT = f"aspa-monitor-portal (+{PORTAL_URL}/)"
LIVE_MANIFEST_URL = f"{PORTAL_URL}/data/ris/manifest.json"
LIVE_ASPA_URL = f"{PORTAL_URL}/data/aspa/aspas.json"
