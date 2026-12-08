"""Assemble the deployable site: static pages from site/ plus generated data/.

    python -m pipeline.build_site --ris-work work/ris --asnames work/asn.txt --aspa work/aspas.json --out _site
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from itertools import repeat
from pathlib import Path

from pipeline import alerts, asnames, aspa, asregions, portal, rov, rpki, validation
from pipeline.ris import fetch, shard
from pipeline.timefmt import IST, now_ist, parse_iso

REPO = Path(__file__).resolve().parent.parent
PAGES_LIMIT_MB = 1000
DEFAULT_BUDGET_MB = 900


def dir_bytes(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


def stamp_assets(out: Path) -> str:
    """Add ?v=<hash of assets> to asset URLs, so a deploy never mixes cached old and new files
    (Pages lets browsers cache for 10 minutes)."""
    assets = out / "assets"
    h = hashlib.sha256()
    for f in sorted(assets.rglob("*")):
        if f.is_file():
            h.update(f.name.encode() + f.read_bytes())
    v = h.hexdigest()[:10]
    for page in out.rglob("*.html"):
        text = page.read_text()
        text = re.sub(r'(/assets/[\w.-]+\.(?:js|css))"', rf'\1?v={v}"', text)
        page.write_text(text)
    for js in assets.glob("*.js"):
        text = js.read_text()
        text = re.sub(r'from "(\./[\w.-]+\.js)"', rf'from "\1?v={v}"', text)
        js.write_text(text)
    return v


def stamp_portal(out: Path, url: str = portal.PORTAL_URL) -> None:
    """Fill in the portal's own address (pipeline/portal.py) where the pages, sitemap and robots.txt say
    {{PORTAL_URL}}, so a domain move is one change."""
    for f in out.rglob("*"):
        if f.suffix in (".html", ".xml", ".txt") and f.is_file():
            text = f.read_text()
            if portal.PLACEHOLDER in text:
                f.write_text(text.replace(portal.PLACEHOLDER, url))


BUILT_MARK = "<!--built-->"


def stamp_built(out: Path, built_at: str) -> None:
    """Write the build time (IST) into every page's footer, where the page has the <!--built--> mark."""
    dt = parse_iso(built_at).astimezone(IST)
    text = f' Portal last built: <time datetime="{built_at}">{dt:%Y-%m-%d %H:%M} IST</time>.'
    for page in out.rglob("*.html"):
        html = page.read_text()
        if BUILT_MARK in html:
            page.write_text(html.replace(BUILT_MARK, text))


# Peer colours are handed out per search in the browser (peergroups.colourSlots), so the manifest carries none.


# Feeds are sharded in parallel, one per process: each is independent and writes only its own folder. Capped at 4
# (GitHub's runner has 4 cores; one feed peaks near 1.7 GB, so 4 at once stay well inside its 16 GB).
RIS_JOBS = max(1, min(4, os.cpu_count() or 1))


def build_ris(work: Path, out: Path, jobs: int = RIS_JOBS) -> dict:
    upstream = json.loads((work / "manifest.json").read_text())
    fetch.check_manifest(upstream)
    srcs = upstream["sources"]
    if jobs > 1 and len(srcs) > 1:
        with ProcessPoolExecutor(max_workers=min(jobs, len(srcs))) as pool:
            done = list(pool.map(shard.shard_source, srcs, repeat(work), repeat(out)))
    else:
        done = [shard.shard_source(src, work, out) for src in srcs]
    sources = []
    for summary in done:  # manifest order, whatever order the feeds finished in
        print(f"{summary['name']}: {summary['routes']} routes, {summary['files']} files, "
              f"{summary['site_bytes'] / 1e6:.1f} MB")
        sources.append(summary)
    manifest = {
        "schema_version": 1,
        "built_at": now_ist(),
        "upstream": {
            "url": fetch.RELEASE_BASE + "manifest.json",
            "schema_version": upstream["schema_version"],
            "generated_at": upstream["generated_at"],
            "as_of": upstream["as_of"],
        },
        "sources": sources,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2))
    return manifest


def write_alerts_config(api: str, sitekey: str, out: Path) -> bool:
    """data/alerts/config.json for the email sign-up: the alerts Worker's URL and the Turnstile site key. They come from
    repository variables (ALERTS_API_URL, TURNSTILE_SITEKEY), not from this repo. Without a usable https URL the file
    says {"api": null} and the pages don't offer email sign-up. Returns whether sign-up is on."""
    api = (api or "").strip().rstrip("/")
    sitekey = (sitekey or "").strip()
    on = bool(re.fullmatch(r"https://[A-Za-z0-9.-]+(/[A-Za-z0-9._/-]*)?", api))
    if api and not on:
        print("warning: ALERTS_API_URL is not an https URL; email sign-up is off")
    if on and sitekey and not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", sitekey):
        print("warning: TURNSTILE_SITEKEY looks wrong; email sign-up is off")
        on = False
    out.mkdir(parents=True, exist_ok=True)
    (out / "config.json").write_text(json.dumps({"api": api, "turnstile_sitekey": sitekey} if on else {"api": None}))
    if not on:
        return False
    print("email alerts sign-up: on" + ("" if sitekey else " (no Turnstile site key)"))
    return True


