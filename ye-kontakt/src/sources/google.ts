import type { Business } from "../types";
import type { Niche } from "../niches";
import { firstUrl } from "../checks/site";

/** Google Places API (New) Text Search. Потрібен ключ GOOGLE_PLACES_KEY. */
const FIELDS = [
  "places.id", "places.displayName", "places.websiteUri", "places.nationalPhoneNumber",
  "places.formattedAddress", "places.rating", "places.userRatingCount", "places.regularOpeningHours", "nextPageToken",
].join(",");

interface Place {
  id: string;
  displayName?: { text: string };
  websiteUri?: string;
  nationalPhoneNumber?: string;
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: unknown;
}

export function parsePlaces(places: Place[], niche: string, city: string): Business[] {
  return places.filter((p) => p.displayName?.text).map((p) => ({
    id: `google:${p.id}`,
    source: "google" as const,
    sourceId: p.id,
    niche,
    city,
    name: p.displayName!.text,
    website: firstUrl(p.websiteUri),
    phone: p.nationalPhoneNumber,
    address: p.formattedAddress,
    rating: p.rating,
    reviewsCount: p.userRatingCount ?? 0,
    hasHours: !!p.regularOpeningHours,
  }));
}

export async function fetchGoogle(niche: Niche, city: string, key: string, maxPages = 3, fetchImpl: typeof fetch = fetch): Promise<Business[]> {
  const out: Business[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const res = await fetchImpl("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELDS },
      body: JSON.stringify({ textQuery: `${niche.google} ${city}`, languageCode: "uk", regionCode: "UA", pageToken }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`places ${res.status}`);
    const j = (await res.json()) as { places?: Place[]; nextPageToken?: string };
    out.push(...parsePlaces(j.places ?? [], niche.code, city));
    pageToken = j.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}
