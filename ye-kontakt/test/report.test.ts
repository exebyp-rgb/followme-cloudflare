import { describe, expect, it } from "vitest";
import { renderReport, visibleProblems, newToken } from "../src/report/page";
import worker from "../src/index";
import type { Business, Diagnosis } from "../src/types";
import { has } from "../src/texts";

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
    const h = renderReport(biz, d(), "abc12345", "2026-12-11 10:00:00", true);
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;");
  });
  it("hides internal codes, sorts by severity", () => {
    const v = visibleProblems(d());
    expect(v.map((p) => p.code)).toEqual(["domain_dead", "no_booking"]);
  });
  it("every user-facing problem code has an explanation", () => {
    const codes = ["no_website","site_down","site_error","site_not_found","domain_dead","ssl_invalid","no_https","no_https_redirect","slow","no_mobile","no_title","no_description","phone_not_clickable","no_contacts_on_site","no_messenger","no_booking","stale_copyright","low_rating","few_reviews","no_hours","no_phone_listed"];
    for (const c of codes) expect(has(`fix.${c}`), c).toBe(true);
  });
  it("pain first, then one product with two plans", () => {
    const h = renderReport(biz, d({ offer: "modernize" }), "abc12345", "2026-12-11", true);
    expect(h).toContain("490 грн на місяць");
    expect(h).toContain('value="callback"');
    expect(h).not.toContain("Нове обслуговування");
  });
  it("has AI disclosure, opt-out and noindex", () => {
    const h = renderReport(biz, d(), "abc12345", "2026-12-11", true);
    expect(h).toContain("автоматичною програмою");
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
      first: async () => {
        if (sql.includes("FROM reports")) {
          if (args[0] !== "goodtoken1" && args[0] !== "nodiagtok1") return null;
          if (sql.includes("JOIN diagnoses")) return args[0] === "goodtoken1" ? row : null;
          return { business_id: biz.id };
        }
        return sql.includes("FROM businesses") ? bizRow : null;
      },
      run: async () => { writes.push(sql.trim().split(/\s+/).slice(0, 2).join(" ")); return { meta: { changes: 1 } }; },
      _sql: sql, _args: args,
    }),
  });
  const DB = { prepare: stmt, batch: async (s: Array<{ _args: unknown[] }>) => { writes.push(...s.map((x) => "suppress " + x._args[0])); return []; } };
  return { env: { DB, DISCOVER_QUEUE: {}, SCAN_QUEUE: {} } as any, writes };
}

