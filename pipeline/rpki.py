"""This portal's own RPKI summary, from rpki-aspa-data's rolling "latest" release (manifest and meta.json).

For the /aspa/ page's "ASes with an ASPA" tile and the banner's RPKI time:
    data/rpki/summary.json = {"schema_version": 1, "source": url, "generated_at": IST, "as_of": IST,
        "aspas": n (customer ASes with a valid ASPA now), "vrps": n, "validator": "rpki-client 9.9",
        "trust_anchors": [...], "per_ta": {"apnic": n, ...} (ASes with a valid ASPA under each trust anchor,
        from meta.json; {} without it), "built": IST}
If the download fails or looks wrong, nothing is written and the page leaves the tile out.
Customers by provider (ASes whose ASPA lists the provider), for ASPA Look Up and /hygiene/, from aspas.json:
    data/rpki/customers/<provider % 100>.json = {"as_of": IST, "customers": {"<provider>": [[customer, [ta, ...]], ...]}}
    customers sorted by number; AS0 (no providers) is not a provider and is left out. Written only when aspas.json
    matches the manifest (size, sha256, count).

    python -m pipeline.rpki download --work work/rpki
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

from pipeline.ris.fetch import _get
from pipeline.timefmt import now_ist

RELEASE_BASE = "https://github.com/aspa-monitor/rpki-aspa-data/releases/download/latest/"
SUPPORTED_SCHEMA = {1}
BUCKETS = 100


def download(work: Path) -> None:
    """manifest.json and meta.json (per trust anchor counts) of the latest rpki-aspa-data snapshot."""
    manifest = json.loads(_get(RELEASE_BASE + "manifest.json", timeout=30))
    if manifest.get("schema_version") not in SUPPORTED_SCHEMA:
        raise RuntimeError(f"rpki-aspa-data schema_version {manifest.get('schema_version')!r} not supported")
    work.mkdir(parents=True, exist_ok=True)
    (work / "manifest.json").write_text(json.dumps(manifest, indent=2))
    try:  # optional: the page then shows the total only
        meta = json.loads(_get(RELEASE_BASE + manifest.get("meta", "meta.json"), timeout=30))
        (work / "meta.json").write_text(json.dumps(meta, indent=2))
    except Exception as e:  # noqa: BLE001
        print(f"warning: rpki-aspa-data meta.json not downloaded ({e}); no per-RIR counts")
    try:  # optional: ASPA Look Up and /hygiene/ then show no customers
        meta_a = manifest["files"]["aspas"]
        data = _get(RELEASE_BASE + meta_a["asset"], timeout=60)
        if len(data) != meta_a["bytes"] or hashlib.sha256(data).hexdigest() != meta_a["sha256"]:
            raise RuntimeError("size or sha256 differs from the manifest")
        (work / "aspas.json").write_bytes(data)
    except Exception as e:  # noqa: BLE001
        print(f"warning: rpki-aspa-data aspas.json not downloaded ({e}); no customer lists")
    print(f"downloaded rpki-aspa-data manifest: {manifest['counts']['aspas']} ASPAs, as of {manifest.get('as_of')}")


def per_ta(meta: dict | None, as_of: str) -> dict:
    """{ta: ASes with a valid ASPA} from meta.json, only when it is the same snapshot as the manifest."""
    if not meta or meta.get("as_of") != as_of or not isinstance(meta.get("per_ta"), dict):
        return {}
    out = {ta: v.get("aspas") for ta, v in meta["per_ta"].items() if isinstance(v, dict)}
    return out if all(isinstance(n, int) and n >= 0 for n in out.values()) else {}


def summary_doc(m: dict, meta: dict | None = None) -> dict:
    """rpki-aspa-data's manifest (and meta.json) -> the page's summary."""
    if m.get("schema_version") not in SUPPORTED_SCHEMA:
        raise ValueError(f"schema_version {m.get('schema_version')!r}")
    counts, v = m["counts"], m.get("validator") or {}
    if not isinstance(counts.get("aspas"), int) or counts["aspas"] <= 0 or not m.get("as_of"):
        raise ValueError(f"bad counts or as_of: {counts!r}, {m.get('as_of')!r}")
    return {
        "schema_version": 1, "source": RELEASE_BASE + "manifest.json",
        "generated_at": m.get("generated_at"), "as_of": m["as_of"],
        "aspas": counts["aspas"], "vrps": counts.get("vrps"),
        "validator": " ".join(str(x) for x in (v.get("name"), v.get("version")) if x),
        "trust_anchors": v.get("trust_anchors") or [], "per_ta": per_ta(meta, m["as_of"]), "built": now_ist(),
    }


def customer_shards(aspas: dict, manifest: dict) -> dict[int, dict]:
    """aspas.json -> {shard: {"as_of", "customers": {"<provider>": [[customer, tas], ...]}}}; ValueError if it is not
    the manifest's snapshot."""
    if aspas.get("schema_version") not in SUPPORTED_SCHEMA or aspas.get("as_of") != manifest.get("as_of"):
        raise ValueError(f"aspas.json schema {aspas.get('schema_version')!r} / as_of {aspas.get('as_of')!r}")
    rows = aspas.get("aspas") or []
    if len(rows) != manifest["counts"]["aspas"]:
        raise ValueError(f"aspas.json has {len(rows)} ASPAs, the manifest {manifest['counts']['aspas']}")
    by: dict[int, list] = {}
    for r in rows:
        c = r["customer_asn"]
        for p in r["providers"]:
            if p:
                by.setdefault(int(p), []).append([int(c), list(r.get("tas") or [])])
    shards: dict[int, dict] = {}
    for p in sorted(by):
        shard = shards.setdefault(p % BUCKETS, {"as_of": manifest["as_of"], "customers": {}})
        shard["customers"][str(p)] = sorted(by[p])
    return shards


