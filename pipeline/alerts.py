"""ASPA alerts from aspa-validation's alerts.json: the /alerts/ page data and Atom feeds.

An alert says: our feeds saw an upstream that CAIDA calls a provider of an AS, and that AS's ASPA does not list it
(opened), or that this no longer holds (cleared: added to the ASPA, no longer seen, no longer a provider, or ASPA
gone). aspa-validation decides when a finding opens or clears (2 hourly runs in a row, strong or partial evidence);
this module only publishes it.

    data/validation/alerts.json  {schema_version, source, built, generated_at, as_of, seeded_at, feeds_total, rules,
                                  counts, run, open: [...], events: [...]}   (aspa-validation's document minus "pending")
    alerts/feed.xml              Atom: every opened / cleared event (newest first, at most FEED_MAX)
    alerts/AS<n>.xml             Atom per AS: that AS's events, plus its findings still open from before the events
                                 window (dated when they opened). One file for every AS with an ASPA, so anyone can
                                 subscribe before anything happens.
Nothing about subscribers is stored anywhere: people subscribe in their own feed reader or feed-to-email service.
"""
import json
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

from pipeline import portal
from pipeline.timefmt import IST, now_ist

SITE = portal.PORTAL_URL
TAG = f"tag:{portal.HOST},2026:"  # follows the domain: a move re-announces every entry once
RELEASE = "https://github.com/aspa-monitor/aspa-validation/releases/download/latest/alerts.json"
SUPPORTED_SCHEMA = {1}
FEED_MAX = 200
REASONS = {
    "added_to_aspa": "now listed in the ASPA",
    "not_seen": "no longer seen as an upstream in our feeds",
    "not_provider": "CAIDA no longer labels it a provider",
    "aspa_gone": "the ASPA is no longer published",
}


def short_name(name: str | None) -> str:
    """Same rule as asnames.js shortName: the part after "HANDLE - ", without a trailing ", CC"."""
    s = (name or "").strip()
    i = s.find(" - ")
    if i > 0 and s[i + 3:].strip():
        s = s[i + 3:].strip()
    if len(s) > 4 and s[-4:-2] == ", " and s[-2:].isalpha() and s[-2:].isupper():
        s = s[:-4].strip()
    return s or (name or "")


NAME_MAX = 28


def clip_name(s: str, limit: int = NAME_MAX) -> str:
    """Same rule as asnames.js clipName: at most `limit` characters, cut at a word break, ending in "…"."""
    if len(s) <= limit:
        return s
    cut = s[:limit - 1]
    sp = cut.rfind(" ")
    if s[limit - 1] != " " and sp >= limit / 2:
        cut = cut[:sp]
    return cut.rstrip(" ,.;:&(-") + "…"


def check(doc: dict) -> dict:
    if doc.get("schema_version") not in SUPPORTED_SCHEMA:
        raise ValueError(f"schema_version {doc.get('schema_version')!r}")
    for r in doc["open"] + doc["events"]:
        if not (isinstance(r.get("customer"), int) and isinstance(r.get("provider"), int)):
            raise ValueError(f"bad row {str(r)[:120]}")
    for e in doc["events"]:
        if e.get("type") not in ("opened", "cleared") or not e.get("id"):
            raise ValueError(f"bad event {str(e)[:120]}")
    return doc


def page_doc(doc: dict) -> dict:
    out = {k: v for k, v in doc.items() if k not in ("pending", "run_key", "feeds")}
    return {"schema_version": 1, "source": RELEASE, "built": now_ist(), **out}


def _ist(t: str) -> str:
    return datetime.fromisoformat(t).astimezone(IST).strftime("%Y-%m-%d %H:%M IST")


def _as(asn: int, names: dict) -> str:
    n = clip_name(short_name(names.get(asn)))
    return f"AS{asn} {n}" if n else f"AS{asn}"


def entry_text(e: dict, names: dict, ixrs: dict) -> tuple[str, str]:
    """(title, html content) of one event or open finding (kind in e["type"]: opened / cleared / open)."""
    c, p = e["customer"], e["provider"]
    cn, pn = _as(c, names), _as(p, names)
    seen = (f"seen by {e['feeds']} of {e['feeds_total']} feeds ({e['evidence']} evidence), "
            f"{round(e['share'] * 100)}% of the routes AS{c} passes to its upstreams")
    lines = []
    if e["type"] == "cleared":
        why = REASONS.get(e.get("reason"), e.get("reason") or "")
        title = f"Cleared: {cn}: {pn} {why}"
        lines.append(f"{pn} was an upstream of {cn} that CAIDA labels a provider, missing from its ASPA "
                     f"(open since {_ist(e['since'])}). It is {why} (routing data as of {_ist(e['as_of'])}).")
    else:
        title = f"{cn}: provider {pn} seen, not in its ASPA"
        if e["type"] == "open":
            title += f" (open since {_ist(e['since'])[:10]})"
        lines.append(f"Our feeds see {pn} receiving routes directly from {cn}, CAIDA labels {pn} a provider of {cn}, "
                     f"and the ASPA of AS{c} does not list it: {seen}.")
        lines.append(f"{'Opened' if e['type'] == 'opened' else 'Open since'} "
                     f"{_ist(e['at'] if e['type'] == 'opened' else e['since'])}"
                     + (f"; routing data as of {_ist(e['as_of'])}." if e.get("as_of") else "."))
        if e.get("as0"):
            lines.append(f"The ASPA of AS{c} lists only AS0, which says it has no providers at all.")
        if str(p) in ixrs:
            lines.append(f"PeeringDB lists {pn} as an IX route server: not a transit provider, but a route server "
                         "that shows up in AS paths should be in its clients' ASPAs if they peer through it.")
        lines.append(f"If {pn} is a provider of {cn}, add it to the ASPA. Routes from {cn} through {pn} are then no "
                     "longer ASPA Invalid. Collector data can miss or mislabel links: check before changing the ASPA.")
    if e["type"] != "cleared" and names.get(c) and short_name(names[c]) != names[c]:
        lines.append(f"Registered names: AS{c} {names[c]}" + (f"; AS{p} {names[p]}" if names.get(p) else "") + ".")
    link = f"{SITE}/hygiene/#asn={c}"
    lines.append(f'<a href="{link}">Check AS{c} on ASPA Monitor</a> · <a href="{SITE}/alerts/">All alerts</a>')
    return title, "".join(f"<p>{escape(x) if not x.startswith('<a ') else x}</p>" for x in lines)


