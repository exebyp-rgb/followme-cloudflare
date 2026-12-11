import type { Business, Contacts, Diagnosis, OfferCode, Problem, SiteFetch } from "../types";
import { extractContacts, pageText, splitPhones } from "./contacts";

export const BOT_UA = "YeKontaktBot/0.1 (diagnostyka saitiv; abuse: bot@ye-kontakt.ua)"; // TODO: реальний домен після реєстрації
const MAX_HTML = 1_500_000;
const MAX_DECLARED = 5_000_000;

/** Перший URL із поля, де їх може бути кілька через «;» (OSM). */
export function firstUrl(raw: string | undefined): string | undefined {
  const u = raw?.split(/[;\s]+/).map((x) => x.trim()).find((x) => /[a-z0-9-]\.[a-z]{2,}/i.test(x));
  return u || undefined;
}

/** Читає тіло потоком і зупиняється на ліміті — не тримає в пам'яті гігантські відповіді. */
async function readCapped(res: Response, cap: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = "";
  let bytes = 0;
  try {
    while (bytes < cap) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      out += dec.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return out.slice(0, cap);
}

/** Одна спроба завантаження. Ніколи не кидає виняток. */
export async function fetchSite(url: string, timeoutMs = 12_000, fetchImpl: typeof fetch = fetch): Promise<SiteFetch> {
  const requestedUrl = /^https?:\/\//i.test(url) ? url : `http://${url}`;
  const started = Date.now();
  try {
    const res = await fetchImpl(requestedUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": BOT_UA, accept: "text/html,*/*" },
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    const ct = headers["content-type"] ?? "";
    const declared = Number(headers["content-length"] ?? 0);
    let html = "";
    if ((ct === "" || ct.includes("html")) && declared <= MAX_DECLARED) html = await readCapped(res, MAX_HTML);
    else res.body?.cancel().catch(() => {});
    return { requestedUrl, finalUrl: res.url || requestedUrl, status: res.status, ms: Date.now() - started, headers, html };
  } catch (e) {
    return { requestedUrl, finalUrl: requestedUrl, status: 0, ms: Date.now() - started, headers: {}, html: "", error: String(e) };
  }
}

/** Завантаження з повторною перевіркою: «сайт лежить» лише якщо не відкрився двічі. */
export async function fetchSiteChecked(url: string, fetchImpl: typeof fetch = fetch, pauseMs = 3000): Promise<SiteFetch> {
  let r = await fetchSite(url, 12_000, fetchImpl);
  if (r.status === 0 || r.status >= 500) {
    await new Promise((ok) => setTimeout(ok, pauseMs));
    r = await fetchSite(url, 20_000, fetchImpl);
  }
  if (r.status >= 200 && r.status < 400 && r.finalUrl.startsWith("https://")) {
    r.httpRedirectsToHttps = await checkHttpRedirect(new URL(r.finalUrl).host, fetchImpl);
  }
  return r;
}

async function checkHttpRedirect(host: string, fetchImpl: typeof fetch): Promise<boolean | null> {
  try {
    let url = `http://${host}/`;
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": BOT_UA } });
      res.body?.cancel().catch(() => {});
      if (res.status < 300 || res.status >= 400) return false; // віддає сторінку по http
      const loc = res.headers.get("location");
      if (!loc) return false;
      url = new URL(loc, url).toString();
      if (url.startsWith("https://")) return true;
    }
    return null; // забагато переходів — не звинувачуємо
  } catch {
    return null; // не вдалося перевірити — не звинувачуємо
  }
}

/** Ознаки застарілого сайту → бали до outdatedScore. */
const OUTDATED_SIGNS: Array<[string, RegExp, number]> = [
  ["flash", /\.swf["'\s>]|application\/x-shockwave-flash/i, 40],
  ["jquery1", /jquery[-.]?1\.\d{1,2}(?:\.\d{1,2})?(?:\.min)?\.js/i, 20],
  ["old_builder", /ucoz\.|narod\.ru|\.at\.ua\b|\.io\.ua\b|jimdo|webnode|nethouse/i, 30],
  ["table_layout", /<table[^>]{0,300}(?:width\s*=\s*["']?\d{3,4}|align\s*=\s*["']?center)/i, 20],
  ["font_tag", /<font[\s>]/i, 15],
  ["marquee", /<marquee/i, 20],
  ["ie_conditional", /<!--\[if (?:lt )?IE/i, 10],
  ["counter", /liveinternet|bigmir\.net\/counter|mycounter\.ua|hotlog/i, 15],
];

const BOOKING_NICHES = new Set(["car_repair", "tyres", "vet", "dentist", "kids", "sauna", "massage", "beauty"]);

function mergeContacts(site: Contacts, biz: Business): Contacts {
  const extra = extractContacts("", biz.links ?? []);
  const socials = { ...extra.socials };
  for (const [k, v] of Object.entries(site.socials)) socials[k as keyof typeof socials] = [...new Set([...(socials[k as keyof typeof socials] ?? []), ...v!])];
  return {
    emails: [...new Set([...(biz.email ? [biz.email.trim().toLowerCase()] : []), ...site.emails])],
    phones: [...new Set([...splitPhones(biz.phone), ...site.phones])],
    socials,
    booking: site.booking,
    telephony: site.telephony,
    hasForm: site.hasForm,
  };
}

export function analyzeSite(biz: Business, site: SiteFetch | null, now = new Date()): Diagnosis {
  const problems: Problem[] = [];
  const add = (p: Problem) => problems.push(p);
  let outdated = 0;

  const html = site?.html ?? "";
  const siteContacts = extractContacts(html); // тільки те, що є НА САЙТІ
  const contacts = mergeContacts(siteContacts, biz);
  const website = firstUrl(biz.website);

  // OSM неповний: відсутність сайту/телефону там нічого не доводить — не вигадуємо проблем.
  const absenceKnown = biz.source !== "osm";
  if (!website) {
    if (absenceKnown) add({ code: "no_website", severity: 2, text: "Немає сайту чи сторінки, де клієнт може одразу записатися", fixableByUs: true });
  } else if (!site || site.status === 0) {
    add({ code: "site_down", severity: 3, text: "Сайт не відкривається — клієнти бачать помилку", fixableByUs: false });
  } else if (site.status === 530) {
    // Cloudflare Workers: 530/1016 = домен не резолвиться
    add({ code: "domain_dead", severity: 3, text: "Адреса сайту з карт більше не працює — домен не відкривається", fixableByUs: true });
  } else if (site.status === 526 || site.status === 525) {
    add({ code: "ssl_invalid", severity: 3, text: "Браузер показує відвідувачам попередження «небезпечний сайт»", fixableByUs: false });
  } else if (site.status >= 520 && site.status <= 524) {
    add({ code: "site_down", severity: 3, text: "Сайт не відповідає — клієнти бачать помилку", fixableByUs: false });
  } else if (site.status >= 500) {
    add({ code: "site_error", severity: 3, text: "Сайт показує відвідувачам сторінку помилки замість вашої інформації", fixableByUs: false });
  } else if (site.status === 404 || site.status === 410) {
    add({ code: "site_not_found", severity: 3, text: "За посиланням із карт сайту немає (сторінка не знайдена)", fixableByUs: true });
  } else if (site.status === 401 || site.status === 403 || site.status === 429) {
    // Захист від ботів — не проблема клієнта; лише внутрішня позначка, у листи не йде.
    add({ code: "site_blocked_bot", severity: 1, text: "Сайт не пустив перевірку (захист від ботів)", fixableByUs: false });
  } else if (site.status >= 400) {
    add({ code: "site_error", severity: 2, text: "Сайт відкривається з помилкою", fixableByUs: false });
  }

  const siteOk = !!site && site.status >= 200 && site.status < 400 && html.length > 0;
  if (siteOk) {
    if (site.finalUrl.startsWith("http://")) {
      add({ code: "no_https", severity: 2, text: "Сайт без захищеного з'єднання — браузер пише «Не захищено»", fixableByUs: false });
      outdated += 15;
    } else if (site.httpRedirectsToHttps === false) {
      add({ code: "no_https_redirect", severity: 1, text: "Адреса без https відкриває незахищену версію сайту", fixableByUs: false });
    }
    if (site.ms > 5000) add({ code: "slow", severity: 1, text: `Сайт відкривається ${Math.round(site.ms / 1000)} с — частина клієнтів не чекає`, fixableByUs: false });
    if (!/<meta[^>]{0,300}name\s*=\s*["']?viewport/i.test(html)) {
      add({ code: "no_mobile", severity: 2, text: "Сайт не пристосований до телефона", fixableByUs: false });
      outdated += 25;
    }
    if (!/<title[^>]{0,300}>\s*[^<\s][^<]{0,500}<\/title>/i.test(html)) add({ code: "no_title", severity: 1, text: "У сайту немає назви для Google", fixableByUs: false });
    if (!/<meta[^>]{0,300}name\s*=\s*["']?description["']?[^>]{0,300}content\s*=\s*["']?\s*[^"'\s>]/i.test(html) &&
        !/<meta[^>]{0,300}content\s*=\s*["'][^"']{5,}["'][^>]{0,300}name\s*=\s*["']?description/i.test(html)) {
      add({ code: "no_description", severity: 1, text: "Немає опису сайту — Google показує випадковий текст", fixableByUs: false });
    }

    const hasTelLink = /href\s*=\s*["']?tel:/i.test(html);
    if (siteContacts.phones.length && !hasTelLink) {
      add({ code: "phone_not_clickable", severity: 2, text: "Телефон на сайті не натискається — з мобільного важко подзвонити", fixableByUs: false });
    }
    if (!siteContacts.phones.length && !siteContacts.emails.length && !siteContacts.hasForm) {
      add({ code: "no_contacts_on_site", severity: 3, text: "На сайті не видно телефону чи пошти — відвідувач сайту не знає, як з вами зв'язатися", fixableByUs: false });
    }
    const s = contacts.socials;
    if (!s.viber && !s.telegram && !s.whatsapp) {
      add({ code: "no_messenger", severity: 1, text: "Немає кнопки Viber / Telegram — клієнт не може просто написати", fixableByUs: true });
    }
    if (BOOKING_NICHES.has(biz.niche) && !siteContacts.booking.length && !siteContacts.hasForm) {
      add({ code: "no_booking", severity: 2, text: "Немає онлайн-запису — записатися можна лише дзвінком у робочий час", fixableByUs: true });
    }
    const text = pageText(html);
    const years = [...text.matchAll(/(?:©|\(c\)|copyright)\s{0,3}(?:(?:19|20)\d{2}\s{0,3}[-–—]\s{0,3})?((?:19|20)\d{2})/gi)].map((m) => +m[1]);
    if (years.length) {
      const y = Math.max(...years);
      if (now.getFullYear() - y >= 3) {
        add({ code: "stale_copyright", severity: 1, text: `На сайті рік ${y} — виглядає, ніби бізнес не працює`, fixableByUs: false });
        outdated += Math.min(30, (now.getFullYear() - y) * 4);
      }
    }
    for (const [, re, pts] of OUTDATED_SIGNS) if (re.test(html)) outdated += pts;
  }

  if (biz.rating !== undefined && biz.rating < 4.2 && (biz.reviewsCount ?? 0) >= 5) {
    add({ code: "low_rating", severity: 2, text: `Рейтинг у Google ${biz.rating} — клієнти частіше обирають заклади з рейтингом від 4,5`, fixableByUs: true });
  }
  if (biz.reviewsCount !== undefined && biz.reviewsCount < 5) {
    add({ code: "few_reviews", severity: 1, text: "Майже немає відгуків у Google", fixableByUs: true });
  }
  if (biz.hasHours === false) {
    add({ code: "no_hours", severity: 2, text: "На картах не вказано години роботи", fixableByUs: true });
  }
  if (absenceKnown && (siteOk || !website) && !splitPhones(biz.phone).length && !siteContacts.phones.length) {
    add({ code: "no_phone_listed", severity: 3, text: "Ні на картах, ні на сайті немає телефону", fixableByUs: true });
  }

  const outdatedScore = Math.min(100, outdated);
  return {
    businessId: biz.id,
    problems,
    contacts,
    outdatedScore,
    competitorPresent: contacts.booking.length > 0,
    reachable: contacts.emails.length > 0 || contacts.hasForm,
    siteRead: siteOk,
    offer: chooseOffer(problems, outdatedScore),
  };
}

export function chooseOffer(problems: Problem[], outdatedScore: number): OfferCode {
  if (outdatedScore >= 60) return "modernize";
  const real = problems.filter((p) => p.code !== "site_blocked_bot");
  // Платну пропозицію будуємо лише на тому, що реально виправляємо самі.
  const serious = real.filter((p) => p.severity >= 2 && p.fixableByUs);
  if (serious.length >= 3) return "full_fix";
  if (serious.length >= 1) return "quick_fix";
  // «Під наглядом» лише коли є що доглядати нашими силами; зламаний сервер — тільки безкоштовна порада.
  return real.some((p) => p.fixableByUs) ? "monitor" : "none";
}
