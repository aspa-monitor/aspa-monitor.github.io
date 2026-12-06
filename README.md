# ASPA Monitor

The public web portal of the ASPA Monitor project: **https://aspa-monitor.gauravkansal.in/**
(`https://aspa-monitor.github.io/` redirects there).

| Repo | Role |
|---|---|
| [ris-routing-data](https://github.com/aspa-monitor/ris-routing-data) | RIPE RIS → hourly routes / paths / adjacency snapshots (hourly :20 UTC) |
| [rpki-aspa-data](https://github.com/aspa-monitor/rpki-aspa-data) | Validated RPKI ASPA objects (hourly :30 UTC) |
| [aspa-validation](https://github.com/aspa-monitor/aspa-validation) | ASPA verdicts from both datasets (hourly :50 UTC) |
| **aspa-monitor.github.io** (this) | The website. Static pages + data copied from the releases above |

## Pages
- `/lookup/` — RIS prefix lookup. Takes a prefix (exact match, or longest covering prefix) or an IP address
  (longest match), IPv4 or IPv6. Shows each route's AS path (clean and raw), origin, path length, last change (IST),
  communities, OTC, aggregator, AS_SET members and flags with explanations, plus covering and more-specific prefixes.
  Each route gets an RPKI ROV badge (valid / invalid / not found for prefix + origin), live from the BGPKIT API
  (`site/assets/rov.js`, daily RPKI snapshot); for an invalid route the covering ROAs say why (wrong origin or too
  specific for maxLength). Interim, until rpki-aspa-data publishes ROAs.
  An AS path graph draws the peers' paths to the matched prefix (`site/assets/pathgraph.js`); peers that send
  no routes of the queried family (e.g. IPv4-only peers) are left out. By default ("6 best peers") it draws at most
  6 peers, each with its own box and line, picked so their paths differ as much as possible (`pickPeers` in
  `site/assets/peergroups.js`), preferring Tier 1 peers (`TIER1`, a fixed list): the first pick is the best Tier 1
  path, ties go to Tier 1, and Tier 1 peers are listed first. A Tier 1 peer buys no transit, so its path only climbs
  and every ASPA arrow on it points towards the peer; other peers keep the regional views. When the manifest tags sources
  with a `region`, the Peers choice also offers "Peers near you": the same pick among peers in the visitor's UN M49
  sub-region (e.g. Southern Asia), widened to the whole continent when fewer than 2 peers there have a route
  (`site/assets/regions.js`). The visitor's region comes from the browser's timezone (nothing is sent anywhere);
  a Region picker changes it and is remembered in the browser. The card's Peers choice "All sources" draws every peer instead, and peers whose paths
  are the same after their own AS then share one box and one set of lines (the first peer's colour), worked out
  fresh for every search. Colours are handed out per search to the peers actually drawn, in drawing order
  (`colourSlots` in `peergroups.js`; 16 solid colours, so a drawing of up to 6 peers never runs out), so a peer can
  have a different colour on different searches; its tab in "Routes per peer" takes the same colour, and peers not
  drawn show no swatch. On a narrow card (phones; graph under 600 px wide) the graph is compact: the 3 best peers (the first 3 picks,
  so always among the 6 a laptop shows), boxes with the AS number only and a short ROV pill (ROV ✓ / ✗ / –), and
  Top to bottom by default (the phone and laptop layout choices are remembered separately). Tapping a box or line
  mark writes its name or verdict in a line under the graph, since tooltips don't show on touch. Below it, one "Routes per peer" card has a tab per peer (one sideways row on phones); each tab holds that peer's full route section. Graph boxes show the organisation
  part of an AS name ("AT&T Enterprises, LLC" from "ATT-INTERNET4 - AT&T Enterprises, LLC"; full name in the tooltip),
  and the origin box carries the same RPKI ROV verdict as the route cards, outlined green (valid), red (invalid) or
  grey (not found). AS numbers are plain chips, not links.
  Each route also gets an **ASPA** verdict (valid / invalid / unknown, with the reason and a pair-by-pair breakdown),
  worked out in the browser from the site's own ASPA copy (`site/assets/aspapath.js`, draft-ietf-sidrops-aspa-verification).
  RIS collectors get every peer's full table, so paths are checked as routes received from a provider (the draft's
  downstream procedure, as BGPKIT and Cloudflare Radar do for collector data). Verdicts and ramp lengths were checked
  against Cloudflare Radar's ASPA validator on sample paths. The graph's peer chips carry the verdict and the caption
  counts them; peers whose verdicts differ are never merged into one box. Lines between boxes carry pair marks:
  a red ✗ where a drawn path breaks ASPA (always shown) and a green ✓ for an authorised pair (always shown) with an
  arrow pointing at the provider (←✓ / ✓→, or ↑ / ↓ top to bottom; ↔ when each lists the other; no arrow when merged
  peers disagree).
  **Trial:** a second tab of the graph card, "AS relationships", draws the same paths with one line per AS pair coloured by
  the relationship BGPKIT infers from observed routes (`/v4/routing/as2rel`, daily; `site/assets/asrel.js`):
  ↑ customer → provider, ↓ provider → customer, ↔ peers, ≈ mixed, ? not known. A **!** marks a pair where the data says
  customer → provider but the customer's ASPA leaves that provider out (the ASPA is then probably out of date).
  Remove the tab by setting `SHOW_REL_MAP = false` in `site/assets/lookup.js`. The card also has a Layout choice (Left to right, the default, or Top to bottom; remembered in the browser; `renderGraphPanel` in `pathgraph.js`). Shareable URLs: `/lookup/?q=1.10.10.0/24&source=rrc00_AS7018` (`source=all` for all sources).
  AS names are fetched live in the browser from the RIPEstat `as-overview` API (8 s timeout), cached in `localStorage`
  for 7 days. If RIPEstat fails or has no name, the page uses the site's own copy of RIPE NCC's
  [asn.txt](https://ftp.ripe.net/ripe/asnames/asn.txt) (all RIRs), shown in italics and cached for 1 day.
- `/aspa/` — ASPA statistics, interim: fetched live in the browser from the free [BGPKIT API](https://bgpkit.com/api)
  (`site/assets/aspa.js`, client in `site/assets/bgpkit.js`; the number of ASes with an ASPA, top invalid
  customer/provider pairs, and "ASPA Look Up" for any AS, whose providers are tagged "seen" or "not seen" as the AS's
  upstream in this portal's own feeds, from aspa-validation's hygiene data; above that table a provider fan
  (`site/assets/aspafan.js`: the AS below its providers, line width = share of its upstream routes, red for CAIDA
  providers seen but not in the ASPA, at most 8 boxes, a column on phones); below them, "Seen in our feeds, not in the ASPA"
  lists the upstreams our feeds saw that the ASPA leaves out, so the holder knows what to add: CAIDA providers first
  ("Add to ASPA", or "Add to ASPA?" when only a few feeds saw it), then upstreams CAIDA can't classify ("Check"), and
  peers or customers folded away since they usually need no entry; `notInAspa` in `site/assets/hygienedata.js`).
  IX route servers get their own advice there ("IX route server": not a transit provider; list it if the AS peers through
  it, since a route server that shows up in AS paths is non-transparent and the ASPA draft says its clients list it). Replaced by this project's own verdicts once aspa-validation
  publishes them.
  The "Top invalid customer - provider pairs" list has a Customer AS from choice: India (default), AP region or World,
  on the customer AS (the network that published the ASPA; the provider can be anywhere). With our own data the
  columns are Prefixes (distinct prefixes whose paths break at this hop; sorted on), Origin ASes and Feeds, which don't
  grow just because feeds are added (invalid paths and routes do, so they are only in the details),
  10 pairs a page (`site/assets/pairregions.js`). It lists every pair from this portal's own feeds, computed
  hourly by aspa-validation (`pipeline/validation.py` -> `data/validation/invalid_pairs.json`; only side "origin",
  where the customer sent the route to a provider its ASPA doesn't list; regions from the customer's country and
  registry in that file). With our own data each row expands from its Prefixes number: prefixes behind the same
  set of AS paths share one block (`prefixGroups` in `site/assets/pairregions.js`; biggest first, 10 blocks a page): the
  prefixes as links to /lookup/ with their "invalid/seen" distinct paths when aspa-validation provides it (first 12, then
  "+N more"), then those paths once, one per line. Each path is drawn as boxes (AS number, short name under it) joined by arrows,
  read left to right: the feed's peer reaches the prefix through them, origin last. The customer -> provider hop is
  highlighted with a red ✗ arrow, and on laptops the paths are lined up on it; on phones the boxes show AS numbers only
  and each path wraps. A box's tooltip has the full name (and, on the first box, the feed); each expanded pair says who allocated the customer AS (APNIC directly, or an NIR under APNIC such as IRINN,
  from APNIC's extended delegated statistics). The list itself is 10 pairs a page, with short AS names (aspa-validation's invalid_pair_details.json.gz -> `data/validation/pairs/
  <customer % 100>.json`, used only when it matches the pairs file and aspa-validation reports no mismatch). If that file is missing, it falls back to BGPKIT's top 200 pairs for the day with regions
  from APNIC's delegated statistics (`pipeline/asregions.py` -> `data/asregions/apnic.json`, which also lists the NIR blocks).
- `/hygiene/` — ASPA hygiene: each published ASPA compared hourly with the upstreams seen in this portal's feeds,
  computed by [aspa-validation](https://github.com/aspa-monitor/aspa-validation) (`hygiene.json.gz`; the page computes
  nothing new). A registry choice (APNIC by default, the others, or all) and a country choice give counts per group
  and per country, and the list of ASes whose ASPA does not list an observed provider (strong and partial evidence
  first; weak, seen by few feeds, listed apart). "Check an AS" (AS148000 when the box is empty) shows one AS: its upstreams (CAIDA relationship, in the
  ASPA or not, share of routes, feeds, evidence, "observed on <date> via AS Y, not in ASPA") and its ASPA providers
  (seen or not). The CAIDA citation is printed as CAIDA's terms require. Data: `pipeline/validation.py` ->
  `data/validation/hygiene/summary.json` (lists and counts) and `asn/<asn % 100>.json` (one entry per AS); code
  `site/assets/hygiene.js`, `hygienedata.js`.
- `/alerts/` — ASPA alerts: an alert **opens** when our feeds see an upstream of an AS that CAIDA labels a provider and
  the AS's ASPA (an AS0-only one too) does not list it, with strong or partial evidence, in 2 hourly runs in a row; it
  **clears** when, in 2 runs in a row, the provider is in the ASPA, the hop is no longer seen, CAIDA no longer calls it a
  provider, or the ASPA is gone (weak evidence alone does not clear it). aspa-validation decides this
  (`alerts.json`, see its README); this portal only publishes it (`pipeline/alerts.py`). The page lists the last 30 days
  of alerts (registry choice, Opened / Cleared, 20 a page), tiles for open now / opened / cleared, and "Follow an AS"
  (`#asn=7642`), which gives the AS's Atom feed link and its findings open now (`site/assets/alerts.js`,
  `alertsdata.js`). **Atom feeds**: `/alerts/feed.xml` (every alert, newest 200) and `/alerts/AS<n>.xml` for every AS
  with an ASPA (about 4,500 files, 4 MB), so anyone can subscribe before anything happens; a per-AS feed also lists that
  AS's findings that were open before the 30-day window, dated when they opened. Entry titles use short AS names (clipped
  at 28 characters as on the pages), the content has the registered names, evidence, IX route server and AS0 notes, and a
  link to /hygiene/#asn=.
  **Email alerts:** "Get alerts by email" on /alerts/ (email, up to 20 ASes, alert kinds ASPA and/or ROV (both ticked
  by default; sent as `kinds`), daily digest after 09:00 IST or each alert, Cloudflare Turnstile) talks to the alerts Worker in the private repo aspa-monitor/alerts, which keeps the subscribers.
  The confirm link opens `/alerts/confirm/#t=…` and every email links to `/alerts/manage/#t=…`; both pages change
  nothing until a button is pressed, so mail scanners that open links can't act (`site/assets/alertsapi.js`,
  `alertsconfirm.js`, `alertsmanage.js`; both pages are `noindex`, `no-referrer`). The Worker's address and the
  Turnstile site key come from the repository variables `ALERTS_API_URL` and `TURNSTILE_SITEKEY` (pages.yml →
  `build_site.write_alerts_config` → `data/alerts/config.json`, `{"api": null}` when unset); without them the form says sign-up is not open yet.
- **Sign in with PeeringDB** (`/login/`, `/login/callback/`, `/account/`; `noindex`, `no-referrer`, not in the
  sitemap; the nav's Login link reads Account while this browser is signed in, `theme.js`): anyone with a PeeringDB account signs in (OAuth 2.0 with PKCE; the alerts Worker holds the PeeringDB
  client secret and signs a 12-hour session, `src/login.js` in aspa-monitor/alerts). `/account/` lists the person's
  PeeringDB networks, each with PeeringDB's record (read live from PeeringDB's public API) and ASPA Monitor's own data
  (ASPA group, open ASPA and ROV findings, loose ROAs). The first 5 open ROV findings are listed with registry
  holder names: "AS64511 (Example Telecom)" for the origin, ROA and unknown-upstream ASes, and "prefix held by …" for
  the prefix, from rov-validation's `holder_names.json` (optional; `pipeline/rov.py` puts only the names each AS needs
  into `data/rov/asn/<shard>.json`). A name that is only a registry description is greyed. The profile stays in the browser (`localStorage`); nothing is
  stored by the portal or the Worker (`site/assets/login.js`, `loginapi.js`, `account.js`, `accountdata.js`). An admin
  page for signed-in admins will sit under it later.
