"""RPKI route origin validation (ROV) results for the /rov/ page, from rov-validation's rolling "latest" release.

rov-validation checks every route in this portal's RIPE RIS and RouteViews feeds against the VRPs of our own RPKI
validator (rpki-aspa-data), each hour. This module only reshapes its files for the page:

    data/rov/summary.json = {schema_version, source, built, generated_at, as_of, rpki_as_of, feeds_total,
        counts: {routes, routes_by_state, invalid_by_reason, invalid_by_holder_check, vrps, loose, alerts},
        feeds: [source name, ...],
        fields: [...], invalid: [[prefix, origin, reason, rir, cc, holder_check, [feed index, ...], vrps, upstreams,
                                  aspa], ...]   (most feeds first, as rov-validation writes them),
        loose_fields: [...], loose: [[ta, cc, status, n, with_aspa], ...]   (loose ROAs counted per first trust
                                  anchor, AS country and status),
        alerts_fields: [...], alerts: [[kind, rir, n], ...]   (open ROV alerts per kind and origin registry)}
    data/rov/alerts.json = {schema_version, source, built, generated_at, as_of, seeded_at, feeds_total, rules, run,
        counts, open_by_rir: {rir: {open, asns, by_kind}}, events: [...]}   (rov-validation's events of the last
        days, without feed names; for the /alerts/ page)
    data/rov/loose/<registry>.json = {schema_version, as_of, fields: [...], rows: [[asn, prefix, max_length, status,
        exposed_share, exposed_blocks, aspa, cc], ...]}   (every loose ROA published under that trust anchor, most
        exposed /maxLength blocks first)
    data/rov/routes/v4|v6/<block>.json = {schema_version, as_of, rpki_as_of, routes: {prefix: [[origin, state,
        vrps, holder_check], ...]}}   (every route in our feeds; state V valid, M valid only by a ROA's maxLength,
        N NotFound, A Invalid: wrong AS, L Invalid: too specific; vrps and holder_check for Invalid only. Blocks are
        named like the lookup data (pipeline/ris/shard.py node_id): IPv4 by /10, IPv6 by /20, shorter prefixes in
        "root". For the ROV badge on /lookup/.)
    data/rov/asn/<asn % 100>.json = {"<asn>": {
        "loose": [[prefix, max_length, status, exposed_share, exposed_blocks, [exposed prefix, ...], aspa, [ta, ...]], ...],
        "alerts": [[kind, prefix, origin, reason, holder_check, feeds, since, [ROA AS other than the origin, ...],
                    [upstream not known as a neighbour, ...]], ...],   (open alerts the AS is in)
        "names": {"as": {"<asn>": [name, src]}, "prefix": {"<prefix>": [name, src]}}}}   (registry holder names, from
        holder_names.json, of the AS itself and of each alert's prefix, origin and other ASes; src "rdap", "rex" or
        "rdap_descr" (a registry description, less reliable); only names that are known; no "names" when none is)

If the download is missing or looks wrong, nothing is written and the page says the data is not available.

    python -m pipeline.rov download --work work/rov
"""
import argparse
import gzip
import hashlib
import json
import sys
from pathlib import Path

from pipeline.ris.fetch import _get
from pipeline.ris.shard import node_id, parse_prefix
from pipeline.timefmt import now_ist

RELEASE_BASE = "https://github.com/aspa-monitor/rov-validation/releases/download/latest/"
SUPPORTED_SCHEMA = {1}
FILES = ("rov_routes", "rov_invalids", "loose_roas", "rov_alerts")
OPTIONAL_FILES = ("holder_names",)   # a missing or bad one is skipped with a warning
NAME_SRCS = ("rdap", "rex", "rdap_descr")
ROUTE_DEPTH = {"4": 10, "6": 20}
STATE_CODE = {("valid", ""): "V", ("valid", "max_length"): "M", ("notfound", ""): "N", ("invalid", "asn"): "A",
              ("invalid", "length"): "L"}
