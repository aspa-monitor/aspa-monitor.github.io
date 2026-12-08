"""This portal's own ASPA results, from aspa-validation's rolling "latest" release.

The hourly ASPA check (each published ASPA against the upstreams seen in our feeds; aspa-validation's hygiene.json.gz)
for the /aspa/ page's tiles, Incomplete ASPAs list, country table and Look Up:
    data/validation/hygiene/summary.json = {schema_version, as_of, generated_at, feeds_total, evidence_thresholds,
        inputs (caida_citation, caida_file, ris_as_of, rpki_as_of), built,
        "fields": [...], "asns": [[asn, rir, cc, group, evidence, missing (n), seen (n upstreams)], ...],
        "missing": {"<asn>": [[provider, feeds, share, evidence, first_observed], ...]}  (groups with missing only)}
    data/validation/hygiene/asn/<asn % 100>.json = {"<asn>": full aspa-validation entry}
Per-pair details (the AS paths and routes behind each pair), for the /aspa/ page's expandable rows:
    data/validation/pairs/<customer % 100>.json = {"as_of": IST, "pairs": {"<customer>-<provider>":
        {"paths": [[path, routes, [feed, ...]], ...], "routes": [[prefix, feed, path_index], ...],
         "prefixes": {prefix: [seen_paths, invalid_paths]}}}}   (prefixes only when aspa-validation's check passed)
    written only when aspa-validation reports no mismatch with invalid_pairs (counts.invalid_pair_details_mismatched == 0)
And invalid customer/provider pairs for the /aspa/ page, computed by aspa-validation from the same RIS and
RouteViews feeds as /lookup/. Only side "origin" pairs are kept (the customer sent the route to a provider its
ASPA doesn't list); side "peer" pairs are mostly our feeds' own peers above the real break.
If the download fails or looks wrong, nothing is written and the page falls back to BGPKIT's top pairs.
Layout: data/validation/invalid_pairs.json =
    {"schema_version": 1, "source": url, "generated_at": IST, "as_of": IST, "feeds_total": n, "built": IST,
     "paths_verified": n, "pairs_total": n (both sides),
     "pairs": [[customer, provider, invalid_paths, routes, feeds, first_observed, customer_cc, customer_rir], ...]}
    pairs sorted by invalid_paths, then routes (both descending)

    python -m pipeline.validation download --work work/validation
"""
import argparse
import gzip
import hashlib
import json
import sys
from pathlib import Path

from pipeline.ris.fetch import _get
from pipeline.timefmt import now_ist

RELEASE_BASE = "https://github.com/aspa-monitor/aspa-validation/releases/download/latest/"
SUPPORTED_SCHEMA = {1}
FIELDS = ("customer", "provider", "invalid_paths", "routes", "feeds", "first_observed", "customer_cc", "customer_rir")


def download(work: Path) -> None:
    """manifest.json, invalid_pairs.json.gz, hygiene.json.gz, invalid_pair_details.json.gz and alerts.json,
    size- and sha256-checked against the manifest."""
    manifest = json.loads(_get(RELEASE_BASE + "manifest.json", timeout=30))
    if manifest.get("schema_version") not in SUPPORTED_SCHEMA:
        raise RuntimeError(f"aspa-validation schema_version {manifest.get('schema_version')!r} not supported")
    work.mkdir(parents=True, exist_ok=True)
    (work / "manifest.json").write_text(json.dumps(manifest, indent=2))
    for key in ("invalid_pairs", "hygiene", "invalid_pair_details", "alerts"):
        meta = manifest["files"].get(key)
        if meta is None and key in ("invalid_pair_details", "alerts"):
            print(f"warning: aspa-validation has no {key}; " +
                  ("/aspa/ rows won't expand" if key == "invalid_pair_details" else "/alerts/ will have no data"))
            continue
        data = _get(RELEASE_BASE + meta["asset"], timeout=120)
        if len(data) != meta["bytes"] or hashlib.sha256(data).hexdigest() != meta["sha256"]:
            raise RuntimeError(f"{meta['asset']}: size or sha256 differs from the manifest")
        (work / meta["asset"]).write_bytes(data)
        print(f"downloaded aspa-validation {meta['asset']}: {len(data) / 1e3:.0f} kB, as of {manifest.get('as_of')}")