- Logo: the "No Detour" road sign of the GitHub organisation (a route leak is a detour; ASPA rules it out). `site/favicon.svg`
  is the small mark (diamond and up arrow; also the header mark), `site/assets/logo.svg` the full sign on the home page
  (letters drawn as strokes, no font), with PNG copies for phones (`site/apple-touch-icon.png`, 180 px) and link
  previews (`site/assets/logo-512.png`, the `og:image`).
- AS names are shown short everywhere: the organisation part after "HANDLE - " (`shortName` / `fillNames` in
  `site/assets/asnames.js`), cut to at most 28 characters at a word break with "…" (`clipName`, `NAME_MAX`), with
  the full registered name in the tooltip. Graph boxes fit the name to the box width instead.
  On /aspa/ (the pairs list and ASPA Look Up) each AS name is followed by a registry tag: the APNIC NIR that allocated it
  (IRINN, JPNIC, KRNIC, TWNIC, CNNIC, IDNIC, VNNIC; from APNIC's extended delegated statistics) or else its RIR (from the
  NRO combined delegated stats: `pipeline/asregions.py download-nro` -> `data/asregions/rir.json`).
- An **IX** tag (on /aspa/ and /hygiene/) marks ASNs that PeeringDB lists with network type "Route Server"
  (`pipeline/asregions.py download-ixrs` -> `data/asregions/ixrs.json`, about 730 ASNs; `site/assets/ixrs.js`). The type
  is self-declared in PeeringDB, so a few transit networks carry it too; the page says so.
