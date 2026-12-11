import { describe, expect, it } from "vitest";
import { renderReport, visibleProblems, newToken } from "../src/report/page";
import worker from "../src/index";
import type { Business, Diagnosis } from "../src/types";
import { FIXES } from "../src/offers";

const biz: Business = { id: "google:1", source: "google", sourceId: "1", niche: "car_repair", city: "Київ", name: `СТО "Мотор" <script>`, website: "https://sto.ua" };
const d = (p: Partial<Diagnosis> = {}): Diagnosis => ({
  businessId: biz.id, outdatedScore: 0, competitorPresent: false, reachable: true, offer: "quick_fix",
  contacts: { emails: ["a@sto.ua"], phones: ["+380671234567"], socials: { telegram: ["https://t.me/sto"] }, booking: [], telephony: [], hasForm: false },
  problems: [
    { code: "site_blocked_bot", severity: 1, text: "internal", fixableByUs: false },
    { code: "no_booking", severity: 2, text: "Немає онлайн-запису", fixableByUs: true },
    { code: "domain_dead", severity: 3, text: "Домен не працює", fixableByUs: true },
  ],
  ...p,
});

describe("report page", () => {
  it("escapes business name", () => {
    const h = renderReport(biz, d(), "abc12345", "2026-12-11 10:00:00");
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;");
  });
  it("hides internal codes, sorts by severity", () => {
    const v = visibleProblems(d());
    expect(v.map((p) => p.code)).toEqual(["domain_dead", "no_booking"]);
  });
  it("every user-facing problem code has an explanation", () => {
    const codes = ["no_website","site_down","site_error","site_not_found","domain_dead","ssl_invalid","no_https","no_https_redirect","slow","no_mobile","no_title","no_description","phone_not_clickable","no_contacts_on_site","no_messenger","no_booking","stale_copyright","low_rating","few_reviews","no_hours","no_phone_listed"];
    for (const c of codes) expect(FIXES[c], c).toBeTruthy();
  });
  it("modernize offer explains the move politely", () => {
    const h = renderReport(biz, d({ offer: "modernize" }), "abc12345", "2026-12-11");
    expect(h).toContain("Нове обслуговування");
    expect(h).toContain("не латати старе");
  });
  it("has AI disclosure, opt-out and noindex", () => {
    const h = renderReport(biz, d(), "abc12345", "2026-12-11");
    expect(h).toContain("ШІ-помічником");
    expect(h).toContain("/optout/abc12345");
    expect(h).toContain("noindex");
  });
  it("tokens are random and url-safe", () => {
    const a = newToken(), b = newToken();
    expect(a).toMatch(/^[a-z0-9]{16}$/);
    expect(a).not.toBe(b);
  });
});

/** Мінімальний D1: відповідає на запити звіту, записує зміни. */
function fakeEnv() {
  const writes: string[] = [];
  const row = { business_id: biz.id, problems: JSON.stringify(d().problems), contacts: JSON.stringify(d().contacts), outdated_score: 0, competitor_present: 0, reachable: 1, offer: "quick_fix", checked_at: "2026-12-11 10:00:00" };
  const bizRow = { id: biz.id, source: "google", source_id: "1", niche: "car_repair", city: "Київ", name: "СТО", website: "https://www.sto.ua", links: "[]" };
  const stmt = (sql: string) => ({
    bind: (...args: unknown[]) => ({
      first: async () => (args[0] !== "goodtoken1" && sql.includes("FROM reports r") ? null : sql.includes("FROM reports r") ? row : sql.includes("FROM businesses") ? bizRow : null),
      run: async () => { writes.push(sql.trim().split(/\s+/).slice(0, 2).join(" ")); return { meta: { changes: 1 } }; },
      _sql: sql, _args: args,
    }),
  });
  const DB = { prepare: stmt, batch: async (s: Array<{ _args: unknown[] }>) => { writes.push(...s.map((x) => "suppress " + x._args[0])); return []; } };
  return { env: { DB, DISCOVER_QUEUE: {}, SCAN_QUEUE: {} } as any, writes };
}

describe("public routes", () => {
  const call = (path: string, method = "GET", env = fakeEnv().env) => worker.fetch(new Request("https://x" + path, { method }), env);
  it("unknown token → 404, no leak", async () => {
    const r = await call("/r/unknowntok1");
    expect(r.status).toBe(404);
  });
  it("report view counts and renders", async () => {
    const f = fakeEnv();
    const r = await call("/r/goodtoken1", "GET", f.env);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Що ми знайшли");
    expect(f.writes.some((w) => w.startsWith("UPDATE reports"))).toBe(true);
  });
  it("GET optout does not unsubscribe (link scanners), POST does", async () => {
    const f = fakeEnv();
    await call("/optout/goodtoken1", "GET", f.env);
    expect(f.writes.filter((w) => w.startsWith("suppress"))).toEqual([]);
    const r = await call("/optout/goodtoken1", "POST", f.env);
    expect(r.status).toBe(200);
    expect(f.writes).toEqual(expect.arrayContaining(["suppress biz:google:1", "suppress a@sto.ua", "suppress +380671234567", "suppress domain:sto.ua"]));
  });
  it("interest only by POST", async () => {
    const f = fakeEnv();
    expect((await call("/r/goodtoken1/interest", "GET", f.env)).status).toBe(405);
    expect((await call("/r/goodtoken1/interest", "POST", f.env)).status).toBe(200);
  });
});
