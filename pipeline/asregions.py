"""Which ASNs APNIC delegated, and to which economy, for the /aspa/ page's India / AP region / World choice.

Source: APNIC's daily delegated statistics (public). Interim: aspa-validation will later publish each AS's
registry and country with its own verdicts, and the page will use those instead.
Layout: data/asregions/apnic.json =
    {"source": url, "date": "YYYYMMDD" (APNIC's file date), "built": IST,
     "asns": n, "cc": {"IN": [[first ASN, count], ...], ...},    ranges merged where consecutive
     "nir": {"IRINN": [[first ASN, count], ...], ...}}  ASNs APNIC delegated to a National Internet Registry
The extended file's opaque-id names the holder: an NIR's ASN blocks all carry the NIR's id, so for each NIR economy the
id holding the most ASN records there is taken as that NIR (e.g. IRINN for India).

    python -m pipeline.asregions download --out work/delegated-apnic-extended-latest
    python -m pipeline.asregions download-nro --out work/nro-delegated-stats
Also data/asregions/rir.json = {"source", "date", "built", "asns", "rir": {"apnic": [[first ASN, count], ...], ...}}:
the registry of every delegated ASN (NRO combined stats), for the registry tag after AS names.

    python -m pipeline.asregions download-ixrs --out work/peeringdb-route-servers.json
Also data/asregions/ixrs.json = {"source", "built", "count", "rs": {"<asn>": "<PeeringDB name>"}}: ASNs that PeeringDB
lists with network type "Route Server" (IX route servers), for the "IX RS" tag and the ASPA Look Up advice. The type
is set by each network itself, so a few transit networks carry it too: the page words its advice with that in mind.
"""
import argparse
import json
import sys
import urllib.request
from pathlib import Path

from pipeline.timefmt import now_ist

URL = "https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest"
NIRS = {"IN": "IRINN", "JP": "JPNIC", "KR": "KRNIC", "TW": "TWNIC", "CN": "CNNIC", "ID": "IDNIC", "VN": "VNNIC"}
MIN_NIR_RECORDS = 20  # an id this common in an NIR economy is the NIR, not one member
MIN_EXPECTED = 20000  # sanity check: APNIC had ~31k delegated ASNs in 2026


def download(out: Path) -> None:
    req = urllib.request.Request(URL, headers={"User-Agent": "aspa-monitor-portal"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = resp.read()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"downloaded {URL}: {len(data) / 1e6:.1f} MB")


def parse(text: str) -> dict:
    """Delegated-stats lines -> {"date": file date, "cc": {cc: [[start, count], ...]}, "asns": total}."""
    date, rows, ids = None, [], {}
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        p = line.strip().split("|")
        if date is None and len(p) >= 4 and p[0].isdigit():  # header: version|registry|serial|records|...
            date = p[2]
            continue
        if len(p) >= 7 and p[0] == "apnic" and p[2] == "asn" and p[6] in ("allocated", "assigned") \
                and p[3].isdigit() and p[4].isdigit() and len(p[1]) == 2:
            rows.append((int(p[3]), int(p[4]), p[1].upper()))
            if len(p) >= 8 and p[7]:
                ids.setdefault(p[1].upper(), {}).setdefault(p[7], []).append((int(p[3]), int(p[4])))
    rows.sort()
    by_cc, total = {}, 0
    for start, count, cc in rows:
        ranges = by_cc.setdefault(cc, [])
        if ranges and ranges[-1][0] + ranges[-1][1] == start:
            ranges[-1][1] += count
        else:
            ranges.append([start, count])
        total += count
    nir = {}
    for cc, name in NIRS.items():
        holders = ids.get(cc, {})
        if not holders:
            continue
        top = max(holders, key=lambda k: len(holders[k]))
        if len(holders[top]) >= MIN_NIR_RECORDS:
            merged = []
            for start, count in sorted(holders[top]):
                if merged and merged[-1][0] + merged[-1][1] == start:
                    merged[-1][1] += count
                else:
                    merged.append([start, count])
            nir[name] = merged
    return {"date": date, "cc": by_cc, "asns": total, "nir": nir}


def build(src: Path, out: Path) -> bool:
    """Write data/asregions/apnic.json; False (nothing written) if the file is missing or looks wrong.
    The page then offers only the World view."""
    if not src or not src.exists():
        print(f"warning: {src} missing; /aspa/ will offer only the World view")
        return False
    parsed = parse(src.read_bytes().decode("utf-8", errors="replace"))
    if parsed["asns"] < MIN_EXPECTED or "IN" not in parsed["cc"]:
        print(f"warning: only {parsed['asns']} APNIC ASNs in {src}; skipping regions")
        return False
    out.mkdir(parents=True, exist_ok=True)
    doc = {"source": URL, "date": parsed["date"], "built": now_ist(), "asns": parsed["asns"], "cc": parsed["cc"],
           "nir": parsed["nir"]}
    data = json.dumps(doc, separators=(",", ":")).encode()
    (out / "apnic.json").write_bytes(data)
    print(f"APNIC ASNs: {parsed['asns']} in {len(parsed['cc'])} economies, NIRs {sorted(parsed['nir'])}, {len(data) / 1e3:.0f} kB")
    return True


NRO_URL = "https://ftp.ripe.net/pub/stats/ripencc/nro-stats/latest/nro-delegated-stats"
RIRS = ("afrinic", "apnic", "arin", "lacnic", "ripencc")
MIN_NRO_ASNS = 80000  # sanity check: the NRO file lists ~118k delegated ASNs (2026)


def download_nro(out: Path) -> None:
    req = urllib.request.Request(NRO_URL, headers={"User-Agent": "aspa-monitor-portal"})
    with urllib.request.urlopen(req, timeout=300) as resp:
        data = resp.read()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"downloaded {NRO_URL}: {len(data) / 1e6:.1f} MB")


