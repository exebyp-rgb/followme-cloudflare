import type { Contacts, SocialKind } from "../types";

/** Скільки тексту сторінки аналізуємо регулярками (захист від CPU-ліміту). */
const MAX_TEXT = 200_000;

/** Шляхи, які НЕ є профілем бізнесу (кнопки «поділитися», стрічки, пости). */
const NOT_PROFILE = /^(?:share|sharer|sharer\.php|dialog|plugins|intent|explore|watch|reel|reels|p|tv|stories|accounts|hashtag|search|login|login\.php|tr|home\.php|groups|photo|photo\.php|privacy|policies|help|business|about|legal|addstickers|proxy|joinchat|events|marketplace|gaming|ads)$/i;

const SOCIAL_PATTERNS: Array<[SocialKind, RegExp]> = [
  ["instagram", /^(?:www\.)?instagram\.com\/([A-Za-z0-9._]{2,30})$/i],
  ["tiktok", /^(?:(?:www\.)?tiktok\.com\/@[A-Za-z0-9._]{2,30}|vm\.tiktok\.com\/[A-Za-z0-9]{5,20})$/i],
  ["facebook", /^(?:www\.|m\.|[a-z]{2}-[a-z]{2}\.)?(?:facebook|fb)\.com\/(?:pages\/[^/]{1,100}\/\d{5,25}|profile\.php\?id=\d{5,25}|[A-Za-z0-9.\-]{2,80})$/i],
  ["linkedin", /^(?:[a-z]{2}\.|www\.)?linkedin\.com\/(?:company|in)\/[A-Za-z0-9\-_%]{2,100}$/i],
  ["youtube", /^(?:www\.|m\.)?youtube\.com\/(?:@[A-Za-z0-9._\-]{2,60}|channel\/[A-Za-z0-9_\-]{10,40}|c\/[A-Za-z0-9._\-]{2,60}|user\/[A-Za-z0-9._\-]{2,60})$/i],
  ["telegram", /^(?:t\.me|telegram\.me)\/(?:\+[A-Za-z0-9_\-]{10,40}|[A-Za-z0-9_]{4,40})$/i],
];

/** Сервіси онлайн-запису/CRM → бізнес уже «зайнятий» конкурентом. */
const BOOKING_PROVIDERS: Array<[string, RegExp]> = [
  ["altegio", /(?:^|[/.@])(?:altegio\.(?:com|app)|yclients\.com)/i],
  ["booksy", /(?:^|[/.@])booksy\.com/i],
  ["dikidi", /(?:^|[/.@])dikidi\.(?:net|app|ru)/i],
  ["easyweek", /(?:^|[/.@])easyweek\.(?:io|com\.ua)/i],
  ["calendly", /(?:^|[/.@])calendly\.com/i],
  ["beautypro", /(?:^|[/.@])beautypro\.app/i],
  ["helsi", /(?:^|[/.@])helsi\.me/i],
  ["doc.ua", /(?:^|\/\/|\.)doc\.ua(?![a-z])/i],
  ["cliniccards", /(?:^|[/.@])cliniccards\.com/i],
  ["keycrm", /(?:^|[/.@])keycrm\.app/i],
];

/** Телефонія/колтрекінг — не запис, окремий сигнал «вже працює з підрядником». */
const TELEPHONY_PROVIDERS: Array<[string, RegExp]> = [
  ["binotel", /(?:^|[/.@])binotel\.(?:ua|com)/i],
  ["ringostat", /(?:^|[/.@])ringostat\.(?:com|net)/i],
];

// Обмежені квантори + lookbehind/lookahead: лінійний час на будь-якому тексті.
const EMAIL_RE = /(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9\-]{1,63}(?:\.[A-Za-z0-9\-]{1,63}){0,4}\.[A-Za-z]{2,12}(?![A-Za-z0-9\-])/g;
const PHONE_RE = /(?<![\d+])(?:\+?\s?3\s?8\s?)?\(?\s?0\s?\(?\d{2}\)?[\s.\-]{0,2}\d{2,3}[\s.\-]{0,2}\d{2}[\s.\-]{0,2}\d{2,3}(?!\d)/g;
const IGNORED_EMAIL = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|bmp)$|@(?:example|domain|email|sentry|test)\.|(?:sentry\.io|sentry-next\.wixpress\.com|wixpress\.com)$|^(?:name|user|email|your-?email)@/i;

/** +380XXXXXXXXX або null */
export function normalizeUaPhone(raw: string): string | null {
  const d = raw.replace(/\D/g, "");
  if (/^380\d{9}$/.test(d)) return "+" + d;
  if (/^0\d{9}$/.test(d)) return "+38" + d;
  if (/^80\d{9}$/.test(d)) return "+3" + d;
  return null;
}