def pairs_doc(raw: dict) -> dict:
    """aspa-validation's invalid_pairs document -> the page's compact one (side "origin" only)."""
    if raw.get("schema_version") not in SUPPORTED_SCHEMA:
        raise ValueError(f"schema_version {raw.get('schema_version')!r}")
    rows = [r for r in raw["invalid_pairs"] if r.get("side") == "origin"]
    for r in rows:
        if not (isinstance(r.get("customer"), int) and isinstance(r.get("provider"), int)
                and isinstance(r.get("invalid_paths"), int)):
            raise ValueError(f"bad pair {r!r}")
    rows.sort(key=lambda r: (-r["invalid_paths"], -r.get("routes", 0), r["customer"], r["provider"]))
    counts = raw.get("counts", {})
    return {
        "schema_version": 1, "source": RELEASE_BASE + "invalid_pairs.json.gz",
        "generated_at": raw.get("generated_at"), "as_of": raw.get("as_of"), "feeds_total": raw.get("feeds_total"),
        "built": now_ist(), "paths_verified": counts.get("paths_verified"), "pairs_total": len(raw["invalid_pairs"]),
        "fields": list(FIELDS), "pairs": [[r.get(f) for f in FIELDS] for r in rows],
    }


def build(work: Path, out: Path) -> bool:
    """Write data/validation/invalid_pairs.json; False (nothing written) when the download is missing or wrong."""
    src = work / "invalid_pairs.json.gz" if work else None
    if not src or not src.exists():
        print("warning: no aspa-validation pairs; /aspa/ falls back to BGPKIT's top pairs")
        return False
    try:
        doc = pairs_doc(json.loads(gzip.decompress(src.read_bytes())))
    except (ValueError, KeyError, OSError) as e:
        print(f"warning: aspa-validation pairs unusable ({e}); /aspa/ falls back to BGPKIT's top pairs")
        return False
    out.mkdir(parents=True, exist_ok=True)
    data = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    (out / "invalid_pairs.json").write_bytes(data)
    print(f"aspa-validation pairs: {len(doc['pairs'])} (side origin), {len(data) / 1e3:.0f} kB, as of {doc['as_of']}")
    return True


GROUPS = ("match", "over_declared_only", "under_declared", "under_and_over", "not_visible", "as0")
EVIDENCE = ("strong", "partial", "weak")
SUMMARY_FIELDS = ("asn", "rir", "cc", "group", "evidence", "missing", "seen")
BUCKETS = 100


def hygiene_docs(raw: dict) -> tuple:
    """aspa-validation's hygiene document -> (summary for lists and counts, {bucket: {asn: full entry}})."""
    if raw.get("schema_version") not in SUPPORTED_SCHEMA:
        raise ValueError(f"schema_version {raw.get('schema_version')!r}")
    rows, missing, buckets = [], {}, {}
    for a in raw["asns"]:
        if not isinstance(a.get("asn"), int) or a.get("group") not in GROUPS:
            raise ValueError(f"bad entry {str(a)[:120]}")
        obs = {o["asn"]: o for o in a.get("observed", [])}
        rows.append([a["asn"], a.get("rir"), a.get("cc"), a["group"], a.get("evidence"), len(a.get("missing", [])),
                     len(obs)])
        if a.get("missing"):
            missing[str(a["asn"])] = [[m, obs.get(m, {}).get("feeds"), obs.get(m, {}).get("share"),
                                       obs.get(m, {}).get("evidence"), obs.get(m, {}).get("first_observed")]
                                      for m in a["missing"]]
        buckets.setdefault(a["asn"] % BUCKETS, {})[str(a["asn"])] = a
    inputs = raw.get("inputs", {})
    summary = {
        "schema_version": 1, "source": RELEASE_BASE + "hygiene.json.gz", "built": now_ist(),
        "generated_at": raw.get("generated_at"), "as_of": raw.get("as_of"), "feeds_total": raw.get("feeds_total"),
        "evidence_thresholds": raw.get("evidence_thresholds"),
        "inputs": {k: inputs.get(k) for k in ("caida_citation", "caida_file", "ris_as_of", "rpki_as_of", "aspa_history_as_of")},
        "fields": list(SUMMARY_FIELDS), "asns": rows, "missing": missing,
    }
    if not summary["inputs"]["caida_citation"]:
        raise ValueError("no caida_citation (CAIDA's terms require showing it)")
    return summary, buckets


def build_hygiene(work: Path, out: Path) -> bool:
    """Write data/validation/hygiene/; False (nothing written) when the download is missing or wrong."""
    src = work / "hygiene.json.gz" if work else None
    if not src or not src.exists():
        print("warning: no aspa-validation hygiene.json.gz; /aspa/ will say the hourly ASPA check is not available")
        return False
    try:
        summary, buckets = hygiene_docs(json.loads(gzip.decompress(src.read_bytes())))
    except (ValueError, KeyError, OSError) as e:
        print(f"warning: aspa-validation hygiene.json.gz unusable ({e}); /aspa/ will say the hourly ASPA check is not available")
        return False
    dest = out / "hygiene"
    (dest / "asn").mkdir(parents=True, exist_ok=True)
    dump = lambda doc: json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    total = len(data := dump(summary))
    (dest / "summary.json").write_bytes(data)
    for i in range(BUCKETS):
        total += len(data := dump(buckets.get(i, {})))
        (dest / "asn" / f"{i}.json").write_bytes(data)
    print(f"aspa-validation hygiene: {len(summary['asns'])} ASNs, {total / 1e6:.1f} MB, as of {summary['as_of']}")
    return True