def parse_nro(text: str) -> dict:
    """NRO combined delegated stats -> {"date": ..., "rir": {rir: [[first ASN, count], ...]}, "asns": n} (ASNs only)."""
    date, rows = None, []
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        p = line.strip().split("|")
        if date is None and len(p) >= 4 and p[0].isdigit():
            date = p[2]
            continue
        if len(p) >= 7 and p[2] == "asn" and p[0] in RIRS and p[3].isdigit() and p[4].isdigit() \
                and p[6] in ("allocated", "assigned"):
            rows.append((int(p[3]), int(p[4]), p[0]))
    rows.sort()
    by, total = {}, 0
    for start, count, rir in rows:
        ranges = by.setdefault(rir, [])
        if ranges and ranges[-1][0] + ranges[-1][1] == start:
            ranges[-1][1] += count
        else:
            ranges.append([start, count])
        total += count
    return {"date": date, "rir": by, "asns": total}


def build_nro(src: Path, out: Path) -> bool:
    """Write data/asregions/rir.json (the registry of every delegated ASN, for the registry tag after AS names);
    False (nothing written) if the file is missing or looks wrong."""
    if not src or not src.exists():
        print(f"warning: {src} missing; AS names get no registry tag")
        return False
    parsed = parse_nro(src.read_bytes().decode("utf-8", errors="replace"))
    if parsed["asns"] < MIN_NRO_ASNS or set(parsed["rir"]) != set(RIRS):
        print(f"warning: only {parsed['asns']} ASNs in {src}; skipping the registry tags")
        return False
    out.mkdir(parents=True, exist_ok=True)
    doc = {"source": NRO_URL, "date": parsed["date"], "built": now_ist(), "asns": parsed["asns"], "rir": parsed["rir"]}
    data = json.dumps(doc, separators=(",", ":")).encode()
    (out / "rir.json").write_bytes(data)
    print(f"NRO ASNs: {parsed['asns']} in {len(parsed['rir'])} registries, {len(data) / 1e3:.0f} kB")
    return True


IXRS_URL = "https://www.peeringdb.com/api/net?info_type=Route%20Server&fields=asn,name,info_types"
MIN_IXRS = 300  # sanity check: PeeringDB had ~730 route-server networks in 2026


def download_ixrs(out: Path) -> None:
    req = urllib.request.Request(IXRS_URL, headers={"User-Agent": "aspa-monitor-portal"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = resp.read()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"downloaded PeeringDB route servers: {len(data) / 1e3:.0f} kB")


def parse_ixrs(doc: dict) -> dict:
    """PeeringDB /api/net answer -> {"<asn>": name} for networks whose types include "Route Server"."""
    rs = {}
    for n in (doc or {}).get("data") or []:
        types = n.get("info_types") or ([n["info_type"]] if n.get("info_type") else [])
        asn = n.get("asn")
        if "Route Server" in types and isinstance(asn, int) and 0 < asn < 2**32:
            rs[str(asn)] = str(n.get("name") or "").strip()
    return rs


def build_ixrs(src: Path, out: Path) -> bool:
    """Write data/asregions/ixrs.json; False (nothing written) if the file is missing or looks wrong."""
    if not src or not src.exists():
        print(f"warning: {src} missing; no IX route server tags")
        return False
    try:
        rs = parse_ixrs(json.loads(src.read_bytes()))
    except ValueError:
        rs = {}
    if len(rs) < MIN_IXRS:
        print(f"warning: only {len(rs)} route servers in {src}; skipping the IX route server tags")
        return False
    out.mkdir(parents=True, exist_ok=True)
    doc = {"source": "PeeringDB (network type Route Server)", "built": now_ist(), "count": len(rs), "rs": rs}
    data = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    (out / "ixrs.json").write_bytes(data)
    print(f"IX route servers: {len(rs)}, {len(data) / 1e3:.0f} kB")
    return True


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("download")
    d.add_argument("--out", type=Path, required=True)
    n = sub.add_parser("download-nro")
    n.add_argument("--out", type=Path, required=True)
    x = sub.add_parser("download-ixrs")
    x.add_argument("--out", type=Path, required=True)
    args = ap.parse_args(argv)
    if args.cmd == "download":
        download(args.out)
    elif args.cmd == "download-nro":
        download_nro(args.out)
    elif args.cmd == "download-ixrs":
        download_ixrs(args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