- A **Tier 1** tag (on /aspa/ and /hygiene/) marks the 16 ASes of the fixed `TIER1` list in `site/assets/peergroups.js`
  (the same list the path graph prefers). On ASPA Look Up a Tier 1 upstream missing from an ASPA, that CAIDA calls a
  provider, comes first under "Add to ASPA" (a Tier 1 only sells transit); a Tier 1 peer stays under "usually no change";
  and looking up a Tier 1 itself says its ASPA is expected to be AS0 only (a note when it lists providers or has no ASPA).
- Colour themes: Auto (follows the system), Daylight, Midnight, Ocean, Sand. Picker in the header (`site/assets/theme.js`),
  saved in `localStorage`; theme colours are CSS variables per `[data-theme]` in `site/assets/style.css`.

## How the data gets here
Browsers can't read GitHub Release assets (no CORS headers), so `.github/workflows/pages.yml` copies them server-side
and deploys GitHub Pages from Actions. **Nothing is committed**: the data only exists in the Pages artifact.

1. Runs hourly at `:35 UTC` (`:05 IST`), on push to `main`, and manually.
   Scheduled runs first compare the upstream `manifest.json` `generated_at` with the one the live site was built from
   (`<portal>/data/ris/manifest.json`, address from `pipeline/portal.py`) and skip the deploy if nothing is new.
