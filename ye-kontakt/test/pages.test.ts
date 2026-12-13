import { describe, expect, it } from "vitest";
import { md, parseContact, renderContacts, renderPage } from "../src/site";
import { renderHome } from "../src/report/home";

const op = { phone: "+380443002517", email: "a@b.c", tgBot: "odrazu_bot" };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("site", () => {
  it("md renders headings, lists, links and escapes html", () => {
    const h = md("# T\n\n## S\n\n- a **b**\n- [c](/x)\n\npara <script>");
    expect(h).toContain("<h1>T</h1>");
    expect(h).toContain("<li>a <b>b</b></li>");
    expect(h).toContain('<a href="/x">c</a>');
    expect(h).toContain("&lt;script&gt;");
  });
  it("md ignores javascript links", () => {
    expect(md("[x](javascript:alert(1))")).not.toContain("<a ");
  });
  it("legal pages exist with footer links", () => {
    for (const p of ["about", "terms", "privacy", "refund"]) {
      const h = renderPage(p, op)!;
      expect(h).toContain('href="/terms"');
      expect(h).toContain("ФОП Стукалов Віктор");
    }
    expect(renderPage("nope", op)).toBeNull();
  });
  it("home shows free first month before price", () => {
    const h = renderHome(op);
    expect(h.indexOf("безкоштовно")).toBeLessThan(h.indexOf("490"));
    expect(h).toContain('href="/privacy"');
  });
  it("parseContact validates and blocks honeypot", () => {
    expect(parseContact(fd({ name: "Іван", contact: "+380501112233", message: "Привіт" }))).toEqual({ name: "Іван", contact: "+380501112233", message: "Привіт" });
    expect(parseContact(fd({ name: "Іван", contact: "x@y.ua", message: "Привіт" }))).not.toBeNull();
    expect(parseContact(fd({ name: "Іван", contact: "nope", message: "Привіт" }))).toBeNull();
    expect(parseContact(fd({ name: "Іван", contact: "x@y.ua", message: "Привіт", website: "spam" }))).toBeNull();
  });
  it("contacts form keeps values on error", () => {
    expect(renderContacts(op, "error", { name: "<b>" })).toContain("&lt;b&gt;");
    expect(renderContacts(op, "sent")).not.toContain("<form");
  });
});
