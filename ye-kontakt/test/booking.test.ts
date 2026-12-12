import { describe, expect, it } from "vitest";
import { parseBooking } from "../src/booking";
import { deliver } from "../src/notify";

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const now = new Date("2026-12-12T10:00:00Z");
const ok = { service: "Діагностика", day: "2026-12-13", time: "10:00", name: "Олег", phone: "067 123 45 67" };

describe("booking form", () => {
  it("accepts valid, normalizes phone", () => {
    expect(parseBooking(fd(ok), "car_repair", now)).toEqual({ ...ok, phone: "+380671234567" });
  });
  it("rejects foreign values, bad phone, far dates, honeypot", () => {
    expect(parseBooking(fd({ ...ok, service: "<script>" }), "car_repair", now)).toBeNull();
    expect(parseBooking(fd({ ...ok, time: "03:00" }), "car_repair", now)).toBeNull();
    expect(parseBooking(fd({ ...ok, phone: "123" }), "car_repair", now)).toBeNull();
    expect(parseBooking(fd({ ...ok, day: "2027-03-01" }), "car_repair", now)).toBeNull();
    expect(parseBooking(fd({ ...ok, website: "spam" }), "car_repair", now)).toBeNull();
    expect(parseBooking(fd({ ...ok, name: "a" }), "car_repair", now)).toBeNull();
  });
});

describe("delivery fallback", () => {
  const env = { DB: {} as any, TG_BOT_TOKEN: "t", ZADARMA_KEY: "k", ZADARMA_SECRET: "s" };
  it("telegram first, sms if telegram fails, throws if all fail", async () => {
    const calls: string[] = [];
    const f = (async (url: string) => { calls.push(url); return url.includes("telegram") ? new Response("x", { status: 500 }) : new Response('{"status":"success"}'); }) as any;
    expect(await deliver(env, { tg: "1", sms: "+380671234567" }, "hi", "hi", f)).toBe("sms");
    expect(calls.length).toBe(2);
    const bad = (async () => new Response("x", { status: 500 })) as any;
    await expect(deliver(env, { tg: "1", sms: "+380671234567" }, "hi", "hi", bad)).rejects.toThrow();
    await expect(deliver(env, {}, "hi", "hi", bad)).rejects.toThrow("no channel");
  });
});
