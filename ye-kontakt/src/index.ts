import { CITIES, NICHES } from "./niches";
import { handleBatch, type Env, type Job } from "./pipeline/jobs";
import { dedupeKey, nicheReport } from "./ranking";
import { getBusiness, getReport, getReportRef, listInterest, markReport, recordError, suppressBusiness } from "./db";
import { renderOptoutConfirm, renderReport, renderSimple } from "./report/page";
import { renderDemo, renderDemoDone, renderLiveDone } from "./report/demo";
import { renderHome } from "./report/home";
import { parseContact, renderContacts, renderPage, saveContact } from "./site";
import { getClient, parseBooking, saveBooking, handleTelegram } from "./booking";
import type { Diagnosis } from "./types";
import { t } from "./texts";
import { handleOpenAIWebhook, runCallJob, sweepCalls } from "./calls/run";
export { CallSession } from "./calls/run";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json; charset=utf-8" } });

function authorized(req: Request, env: Env): boolean {
  const token = env.ADMIN_TOKEN;
  if (!token) return false; // без токена адмінка закрита повністю
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

const today = () => new Date().toISOString().slice(0, 10);

export function discoverJobs(niches: string[], cities: string[], sources: Array<"osm" | "google">, day = today()): Job[] {
  const jobs: Job[] = [];
  for (const source of sources) for (const niche of niches) for (const city of cities) jobs.push({ type: "discover", source, niche, city, day });
  return jobs;
}

async function enqueue(env: Env, jobs: Job[]): Promise<void> {
  for (let i = 0; i < jobs.length; i += 100) await env.DISCOVER_QUEUE.sendBatch(jobs.slice(i, i + 100).map((body) => ({ body })));
}

const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-robots-tag": "noindex, nofollow",
  "cache-control": "no-store",
};
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS } });

