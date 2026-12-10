import type { Business, Diagnosis, OfferCode, Problem, SiteFetch } from "../types";
import { extractContacts } from "./contacts";

const UA = "YeKontaktBot/0.1 (+https://ye-kontakt.example/bot)"; // TODO: реальний домен
const MAX_HTML = 1_500_000;

/** Завантажує сайт. Ніколи не кидає виняток — помилка повертається в полі error. */
export async function fetchSite(url: string, timeoutMs = 12_000, fetchImpl: typeof fetch = fetch): Promise<SiteFetch> {
  const requestedUrl = /^https?:\/\//i.test(url) ? url : `http://${url}`;
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(requestedUrl, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "user-agent": UA, accept: "text/html,*/*" },
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    let html = "";
    if ((headers["content-type"] ?? "text/html").includes("html")) {
      html = (await res.text()).slice(0, MAX_HTML);
    }
    return { requestedUrl, finalUrl: res.url || requestedUrl, status: res.status, ms: Date.now() - started, headers, html };
  } catch (e) {
    return { requestedUrl, finalUrl: requestedUrl, status: 0, ms: Date.now() - started, headers: {}, html: "", error: String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** Ознаки застарілого сайту → бали до outdatedScore. */
const OUTDATED_SIGNS: Array<[string, RegExp, number]> = [
  ["flash", /\.swf["']|application\/x-shockwave-flash/i, 40],
  ["jquery1", /jquery[-.]?1\.\d+(\.\d+)?(\.min)?\.js/i, 20],
  ["old_builder", /ucoz|narod\.ru|\.at\.ua|\.io\.ua|jimdo|webnode|nethouse/i, 30],
  ["table_layout", /<table[^>]*(width=["']?\d{3,4}|align=["']?center)/i, 20],
  ["font_tag", /<font[\s>]/i, 15],
  ["marquee", /<marquee/i, 20],
  ["ie_conditional", /<!--\[if (lt )?IE/i, 10],
  ["counter", /liveinternet|bigmir\.net\/counter|mycounter\.ua|hotlog/i, 15],
];

const BOOKING_NICHES = new Set(["car_repair", "tyres", "vet", "dentist", "kids", "sauna", "massage", "beauty"]);

export function analyzeSite(biz: Business, site: SiteFetch | null, now = new Date()): Diagnosis {
  const problems: Problem[] = [];
  const add = (p: Problem) => problems.push(p);
  let outdated = 0;

  const html = site?.html ?? "";
  const contacts = extractContacts(html, biz.links ?? []);
  if (biz.email) contacts.emails = [...new Set([biz.email.toLowerCase(), ...contacts.emails])];
  if (biz.phone) {
    const p = biz.phone.replace(/[^\d+]/g, "");
    if (p && !contacts.phones.includes(p)) contacts.phones.unshift(p);
  }

  if (!biz.website) {
    add({ code: "no_website", severity: 2, text: "Немає сайту чи сторінки, де клієнт може одразу записатися", fixableByUs: true });
  } else if (!site || site.status === 0) {
    add({ code: "site_down", severity: 3, text: "Сайт не відкривається — клієнти бачать помилку", fixableByUs: false });
  } else if (site.status >= 500) {
    add({ code: "site_error", severity: 3, text: `Сайт віддає помилку ${site.status}`, fixableByUs: false });
  } else if (site.status >= 400) {
    add({ code: "site_not_found", severity: 3, text: `За посиланням із карт сайт не знайдено (${site.status})`, fixableByUs: true });
  }

  const siteOk = !!site && site.status >= 200 && site.status < 400 && html.length > 0;
  if (siteOk) {
    if (site.finalUrl.startsWith("http://")) {
      add({ code: "no_https", severity: 2, text: "Сайт без захищеного з'єднання — браузер пише «Не захищено»", fixableByUs: false });
      outdated += 15;
    }
    if (site.ms > 5000) add({ code: "slow", severity: 1, text: `Сайт відкривається ${Math.round(site.ms / 1000)} с — частина клієнтів не чекає`, fixableByUs: false });
    if (!/<meta[^>]+name=["']viewport["']/i.test(html)) {
      add({ code: "no_mobile", severity: 2, text: "Сайт не пристосований до телефона", fixableByUs: false });
      outdated += 25;
    }
    if (!/<title>\s*[^<\s][^<]*<\/title>/i.test(html)) add({ code: "no_title", severity: 1, text: "У сайту немає назви для Google", fixableByUs: false });

    const hasTelLink = /href=["']tel:/i.test(html);
    if (contacts.phones.length && !hasTelLink) {
      add({ code: "phone_not_clickable", severity: 2, text: "Телефон на сайті не натискається — з мобільного важко подзвонити", fixableByUs: false });
    }
    if (!contacts.phones.length && !contacts.emails.length) {
      add({ code: "no_contacts_on_site", severity: 3, text: "На сайті не знайти телефону чи пошти", fixableByUs: false });
    }
    const s = contacts.socials;
    if (!s.viber && !s.telegram && !s.whatsapp) {
      add({ code: "no_messenger", severity: 1, text: "Немає кнопки Viber / Telegram — клієнт не може просто написати", fixableByUs: true });
    }
    if (BOOKING_NICHES.has(biz.niche) && !contacts.booking.length && !contacts.hasForm) {
      add({ code: "no_booking", severity: 2, text: "Немає онлайн-запису — записатися можна лише дзвінком у робочий час", fixableByUs: true });
    }
    const years = [...html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(20\d{2})/gi)].map((m) => +m[1]);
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
    add({ code: "low_rating", severity: 2, text: `Рейтинг у Google ${biz.rating} — нижче, ніж у сусідів`, fixableByUs: true });
  }
  if (biz.reviewsCount !== undefined && biz.reviewsCount < 5) {
    add({ code: "few_reviews", severity: 1, text: "Майже немає відгуків у Google", fixableByUs: true });
  }
  if (!contacts.phones.length) {
    add({ code: "no_phone_listed", severity: 3, text: "На картах немає телефону", fixableByUs: true });
  }

  const outdatedScore = Math.min(100, outdated);
  const competitorPresent = contacts.booking.length > 0;
  const reachable = contacts.emails.length > 0 || contacts.hasForm;
  return {
    businessId: biz.id,
    problems,
    contacts,
    outdatedScore,
    competitorPresent,
    reachable,
    offer: chooseOffer(problems, outdatedScore),
  };
}

export function chooseOffer(problems: Problem[], outdatedScore: number): OfferCode {
  if (outdatedScore >= 60) return "modernize";
  const serious = problems.filter((p) => p.severity >= 2);
  if (serious.length >= 3) return "full_fix";
  if (serious.length >= 1) return "quick_fix";
  return problems.length ? "monitor" : "none";
}