def build_customers(work: Path | None, out: Path) -> bool:
    """Write data/rpki/customers/<n>.json; False (nothing written) when aspas.json is missing or wrong."""
    src = work / "aspas.json" if work else None
    if not src or not src.exists() or not (work / "manifest.json").exists():
        print("warning: no rpki-aspa-data aspas.json; no customer lists")
        return False
    try:
        shards = customer_shards(json.loads(src.read_text()), json.loads((work / "manifest.json").read_text()))
    except (ValueError, KeyError, TypeError) as e:
        print(f"warning: rpki-aspa-data aspas.json unusable ({e}); no customer lists")
        return False
    d = out / "customers"
    d.mkdir(parents=True, exist_ok=True)
    total = 0
    for n, doc in shards.items():
        data = json.dumps(doc, separators=(",", ":")).encode()
        (d / f"{n}.json").write_bytes(data)
        total += len(data)
    print(f"rpki-aspa-data customers: {sum(len(s['customers']) for s in shards.values())} providers, "
          f"{len(shards)} files, {total / 1e3:.0f} kB")
    return True


def build(work: Path | None, out: Path) -> bool:
    """Write data/rpki/summary.json; False (nothing written) when the download is missing or wrong."""
    src = work / "manifest.json" if work else None
    if not src or not src.exists():
        print("warning: no rpki-aspa-data manifest; /aspa/ shows no ASPA count")
        return False
    try:
        meta_src = work / "meta.json"
        meta = json.loads(meta_src.read_text()) if meta_src.exists() else None
        doc = summary_doc(json.loads(src.read_text()), meta)
    except (ValueError, KeyError, TypeError) as e:
        print(f"warning: rpki-aspa-data manifest unusable ({e}); /aspa/ shows no ASPA count")
        return False
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps(doc, separators=(",", ":")))
    print(f"rpki-aspa-data: {doc['aspas']} ASPAs, as of {doc['as_of']}")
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
