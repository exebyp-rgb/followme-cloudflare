import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { classifyLink, extractContacts, normalizeUaPhone } from "../src/checks/contacts";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

describe("normalizeUaPhone", () => {
  it.each([
    ["(067) 123-45-67", "+380671234567"],
    ["+38 067 123 45 67", "+380671234567"],
    ["80671234567", "+380671234567"],
    ["12345", null],
  ])("%s", (raw, want) => expect(normalizeUaPhone(raw)).toBe(want));
});

describe("classifyLink", () => {
  it("ignores share buttons and posts", () => {
    expect(classifyLink("https://facebook.com/sharer/sharer.php?u=x")).toBeNull();
    expect(classifyLink("https://www.instagram.com/p/ABC123/")).toBeNull();
  });
  it("detects messengers", () => {
    expect(classifyLink("viber://chat?number=1")?.[0]).toBe("viber");
    expect(classifyLink("https://wa.me/380671234567")?.[0]).toBe("whatsapp");
    expect(classifyLink("https://t.me/lapa_vet")?.[0]).toBe("telegram");
  });
});

describe("extractContacts", () => {
  it("old site: phones from text, email, instagram, no junk", () => {
    const c = extractContacts(fx("old-site.html"));
    expect(c.phones).toEqual(["+380671234567", "+380442223344"]);
    expect(c.emails).toEqual(["sto.motor@ukr.net"]);
    expect(c.socials.instagram).toEqual(["https://www.instagram.com/sto_motor"]);
    expect(c.socials.facebook).toBeUndefined();
    expect(c.booking).toEqual([]);
  });
  it("modern site: all channels + booking provider", () => {
    const c = extractContacts(fx("modern-site.html"));
    expect(c.emails).toEqual(["hello@lapa.vet"]);
    expect(c.phones).toContain("+380671234567");
    expect(Object.keys(c.socials).sort()).toEqual(["linkedin", "telegram", "tiktok", "viber", "youtube"]);
    expect(c.booking).toEqual(["altegio"]);
  });
});
