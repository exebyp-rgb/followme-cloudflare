import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { analyzeSite, fetchSite } from "../src/checks/site";
import type { Business, SiteFetch } from "../src/types";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const biz = (p: Partial<Business> = {}): Business => ({ id: "osm:node/1", source: "osm", sourceId: "node/1", niche: "car_repair", city: "Київ", name: "X", website: "sto.example", ...p });
const site = (html: string, p: Partial<SiteFetch> = {}): SiteFetch => ({ requestedUrl: "http://sto.example", finalUrl: "https://sto.example/", status: 200, ms: 800, headers: {}, html, ...p });
const NOW = new Date("2026-12-10");
const codes = (d: { problems: { code: string }[] }) => d.problems.map((p) => p.code).sort();

describe("analyzeSite", () => {
  it("old site → modernize offer", () => {
    const d = analyzeSite(biz(), site(fx("old-site.html"), { finalUrl: "http://sto.example/" }), NOW);
    expect(d.outdatedScore).toBeGreaterThanOrEqual(60);
    expect(d.offer).toBe("modernize");
    expect(codes(d)).toEqual(expect.arrayContaining(["no_https", "no_mobile", "phone_not_clickable", "no_messenger", "no_booking", "stale_copyright"]));
    expect(d.reachable).toBe(true);
  });
  it("modern site → no serious problems, competitor present", () => {
    const d = analyzeSite(biz({ niche: "vet" }), site(fx("modern-site.html")), NOW);
    expect(d.problems.filter((p) => p.severity >= 2)).toEqual([]);
    expect(d.competitorPresent).toBe(true);
    expect(d.outdatedScore).toBe(0);
  });
  it("site down → severity 3", () => {
    const d = analyzeSite(biz(), site("", { status: 0, error: "timeout" }), NOW);
    expect(codes(d)).toContain("site_down");
    expect(d.offer).toBe("none"); // сервер лагодити не можемо — нічого не продаємо, лише порада
  });
  it("osm: missing data is not a problem", () => {
    expect(analyzeSite(biz({ website: undefined }), null, NOW).problems).toEqual([]);
  });
  it.each([[530, "domain_dead"], [526, "ssl_invalid"], [522, "site_down"]])("cloudflare status %i → %s", (status, code) => {
    expect(codes(analyzeSite(biz(), site("", { status }), NOW))).toContain(code);
  });
  it("no website, no phone (google)", () => {
    const d = analyzeSite(biz({ website: undefined, source: "google" }), null, NOW);
    expect(codes(d)).toEqual(["no_phone_listed", "no_website"]);
    expect(d.reachable).toBe(false);
  });
  it("low google rating flagged", () => {
    const d = analyzeSite(biz({ rating: 3.6, reviewsCount: 40 }), site(fx("modern-site.html")), NOW);
    expect(codes(d)).toContain("low_rating");
  });
});

describe("fetchSite", () => {
  it("never throws on network error", async () => {
    const r = await fetchSite("dead.example", 1000, (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch);
    expect(r.status).toBe(0);
    expect(r.error).toContain("ECONNREFUSED");
  });
  it("adds scheme, reads html", async () => {
    const r = await fetchSite("ok.example", 1000, (async (u: string) => new Response("<html></html>", { headers: { "content-type": "text/html" } })) as typeof fetch);
    expect(r.requestedUrl).toBe("http://ok.example");
    expect(r.html).toBe("<html></html>");
  });
});