def details_docs(raw: dict, pairs: dict, mismatched, bad_prefix_counts=0) -> dict:
    """aspa-validation's invalid_pair_details -> {bucket: {"as_of", "pairs": {key: compact}}}.
    Checked against the pairs file the page shows (same as_of, same counts per pair); ValueError otherwise."""
    if raw.get("schema_version") not in SUPPORTED_SCHEMA or raw.get("side") != "origin":
        raise ValueError(f"schema_version {raw.get('schema_version')!r} / side {raw.get('side')!r}")
    if mismatched != 0:
        raise ValueError(f"aspa-validation reports {mismatched!r} mismatched pairs")
    if raw.get("as_of") != pairs.get("as_of"):
        raise ValueError(f"as_of {raw.get('as_of')} differs from the pairs' {pairs.get('as_of')}")
    counts = {f"{p[0]}-{p[1]}": (p[2], p[3]) for p in pairs["pairs"]}
    buckets = {}
    for key, d in raw["pairs"].items():
        if key not in counts or counts[key] != (len(d["paths"]), len(d["routes"])):
            raise ValueError(f"pair {key}: details don't match the pairs file")
        customer = int(key.split("-")[0])
        b = buckets.setdefault(customer % BUCKETS, {"as_of": raw["as_of"], "pairs": {}})
        entry = {"paths": [[x["path"], x["routes"], x["feeds"]] for x in d["paths"]], "routes": d["routes"]}
        # Per prefix: distinct paths seen in all feeds, and how many are ASPA invalid. Kept only when aspa-validation's
        # own check passed and every count is sane (1 <= invalid <= seen) for every prefix of the pair's routes.
        pp = d.get("prefixes")
        if bad_prefix_counts == 0 and isinstance(pp, dict) and {r[0] for r in d["routes"]} <= set(pp) and all(
                isinstance(v, list) and len(v) == 2 and 1 <= v[1] <= v[0] for v in pp.values()):
            entry["prefixes"] = pp
        b["pairs"][key] = entry
    return buckets


def add_breadth(pairs: dict, buckets: dict) -> dict:
    """Add to each pair row its distinct prefixes and distinct origin ASes (from the details), as fields "prefixes" and
    "origins". Unlike invalid paths and routes, these don't grow just because more feeds (more collector peers) are added.
    The list is then sorted by prefixes, then feeds, then origins (all descending)."""
    details = {k: v for b in buckets.values() for k, v in b["pairs"].items()}
    fields = pairs["fields"] + ["prefixes", "origins"]
    rows = []
    for p in pairs["pairs"]:
        d = details[f"{p[0]}-{p[1]}"]
        prefixes = len({r[0] for r in d["routes"]})
        origins = len({path.split()[-1] for path, _routes, _feeds in d["paths"]})
        rows.append(p + [prefixes, origins])
    at = {f: i for i, f in enumerate(fields)}
    rows.sort(key=lambda r: (-r[at["prefixes"]], -r[at["feeds"]], -r[at["origins"]], -r[at["invalid_paths"]], r[0], r[1]))
    return {**pairs, "fields": fields, "pairs": rows}


def build_details(work: Path, out: Path) -> bool:
    """Write data/validation/pairs/; False (nothing written) when missing, mismatched or not matching the pairs."""
    src, pairs_file = (work / "invalid_pair_details.json.gz", out / "invalid_pairs.json") if work else (None, None)
    if not src or not src.exists() or not pairs_file.exists():
        print("warning: no aspa-validation pair details; /aspa/ rows won't expand")
        return False
    try:
        manifest = json.loads((work / "manifest.json").read_text())
        counts = manifest.get("counts", {})
        buckets = details_docs(json.loads(gzip.decompress(src.read_bytes())), json.loads(pairs_file.read_text()),
                               counts.get("invalid_pair_details_mismatched"),
                               counts.get("invalid_pair_details_bad_prefix_counts", 0))
    except (ValueError, KeyError, OSError) as e:
        print(f"warning: aspa-validation pair details unusable ({e}); /aspa/ rows won't expand")
        return False
    dest = out / "pairs"
    dest.mkdir(parents=True, exist_ok=True)
    total = 0
    for i, doc in buckets.items():
        data = json.dumps(doc, separators=(",", ":")).encode()
        (dest / f"{i}.json").write_bytes(data)
        total += len(data)
    # The list itself gets each pair's distinct prefixes and origin ASes, which the page shows and sorts on.
    pairs = add_breadth(json.loads(pairs_file.read_text()), buckets)
    pairs_file.write_bytes(json.dumps(pairs, separators=(",", ":"), ensure_ascii=False).encode())
    print(f"aspa-validation pair details: {sum(len(b['pairs']) for b in buckets.values())} pairs, {total / 1e6:.1f} MB")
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