2. `pipeline.ris.fetch` downloads `manifest.json`, checks `schema_version` (only `1` is supported; anything else fails
   the job and the old site stays up) and downloads every source's routes/paths/meta, checking size and SHA-256.
3. `pipeline.build_site` copies `site/` and writes `data/ris/` with `pipeline.ris.shard`, then fails if the site is
   over 900 MB (GitHub Pages limit: 1 GB). Today one source is about 131 MB.

## Data layout (`/data/ris/`)
```
manifest.json                 sources, upstream generated_at / as_of, build time (IST)
                              (per source, optional display_name / collector_location / note / archive / region from ris-routing-data;
                              a note is shown as a tooltip on the peer and under it on the home page;
                              the page shows "AT&T (AS7018)", grouped by "rrc00 · Amsterdam"; else "rrc00 · peer AS7018")
<source>/index.json           blocks per family: {"<id>": {"n": routes in file, "t": routes in subtree, "k": split bits}}
<source>/meta.json            ris-routing-data meta for the source
<source>/v4/<id>.json.gz      one address block, gzip-compressed JSON (the page decompresses it); v6/ likewise
../asnames/<asn % 100>.json   backup AS names {"<asn>": "<name>"}, rebuilt every deploy (step skipped if asn.txt fails)
../aspa/aspas.json            validated ASPAs {"aspas": {"<customer AS>": [provider AS, ...]}, source_time, built, counts}
../asregions/apnic.json       APNIC-delegated ASNs per economy {"cc": {"IN": [[first ASN, count], ...]}} (interim, /aspa/ pairs choice)
../asregions/ixrs.json        IX route-server ASNs from PeeringDB {"rs": {"<asn>": "<name>"}, count, built} (IX tag)
../validation/invalid_pairs.json  this portal's own invalid ASPA pairs (aspa-validation, side "origin"), compact rows + "fields"
../validation/hygiene/         summary.json (rows + missing providers) and asn/<asn % 100>.json (full aspa-validation entries)
../validation/pairs/<n>.json    per-pair AS paths and routes for /aspa/'s expandable rows (customer % 100)
../validation/alerts.json       aspa-validation's alerts.json without its internal state ("pending"): open findings + 30 days of events
/alerts/feed.xml, /alerts/AS<n>.xml  Atom feeds built from it (not under /data/)
```
ASPAs (interim, until rpki-aspa-data publishes its own): `pipeline.aspa` downloads Cloudflare's public rpki-client output
(`rpki.cloudflare.com/rpki.json`, all five RIRs), keeps only the ASPAs (about 4,400 customers, 130 kB) and drops expired
ones. A provider list of `[0]` means the customer has no providers. If the download fails or looks wrong (bad entries,
fewer than 2,000 ASPAs), the build reuses the live site's `aspas.json`, which keeps its original `source_time`.
Blocks: `root` holds IPv4 prefixes shorter than /8 (IPv6: /16). Then one block per IPv4 first octet / IPv6 first
16 bits. A block with more than 4,000 routes is split by the next `k` bits (fewest bits that bring each child under
4,000); the parent keeps prefixes shorter than `depth + k`. So every covering prefix of an address sits on the chain
root → /8 → … and a lookup fetches only that chain. Block ids are the block's top bits in hex, plus `-<depth>` when
the depth is not a multiple of 4: IPv4 `103.0.0.0/8` → `67`, `103.160.0.0/11` → `67a-11`, IPv6 `2001::/16` → `2001`.

