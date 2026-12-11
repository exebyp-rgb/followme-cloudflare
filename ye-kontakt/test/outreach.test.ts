import { describe, expect, it, vi } from "vitest";
import { classifyField, planForm, type FieldInfo, type FormInfo } from "../src/outreach/formplan";
import { composeFormMessage } from "../src/outreach/message";
import { runFormJob } from "../src/outreach/forms";
import type { Business, Diagnosis } from "../src/types";

const F = (p: Partial<FieldInfo>): FieldInfo => ({ ei: 0, tag: "input", type: "text", name: "", id: "", placeholder: "", label: "", required: false, visible: true, ...p });
const form = (fields: FieldInfo[], p: Partial<FormInfo> = {}): FormInfo => ({ fi: 0, role: "", action: "", cls: "", text: "", fields: fields.map((f, i) => ({ ...f, ei: i })), ...p });

describe("classifyField", () => {
  it.each([
    [F({ tag: "textarea" }), "message"], [F({ type: "email" }), "email"], [F({ name: "your-name" }), "name"],
    [F({ type: "tel" }), "phone"], [F({ placeholder: "Ваше ім'я" }), "name"], [F({ label: "Тема" }), "subject"],
  ])("%o → %s", (f, k) => expect(classifyField(f)).toBe(k));
});

describe("planForm", () => {
  it("contact form 7", () => {
    const r = planForm([form([F({ name: "your-name" }), F({ type: "email", name: "your-email" }), F({ tag: "textarea", name: "your-message" })])]);
    expect(r.ok && r.plan.fills.map((f) => f.kind)).toEqual(["name", "email", "message"]);
  });
  it("skips search form, picks contact form", () => {
    const r = planForm([form([F({ type: "search", name: "s" })], { fi: 0, role: "search" }), form([F({ tag: "textarea" })], { fi: 1 })]);
    expect(r.ok && r.plan.fi).toBe(1);
  });
  it("callback form (name+phone only) is not for us", () => {
    expect(planForm([form([F({ name: "name" }), F({ type: "tel", required: true })])])).toEqual({ ok: false, reason: "no_message_field" });
  });
  it("required phone → skip (we have no number yet)", () => {
    expect(planForm([form([F({ type: "tel", required: true }), F({ tag: "textarea" })])])).toEqual({ ok: false, reason: "phone_required" });
  });
  it("required consent checkbox → we never tick it for the owner", () => {
    expect(planForm([form([F({ tag: "textarea" }), F({ type: "checkbox", required: true })])])).toEqual({ ok: false, reason: "required_choice" });
  });
  it("never fills hidden fields (honeypots)", () => {
    const r = planForm([form([F({ tag: "textarea" }), F({ name: "name", visible: false })])]);
    expect(r.ok && r.plan.fills.map((f) => f.kind)).toEqual(["message"]);
  });
});

const biz: Business = { id: "google:1", source: "google", sourceId: "1", niche: "car_repair", city: "Київ", name: "СТО", website: "https://sto.ua" };
const d = (codes: string[]): Diagnosis => ({
  businessId: "google:1", outdatedScore: 0, competitorPresent: false, reachable: true, offer: "quick_fix",
  contacts: { emails: [], phones: [], socials: {}, booking: [], telephony: [], hasForm: true },
  problems: codes.map((c) => ({ code: c, severity: 2 as const, text: c, fixableByUs: true })),
});

describe("composeFormMessage", () => {
  it("human, honest, with report and opt-out", () => {
    const m = composeFormMessage(biz, d(["no_booking"]), "https://x/r/t", "https://x/optout/t")!;
    expect(m.text).toContain("СТО у місті Київ");
    expect(m.text).toContain("ввечері клієнт іде до сусіда");
    expect(m.text).toContain("https://x/optout/t");
    expect(m.text).not.toMatch(/ШІ|штучн|SEO|оптиміз/i);
    expect(m.text.split(/\s+/).length).toBeLessThan(90);
  });
  it("no honest finding → no message", () => {
    expect(composeFormMessage(biz, d(["no_description"]), "u", "o")).toBeNull();
  });
});

describe("kill switch", () => {
  it("real send refused unless OUTREACH_ENABLED=1", async () => {
    const writes: unknown[][] = [];
    const db = { prepare: () => ({ bind: (...a: unknown[]) => ({ run: async () => (writes.push(a), {}) }) }) } as unknown as D1Database;
    await runFormJob({ DB: db, OUTREACH_ENABLED: "0" }, "google:1", false);
    expect(writes).toEqual([["google:1", "skipped", "outreach_disabled", null, null]]);
  });
});

describe("dry-run lessons (20 STO)", () => {
  it("supplier-offer form is not for the owner", () => {
    expect(planForm([form([F({ name: "n" }), F({ type: "email" }), F({ placeholder: "Пропозиції від постачальників" }), F({ tag: "textarea" })])]).ok).toBe(false);
  });
  it("review form with photo upload is skipped", () => {
    expect(planForm([form([F({ name: "name" }), F({ type: "file", placeholder: "Ваше фото" }), F({ tag: "textarea" })])])).toEqual({ ok: false, reason: "file_upload_form" });
  });
  it("asterisk in label means required", () => {
    expect(planForm([form([F({ type: "tel", label: "Номер телефона:*" }), F({ tag: "textarea" })])])).toEqual({ ok: false, reason: "phone_required" });
  });
  it("single-line 'message' input is not a message field", () => {
    expect(planForm([form([F({ name: "message" })])])).toEqual({ ok: false, reason: "no_message_field" });
  });
});