BUCKETS = 100
REASONS = ("asn", "length")
HOLDER_CHECKS = ("length", "sibling_as", "same_holder", "different_holder", "unknown")
LOOSE_STATUS = ("exposed", "unannounced")
KINDS = ("invalid", "lost", "forged")
INVALID_FIELDS = ("prefix", "origin", "reason", "rir", "cc", "holder_check", "feeds", "vrps", "upstreams", "aspa")
LOOSE_FIELDS = ("ta", "cc", "status", "n", "with_aspa")
ALERT_FIELDS = ("kind", "rir", "n")
LOOSE_LIST_FIELDS = ("asn", "prefix", "max_length", "status", "exposed_share", "exposed_blocks", "aspa", "cc")
TAS = ("afrinic", "apnic", "arin", "lacnic", "ripencc")


def download(work: Path) -> None:
    """manifest.json and the files the page uses, size- and sha256-checked against the manifest."""
    manifest = json.loads(_get(RELEASE_BASE + "manifest.json", timeout=30))
    if manifest.get("schema_version") not in SUPPORTED_SCHEMA:
        raise RuntimeError(f"rov-validation schema_version {manifest.get('schema_version')!r} not supported")
    work.mkdir(parents=True, exist_ok=True)
    (work / "manifest.json").write_text(json.dumps(manifest, indent=2))
    for key in FILES:
        meta = manifest["files"][key]
        data = _get(RELEASE_BASE + meta["asset"], timeout=120)
        if len(data) != meta["bytes"] or hashlib.sha256(data).hexdigest() != meta["sha256"]:
            raise RuntimeError(f"{meta['asset']}: size or sha256 differs from the manifest")
        (work / meta["asset"]).write_bytes(data)
        print(f"downloaded rov-validation {meta['asset']}: {len(data) / 1e3:.0f} kB, as of {manifest.get('as_of')}")
    for key in OPTIONAL_FILES:
        try:
            meta = manifest["files"][key]
            data = _get(RELEASE_BASE + meta["asset"], timeout=120)
            if len(data) != meta["bytes"] or hashlib.sha256(data).hexdigest() != meta["sha256"]:
                raise RuntimeError("size or sha256 differs from the manifest")
            (work / meta["asset"]).write_bytes(data)
            print(f"downloaded rov-validation {meta['asset']}: {len(data) / 1e3:.0f} kB")
        except Exception as e:  # optional: the pages do without it
            print(f"warning: rov-validation {key} not downloaded ({e}); going on without it")


def _check(cond: bool, what: str) -> None:
    if not cond:
        raise ValueError(what)


def summary_doc(manifest: dict, invalids: dict, loose: dict, alerts: dict) -> dict:
    """The page's summary (counts, every Invalid route in compact rows, loose ROA and alert counts)."""
    for name, d in (("manifest", manifest), ("rov_invalids", invalids), ("loose_roas", loose), ("rov_alerts", alerts)):
        _check(d.get("schema_version") in SUPPORTED_SCHEMA, f"{name} schema_version {d.get('schema_version')!r}")
    _check(invalids.get("as_of") == manifest.get("as_of"), "rov_invalids is not from the manifest's run")
    feeds = list(invalids.get("inputs", {}).get("feeds") or [])
    at = {f: i for i, f in enumerate(feeds)}
    rows = []
    for r in invalids["invalid_routes"]:
        _check(isinstance(r.get("origin"), int) and r.get("reason") in REASONS and isinstance(r.get("prefix"), str),
               f"bad invalid route {str(r)[:120]}")
        hc = r.get("holder_check") if r.get("holder_check") in HOLDER_CHECKS else "unknown"
        rows.append([r["prefix"], r["origin"], r["reason"], r.get("rir"), r.get("cc"), hc,
                     sorted(at[f] for f in r.get("feeds", []) if f in at), r.get("vrps", []), r.get("upstreams", []),
                     bool(r.get("aspa"))])
    loose_n = {}
    for v in loose["loose_roas"]:
        _check(isinstance(v.get("asn"), int) and v.get("status") in LOOSE_STATUS, f"bad loose ROA {str(v)[:120]}")
        key = ((v.get("tas") or ["unknown"])[0], v.get("cc") or "ZZ", v["status"])
        n = loose_n.setdefault(key, [0, 0])
        n[0] += 1
        n[1] += 1 if v.get("aspa") else 0
    alert_n = {}
    for a in alerts["open"]:
        _check(a.get("kind") in KINDS, f"bad alert {str(a)[:120]}")
        key = (a["kind"], a.get("rir") or "unknown")
        alert_n[key] = alert_n.get(key, 0) + 1
    c = manifest.get("counts", {})
    lc = c.get("loose", {})
    return {
        "schema_version": 1, "source": RELEASE_BASE, "built": now_ist(),
        "generated_at": manifest.get("generated_at"), "as_of": manifest.get("as_of"),
        "rpki_as_of": manifest.get("inputs", {}).get("rpki_as_of") or invalids.get("inputs", {}).get("rpki_as_of"),
        "feeds_total": manifest.get("feeds_total"),
        "counts": {"routes": c.get("routes"), "routes_by_state": c.get("routes_by_state"),
                   "invalid_by_reason": c.get("invalid_by_reason"), "invalid_by_holder_check": c.get("invalid_by_holder_check"),
                   "vrps": c.get("vrps"),
                   "loose": {k: lc.get(k) for k in ("vrps_by_status", "loose", "loose_asns", "loose_with_aspa")},
                   "alerts": alerts.get("counts", {}).get("open_by_kind")},
        "feeds": feeds,
        "fields": list(INVALID_FIELDS), "invalid": rows,
        "loose_fields": list(LOOSE_FIELDS), "loose": [[*k, *n] for k, n in sorted(loose_n.items())],
        "alerts_fields": list(ALERT_FIELDS), "alerts": [[*k, n] for k, n in sorted(alert_n.items())],
    }