describe("public routes", () => {
  const call = (path: string, method = "GET", env = fakeEnv().env) => worker.fetch(new Request("https://x" + path, { method }), env, {} as any);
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

describe("stage 2 review fixes", () => {
  const call = (path: string, method = "GET", env = fakeEnv().env) => worker.fetch(new Request("https://x" + path, { method }), env, {} as any);
  it("#3 opt-out works without a diagnosis", async () => {
    const f = fakeEnv();
    const r = await call("/optout/nodiagtok1", "POST", f.env);
    expect(r.status).toBe(200);
    expect(f.writes).toContain("suppress biz:google:1");
  });
  it("#2 shared platform domains are never suppressed", async () => {
    const { suppressBusiness } = await import("../src/db");
    const got: string[] = [];
    const db = { prepare: () => ({ bind: (v: string) => (got.push(v), {}) }), batch: async () => [] } as unknown as D1Database;
    await suppressBusiness(db, { id: "x", website: "https://www.facebook.com/sto123" }, "x", null);
    expect(got).toEqual(["biz:x"]);
  });
  it("#4 unread site: no false ✗ channels", () => {
    const h = renderReport(biz, d({ contacts: { emails: [], phones: ["+380671234567"], socials: {}, booking: [], telephony: [], hasForm: false } }), "abc12345", "2026-12-11", false);
    expect(h).not.toContain('class="n"');
    expect(h).toContain("Сайт не вдалося відкрити");
  });
  it("#6 form is not booking; whatsapp listed", () => {
    const h = renderReport(biz, d({ contacts: { emails: [], phones: [], socials: { whatsapp: ["https://wa.me/1"] }, booking: [], telephony: [], hasForm: true } }), "abc12345", "2026-12-11", true);
    expect(h).toContain('<span class="y">Форма на сайті</span>');
    expect(h).toContain('<span class="n">Онлайн-запис</span>');
    expect(h).toContain('<span class="y">WhatsApp</span>');
  });
  it("#10 operator shown when configured", () => {
    const h = renderReport(biz, d(), "abc12345", "2026-12-11", true, { name: "ФОП Тест", email: "hi@ye.ua" });
    expect(h).toContain("Оператор: ФОП Тест");
  });
  it("#11 security headers", async () => {
    const r = await call("/r/goodtoken1");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("#14 /optout/<t>/interest is not a route", async () => {
    expect((await call("/optout/goodtoken1/interest", "POST")).status).toBe(404);
  });
  it("#15 date in Kyiv time", async () => {
    const { kyivDate } = await import("../src/report/page");
    expect(kyivDate("2026-12-11 22:30:00")).toBe("12.12.2026");
  });
  it("#16 bad severity does not crash", () => {
    const h = renderReport(biz, d({ problems: [{ code: "no_booking", severity: 7 as any, text: "x", fixableByUs: true }] }), "abc12345", "2026-12-11", true);
    expect(h).toContain("Серйозних проблем не знайшли");
  });
  it("#7 offer only from fixable problems", async () => {
    const { chooseOffer } = await import("../src/checks/site");
    expect(chooseOffer([{ code: "ssl_invalid", severity: 3, text: "", fixableByUs: false }], 0)).toBe("none");
    expect(chooseOffer([{ code: "no_mobile", severity: 2, text: "", fixableByUs: false }], 0)).toBe("none");
    expect(chooseOffer([{ code: "no_messenger", severity: 1, text: "", fixableByUs: true }], 0)).toBe("monitor");
    expect(chooseOffer([{ code: "no_booking", severity: 2, text: "", fixableByUs: true }], 0)).toBe("quick_fix");
  });
});

describe("stage 2 re-review", () => {
  it("no website → not 'site failed to open'", () => {
    const h = renderReport({ ...biz, website: undefined }, d(), "abc12345", "2026-12-11", false);
    expect(h).toContain("Сайту ми не знайшли");
    expect(h).not.toContain("не вдалося відкрити");
  });
  it("opt-out is not described as data deletion", () => {
    const h = renderReport(biz, d(), "abc12345", "2026-12-11", true);
    expect(h).not.toMatch(/Видалити свої дані[^.]*відписатися/);
  });
  it("platform page with a path never suppresses the platform", async () => {
    const { suppressBusiness } = await import("../src/db");
    for (const w of ["https://booksy.com/uk-ua/12345_sto", "https://bit.ly/abc", "https://www.linkedin.com/company/x"]) {
      const got: string[] = [];
      const db = { prepare: () => ({ bind: (v: string) => (got.push(v), {}) }), batch: async () => [] } as unknown as D1Database;
      await suppressBusiness(db, { id: "x", website: w }, "x", null);
      expect(got, w).toEqual(["biz:x"]);
    }
  });
  it("own root domain is suppressed", async () => {
    const { suppressBusiness } = await import("../src/db");
    const got: string[] = [];
    const db = { prepare: () => ({ bind: (v: string) => (got.push(v), {}) }), batch: async () => [] } as unknown as D1Database;
    await suppressBusiness(db, { id: "x", website: "https://www.sto-motor.ua/" }, "x", null);
    expect(got).toContain("domain:sto-motor.ua");
  });
  it("HEAD does not count as a view", async () => {
    const f = fakeEnv();
    await worker.fetch(new Request("https://x/r/goodtoken1", { method: "HEAD" }), f.env, {} as any);
    expect(f.writes.some((w) => w.startsWith("UPDATE reports"))).toBe(false);
  });
});

import { renderDemo, renderDemoDone } from "../src/report/demo";
describe("demo booking page", () => {
  it("has name, call/viber/route, 7 days, no-JS form; done page stores nothing", () => {
    const h = renderDemo({ ...biz, phone: "+380671234567" } as any, d(), "abc12345", new Date("2026-12-11T10:00:00Z"));
    expect(h).toContain("tel:+380671234567");
    expect(h).toContain("viber://chat?number=%2B380671234567");
    expect(h).toContain("google.com/maps/search");
    expect(h).toContain('action="/p/abc12345/book"');
    expect((h.match(/name="day"[\s\S]*?<\/select>/)![0].match(/<option/g) ?? []).length).toBe(7);
    expect(h).not.toContain("<script");
    expect(renderDemoDone(biz as any, "abc12345")).toContain("/r/abc12345");
  });
});