/** Телефони з поля джерела: «+380 44 123 4567;+380 67 765 4321» → два номери. */
export function splitPhones(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(/[;,/]/).map(normalizeUaPhone).filter((p): p is string => !!p);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&").replace(/&#64;|&commat;/g, "@").replace(/&#46;/g, ".")
    .replace(/&ndash;|&mdash;|&#821[12];/g, "–").replace(/&copy;|&#169;|&#xa9;/gi, "©").replace(/&nbsp;|&#160;/g, " ");
}

function safeDecodeUri(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** Усі href (у лапках і без — мініфікований HTML). */
export function hrefs(html: string): string[] {
  const out: string[] = [];
  const re = /href\s*=\s*(?:"([^"]{0,2000})"|'([^']{0,2000})'|([^\s"'>]{1,2000}))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out.push(decodeEntities((m[1] ?? m[2] ?? m[3]).trim()));
  return out;
}

/** Видимий текст сторінки: без скриптів, стилів і тегів, з обмеженням довжини. */
export function pageText(html: string): string {
  const src = html.slice(0, MAX_TEXT * 2);
  const low = src.toLowerCase();
  let out = "";
  let i = 0;
  // Лінійний прохід через indexOf: жодних лінивих регулярок на ворожому HTML.
  while (i < src.length && out.length < MAX_TEXT * 2) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { out += src.slice(i); break; }
    out += src.slice(i, lt) + " ";
    let end: number;
    if (low.startsWith("<!--", lt)) end = (low.indexOf("-->", lt + 4) + 1 || src.length + 1) + 2;
    else if (low.startsWith("<script", lt)) end = (low.indexOf("</script", lt + 7) + 1 || src.length + 1) - 1;
    else if (low.startsWith("<style", lt)) end = (low.indexOf("</style", lt + 6) + 1 || src.length + 1) - 1;
    else end = lt;
    const gt = src.indexOf(">", Math.max(end, lt + 1));
    i = gt < 0 ? src.length : gt + 1;
  }
  return decodeEntities(out).replace(/\s+/g, " ").slice(0, MAX_TEXT);
}

const uniq = <T>(a: T[]): T[] => [...new Set(a)];

/** Класифікує посилання як профіль соцмережі/месенджера бізнесу. Кнопки «поділитися» — ні. */
export function classifyLink(href: string): [SocialKind, string] | null {
  if (/^viber:\/\/(?:chat|add|pa)\?/i.test(href)) return ["viber", href];
  if (/^viber:/i.test(href)) return null; // viber://forward — це «поділитися»
  if (/^tg:\/\/resolve\?domain=/i.test(href)) return ["telegram", href];
  if (/^whatsapp:\/\/send\?phone=\d/i.test(href)) return ["whatsapp", href];
  let url: URL;
  try {
    url = new URL(href.startsWith("//") ? "https:" + href : href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.host.toLowerCase();
  if (/^(?:wa\.me)$/.test(host) && /^\/\d{9,15}\/?$/.test(url.pathname)) return ["whatsapp", `https://wa.me${url.pathname.replace(/\/$/, "")}`];
  if (/^api\.whatsapp\.com$/.test(host) && /phone=\d{9,15}/.test(url.search)) return ["whatsapp", url.toString()];
  if (/(^|\.)invite\.viber\.com$|(^|\.)viber\.click$/.test(host)) return ["viber", url.toString()];

  const path = url.pathname.replace(/\/+$/, "");
  const first = path.split("/")[1] ?? "";
  if (!first || NOT_PROFILE.test(first)) return null;
  const id = /profile\.php/.test(path) ? url.searchParams.get("id") : null;
  const search = id ? `?id=${id}` : "";
  const hostPath = host + path + search;
  for (const [kind, re] of SOCIAL_PATTERNS) {
    if (re.test(hostPath)) return [kind, `https://${hostPath}`];
  }
  return null;
}

/** Є форма зворотного зв'язку/запису (не пошук). */
export function hasContactForm(html: string): boolean {
  const forms = html.slice(0, MAX_TEXT * 5).match(/<form\b[^>]{0,2000}>[\s\S]{0,20000}?<\/form>/gi) ?? [];
  return forms.some((f) => {
    const open = f.slice(0, f.indexOf(">") + 1);
    if (/role\s*=\s*["']?search|class\s*=\s*["'][^"']*search|action\s*=\s*["'][^"']*[?&/]s(?:earch)?\b/i.test(open)) return false;
    if (/type\s*=\s*["']?search/i.test(f) && !/type\s*=\s*["']?(?:tel|email)/i.test(f)) return false;
    return /type\s*=\s*["']?(?:tel|email)|<textarea|(?:name|placeholder)\s*=\s*["']?[^"'>]*(?:phone|tel|email|message|телефон|повідомлення|ім.?я)/i.test(f);
  });
}

/**
 * Канали контакту, які бізнес сам вказав на сторінці.
 * Чиста функція: без мережі, без винятків назовні, лінійний час.
 */
export function extractContacts(html: string, extraLinks: string[] = []): Contacts {
  const links = [...hrefs(html), ...extraLinks];
  const text = pageText(html);

  const emails: string[] = [];
  for (const l of links) if (/^mailto:/i.test(l)) emails.push(safeDecodeUri(l.slice(7).split("?")[0]).trim());
  for (const m of text.match(EMAIL_RE) ?? []) emails.push(m);

  const phones: string[] = [];
  for (const l of links) if (/^tel:/i.test(l)) phones.push(...splitPhones(safeDecodeUri(l.slice(4))));
  for (const m of (text.match(PHONE_RE) ?? []).slice(0, 50)) {
    const p = normalizeUaPhone(m);
    if (p) phones.push(p);
  }

  const socials: Contacts["socials"] = {};
  for (const l of links) {
    const c = classifyLink(l);
    if (c) (socials[c[0]] ??= []).push(c[1]);
  }
  for (const k of Object.keys(socials) as SocialKind[]) socials[k] = uniq(socials[k]!);

  const hay = links.join(" ") + " " + (html.match(/<script[^>]{0,500}src\s*=\s*["']?[^"'\s>]{1,500}/gi) ?? []).join(" ") + " " + html.slice(0, 300_000);
  const booking = BOOKING_PROVIDERS.filter(([, re]) => re.test(hay)).map(([n]) => n);
  const telephony = TELEPHONY_PROVIDERS.filter(([, re]) => re.test(hay)).map(([n]) => n);

  return {
    emails: uniq(emails.map((e) => e.toLowerCase().replace(/[.,;:]+$/, "")).filter((e) => e.includes("@") && !IGNORED_EMAIL.test(e))),
    phones: uniq(phones),
    socials,
    booking,
    telephony,
    hasForm: hasContactForm(html),
  };
}