/** Публічні сторінки: звіт, «хочу виправити», відписка. GET нічого не змінює, крім лічильника переглядів. */
async function publicRoutes(req: Request, url: URL, env: Env): Promise<Response | null> {
  const r = url.pathname.match(/^\/r\/([a-z0-9]{8,32})(\/interest)?\/?$/);
  const o = url.pathname.match(/^\/optout\/([a-z0-9]{8,32})\/?$/);
  const pg = url.pathname.match(/^\/p\/([a-z0-9]{8,32})(\/book)?\/?$/);
  if (!r && !o && !pg) return null;
  const method = req.method === "HEAD" ? "GET" : req.method;

  if (o) {
    // Відписка залежить лише від рядка reports: працює навіть якщо діагноз видалено чи зламано.
    const ref = await getReportRef(env.DB, o[1]);
    if (!ref) return html(renderSimple("Посилання не знайдено", `Можливо, воно застаріло. Напишіть нам${env.OPERATOR_EMAIL ? " на " + env.OPERATOR_EMAIL : ""}, і ми відпишемо вас вручну.`), 404);
    if (method === "GET") return html(renderOptoutConfirm());
    if (method !== "POST") return html(renderSimple("Помилка", "Невідома дія."), 405);
    const biz = await getBusiness(env.DB, ref.businessId).catch(() => null);
    const rep = await getReport(env.DB, o[1]).catch(() => null);
    await suppressBusiness(env.DB, biz, ref.businessId, rep?.d ?? null);
    return html(renderSimple("Готово", "Ми більше не надсилатимемо вам повідомлень щодо цього бізнесу. Вибачте за турботу."));
  }

  if (pg && pg[1] === "example0") {
    // приклад з головної: показуємо підтвердження, нічого не зберігаємо
    return html(renderDemoDone({ id: "example", source: "manual", sourceId: "example", niche: "car_repair", city: "Київ", name: "СТО «Приклад»" }, "example0").replace('href="/r/example0"', 'href="/"'));
  }
  if (pg) {
    // Демо-сторінка запису: нічого не зберігає і нікому не надсилає
    const rep = await getReport(env.DB, pg[1]);
    const biz = rep ? await getBusiness(env.DB, rep.businessId) : null;
    if (!rep || !biz) return html(renderSimple("Сторінку не знайдено", "Можливо, посилання застаріло."), 404);
    const client = await getClient(env.DB, biz.id).catch(() => null);
    if (!pg[2] && method === "GET") return html(renderDemo(biz, rep.d, pg[1], new Date(), !!client));
    if (pg[2] && method === "POST") {
      if (!client) return html(renderDemoDone(biz, pg[1])); // демо нічого не зберігає
      const b = parseBooking(await req.formData().catch(() => new FormData()), biz.niche);
      if (!b) return html(renderDemo(biz, rep.d, pg[1], new Date(), true, t("live.error")), 400);
      const id = await saveBooking(env.DB, biz.id, b);
      if (id === null) return html(renderDemo(biz, rep.d, pg[1], new Date(), true, t("live.limit")), 429);
      // доставка — через чергу з повторами; запис уже збережено, тож клієнт бачить успіх
      await Promise.resolve().then(() => env.SCAN_QUEUE.send({ type: "notify", bookingId: id })).catch((e) => recordError(env.DB, "notify_enqueue", String(id), 1, String(e), true));
      return html(renderLiveDone(biz, b));
    }
    return html(renderSimple("Помилка", "Невідома дія."), 405);
  }

  const token = r![1];
  const rep = await getReport(env.DB, token);
  const biz = rep ? await getBusiness(env.DB, rep.businessId) : null;
  if (!rep || !biz) return html(renderSimple("Звіт не знайдено", "Можливо, посилання застаріло."), 404);
  if (!r![2] && method === "GET") {
    if (req.method === "GET") await markReport(env.DB, token, "view").catch(() => {});
    return html(renderReport(biz, rep.d, token, rep.checkedAt, rep.siteRead, { name: env.OPERATOR_NAME, email: env.OPERATOR_EMAIL }));
  }
  if (r![2] && method === "POST") {
    const form = await req.formData().catch(() => null);
    const plan = String(form?.get("plan") ?? "");
    await markReport(env.DB, token, "interest", plan);
    const base = (env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
    const text = t("notify.interest", { name: biz.name, city: biz.city, plan: plan === "callback" ? "передзвонити" : "підключити", phone: biz.phone ?? "—", url: `${base}/r/${token}` });
    await Promise.resolve().then(() => env.SCAN_QUEUE.send({ type: "notify_op", text })).catch(() => {}); // заявка вже збережена
    return html(plan === "callback"
      ? renderSimple("Дякуємо!", t("report.thanks.callback"))
      : renderSimple("Дякуємо!", t("report.thanks.start")));
  }
  return html(renderSimple("Помилка", "Невідома дія."), 405);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/health") return json({ ok: true, service: "odrazu" });
    const op = { name: env.OPERATOR_NAME, email: env.OPERATOR_EMAIL, phone: env.PUBLIC_PHONE, tgBot: env.TG_BOT_USERNAME };
    const site = (body: string, status = 200) => new Response(body,
      { status, headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS, "x-robots-tag": "index, follow", "cache-control": status === 200 ? "public, max-age=300" : "no-store" } });
    if (url.pathname === "/" && (req.method === "GET" || req.method === "HEAD")) return site(renderHome(op));
    const pageName = url.pathname.match(/^\/(about|terms|privacy|refund)\/?$/)?.[1];
    if (pageName && (req.method === "GET" || req.method === "HEAD")) return site(renderPage(pageName, op)!);
    if ((url.pathname === "/contacts" || url.pathname === "/contacts/") && (req.method === "GET" || req.method === "HEAD")) return site(renderContacts(op));
    if (url.pathname === "/contacts" && req.method === "POST") {
      const form = await req.formData().catch(() => null);
      const msg = form ? parseContact(form) : null;
      if (!msg) {
        // пастка для ботів — тихо «успіх»; невалідні поля — показуємо помилку зі збереженими значеннями
        if (form && String(form.get("website") ?? "").trim()) return site(renderContacts(op, "sent"));
        return site(renderContacts(op, "error", form ? { name: String(form.get("name") ?? ""), contact: String(form.get("contact") ?? ""), message: String(form.get("message") ?? "") } : {}), 400);
      }
      if (!(await saveContact(env.DB, msg, req.headers.get("cf-connecting-ip") ?? ""))) return site(renderContacts(op, "error", msg), 429);
      await env.SCAN_QUEUE.send({ type: "notify_op", text: t("notify.contact", { ...msg }) }).catch(() => {});
      return site(renderContacts(op, "sent"));
    }
    if (url.pathname === "/example" && req.method === "GET") {
      // Приклад сторінки запису на вигаданому СТО (нічого не зберігає)
      const demoBiz = { id: "example", source: "manual" as const, sourceId: "example", niche: "car_repair", city: "Київ", name: "СТО «Приклад»", address: "вул. Прикладна, 1", phone: "+380440000000" };
      return html(renderDemo(demoBiz, null, "example0", new Date()));
    }
    if (url.pathname === "/voice/openai" && req.method === "POST") return handleOpenAIWebhook(req, env, ctx);
    if (url.pathname === "/tg/webhook" && req.method === "POST") return handleTelegram(req, env);
    const pub = await publicRoutes(req, url, env);
    if (pub) return pub;
    if (!url.pathname.startsWith("/admin/")) return json({ error: "not found" }, 404);
    if (!authorized(req, env)) return json({ error: "unauthorized" }, 401);

    if (url.pathname === "/admin/scan" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { niches?: string[]; cities?: string[]; sources?: Array<"osm" | "google"> };
      const niches = Array.isArray(b.niches) && b.niches.length ? b.niches.filter((n) => NICHES.some((x) => x.code === n)) : NICHES.map((n) => n.code);
      const cities = Array.isArray(b.cities) && b.cities.length ? b.cities.filter((c) => CITIES.includes(c)) : CITIES;
      const allowed: Array<"osm" | "google"> = env.GOOGLE_PLACES_KEY ? ["osm", "google"] : ["osm"];
      const sources = Array.isArray(b.sources) && b.sources.length ? allowed.filter((x) => b.sources!.includes(x)) : allowed;
      if (!niches.length || !cities.length || !sources.length) return json({ error: "nothing valid to scan", niches, cities, sources }, 400);
      const jobs = discoverJobs(niches, cities, sources);
      await enqueue(env, jobs);
      return json({ queued: jobs.length });
    }

    if (url.pathname === "/admin/niches") {
      const { results } = await env.DB.prepare(
        "SELECT b.niche, b.website, b.phone, b.name, b.city, d.business_id, d.problems, d.contacts, d.outdated_score, d.competitor_present, d.reachable, d.offer FROM diagnoses d JOIN businesses b ON b.id = d.business_id",
      ).all<Record<string, any>>();
      const rows = results.map((r) => ({
        niche: r.niche as string,
        key: dedupeKey(r),
        d: {
          businessId: r.business_id, problems: JSON.parse(r.problems), contacts: JSON.parse(r.contacts),
          outdatedScore: r.outdated_score, competitorPresent: !!r.competitor_present, reachable: !!r.reachable, offer: r.offer,
        } as Diagnosis,
      }));
      return json(nicheReport(rows));
    }

    if (url.pathname === "/admin/interest") return json(await listInterest(env.DB));

    // Пробний (за замовчуванням) або реальний прогін форм: {niche, limit, dryRun}
    if (url.pathname === "/admin/outreach/forms" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { niche?: string; limit?: number; dryRun?: boolean };
      const limit = Math.min(Math.max(Number(b.limit) || 20, 1), 100);
      const { results } = await env.DB.prepare(`SELECT d.business_id FROM diagnoses d JOIN businesses b ON b.id = d.business_id
        WHERE d.site_read = 1 AND json_extract(d.contacts, '$.hasForm') = 1 AND d.offer != 'none'
          AND (?1 IS NULL OR b.niche = ?1)
          AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.business_id = d.business_id AND o.channel = 'form' AND o.status IN ('sent','dry_run'))
        LIMIT ?2`).bind(b.niche ?? null, limit).all<{ business_id: string }>();
      const jobs: Job[] = results.map((r) => ({ type: "form", businessId: r.business_id, dryRun: b.dryRun !== false }));
      await enqueue(env, jobs);
      return json({ queued: jobs.length, dryRun: b.dryRun !== false });
    }
    if (url.pathname === "/admin/outreach") {
      const { results } = await env.DB.prepare("SELECT o.*, b.name, b.website FROM outreach o JOIN businesses b ON b.id = o.business_id ORDER BY o.id DESC LIMIT 200").all();
      return json(results);
    }

    // Дзвінки: {niche, limit, dryRun}. dryRun (за замовчуванням) лише зберігає план розмови.
    // Реальні дзвінки — синхронно, щоб одразу бачити причину (вікно, вимикач, провайдер).
    if (url.pathname === "/admin/calls" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { niche?: string; limit?: number; dryRun?: boolean };
      const dryRun = b.dryRun !== false;
      const limit = Math.min(Math.max(Number(b.limit) || 10, 1), dryRun ? 50 : 5);
      const { results } = await env.DB.prepare(`SELECT d.business_id FROM diagnoses d JOIN businesses b ON b.id = d.business_id
        WHERE d.offer != 'none' AND (?1 IS NULL OR b.niche = ?1)
          AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.business_id = d.business_id AND (?3 = 1 OR c.status != 'dry_run'))
        ORDER BY d.outdated_score DESC LIMIT ?2`).bind(b.niche ?? null, limit * 3, dryRun ? 1 : 0).all<{ business_id: string }>();
      const out: Record<string, string> = {};
      let made = 0;
      for (const r of results) {
        if (made >= limit) break;
        const res = await runCallJob(env, r.business_id, dryRun).catch((e) => `error: ${String(e).slice(0, 120)}`);
        out[r.business_id] = res;
        if (res === "dry_run" || res === "dialing") made++;
        if (res === "calls_disabled" || res === "outside_window" || res === "no_provider") break;
      }
      return json({ dryRun, made, results: out });
    }
    if (url.pathname === "/admin/calls") {
      const { results } = await env.DB.prepare("SELECT c.id, c.business_id, c.phone, c.status, c.reason, c.outcome, c.consent_channel, c.consent_at, c.created_at, b.name FROM calls c JOIN businesses b ON b.id = c.business_id ORDER BY c.created_at DESC LIMIT 200").all();
      return json(results);
    }

    if (url.pathname === "/admin/errors") {
      const { results } = await env.DB.prepare("SELECT * FROM errors WHERE final = 1 ORDER BY id DESC LIMIT 200").all();
      return json(results);
    }
    return json({ error: "not found" }, 404);
  },

  /** Щоночі: OSM для всіх ніш×міст (ідемпотентно — повтор у той самий день пропускається). */
  async scheduled(_e: ScheduledController, env: Env): Promise<void> {
    await sweepCalls(env.DB).catch(() => {});
    await enqueue(env, discoverJobs(NICHES.map((n) => n.code), CITIES, env.GOOGLE_PLACES_KEY ? ["osm", "google"] : ["osm"]));
  },

  async queue(batch: MessageBatch<Job>, env: Env): Promise<void> {
    if (batch.queue === "ye-kontakt-dlq") {
      // Dead-letter: фіксуємо назавжди, щоб нічого не зникло після закінчення зберігання черги.
      for (const m of batch.messages) {
        const ok = await recordError(env.DB, "dlq", JSON.stringify(m.body).slice(0, 500), m.attempts, "dead-lettered after max_retries", true);
        if (ok) m.ack(); else m.retry({ delaySeconds: 600 });
      }
      return;
    }
    await handleBatch(batch, env);
  },
} satisfies ExportedHandler<Env, Job>;
