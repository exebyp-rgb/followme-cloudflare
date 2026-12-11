import type { Business } from "../types";
import { nicheByCode } from "../niches";
import { fetchOsm } from "../sources/osm";
import { fetchGoogle } from "../sources/google";
import { analyzeSite, fetchSiteChecked, firstUrl } from "../checks/site";
import { claimRun, diagnosedWithin, ensureReport, finishRun, getBusiness, recordError, saveDiagnosis, upsertBusinesses } from "../db";

export interface Env {
  DB: D1Database;
  /** пошук: max_concurrency=1 — публічний Overpass не витримує паралелі */
  DISCOVER_QUEUE: Queue<Job>;
  /** діагностика сайтів */
  SCAN_QUEUE: Queue<Job>;
  GOOGLE_PLACES_KEY?: string;
  ADMIN_TOKEN?: string;
  /** Хто стоїть за сервісом (ФОП) — показується у звітах */
  OPERATOR_NAME?: string;
  OPERATOR_EMAIL?: string;
}

export type Job =
  | { type: "discover"; source: "osm" | "google"; niche: string; city: string; day: string }
  | { type: "diagnose"; businessId: string; force?: boolean };

export const MAX_ATTEMPTS = 3;
export const RECHECK_DAYS = 7;

/** Обробляє одну задачу. Кидає виняток → черга повторить. */
export async function runJob(job: Job, env: Env, deps = { fetch: fetch as typeof fetch }): Promise<void> {
  if (job.type === "discover") {
    const niche = nicheByCode(job.niche);
    if (!niche) return; // невідома ніша — нема чого повторювати
    if (job.source === "google" && !env.GOOGLE_PLACES_KEY) return; // деградація: без ключа просто пропускаємо
    const runId = `${job.day}:${job.source}:${job.niche}:${job.city}`;
    if (await claimRun(env.DB, runId)) return;
    try {
      const list: Business[] = job.source === "osm"
        ? await fetchOsm(niche, job.city, deps.fetch)
        : await fetchGoogle(niche, job.city, env.GOOGLE_PLACES_KEY!, 3, deps.fetch);
      await upsertBusinesses(env.DB, list);
      // кожен бізнес — окрема задача: падіння одного не чіпає інших
      for (let i = 0; i < list.length; i += 100) {
        await env.SCAN_QUEUE.sendBatch(list.slice(i, i + 100).map((b) => ({ body: { type: "diagnose", businessId: b.id } as Job })));
      }
      await finishRun(env.DB, runId, "done", list.length);
    } catch (e) {
      await finishRun(env.DB, runId, "failed", 0).catch(() => {});
      throw e;
    }
    return;
  }

  if (job.force !== true && (await diagnosedWithin(env.DB, job.businessId, RECHECK_DAYS))) {
    // Якщо минулого разу звіт не встиг створитися — доробляємо зараз (ідемпотентно).
    const prev = await env.DB.prepare("SELECT offer FROM diagnoses WHERE business_id = ?").bind(job.businessId).first<{ offer: string }>();
    if (prev && prev.offer !== "none") await ensureReport(env.DB, job.businessId);
    return;
  }
  const biz = await getBusiness(env.DB, job.businessId);
  if (!biz) return;
  const url = firstUrl(biz.website);
  const site = url ? await fetchSiteChecked(url, deps.fetch) : null;
  const d = analyzeSite(biz, site);
  await saveDiagnosis(env.DB, d, site);
  if (d.offer !== "none") await ensureReport(env.DB, biz.id);
}

function refOf(job: Job): string {
  return job.type === "discover" ? `${job.source}:${job.niche}:${job.city}` : job.businessId;
}

/** Споживач черги: кожне повідомлення ізольоване, backoff 30с → 2хв → 8хв, потім фінальна помилка. */
export async function handleBatch(batch: MessageBatch<Job>, env: Env): Promise<void> {
  await Promise.all(batch.messages.map(async (msg) => {
    try {
      await runJob(msg.body, env);
      msg.ack();
    } catch (e) {
      const final = msg.attempts >= MAX_ATTEMPTS;
      const logged = await recordError(env.DB, msg.body.type, refOf(msg.body), msg.attempts, String(e), final);
      // Фінал: ack лише якщо слід лишився в errors. Інакше retry → після max_retries Cloudflare
      // перекладе повідомлення в dead-letter-чергу, тож воно не зникне безслідно.
      if (final && logged) msg.ack();
      else msg.retry({ delaySeconds: Math.min(900, 30 * 4 ** (msg.attempts - 1)) });
    }
  }));
}
