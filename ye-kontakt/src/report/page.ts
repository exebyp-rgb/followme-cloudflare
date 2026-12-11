import type { Business, Diagnosis, SocialKind } from "../types";
import { FIXES, OFFERS } from "../offers";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const SEV_LABEL: Record<number, [string, string]> = {
  3: ["Важливо", "sev3"],
  2: ["Варто виправити", "sev2"],
  1: ["Дрібниця", "sev1"],
};

type Cell = SocialKind | "phone" | "email" | "form" | "booking";
const CHANNELS: Array<[Cell, string]> = [
  ["phone", "Телефон"], ["email", "Пошта"], ["form", "Форма на сайті"], ["booking", "Онлайн-запис"],
  ["viber", "Viber"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"],
  ["instagram", "Instagram"], ["facebook", "Facebook"], ["tiktok", "TikTok"],
];

export interface Operator {
  name?: string; // ФОП, ПІБ
  email?: string;
}

/** Проблеми, які показуємо власнику: лише з поясненням, без внутрішніх позначок. */
export function visibleProblems(d: Diagnosis) {
  return d.problems.filter((p) => FIXES[p.code] && SEV_LABEL[p.severity]).sort((a, b) => b.severity - a.severity);
}

/** Дата за Києвом: «2026-12-11 22:30:00» (UTC) → «12.12.2026». */
export function kyivDate(utc: string): string {
  const t = Date.parse(utc.replace(" ", "T") + (utc.includes("Z") ? "" : "Z"));
  if (Number.isNaN(t)) return "";
  return new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric" }).format(t);
}

/**
 * @param siteRead чи вдалося прочитати сайт. Якщо ні — не стверджуємо, яких каналів «немає».
 */
export function renderReport(biz: Business, d: Diagnosis, token: string, checkedAt: string, siteRead: boolean, op: Operator = {}): string {
  const problems = visibleProblems(d);
  const has = (k: Cell) =>
    k === "phone" ? d.contacts.phones.length > 0
      : k === "email" ? d.contacts.emails.length > 0
      : k === "form" ? d.contacts.hasForm
      : k === "booking" ? d.contacts.booking.length > 0
      : (d.contacts.socials[k]?.length ?? 0) > 0;
  const offer = d.offer !== "none" ? OFFERS[d.offer] : null;
  const date = kyivDate(checkedAt);
  const place = biz.address && biz.address.includes(biz.city) ? biz.address : [biz.city, biz.address].filter(Boolean).join(", ");

  const problemsHtml = problems.length
    ? problems.map((p) => {
        const [label, cls] = SEV_LABEL[p.severity];
        return `<li class="p ${cls}"><span class="tag">${label}</span><b>${esc(p.text)}</b><span class="fix">${esc(FIXES[p.code])}</span></li>`;
      }).join("")
    : `<li class="p ok"><b>Серйозних проблем не знайшли.</b></li>`;

  const channelsHtml = siteRead
    ? `<div class="ch">${CHANNELS.map(([k, l]) => `<span class="${has(k) ? "y" : "n"}">${l}</span>`).join("")}</div>
<p class="note">За даними вашого сайту та карт.</p>`
    : `<div class="ch">${CHANNELS.filter(([k]) => has(k)).map(([, l]) => `<span class="y">${l}</span>`).join("") || "<span>—</span>"}</div>
<p class="note">${biz.website ? "Сайт не вдалося відкрити під час перевірки, тому" : "Сайту ми не знайшли, тому"} показуємо лише те, що знайшли на картах.</p>`;

  const modernIntro = d.offer === "modernize"
    ? `<p class="note">Схоже, сайт давно не оновлювався. Він працює, але клієнти зараз записуються інакше — з телефона, за 20 секунд, навіть увечері. Можна не латати старе, а перейти на просту сучасну систему.</p>`
    : "";

  const who = op.name
    ? `Оператор: ${esc(op.name)}${op.email ? `, <a href="mailto:${esc(op.email)}">${esc(op.email)}</a>` : ""}.`
    : "Команда «Є контакт!».";

  return `<!doctype html>
<html lang="uk"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Перевірка: ${esc(biz.name)} — Є контакт!</title>
<style>
:root{--ink:#1d2330;--mut:#5b6474;--bg:#f6f7f9;--card:#fff;--acc:#0b6bcb;--r3:#b3261e;--r2:#9a5b00;--r1:#5b6474;--ok:#2e7d32}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:720px;margin:0 auto;padding:24px 16px 48px}
.brand{font-weight:700;color:var(--acc);letter-spacing:.2px}.brand small{color:var(--mut);font-weight:400}
h1{font-size:24px;line-height:1.25;margin:16px 0 4px}.sub{color:var(--mut);margin:0 0 20px}
section{background:var(--card);border-radius:12px;padding:20px;margin:0 0 16px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
h2{font-size:18px;margin:0 0 12px}ul{list-style:none;margin:0;padding:0}
.p{padding:12px 0;border-top:1px solid #eef0f3;display:flex;flex-direction:column;gap:2px}.p:first-child{border-top:0}
.tag{font-size:13px;font-weight:600}.sev3 .tag{color:var(--r3)}.sev2 .tag{color:var(--r2)}.sev1 .tag{color:var(--r1)}
.fix{color:var(--mut);font-size:15px}.ok b{color:var(--ok)}
.ch{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.ch span{padding:8px 10px;border-radius:8px;background:var(--bg);font-size:15px}.y::before{content:"✓ ";color:var(--ok)}.n::before{content:"✗ ";color:var(--r3)}
.offer .price{font-size:22px;font-weight:700}.note{color:var(--mut);font-size:15px}
.btn{display:block;text-align:center;background:var(--acc);color:#fff;text-decoration:none;font-weight:600;padding:14px;border-radius:10px;margin-top:12px;border:0;width:100%;font-size:16px;cursor:pointer}
footer{color:var(--mut);font-size:13px}footer a{color:var(--mut)}
</style></head><body><main>
<div class="brand">Є контакт! <small>— допомагаємо бізнесу не втрачати клієнтів</small></div>
<h1>${esc(biz.name)}</h1>
<p class="sub">${esc(place)}${date ? ` · перевірено ${date}` : ""}</p>
<section><h2>Що ми знайшли</h2><ul>${problemsHtml}</ul></section>
<section><h2>Як клієнт може з вами зв'язатися</h2>${channelsHtml}</section>
${offer ? `<section class="offer"><h2>${esc(offer.title)}</h2>${modernIntro}<p>${esc(offer.what)}</p><div class="price">${esc(offer.price)}</div>
<form method="post" action="/r/${esc(token)}/interest"><button class="btn" type="submit">Хочу виправити</button></form>
<p class="note">Натиснувши, ви просите нас зв'язатися. Нічого не списуємо, оплата — лише після погодження.</p></section>` : ""}
<footer>
<p>Перевірку зроблено автоматичною програмою за публічними даними вашого сайту та карт (Google, OpenStreetMap). ${who}</p>
<p>Ми використовуємо лише контакти, опубліковані на вашому сайті та картах, і тільки щоб запропонувати цю перевірку. Більше не отримувати повідомлень: <a href="/optout/${esc(token)}">відписатися</a>. Щоб видалити всі дані про ваш бізнес, напишіть нам${op.email ? ` на <a href="mailto:${esc(op.email)}">${esc(op.email)}</a>` : ""}.</p>
</footer>
</main></body></html>`;
}

export function renderSimple(title: string, text: string): string {
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:64px auto;padding:0 16px;color:#1d2330}button{padding:12px 20px;font-size:16px}</style></head>
<body><h1>${esc(title)}</h1><p>${esc(text)}</p></body></html>`;
}

export function renderOptoutConfirm(): string {
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Відписка</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:64px auto;padding:0 16px;color:#1d2330}button{padding:12px 20px;font-size:16px}</style></head>
<body><h1>Більше не писати вам?</h1><p>Ми припинимо листи й дзвінки щодо вашого бізнесу та позначимо ваші контакти як «не турбувати». Якщо передумаєте — просто напишіть нам.</p>
<form method="post"><button>Так, не надсилати повідомлень</button></form></body></html>`;
}

/** Випадковий код звіту: 8 байт = 16 hex-символів (як і в уже створених звітах). */
export function newToken(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