Each block file is self-contained, with paths referenced by index:
```
{"paths":  [[path, raw_path, length, origin_asn, flags, set_members], ...],
 "routes": [[prefix, peer_index, path_index, origin_asn, communities, otc, aggr_asn, aggr_ip, atomic, timestamp], ...]}
```
`peer_index` points into `index.json` `peers`. `timestamp` is Unix seconds (last change); the page shows it in IST.

## Times
Every time a person sees is IST (UTC+05:30); JSON timestamps are ISO 8601 with `+05:30`. GitHub cron is UTC.
Every page's footer says when the portal was last built (`stamp_built` in `pipeline/build_site.py` fills the
`<!--built-->` mark; the same time as the manifest's `built_at`). Scheduled runs with no new data don't rebuild, so it
is the last deploy.

## Local use
```bash
python3 -m pipeline.ris.fetch download --work work/ris
python3 -m pipeline.asnames download --out work/asn.txt
python3 -m pipeline.aspa download --out work/aspas.json
python3 -m pipeline.build_site --ris-work work/ris --asnames work/asn.txt --aspa work/aspas.json --out _site
python3 -m http.server 8765 --directory _site      # http://localhost:8765/lookup/
python3 -m unittest discover -s tests -t .
node --test tests/js/*.test.mjs
```
No dependencies beyond the Python 3.12+ standard library (and Node 22 for the JS tests).

## Setup (once)
- Repository Settings → Pages → Source: **GitHub Actions**.
- Custom domain `aspa-monitor.gauravkansal.in`: DNS `CNAME` record → `aspa-monitor.github.io`, domain set in
  Settings → Pages (with "Enforce HTTPS"). With Actions deployments GitHub ignores a `CNAME` file, so there is none.
- The portal's own address is one setting: `PORTAL_URL` in `pipeline/portal.py`. Pages, `sitemap.xml` and `robots.txt`
  say `{{PORTAL_URL}}`, which `stamp_portal` in `pipeline/build_site.py` fills in; the Atom feeds' links and entry ids
  (`SITE`, `TAG` in `pipeline/alerts.py`), the downloads' `User-Agent` and the live files the build reads back
  (manifest, ASPA fallback) all come from it. Pages and data use root-relative links (`/lookup/`, `/data/...`).
  `tests/test_portal.py` fails if the domain is hard-coded anywhere else.
- Moving to another domain: (1) add the new domain's DNS `CNAME` → `aspa-monitor.github.io` and set it in
  Settings → Pages; (2) change `PORTAL_URL` and push; (3) outside this repo: the alerts Worker's `PORTAL`
  (`src/config.js`), the Turnstile widget's hostnames, the BIMI DNS record's logo URL and Google Search Console.
  GitHub Pages serves one custom domain, so the old address stops working unless it is redirected elsewhere, and the
  feeds' new entry ids make feed readers show every entry once more as new.
