// Регресії з незалежного рев'ю етапу 1: кожен тест = знайдена помилка.
import { describe, expect, it, vi } from "vitest";
import { classifyLink, extractContacts, hasContactForm } from "../src/checks/contacts";
import { analyzeSite, fetchSite, fetchSiteChecked, firstUrl } from "../src/checks/site";
import { parseOverpass } from "../src/sources/osm";
import { handleBatch, type Env, type Job } from "../src/pipeline/jobs";
import { dedupeKey, nicheReport, rankNiches } from "../src/ranking";
import type { Business, Diagnosis, SiteFetch } from "../src/types";

const biz = (p: Partial<Business> = {}): Business => ({ id: "osm:node/1", source: "osm", sourceId: "node/1", niche: "car_repair", city: "Київ", name: "X", website: "https://sto.example", ...p });
const site = (html: string, p: Partial<SiteFetch> = {}): SiteFetch => ({ requestedUrl: "https://sto.example", finalUrl: "https://sto.example/", status: 200, ms: 500, headers: {}, html, httpRedirectsToHttps: true, ...p });
const codes = (d: Diagnosis) => d.problems.map((p) => p.code);
const NOW = new Date("2026-12-10");

describe("#1 regex CPU: linear on hostile input", () => {
  it.each([
    ["long email-like run", "a".repeat(1_500_000)],
    ["whitespace", " ".repeat(1_500_000)],
    ["digits", "0".repeat(1_500_000)],
    ["minified attr", `<div data-x="${"ab12".repeat(300_000)}">`],
  ])("%s < 1.5s", (_n, html) => {
    const t = Date.now();
    extractContacts(html);
    analyzeSite(biz(), site(html), NOW);
    expect(Date.now() - t).toBeLessThan(1500);
  });
});

describe("#3 capped body read", () => {
  it("stops reading huge streams", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) { pulled++; c.enqueue(new Uint8Array(1_000_000).fill(97)); if (pulled > 500) c.close(); },
    });
    const r = await fetchSite("https://big.example", 5000, (async () => new Response(body, { headers: { "content-type": "text/html" } })) as typeof fetch);
    expect(r.html.length).toBeLessThanOrEqual(1_500_000);
    expect(pulled).toBeLessThan(10);
  });
  it("skips declared-huge bodies", async () => {
    const r = await fetchSite("https://big.example", 5000, (async () => new Response("x", { headers: { "content-type": "text/html", "content-length": "300000000" } })) as typeof fetch);
    expect(r.html).toBe("");
  });
});

describe("#2 final attempt never lost silently", () => {
  it("retries (→ DLQ) when the error cannot be logged", async () => {
    const env = {
      DB: { prepare: () => ({ bind: () => ({ first: async () => { throw new Error("D1 down"); }, run: async () => { throw new Error("D1 down"); } }) }) },
      SCAN_QUEUE: { sendBatch: vi.fn() }, DISCOVER_QUEUE: { sendBatch: vi.fn() },
    } as unknown as Env;
    const m = { body: { type: "diagnose", businessId: "a" } as Job, attempts: 3, ack: vi.fn(), retry: vi.fn() };
    await handleBatch({ messages: [m] } as unknown as MessageBatch<Job>, env);
    expect(m.ack).not.toHaveBeenCalled();
    expect(m.retry).toHaveBeenCalled();
  });
});

describe("#5 overpass partial results", () => {
  it("remark with timeout → error, not empty success", () => {
    expect(() => parseOverpass({ elements: [], remark: "runtime error: Query timed out" }, "vet", "Київ")).toThrow(/overpass/);
  });
});

describe("#6 phones", () => {
  it.each([
    ["+380 44 123 45 67", "+380441234567"],
    ["+380 (67) 123-45-67", "+380671234567"],
    ["067 12 34 567", "+380671234567"],
    ["тел.: 0(67)123-45-67", "+380671234567"],
  ])("finds %s", (raw, want) => expect(extractContacts(`<p>${raw}</p>`).phones).toEqual([want]));
  it.each([["UA213223130000026007233566001"], ["SKU 2024010112345678"], ["ЄДРПОУ 40123456, 12.03.2024"]])("ignores %s", (raw) => {
    expect(extractContacts(`<p>${raw}</p>`).phones).toEqual([]);
  });
});