def loose_docs(loose: dict, as_of: str | None) -> dict:
    """{trust anchor: page doc} listing every loose ROA under it (IPv4 and IPv6 apart, most exposed blocks first)."""
    rows = {ta: [] for ta in TAS}
    for v in loose["loose_roas"]:
        ta = (v.get("tas") or ["unknown"])[0]
        if ta in rows:
            rows[ta].append([v["asn"], v["prefix"], v.get("max_length"), v["status"],
                             round(v.get("exposed_share") or 0, 3), v.get("exposed_blocks") or 0, 1 if v.get("aspa") else 0,
                             v.get("cc") or "ZZ"])
    for r in rows.values():
        r.sort(key=lambda x: (":" in x[1], -x[5], x[1], x[0]))
    return {ta: {"schema_version": 1, "as_of": as_of, "fields": list(LOOSE_LIST_FIELDS), "rows": r} for ta, r in rows.items()}


def route_block(prefix: str) -> tuple[str, str]:
    """("v4" | "v6", block name) of a prefix's file under data/rov/routes/ (the page's rovBlock() must match)."""
    afi = "6" if ":" in prefix else "4"
    net, plen = parse_prefix(afi, prefix)
    depth = ROUTE_DEPTH[afi]
    width = 32 if afi == "4" else 128
    return f"v{afi}", ("root" if plen < depth else node_id(net >> (width - depth), depth))


def route_docs(tsv: str, invalids: dict) -> dict:
    """{(family, block): {prefix: [[origin, state, ...], ...]}} from rov_routes.tsv (with VRPs for Invalid routes)."""
    why = {(r["prefix"], r["origin"]): r for r in invalids["invalid_routes"]}
    lines = tsv.splitlines()
    _check(lines and lines[0].split("\t")[:4] == ["prefix", "origin_asn", "state", "detail"], "rov_routes header")
    blocks: dict = {}
    for line in lines[1:]:
        prefix, origin, state, detail = line.split("\t")[:4]
        code = STATE_CODE.get((state, detail))
        _check(code is not None, f"rov_routes state {state!r} {detail!r}")
        row = [int(origin), code]
        if code in ("A", "L"):
            r = why.get((prefix, int(origin)), {})
            row += [r.get("vrps", []), r.get("holder_check") if r.get("holder_check") in HOLDER_CHECKS else "unknown"]
        blocks.setdefault(route_block(prefix), {}).setdefault(prefix, []).append(row)
    return blocks


def check_alerts(alerts: dict) -> dict:
    """rov_alerts.json, checked enough for the /alerts/ page and the Atom feeds."""
    _check(alerts.get("schema_version") in SUPPORTED_SCHEMA, f"rov_alerts schema_version {alerts.get('schema_version')!r}")
    for r in alerts["open"] + alerts["events"]:
        _check(r.get("kind") in KINDS and isinstance(r.get("origin"), int) and isinstance(r.get("prefix"), str),
               f"bad ROV finding {str(r)[:120]}")
    for e in alerts["events"]:
        _check(e.get("type") in ("opened", "cleared") and bool(e.get("id")) and bool(e.get("at")), f"bad ROV event {str(e)[:120]}")
    return alerts


