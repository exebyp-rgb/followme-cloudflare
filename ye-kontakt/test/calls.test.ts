import { describe, expect, it } from "vitest";
import { buildCallPlan, isCallWindow, teaser } from "../src/calls/script";
import { verifyWebhook, sipHeader, callAction } from "../src/calls/openai";
import type { Business, Diagnosis } from "../src/types";

const biz: Business = { id: "osm:1", source: "osm", sourceId: "1", niche: "car_repair", city: "Київ", name: "СТО Мотор" };
const diag = (codes: string[]): Diagnosis => ({
  businessId: "osm:1", outdatedScore: 0, competitorPresent: false, reachable: true, offer: "quick_fix", siteRead: true,
  contacts: { emails: [], phones: ["+380671234567"], socials: {}, booking: [], telephony: [], hasForm: false },
  problems: codes.map((code) => ({ code, severity: 3, text: code, fixableByUs: true })),
});

describe("call script", () => {
  it("teaser says WHERE, never WHAT", () => {
    expect(teaser(diag(["no_booking"]))).toBe("одне місце ввечері");
    expect(teaser(diag(["no_booking", "ssl_invalid"]))).toBe("два місця");
    expect(teaser(diag(["slow"]))).toBeNull();
  });
  it("plan: no finding text leaks, AI disclosed, no call without teaser", () => {
    const p = buildCallPlan(biz, diag(["no_booking"]))!;
    expect(p.greeting).toContain("віртуальний помічник");
    expect(p.greeting).not.toMatch(/дзвінком|до сусіда/);
    expect(p.greeting).not.toMatch(/автоматичн|робот/);
    expect(p.instructions).toContain("Ніколи не кажи, що ти людина");
    expect(buildCallPlan(biz, diag(["slow"]))).toBeNull();
  });
  it("call window: weekdays 10–12, 15–17 Kyiv", () => {
    // 2026-12-14 — понеділок; Київ UTC+2 взимку
    expect(isCallWindow(new Date("2026-12-14T08:30:00Z"))).toBe(true);  // 10:30
    expect(isCallWindow(new Date("2026-12-14T10:30:00Z"))).toBe(false); // 12:30
    expect(isCallWindow(new Date("2026-12-14T13:00:00Z"))).toBe(true);  // 15:00
    expect(isCallWindow(new Date("2026-12-14T15:00:00Z"))).toBe(false); // 17:00
    expect(isCallWindow(new Date("2026-12-13T08:30:00Z"))).toBe(false); // неділя
  });
});

async function sign(secret: string, id: string, ts: string, body: string) {
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (c) => c.charCodeAt(0)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  return "v1," + btoa(String.fromCharCode(...mac));
}

describe("webhook signature", () => {
  const secret = "whsec_" + btoa("supersecretkey123");
  it("accepts valid, rejects tampered/old", async () => {
    const ts = "1765000000", body = '{"type":"realtime.call.incoming"}';
    const h = new Headers({ "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": "v0,xx " + (await sign(secret, "msg_1", ts, body)) });
    expect(await verifyWebhook(secret, h, body, 1765000010)).toBe(true);
    expect(await verifyWebhook(secret, h, body + " ", 1765000010)).toBe(false);
    expect(await verifyWebhook(secret, h, body, 1765000999)).toBe(false);
    expect(await verifyWebhook(secret, new Headers(), body, 1765000010)).toBe(false);
  });
  it("sip header lookup is case-insensitive", () => {
    expect(sipHeader({ sip_headers: [{ name: "x-yk-ref", value: "abc" }] }, "X-YK-Ref")).toBe("abc");
    expect(sipHeader({}, "X-YK-Ref")).toBeNull();
  });
  it("accept retries on 404 race", async () => {
    let n = 0;
    const f = (async () => new Response("", { status: ++n < 2 ? 404 : 200 })) as unknown as typeof fetch;
    const r = await callAction("k", "rtc_1", "accept", {}, f, 3);
    expect(r.ok).toBe(true);
    expect(n).toBe(2);
  });
});

import { zadarmaSign, providerConfigured } from "../src/calls/originate";
import { createHash, createHmac } from "node:crypto";
describe("zadarma", () => {
  it("signature = base64(hex hmac-sha1(method+query+md5(query)))", () => {
    const { query, signature } = zadarmaSign("/v1/request/callback/", { to: "380671234567", from: "100", predicted: "1" }, "sec");
    expect(query).toBe("format=json&from=100&predicted=1&to=380671234567");
    const md5 = createHash("md5").update(query).digest("hex");
    expect(Buffer.from(signature, "base64").toString()).toBe(createHmac("sha1", "sec").update("/v1/request/callback/" + query + md5).digest("hex"));
  });
  it("needs all secrets", () => {
    expect(providerConfigured({ SIP_PROVIDER: "zadarma", ZADARMA_KEY: "k", ZADARMA_SECRET: "s" })).toBe(false);
    expect(providerConfigured({ SIP_PROVIDER: "zadarma", ZADARMA_KEY: "k", ZADARMA_SECRET: "s", ZADARMA_FROM: "100" })).toBe(true);
  });
});

describe("originateAsterisk", () => {
  it("POSTs ARI originate via relay with key and ref", async () => {
    const { originateAsterisk } = await import("../src/calls/originate");
    let url = "", init: RequestInit = {};
    const f = (async (u: string, i: RequestInit) => { url = u; init = i; return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    await originateAsterisk({ ZADARMA_API_BASE: "https://relay.example", ZADARMA_RELAY_KEY: "k" }, "380501112233", "ref1", f);
    expect(url).toContain("https://relay.example/ari/channels?");
    expect(decodeURIComponent(url)).toContain("endpoint=PJSIP/+380501112233@zadarma");
    expect((init.headers as Record<string, string>)["x-relay-key"]).toBe("k");
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    expect(String(init.body)).toContain("ref1");
  });
  it("rejects non-UA mobile format", async () => {
    const { originateAsterisk } = await import("../src/calls/originate");
    await expect(originateAsterisk({}, "+12345", "r", fetch)).rejects.toThrow("bad number");
  });
});