describe("#7 share buttons are not channels", () => {
  it.each([
    "viber://forward?text=hi", "whatsapp://send?text=hi", "https://t.me/share/url?url=x",
    "https://www.instagram.com/explore/", "https://facebook.com/watch/", "https://api.whatsapp.com/send?text=hi",
  ])("%s", (l) => expect(classifyLink(l)).toBeNull());
  it.each([
    ["https://t.me/+AbCdEfGhIjKl", "telegram"], ["https://vm.tiktok.com/ZMabc123/", "tiktok"],
    ["https://www.facebook.com/pages/Sto-Motor/123456789", "facebook"], ["https://youtube.com/user/stomotor", "youtube"],
    ["viber://chat?number=%2B380671234567", "viber"],
  ])("%s → %s", (l, k) => expect(classifyLink(l)?.[0]).toBe(k));
});

describe("#8 search form is not a contact form", () => {
  it("wordpress search", () => expect(hasContactForm(`<form role="search" action="/"><input type="search" name="s"></form>`)).toBe(false));
  it("plain search by name=s", () => expect(hasContactForm(`<form action="/?s"><input type="text" name="s"></form>`)).toBe(false));
  it("contact form 7", () => expect(hasContactForm(`<form class="wpcf7-form"><input name="your-name"><input type="tel" name="your-phone"></form>`)).toBe(true));
});

describe("#9 map vs site contacts", () => {
  it("map phone does not create phone_not_clickable; site with nothing → no_contacts_on_site", () => {
    const d = analyzeSite(biz({ phone: "+380 44 123 4567;+380 67 765 4321" }), site(`<meta name=viewport content=x><title>A</title><p>Hello</p>`), NOW);
    expect(codes(d)).not.toContain("phone_not_clickable");
    expect(codes(d)).toContain("no_contacts_on_site");
    expect(d.contacts.phones).toEqual(["+380441234567", "+380677654321"]);
  });
});

describe("#10 no false positives on modern markup", () => {
  it("unquoted viewport, title attrs, copyright entities", () => {
    const html = `<meta name=viewport content="width=device-width"><meta name="description" content="СТО у Києві"><title data-rh="true">СТО</title><a href=tel:+380671234567>call</a><footer>&copy; 2010&ndash;2026</footer>`;
    const d = analyzeSite(biz(), site(html), NOW);
    expect(codes(d)).not.toEqual(expect.arrayContaining(["no_mobile"]));
    expect(codes(d)).not.toContain("no_title");
    expect(codes(d)).not.toContain("stale_copyright");
    expect(codes(d)).not.toContain("no_description");
  });
});

