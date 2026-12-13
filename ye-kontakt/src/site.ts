/** Сайт odrazu.com.ua: спільний шаблон (меню, футер з юридичними посиланнями), сторінки з texts/pages, контакти. */
import { esc } from "./report/page";
import { t } from "./texts";
import { PAGES } from "./texts.gen";

export interface SiteOp { name?: string; email?: string; phone?: string; tgBot?: string }

export const PAGE_TITLES: Record<string, string> = {
  about: "Про нас",
  terms: "Умови використання",
  privacy: "Політика конфіденційності",
  refund: "Політика повернення коштів",
};

/** Мінімальний markdown: # / ## заголовки, списки "- ", абзаци, **жирний**, [текст](/посилання). */
export function md(src: string): string {
  const inline = (s: string) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(((?:\/|https:\/\/)[^)\s]*)\)/g, (_m, a, h) => `<a href="${h}">${a}</a>`);
  const out: string[] = [];
  let list: string[] = [], para: string[] = [];
  const flush = () => {
    if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; }
    if (list.length) { out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join("")}</ul>`); list = []; }
  };
  for (const raw of src.split("\n")) {
    const line = raw.trimEnd();
    let m: RegExpMatchArray | null;
    if (!line.trim()) { flush(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flush(); const n = m[1].length; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if ((m = line.match(/^-\s+(.*)$/))) { if (para.length) flush(); list.push(m[1]); continue; }
    if (list.length) flush();
    para.push(line.trim());
  }
  flush();
  return out.join("\n");
}

const CSS = `:root{--ink:#18202c;--mut:#5b6474;--bg:#f3f5f8;--acc:#0b6bcb}
*{box-sizing:border-box}body{margin:0;font:17px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--acc)}
.top{background:#0a4f96;color:#fff}.top .w{display:flex;gap:16px;align-items:center;padding:12px 16px;flex-wrap:wrap}
.top a{color:#fff;text-decoration:none;opacity:.9;font-size:15px}.top .logo{font-weight:800;font-size:20px;opacity:1;margin-right:auto}.top .logo small{font-size:11px;font-weight:600;letter-spacing:1.5px;opacity:.75;margin-left:4px}
header.hero{background:linear-gradient(135deg,#0b6bcb,#0a4f96);color:#fff;padding:36px 20px 40px}
.w{max-width:720px;margin:0 auto}
h1{font-size:30px;line-height:1.2;margin:0 0 14px}header.hero h1{font-size:34px}header.hero p{opacity:.95;margin:0;font-size:18px}
.cta{margin-top:22px}.cta .btn{background:#fff;color:#0a4f96}.cta .btn.ghost{background:transparent;color:#fff;border:2px solid rgba(255,255,255,.7)}
.norisk ul{list-style:none;padding:0}.norisk li{padding-left:30px;position:relative;margin:10px 0}.norisk li:before{content:"✓";position:absolute;left:0;top:0;color:#1a8f3c;font-weight:800;font-size:19px}
section,article{background:#fff;border-radius:14px;padding:22px;margin:18px auto;max-width:720px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
article h1{font-size:26px}article h2{font-size:19px;margin:22px 0 8px}
h2{font-size:20px;margin:0 0 12px}ol,ul{margin:0;padding-left:22px}li{margin:6px 0}
.price{font-size:18px}
.btn{display:block;text-align:center;background:var(--acc);color:#fff;text-decoration:none;font-weight:600;padding:14px;border-radius:12px;margin-top:10px;border:0;width:100%;font-size:17px;cursor:pointer}
.btn.alt{background:#fff;color:var(--acc);border:2px solid var(--acc)}
label{display:block;font-weight:600;margin:12px 0 4px}input,textarea{width:100%;font:inherit;padding:10px;border:1px solid #c9d0da;border-radius:10px}
.hp{position:absolute;left:-9999px}.note{color:var(--mut);font-size:14px}
.ok{background:#e8f6ec;border-radius:10px;padding:12px}.err{background:#fdecec;border-radius:10px;padding:12px}
footer{color:var(--mut);font-size:14px;padding:16px 20px 36px}footer .w{text-align:center}footer a{color:var(--mut);white-space:nowrap}footer p.links{display:flex;flex-wrap:wrap;justify-content:center;gap:6px 14px}
footer p{margin:8px 0}`;

/** Повна HTML-сторінка з меню й футером. */
export function layout(title: string, body: string, op: SiteOp, opts: { description?: string; hero?: string } = {}): string {
  const contacts = [op.phone ? `<a href="tel:${esc(op.phone)}">${esc(op.phone)}</a>` : "", op.email ? `<a href="mailto:${esc(op.email)}">${esc(op.email)}</a>` : "",
    op.tgBot ? `<a href="https://t.me/${esc(op.tgBot)}">Telegram</a>` : ""].filter(Boolean).join(" · ");
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>${opts.description ? `<meta name="description" content="${esc(opts.description)}">` : ""}
<meta property="og:title" content="${esc(title)}"><meta property="og:site_name" content="Одразу — ODRAZU">
<style>${CSS}</style></head><body>
<nav class="top"><div class="w"><a class="logo" href="/">Одразу <small>ODRAZU</small></a><a href="/about">Про нас</a><a href="/contacts">Контакти</a></div></nav>
${opts.hero ?? ""}
<main style="padding:0 16px">${body}</main>
<footer><div class="w">
<p class="links"><a href="/about">Про нас</a><a href="/contacts">Контакти</a><a href="/terms">Умови використання</a><a href="/privacy">Конфіденційність</a><a href="/refund">Повернення коштів</a></p>
${contacts ? `<p>${contacts}</p>` : ""}
<p>© ${new Date().getUTCFullYear()} Одразу (ODRAZU) · ${esc(t("contacts.fop"))}</p>
</div></footer>
</body></html>`;
}

/** Текстова сторінка з texts/pages/<name>.md або null. */
export function renderPage(name: string, op: SiteOp): string | null {
  const src = PAGES[name];
  if (!src || !PAGE_TITLES[name]) return null;
  return layout(`${PAGE_TITLES[name]} — Одразу`, `<article>${md(src)}</article>`, op);
}

export function renderContacts(op: SiteOp, state: "" | "sent" | "error" = "", v: { name?: string; contact?: string; message?: string } = {}): string {
  const items = [
    op.phone ? `<a class="btn" href="tel:${esc(op.phone)}">Подзвонити ${esc(op.phone)}</a>` : "",
    op.tgBot ? `<a class="btn alt" href="https://t.me/${esc(op.tgBot)}">Написати в Telegram</a>` : "",
    op.email ? `<a class="btn alt" href="mailto:${esc(op.email)}">${esc(op.email)}</a>` : "",
  ].join("");
  const msg = state === "sent" ? `<p class="ok">${esc(t("contacts.sent"))}</p>` : state === "error" ? `<p class="err">${esc(t("contacts.error"))}</p>` : "";
  const form = state === "sent" ? "" : `<form method="post" action="/contacts">
<label for="n">${esc(t("contacts.form.name"))}</label><input id="n" name="name" maxlength="80" required value="${esc(v.name ?? "")}">
<label for="c">${esc(t("contacts.form.contact"))}</label><input id="c" name="contact" maxlength="120" required value="${esc(v.contact ?? "")}">
<label for="m">${esc(t("contacts.form.message"))}</label><textarea id="m" name="message" rows="5" maxlength="2000" required>${esc(v.message ?? "")}</textarea>
<input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<button class="btn" type="submit">${esc(t("contacts.form.send"))}</button>
<p class="note">${esc(t("contacts.form.consent")).replace("Політикою конфіденційності", '<a href="/privacy">Політикою конфіденційності</a>')}</p>
</form>`;
  const body = `<section><h1>${esc(t("contacts.title"))}</h1><p>${esc(t("contacts.lead"))}</p>${items}
<p class="note">${esc(t("contacts.fop"))}</p></section>
<section><h2>${esc(t("contacts.form.title"))}</h2>${msg}${form}</section>`;
  return layout(`${t("contacts.title")} — Одразу`, body, op);
}

export interface ContactMsg { name: string; contact: string; message: string }

/** Перевірка форми контактів. null — спам або невалідні дані. */
export function parseContact(form: FormData): ContactMsg | null {
  if (String(form.get("website") ?? "").trim()) return null; // пастка для ботів
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const contact = String(form.get("contact") ?? "").trim().slice(0, 120);
  const message = String(form.get("message") ?? "").trim().slice(0, 2000);
  if (name.length < 2 || message.length < 3) return null;
  const phone = contact.replace(/[\s()-]/g, "");
  if (!/^\+?\d{9,13}$/.test(phone) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return null;
  if ((message.match(/https?:\/\//g) ?? []).length > 2) return null;
  return { name, contact, message };
}

/** Зберегти звернення: ліміт 5 за годину з однієї IP і 100 на добу загалом. false — ліміт. */
export async function saveContact(db: D1Database, m: ContactMsg, ip: string): Promise<boolean> {
  const ipHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("odrazu:" + ip)))].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  const lim = await db.prepare(
    "SELECT (SELECT COUNT(*) FROM contact_messages WHERE ip_hash = ? AND created_at > datetime('now','-1 hour')) AS ip, (SELECT COUNT(*) FROM contact_messages WHERE created_at > datetime('now','-1 day')) AS day",
  ).bind(ipHash).first<{ ip: number; day: number }>();
  if ((lim?.ip ?? 0) >= 5 || (lim?.day ?? 0) >= 100) return false;
  await db.prepare("INSERT INTO contact_messages (name, contact, message, ip_hash) VALUES (?, ?, ?, ?)").bind(m.name, m.contact, m.message, ipHash).run();
  return true;
}