def _entry(e: dict, names: dict, ixrs: dict) -> str:
    title, html = entry_text(e, names, ixrs)
    if e["type"] == "open":
        eid = f"{TAG}open/{e['customer']}-{e['provider']}-{datetime.fromisoformat(e['since']):%Y%m%d%H%M}"
        updated = e["since"]
    else:
        eid, updated = f"{TAG}alert/{e['id']}", e["at"]
    return (f"<entry><id>{escape(eid)}</id><title>{escape(title)}</title><updated>{updated}</updated>"
            f'<link rel="alternate" type="text/html" href="{SITE}/hygiene/#asn={e["customer"]}"/>'
            f'<category term="{e["type"]}"/><content type="html">{escape(html)}</content></entry>')


def atom(path: str, title: str, subtitle: str, entries: list[dict], updated: str, names: dict, ixrs: dict) -> str:
    entries = sorted(entries, key=lambda e: e["at"] if e["type"] != "open" else e["since"], reverse=True)
    body = "".join(_entry(e, names, ixrs) for e in entries)
    return ('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">'
            f"<id>{TAG}{escape(path)}</id><title>{escape(title)}</title><subtitle>{escape(subtitle)}</subtitle>"
            f'<updated>{updated}</updated><link rel="self" href="{SITE}{path}"/>'
            f'<link rel="alternate" type="text/html" href="{SITE}/alerts/"/>'
            "<author><name>ASPA Monitor</name></author>"
            f'<icon>{SITE}/favicon.svg</icon>{body}</feed>\n')


def feeds(doc: dict, asns: set[int], names: dict, ixrs: dict) -> dict[str, str]:
    """{file name: Atom XML} for the all-alerts feed and one per AS."""
    events = doc["events"]
    opened_keys = {(e["customer"], e["provider"], e["at"]) for e in events if e["type"] == "opened"}
    still_open = [{**r, "type": "open", "feeds_total": doc["feeds_total"]} for r in doc["open"] if (r["customer"], r["provider"], r["since"]) not in opened_keys]
    fallback = doc.get("seeded_at") or doc["generated_at"]
    sub = ("Upstreams our route-collector feeds see that CAIDA labels providers but the AS's ASPA does not list "
           "(opened), and when that ends (cleared). Hourly, routing data from RIPE RIS and RouteViews.")
    sub_all = sub + (" This feed lists only changes: it starts empty and gets an entry each time an alert opens or "
                     "clears. Each AS's own feed (/alerts/AS<number>.xml) also lists what is open now.")
    out = {"feed.xml": atom("/alerts/feed.xml", "ASPA Monitor: ASPA alerts (all ASes)", sub_all, events[:FEED_MAX],
                            events[0]["at"] if events else fallback, names, ixrs)}
    by_as: dict[int, list] = {}
    for e in events + still_open:
        by_as.setdefault(e["customer"], []).append(e)
    for asn in sorted(asns | set(by_as)):
        es = by_as.get(asn, [])
        newest = max((e["at"] if e["type"] != "open" else e["since"] for e in es), default=fallback)
        out[f"AS{asn}.xml"] = atom(f"/alerts/AS{asn}.xml", f"ASPA Monitor: ASPA alerts for {_as(asn, names)}", sub,
                                   es, newest, names, ixrs)
    return out


def suggest_doc(asns: set[int], names: dict, built: str) -> dict:
    """data/alerts/asns.json for the AS suggestions in the email form: every AS with an ASPA (the ones alerts can be
    about), with its short name. {"built": IST, "asns": [[asn, "short name"], ...]} sorted by number."""
    return {"built": built, "asns": [[a, short_name(names.get(str(a)) or names.get(a))] for a in sorted(asns)]}


def build(work: Path | None, out: Path, site_out: Path, names: dict, ixrs: dict, asns: set[int]) -> bool:
    """Write data/validation/alerts.json and alerts/*.xml; False (nothing written) if missing or wrong."""
    src = work / "alerts.json" if work else None
    if not src or not src.exists():
        print("warning: no aspa-validation alerts.json; /alerts/ will say the data is not available")
        return False
    try:
        doc = check(json.loads(src.read_text()))
        files = feeds(doc, asns, names, ixrs)
    except (ValueError, KeyError, TypeError) as e:
        print(f"warning: aspa-validation alerts unusable ({e}); /alerts/ will say the data is not available")
        return False
    out.mkdir(parents=True, exist_ok=True)
    data = json.dumps(page_doc(doc), separators=(",", ":"), ensure_ascii=False).encode()
    (out / "alerts.json").write_bytes(data)
    dest = site_out / "alerts"
    dest.mkdir(parents=True, exist_ok=True)
    total = 0
    for name, xml in files.items():
        b = xml.encode()
        (dest / name).write_bytes(b)
        total += len(b)
    print(f"alerts: {doc['counts']['open']} open, {len(doc['events'])} events, {len(files)} feeds, "
          f"{total / 1e6:.1f} MB, page data {len(data) / 1e3:.0f} kB")
    return True
