import { esc } from "./page";
import { t } from "../texts";

/** Головна сторінка odrazu.com.ua. */
export function renderHome(op: { name?: string; email?: string; phone?: string; tgBot?: string }): string {
  const contacts = [
    op.phone ? `<a class="btn" href="tel:${esc(op.phone)}">Подзвонити ${esc(op.phone)}</a>` : "",
    op.tgBot ? `<a class="btn alt" href="https://t.me/${esc(op.tgBot)}">Написати в Telegram</a>` : "",
    op.email ? `<a class="btn alt" href="mailto:${esc(op.email)}">${esc(op.email)}</a>` : "",
  ].join("");
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t("home.title"))}</title><meta name="description" content="${esc(t("home.lead"))}">
<style>
:root{--ink:#18202c;--mut:#5b6474;--bg:#f3f5f8;--acc:#0b6bcb}
*{box-sizing:border-box}body{margin:0;font:17px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
header{background:linear-gradient(135deg,#0b6bcb,#0a4f96);color:#fff;padding:48px 20px 40px}
.w{max-width:680px;margin:0 auto}.logo{font-weight:800;font-size:22px;letter-spacing:.3px;margin-bottom:28px}
h1{font-size:30px;line-height:1.2;margin:0 0 14px}header p{opacity:.92;margin:0}
section{background:#fff;border-radius:14px;padding:22px;margin:18px auto;max-width:680px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
h2{font-size:20px;margin:0 0 12px}ol{margin:0;padding-left:22px}li{margin:6px 0}
.price{font-weight:700;font-size:19px}
.btn{display:block;text-align:center;background:var(--acc);color:#fff;text-decoration:none;font-weight:600;padding:14px;border-radius:12px;margin-top:10px}
.btn.alt{background:#fff;color:var(--acc);border:2px solid var(--acc)}
footer{color:var(--mut);font-size:13px;text-align:center;padding:12px 20px 32px}
</style></head><body>
<header><div class="w"><div class="logo">Одразу</div><h1>${esc(t("home.title"))}</h1><p>${esc(t("home.lead"))}</p></div></header>
<main style="padding:0 16px">
<section><h2>${esc(t("home.how.title"))}</h2><ol><li>${esc(t("home.how.1"))}</li><li>${esc(t("home.how.2"))}</li><li>${esc(t("home.how.3"))}</li></ol></section>
<section><p class="price">${esc(t("home.price"))}</p><a class="btn alt" href="/example">${esc(t("home.example"))}</a></section>
<section><h2>${esc(t("home.contact.title"))}</h2><p>${esc(t("home.contact.text"))}</p>${contacts}</section>
</main>
<footer>${op.name ? esc(op.name) + " · " : ""}Одразу</footer>
</body></html>`;
}
