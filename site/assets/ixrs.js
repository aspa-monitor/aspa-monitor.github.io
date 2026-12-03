// IX route servers: ASNs PeeringDB lists with network type "Route Server" (data/asregions/ixrs.json, built daily
// from PeeringDB by pipeline/asregions.py). Used for the "IX" tag after AS names and for ASPA Look Up's advice.
// The type is self-declared in PeeringDB, so a few transit networks carry it too.
import { fetchRetry } from "./retry.js";

let loaded;
/** Map "<asn>" -> PeeringDB name; empty when the file is missing (then nothing is tagged). */
export function routeServers() {
  if (!loaded) {
    loaded = fetchRetry("/data/asregions/ixrs.json").then((r) => (r.ok ? r.json() : null))
      .then((d) => new Map(Object.entries(d?.rs || {}))).catch(() => new Map());
  }
  return loaded;
}

/** Show the hidden .ix-tag of every [data-asn] chip under root whose ASN is a route server. */
export async function fillIx(root) {
  const rs = await routeServers();
  if (!rs.size) return;
  for (const t of root.querySelectorAll(".asn > .ix-tag[hidden]")) {
    const name = rs.get(String(Number(t.parentElement.dataset.asn)));
    if (name == null) continue;
    t.title = `IX route server (listed as one in PeeringDB)${name ? `: ${name}` : ""}`;
    t.hidden = false;
  }
}

export const IX_TAG = '<span class="ix-tag" hidden>IX</span>';