def load_alerts(work: Path | None) -> dict | None:
    """The checked rov_alerts.json of a download, or None (with a warning) when missing or wrong."""
    try:
        if not work or not (work / "rov_alerts.json").exists():
            raise FileNotFoundError("no download")
        return check_alerts(json.loads((work / "rov_alerts.json").read_text()))
    except (ValueError, KeyError, TypeError, OSError) as e:
        print(f"warning: rov-validation alerts unusable ({e}); /alerts/ shows ASPA alerts only")
        return None


def alerts_doc(alerts: dict) -> dict:
    """The /alerts/ page's ROV part: events (feed names dropped) and open counts per origin registry."""
    by_rir = {}
    for r in alerts["open"]:
        b = by_rir.setdefault(r.get("rir") or "unknown", {"open": 0, "asns": set(), "by_kind": {}})
        b["open"] += 1
        b["asns"].update(a for a in (r.get("asns") or [r["origin"]]) if isinstance(a, int) and a > 0)
        b["by_kind"][r["kind"]] = b["by_kind"].get(r["kind"], 0) + 1
    keep = ("generated_at", "as_of", "seeded_at", "feeds_total", "rules", "counts")
    run = alerts.get("run") or {}
    return {"schema_version": 1, "source": RELEASE_BASE + "rov_alerts.json", "built": now_ist(),
            **{k: alerts.get(k) for k in keep},
            "run": {k: run.get(k) for k in ("feeds_changed", "rpki_unstable", "unusual")},
            "open_by_rir": {k: {**v, "asns": len(v["asns"])} for k, v in sorted(by_rir.items())},
            "events": [{k: v for k, v in e.items() if k != "feed_names"} for e in alerts["events"]]}


def load_holders(work: Path | None) -> dict | None:
    """holder_names.json of a download, or None (with a warning) when missing or not schema 1."""
    try:
        if not work or not (work / "holder_names.json").exists():
            raise FileNotFoundError("not downloaded")
        h = json.loads((work / "holder_names.json").read_text())
        _check(h.get("schema_version") in SUPPORTED_SCHEMA, f"schema_version {h.get('schema_version')!r}")
        _check(all(isinstance(h.get(k), dict) for k in ("asns", "blocks", "prefixes")), "asns, blocks or prefixes missing")
        return h
    except (ValueError, KeyError, TypeError, OSError) as e:
        print(f"warning: rov-validation holder_names unusable ({e}); no holder names on /account/")
        return None


def _name(rec) -> list | None:
    """[name, src] of a holder_names record, or None when it has no usable name."""
    if not isinstance(rec, dict) or not isinstance(rec.get("name"), str) or not rec["name"].strip():
        return None
    return [rec["name"].strip(), rec.get("src") if rec.get("src") in NAME_SRCS else "rdap_descr"]


def _names(asn: int, rows: list, holders: dict) -> dict:
    """{"as": {...}, "prefix": {...}} holder names for one AS's shard entry (only the known ones)."""
    out = {"as": {}, "prefix": {}}
    for a in [asn] + [x for r in rows for x in [r[2], *r[7], *r[8]]]:
        if isinstance(a, int) and str(a) not in out["as"] and (n := _name(holders["asns"].get(str(a)))):
            out["as"][str(a)] = n
    for r in rows:
        block = holders["prefixes"].get(r[1]) if isinstance(r[1], str) else None
        if block and r[1] not in out["prefix"] and (n := _name(holders["blocks"].get(block))):
            out["prefix"][r[1]] = n
    return {k: v for k, v in out.items() if v}