describe("#11 site down needs two failures; WAF is not 'not found'", () => {
  it("rechecks once and recovers", async () => {
    let n = 0;
    const f = (async (_u: string, init?: RequestInit) => {
      if (init?.redirect === "manual") return new Response(null, { status: 301, headers: { location: "https://ok.example/" } });
      n++;
      if (n === 1) throw new Error("timeout");
      return new Response("<title>ok</title>", { headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const r = await fetchSiteChecked("https://ok.example", f, 1);
    expect(r.status).toBe(200);
    expect(n).toBe(2);
  });
  it("403 → internal site_blocked_bot, offer unaffected", () => {
    const d = analyzeSite(biz({ phone: "0671234567" }), site("", { status: 403 }), NOW);
    expect(codes(d)).toEqual(["site_blocked_bot"]);
    expect(d.offer).toBe("none");
  });
});

describe("#12 multiple urls in OSM website", () => {
  it("takes the first", () => expect(firstUrl("https://a.ua;https://b.ua")).toBe("https://a.ua"));
});

describe("#13 OSM+Google duplicates counted once", () => {
  it("same domain → one business", () => {
    expect(dedupeKey({ website: "https://www.sto.ua/" })).toBe(dedupeKey({ website: "sto.ua" }));
    const d = { businessId: "x", problems: [{ code: "no_booking", severity: 2 as const, text: "", fixableByUs: true }], contacts: { emails: [], phones: [], socials: {}, booking: [], telephony: [], hasForm: false }, outdatedScore: 0, competitorPresent: false, reachable: true, offer: "quick_fix" as const };
    const r = rankNiches([{ niche: "vet", key: "w:sto.ua", d }, { niche: "vet", key: "w:sto.ua", d }]);
    expect(r[0].total).toBe(1);
  });
  it("stop criterion reported", () => {
    expect(nicheReport([]).stopCriterion).toMatch(/мало даних/);
  });
});

describe("#14/#15 telephony and junk emails", () => {
  it("binotel is telephony, not booking; mydoc.ua is not doc.ua", () => {
    const c = extractContacts(`<script src="https://widgets.binotel.com/x.js"></script><a href="https://mydoc.ua">x</a>`);
    expect(c.booking).toEqual([]);
    expect(c.telephony).toEqual(["binotel"]);
  });
  it("decodes mailto, drops image/sentry addresses", () => {
    const c = extractContacts(`<a href="mailto:%20Info@Site.ua">m</a> logo@2x.avif abc@o123.ingest.sentry.io`);
    expect(c.emails).toEqual(["info@site.ua"]);
  });
});

describe("re-review round 2", () => {
  it.each([["<!--", 1_000_000], ["<script>", 1_000_000], ["<", 1_000_000]])("pageText linear on repeated %s", async (tok, n) => {
    const { pageText } = await import("../src/checks/contacts");
    const t = Date.now();
    pageText(tok.repeat(Math.ceil(n / tok.length)));
    expect(Date.now() - t).toBeLessThan(500);
  });
  it("pageText strips scripts, comments, tags", async () => {
    const { pageText } = await import("../src/checks/contacts");
    expect(pageText(`a<script>var x="067 123 45 67"</script>b<!-- 044 --><b>c</b><style>.x{}</style>d`)).toBe("a b c d");
  });
  it("A3: unreadable site does not claim 'no phone anywhere'", () => {
    const d = analyzeSite(biz({ phone: undefined }), site("", { status: 403 }), NOW);
    expect(codes(d)).not.toContain("no_phone_listed");
  });
  it("A5: OSM handles become channels", () => {
    const [b] = parseOverpass({ elements: [{ type: "node", id: 9, tags: { name: "A", "contact:telegram": "@sto_kyiv", "contact:viber": "+380 67 123 45 67" } }] }, "car_repair", "Київ");
    const d = analyzeSite(b, site(`<meta name=viewport><title>A</title><a href="tel:0671234567">x</a>`), NOW);
    expect(codes(d)).not.toContain("no_messenger");
  });
  it("A4: multi-hop http→https is fine", async () => {
    const f = (async (u: string, init?: RequestInit) => {
      if (init?.redirect === "manual") {
        if (u === "http://x.ua/") return new Response(null, { status: 301, headers: { location: "http://www.x.ua/" } });
        return new Response(null, { status: 301, headers: { location: "https://www.x.ua/" } });
      }
      return new Response("<title>x</title>", { headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const r = await fetchSiteChecked("https://x.ua", f, 1);
    expect(r.httpRedirectsToHttps).toBe(true);
  });
  it.each(["https://facebook.com/photo/?fbid=1", "https://facebook.com/login.php", "https://instagram.com/about", "https://t.me/addstickers"])("not a profile: %s", (l) => {
    expect(classifyLink(l)).toBeNull();
  });
  it("profile.php with extra params", () => expect(classifyLink("https://facebook.com/profile.php?id=100012345678&ref=x")?.[0]).toBe("facebook"));
});

describe("overpass mirrors", () => {
  it("falls back to next mirror on 521", async () => {
    const { fetchOsm } = await import("../src/sources/osm");
    const { NICHES } = await import("../src/niches");
    const calls: string[] = [];
    const f = (async (u: string) => {
      calls.push(u);
      return calls.length === 1 ? new Response("", { status: 521 }) : Response.json({ elements: [{ type: "node", id: 1, tags: { name: "A" } }] });
    }) as typeof fetch;
    const list = await fetchOsm(NICHES[0], "Київ", f, ["https://a.example/api", "https://b.example/api"]);
    expect(list).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });
});