def build_lookup_asns(rpki_out: Path, names: dict) -> bool:
    """data/rpki/lookup_asns.json, the ASPA Look Up box's suggestions: every AS the Look Up has something for, an
    ASPA of its own (data/rpki/aspas) or ASPAs that list it as a provider (data/rpki/customers). Same form as
    data/alerts/asns.json. False when neither was written."""
    asns: set[int] = set()
    for sub, key in (("aspas", "aspas"), ("customers", "customers")):
        for f in (rpki_out / sub).glob("*.json"):
            try:
                asns.update(int(a) for a in json.loads(f.read_text())[key])
            except (OSError, ValueError, KeyError) as e:
                print(f"warning: {f} unusable for the Look Up suggestions ({e})")
    asns.discard(0)
    if not asns:
        print("warning: no ASPA data; the ASPA Look Up box has no suggestions")
        return False
    doc = alerts.suggest_doc(asns, names, now_ist())
    (rpki_out / "lookup_asns.json").write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
    print(f"ASPA Look Up: suggestions for {len(doc['asns'])} ASes, {(rpki_out / 'lookup_asns.json').stat().st_size // 1000} kB")
    return True


def build_alerts(args) -> bool:
    """/alerts/ data and Atom feeds (after the hourly ASPA check and IX tags: one feed per AS with an ASPA, IX notes)."""
    names = asnames.parse(args.asnames.read_bytes().decode("utf-8", errors="replace")) \
        if args.asnames and args.asnames.exists() else {}
    data = args.out / "data"
    build_lookup_asns(data / "rpki", names)
    try:
        asns = {r[0] for r in json.loads((data / "validation" / "hygiene" / "summary.json").read_text())["asns"]}
    except (OSError, ValueError, KeyError):
        asns = set()
    try:
        ixrs = json.loads((data / "asregions" / "ixrs.json").read_text())["rs"]
    except (OSError, ValueError, KeyError):
        ixrs = {}
    if asns:  # AS suggestions for the email form (number and name), even when alerts.json is missing
        (data / "alerts").mkdir(parents=True, exist_ok=True)
        doc = alerts.suggest_doc(asns, names, now_ist())
        (data / "alerts" / "asns.json").write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
        print(f"alerts: AS suggestions for {len(doc['asns'])} ASes")
    return alerts.build(args.validation, data / "validation", args.out, names, ixrs, asns, rov.load_alerts(args.rov))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ris-work", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--asnames", type=Path, help="RIPE asn.txt for backup AS names (optional)")
    ap.add_argument("--validation", type=Path, help="work dir of `pipeline.validation download` (optional)")
    ap.add_argument("--rov", type=Path, help="work dir of `pipeline.rov download`, for /rov/ (optional)")
    ap.add_argument("--rpki", type=Path, help="work dir of `pipeline.rpki download`, for /aspa/'s ASPA count (optional)")
    ap.add_argument("--nro", type=Path, help="NRO combined delegated stats, for registry tags after AS names (optional)")
    ap.add_argument("--ixrs", type=Path, help="PeeringDB route-server networks, for the IX tag (optional)")
    ap.add_argument("--asregions", type=Path, help="APNIC delegated stats for /aspa/'s India / AP region choice (optional)")
    ap.add_argument("--aspa", type=Path, help="ASPAs from `pipeline.aspa download` (optional: falls back to the live file)")
    ap.add_argument("--live-aspa-url", default=portal.LIVE_ASPA_URL,
                    help="live site's data/aspa/aspas.json, reused when the fresh ASPA download is unusable "
                         "('' to never fetch it)")
    ap.add_argument("--alerts-api", default=os.environ.get("ALERTS_API_URL", ""),
                    help="the alerts Worker's https URL (repository variable); empty: no email sign-up")
    ap.add_argument("--turnstile-sitekey", default=os.environ.get("TURNSTILE_SITEKEY", ""))
    ap.add_argument("--budget-mb", type=int, default=DEFAULT_BUDGET_MB)
    args = ap.parse_args(argv)

    if args.out.exists():
        shutil.rmtree(args.out)
    shutil.copytree(REPO / "site", args.out)
    (args.out / ".nojekyll").write_text("")
    stamp_portal(args.out)
    print(f"asset version {stamp_assets(args.out)}")
    manifest = build_ris(args.ris_work, args.out / "data" / "ris")
    stamp_built(args.out, manifest["built_at"])  # same time as the home page's "site built"
    if args.asnames:
        asnames.build(args.asnames, args.out / "data" / "asnames")
    aspa.build(args.aspa, args.out / "data" / "aspa", args.live_aspa_url)
    asregions.build(args.asregions, args.out / "data" / "asregions")
    asregions.build_nro(args.nro, args.out / "data" / "asregions")
    asregions.build_ixrs(args.ixrs, args.out / "data" / "asregions")
    rpki.build(args.rpki, args.out / "data" / "rpki")
    rpki.build_customers(args.rpki, args.out / "data" / "rpki")
    rpki.build_aspas(args.rpki, args.out / "data" / "rpki")
    validation.build(args.validation, args.out / "data" / "validation")
    validation.build_details(args.validation, args.out / "data" / "validation")  # after build(): checks against it
    validation.build_hygiene(args.validation, args.out / "data" / "validation")
    rov.build(args.rov, args.out / "data" / "rov")
    build_alerts(args)
    write_alerts_config(args.alerts_api, args.turnstile_sitekey, args.out / "data" / "alerts")

    total_mb = dir_bytes(args.out) / 1e6
    print(f"site total: {total_mb:.1f} MB (budget {args.budget_mb} MB, Pages limit {PAGES_LIMIT_MB} MB)")
    if total_mb > args.budget_mb:
        print(f"::error::site is {total_mb:.0f} MB, over the {args.budget_mb} MB budget", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