def asn_docs(loose: dict, alerts: dict, holders: dict | None = None) -> dict:
    """{bucket: {"<asn>": {"loose": [...], "alerts": [...], "names": {...}}}}: each AS's loose ROAs, the open alerts it
    is in and, with holder_names.json, the registry holder names those mention."""
    buckets = {}

    def entry(asn):
        return buckets.setdefault(asn % BUCKETS, {}).setdefault(str(asn), {"loose": [], "alerts": []})
    for v in loose["loose_roas"]:
        entry(v["asn"])["loose"].append([v["prefix"], v.get("max_length"), v["status"], v.get("exposed_share"),
                                         v.get("exposed_blocks"), v.get("exposed", []), bool(v.get("aspa")), v.get("tas", [])])
    for a in alerts["open"]:
        roa = sorted({v[0] for v in a.get("vrps") or [] if isinstance(v, list) and v and isinstance(v[0], int)
                      and v[0] > 0 and v[0] != a.get("origin")})
        via = sorted({u for u in a.get("unknown_upstreams") or [] if isinstance(u, int)})
        row = [a["kind"], a.get("prefix"), a.get("origin"), a.get("reason"), a.get("holder_check"), a.get("feeds"),
               a.get("since"), roa, via]
        for asn in sorted(set(a.get("asns") or [a.get("origin")])):
            if isinstance(asn, int) and asn > 0:
                entry(asn)["alerts"].append(row)
    for b in buckets.values():
        for e in b.values():
            e["loose"].sort(key=lambda r: (r[2] != "exposed", -(r[4] or 0), r[0]))
            e["alerts"].sort(key=lambda r: (KINDS.index(r[0]), -(r[5] or 0), r[1] or ""))
    if holders:
        for b in buckets.values():
            for asn, e in b.items():
                if names := _names(int(asn), e["alerts"], holders):
                    e["names"] = names
    return buckets


def build(work: Path, out: Path) -> bool:
    """Write data/rov/; False (nothing written) when the download is missing or wrong."""
    try:
        if not work or not (work / "manifest.json").exists():
            raise FileNotFoundError("no download")
        manifest = json.loads((work / "manifest.json").read_text())
        invalids = json.loads(gzip.decompress((work / "rov_invalids.json.gz").read_bytes()))
        loose = json.loads(gzip.decompress((work / "loose_roas.json.gz").read_bytes()))
        alerts = json.loads((work / "rov_alerts.json").read_text())
        summary = summary_doc(manifest, invalids, loose, check_alerts(alerts))
        buckets = asn_docs(loose, alerts, load_holders(work))
        lists = loose_docs(loose, summary["as_of"])
        routes = {}
        if (work / "rov_routes.tsv.gz").exists():
            routes = route_docs(gzip.decompress((work / "rov_routes.tsv.gz").read_bytes()).decode(), invalids)
        else:
            print("warning: no rov-validation rov_routes.tsv.gz; /lookup/ keeps BGPKIT's ROV badge")
    except (ValueError, KeyError, TypeError, OSError) as e:
        print(f"warning: rov-validation data unusable ({e}); /rov/ will say the data is not available")
        return False
    (out / "asn").mkdir(parents=True, exist_ok=True)
    dump = lambda doc: json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    total = len(data := dump(summary))
    (out / "summary.json").write_bytes(data)
    total += len(data := dump(alerts_doc(alerts)))
    (out / "alerts.json").write_bytes(data)
    (out / "loose").mkdir(exist_ok=True)
    for ta, doc in lists.items():
        total += len(data := dump(doc))
        (out / "loose" / f"{ta}.json").write_bytes(data)
    for (fam, block), rows in routes.items():
        (out / "routes" / fam).mkdir(parents=True, exist_ok=True)
        doc = {"schema_version": 1, "as_of": summary["as_of"], "rpki_as_of": summary["rpki_as_of"], "routes": rows}
        total += len(data := dump(doc))
        (out / "routes" / fam / f"{block}.json").write_bytes(data)
    for i in range(BUCKETS):
        total += len(data := dump(buckets.get(i, {})))
        (out / "asn" / f"{i}.json").write_bytes(data)
    print(f"rov-validation: {sum(len(r) for r in routes.values())} prefixes in {len(routes)} route blocks, "
          f"{len(summary['invalid'])} Invalid routes, {len(loose['loose_roas'])} loose ROAs, "
          f"{len(alerts['open'])} open alerts, {total / 1e6:.1f} MB, as of {summary['as_of']}")
    return True


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("download")
    d.add_argument("--work", type=Path, required=True)
    args = ap.parse_args(argv)
    if args.cmd == "download":
        download(args.work)
    return 0


if __name__ == "__main__":
    sys.exit(main())
