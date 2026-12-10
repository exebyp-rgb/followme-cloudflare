import type { Contacts, SocialKind } from "../types";

const SOCIAL_PATTERNS: Array<[SocialKind, RegExp]> = [
  ["instagram", /^(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore\/|accounts\/)([A-Za-z0-9._]{2,30})\/?$/i],
  ["tiktok", /^(?:www\.|vm\.)?tiktok\.com\/(@[A-Za-z0-9._]{2,30})\/?$/i],
  ["facebook", /^(?:www\.|m\.|uk-ua\.)?(?:facebook|fb)\.com\/(?!sharer|share|dialog|plugins|tr\b)([A-Za-z0-9.\-]{2,80}|profile\.php\?id=\d+)\/?$/i],
  ["linkedin", /^(?:[a-z]{2}\.|www\.)?linkedin\.com\/(company|in)\/([A-Za-z0-9\-_%]{2,100})\/?$/i],
  ["youtube", /^(?:www\.)?youtube\.com\/(@[A-Za-z0-9._\-]{2,60}|channel\/[A-Za-z0-9_\-]{10,40}|c\/[A-Za-z0-9._\-]{2,60})\/?$/i],
  ["telegram", /^(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{4,40})\/?$/i],
  ["whatsapp", /^(?:wa\.me\/\d{9,15}|api\.whatsapp\.com\/send\?phone=\d{9,15})/i],
];

/** Провайдери онлайн-запису / CRM: присутність = бізнес уже «зайнятий» конкурентом. */
const BOOKING_PROVIDERS: Array<[string, RegExp]> = [
  ["altegio", /altegio\.(?:com|app)|yclients\.com/i],
  ["booksy", /booksy\.com/i],
  ["dikidi", /dikidi\.(?:net|app|ru)/i],
  ["easyweek", /easyweek\.(?:io|com\.ua)/i],
  ["calendly", /calendly\.com/i],
  ["beautypro", /beautypro\.app/i],
  ["helsi", /helsi\.me/i],
  ["doc.ua", /doc\.ua/i],
  ["clinicards", /cliniccards\.com/i],
  ["binotel", /binotel\.(?:ua|com)/i],
  ["ringostat", /ringostat\.(?:com|net)/i],
  ["keycrm", /keycrm\.app/i],
];

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const IGNORED_EMAIL = /\.(png|jpe?g|gif|svg|webp)$|@(example|sentry|domain|email)\.|wixpress\.com$|^(?:name|user|email)@/i;

/** +380XXXXXXXXX або null */
export function normalizeUaPhone(raw: string): string | null {
  const d = raw.replace(/\D/g, "");
  if (/^380\d{9}$/.test(d)) return "+" + d;
  if (/^0\d{9}$/.test(d)) return "+38" + d;
  if (/^80\d{9}$/.test(d)) return "+3" + d;
  return null;
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&#64;|&commat;/g, "@").replace(/&#46;/g, ".");
}

function hrefs(html: string): string[] {
  const out: string[] = [];
  const re = /href\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out.push(decodeEntities(m[1].trim()));
  return out;
}

function uniq<T>(a: T[]): T[] {
  return [...new Set(a)];
}

/** Класифікує одне посилання як соцмережу/месенджер. */
export function classifyLink(href: string): [SocialKind, string] | null {
  if (/^viber:/i.test(href)) return ["viber", href];
  if (/^tg:/i.test(href)) return ["telegram", href];
  if (/^whatsapp:/i.test(href)) return ["whatsapp", href];
  let url: URL;
  try {
    url = new URL(href.startsWith("//") ? "https:" + href : href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const hostPath = (url.host + url.pathname).replace(/\/+$/, "") + (url.search && /profile\.php|send\?/.test(url.pathname + url.search) ? url.search : "");
  for (const [kind, re] of SOCIAL_PATTERNS) {
    if (re.test(hostPath)) return [kind, `https://${hostPath}`];
  }
  if (/(^|\.)invite\.viber\.com$|(^|\.)viber\.click$/i.test(url.host)) return ["viber", url.toString()];
  return null;
}

/**
 * Витягує всі публічні канали контакту, які сам бізнес вказав на сторінці.
 * Чиста функція: без мережі, без винятків назовні.
 */
export function extractContacts(html: string, extraLinks: string[] = []): Contacts {
  const links = [...hrefs(html), ...extraLinks];
  const text = decodeEntities(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " "));

  const emails: string[] = [];
  for (const l of links) {
    if (/^mailto:/i.test(l)) emails.push(l.slice(7).split("?")[0]);
  }
  for (const m of text.match(EMAIL_RE) ?? []) emails.push(m);

  const phones: string[] = [];
  for (const l of links) {
    if (/^tel:/i.test(l)) {
      const p = normalizeUaPhone(l.slice(4));
      if (p) phones.push(p);
    }
  }
  const plain = text.replace(/<[^>]+>/g, " ");
  for (const m of plain.match(/(?:\+?38)?[\s(.-]*0\d{2}[\s).-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/g) ?? []) {
    const p = normalizeUaPhone(m);
    if (p) phones.push(p);
  }

  const socials: Contacts["socials"] = {};
  for (const l of links) {
    const c = classifyLink(l);
    if (!c) continue;
    (socials[c[0]] ??= []).push(c[1]);
  }
  for (const k of Object.keys(socials) as SocialKind[]) socials[k] = uniq(socials[k]!);

  const booking = BOOKING_PROVIDERS.filter(([, re]) => re.test(html) || links.some((l) => re.test(l))).map(([n]) => n);

  return {
    emails: uniq(emails.map((e) => e.toLowerCase().replace(/[.,;:]+$/, "")).filter((e) => !IGNORED_EMAIL.test(e))),
    phones: uniq(phones),
    socials,
    booking,
    hasForm: /<form[\s>]/i.test(html) && /<(input|textarea)[^>]+(tel|phone|email|name|message|телефон|ім)/i.test(html),
  };
}
