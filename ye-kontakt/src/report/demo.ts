import type { Business, Diagnosis } from "../types";
import { esc } from "./page";
import { t } from "../texts";
import { nicheWord } from "../outreach/message";
import { servicesOf, TIMES, dayLabel, type Booking } from "../booking";

const DAYS = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

/** Наступні 7 днів за Києвом: [значення, підпис]. */
function nextDays(now = new Date()): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getTime() + i * 86400000);
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(d).map((x) => [x.type, x.value]));
    const wd = DAYS[new Date(`${p.year}-${p.month}-${p.day}T12:00:00Z`).getUTCDay()];
    out.push([`${p.year}-${p.month}-${p.day}`, `${i === 0 ? "Сьогодні" : i === 1 ? "Завтра" : wd}, ${p.day}.${p.month}`]);
  }
  return out;
}

const firstLink = (d: Diagnosis | null, biz: Business, kind: "telegram" | "viber" | "instagram") =>
  d?.contacts.socials[kind]?.[0] ?? biz.links?.find((l) => (kind === "telegram" ? /t\.me|telegram/ : kind === "viber" ? /viber/ : /instagram/).test(l));

const STYLE = `:root{--ink:#18202c;--mut:#5b6474;--bg:#f3f5f8;--acc:#0b6bcb;--ok:#1f8a4c}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:520px;margin:0 auto;padding:0 0 40px}
.demo{background:#fff6d6;color:#6b5200;font-size:14px;padding:10px 16px;text-align:center}
header{background:linear-gradient(135deg,#0b6bcb,#0a4f96);color:#fff;padding:28px 20px 24px}
header h1{margin:0 0 4px;font-size:26px;line-height:1.2}header p{margin:0;opacity:.9}
.acts{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:16px}
.a{display:block;text-align:center;text-decoration:none;font-weight:600;padding:14px 8px;border-radius:12px;background:#fff;color:var(--acc);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.a.call{background:var(--ok);color:#fff}.a.viber{color:#7360f2}.a.tg{color:#229ed9}.a.wide{grid-column:1/-1}
section{background:#fff;margin:0 16px 16px;border-radius:14px;padding:18px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
h2{font-size:19px;margin:0 0 12px}label{display:block;font-size:14px;color:var(--mut);margin:12px 0 4px}
select,input{width:100%;font-size:16px;padding:12px;border:1px solid #d5dae1;border-radius:10px;background:#fff}
.row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
button{width:100%;margin-top:16px;padding:15px;font-size:17px;font-weight:700;border:0;border-radius:12px;background:var(--acc);color:#fff}
.addr{color:var(--mut)}.hp{position:absolute;left:-9999px}.notice{background:#fdf1f0;color:#b3261e;padding:10px;border-radius:10px}footer{text-align:center;color:var(--mut);font-size:13px;padding:8px 16px}`;

const shell = (title: string, body: string) => `<!doctype html><html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;

/** Демо-сторінка запису бізнесу — те, що ми продаємо. Працює без JavaScript. */
export function renderDemo(biz: Business, d: Diagnosis | null, token: string, now = new Date(), live = false, notice = ""): string {
  const phone = d?.contacts.phones[0] ?? biz.phone;
  // Telegram відкривається і за номером (t.me/+380…), якщо окремого посилання нема
  const tgPhone = phone ? phone.replace(/[^\d+]/g, "") : "";
  const tg = firstLink(d, biz, "telegram") ?? (/^\+?\d{10,13}$/.test(tgPhone) ? `https://t.me/${tgPhone.startsWith("+") ? tgPhone : "+" + tgPhone}` : undefined);
  const where = [biz.address, biz.address?.includes(biz.city) ? "" : biz.city].filter(Boolean).join(", ");
  const route = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${biz.name}, ${where || biz.city}`)}`;
  const services = servicesOf(biz.niche);
  const label = nicheWord(biz.niche) === "СТО" && !/СТО/i.test(biz.name) ? "СТО" : "";
  const acts = [
    phone ? `<a class="a call" href="tel:${esc(phone)}">${esc(t("demo.call"))}</a>` : "",
    phone ? `<a class="a viber" href="viber://chat?number=${encodeURIComponent(phone)}">${esc(t("demo.viber"))}</a>` : "",
    tg ? `<a class="a tg" href="${esc(tg)}">${esc(t("demo.telegram"))}</a>` : "",
    `<a class="a${tg ? "" : " wide"}" href="${esc(route)}">${esc(t("demo.route"))}</a>`,
  ].filter(Boolean).join("");
  return shell(biz.name, `${live ? "" : `<div class="demo">${esc(t("demo.banner"))}</div>`}
<header><h1>${esc(biz.name)}</h1><p>${esc([label, where || biz.city].filter(Boolean).join(" · "))}</p></header>
<div class="acts">${acts}</div>
<section><h2>${esc(t("demo.book.title"))}</h2>${notice ? `<p class="notice">${esc(notice)}</p>` : ""}
<form method="post" action="/p/${esc(token)}/book">
<label>${esc(t("demo.book.service"))}</label><select name="service">${services.map((s) => `<option>${esc(s)}</option>`).join("")}</select>
<div class="row"><div><label>${esc(t("demo.book.day"))}</label><select name="day">${nextDays(now).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></div>
<div><label>${esc(t("demo.book.time"))}</label><select name="time">${TIMES.map((x) => `<option>${x}</option>`).join("")}</select></div></div>
<label>${esc(t("demo.book.name"))}</label><input name="name" autocomplete="name">
<label>${esc(t("demo.book.phone"))}</label><input name="phone" type="tel" autocomplete="tel" placeholder="+380">
<input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
<button type="submit">${esc(t("demo.book.submit"))}</button></form></section>
${where ? `<section><h2>📍 ${esc(where)}</h2><a class="a wide" href="${esc(route)}">${esc(t("demo.route"))}</a></section>` : ""}
${live ? "" : "<footer>«Одразу»</footer>"}`);
}

/** Демо не зберігає даних: показує, як виглядатиме підтвердження. */
export function renderDemoDone(biz: Business, token: string): string {
  return shell(biz.name, `<div class="demo">${esc(t("demo.banner"))}</div>
<header><h1>✓ ${esc(t("demo.done.title"))}</h1><p>${esc(biz.name)}</p></header>
<section><p>${esc(t("demo.done.text"))}</p><a class="a wide" href="/r/${esc(token)}">${esc(t("demo.done.back"))}</a></section>`);
}

export function demoTeaserHtml(token: string): string {
  return `<section class="demo-link"><h2>${esc(t("report.demo.title"))}</h2><p>${esc(t("report.demo.text"))}</p>
<a class="btn" href="/p/${esc(token)}">${esc(t("report.demo.btn"))}</a></section>`;
}

/** Підтвердження справжнього запису для клієнта бізнесу. */
export function renderLiveDone(biz: Business, b: Booking): string {
  return shell(biz.name, `<header><h1>✓ ${esc(t("demo.done.title"))}</h1><p>${esc(biz.name)}</p></header>
<section><p>${esc(t("live.done.text", { name: b.name, day: dayLabel(b.day), time: b.time }))}</p>
${biz.phone ? `<a class="a call wide" href="tel:${esc(biz.phone)}">${esc(t("demo.call"))}</a>` : ""}</section>`);
}
