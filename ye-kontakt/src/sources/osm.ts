import type { Business } from "../types";
import type { Niche } from "../niches";
import { firstUrl } from "../checks/site";

export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

export function overpassQuery(niche: Niche, city: string): string {
  const safe = city.replace(/["\\]/g, "");
  const parts = niche.osm.map((f) => `nwr(area.a)${f};`).join("");
  return `[out:json][timeout:60];area["name"="${safe}"]["boundary"="administrative"]->.a;(${parts});out tags center;`;
}

interface OsmEl { type: string; id: number; tags?: Record<string, string> }

export function parseOverpass(json: { elements?: OsmEl[]; remark?: string }, niche: string, city: string): Business[] {
  // Overpass віддає 200 + remark при таймауті/перевантаженні → неповні дані. Це помилка, не «0 знайдено».
  if (json.remark && /error|timeout|runtime|out of memory/i.test(json.remark)) throw new Error(`overpass remark: ${json.remark.slice(0, 200)}`);
  if (!Array.isArray(json.elements)) throw new Error("overpass: no elements");
  const out: Business[] = [];
  for (const el of json.elements ?? []) {
    const t = el.tags ?? {};
    const name = t.name ?? t["name:uk"];
    if (!name) continue;
    const website = firstUrl(t.website ?? t["contact:website"] ?? t.url);
    const links = ["contact:instagram", "contact:facebook", "contact:telegram", "contact:viber", "contact:tiktok", "contact:linkedin", "contact:youtube"]
      .map((k) => t[k]).filter(Boolean) as string[];
    out.push({
      id: `osm:${el.type}/${el.id}`,
      source: "osm",
      sourceId: `${el.type}/${el.id}`,
      niche,
      city,
      name,
      website,
      phone: t.phone ?? t["contact:phone"],
      email: t.email ?? t["contact:email"],
      address: [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ") || undefined,
      links,
    });
  }
  return out;
}

export async function fetchOsm(niche: Niche, city: string, fetchImpl: typeof fetch = fetch): Promise<Business[]> {
  const res = await fetchImpl(OVERPASS_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(overpassQuery(niche, city)),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`overpass ${res.status}`);
  return parseOverpass(await res.json(), niche.code, city);
}
