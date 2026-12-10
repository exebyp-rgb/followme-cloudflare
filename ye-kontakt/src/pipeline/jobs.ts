import type { Business } from "../types";
import { nicheByCode } from "../niches";
import { fetchOsm } from "../sources/osm";
import { fetchGoogle } from "../sources/google";
import { analyzeSite, fetchSite } from "../checks/site";
import { claimRun, finishRun, getBusiness, recordError, saveDiagnosis, upsertBusinesses } from "../db";

export interface Env {
  DB: D1Database;
  SCAN_QUEUE: Queue<Job>;
  GOOGLE_PLACES_KEY?: string;
  ADMIN_TOKEN?: string;
}

export type Job =
  | { type: "discover"; source: "osm" | "google"; niche: string; city: string; day: string }
  | { type: "diagnose"; businessId: string };

export const MAX_ATTEMPTS = 3;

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

  const biz = await getBusiness(env.DB, job.businessId);
  if (!biz) return;
  const site = biz.website ? await fetchSite(biz.website, 12_000, deps.fetch) : null;
  const d = analyzeSite(biz, site);
  await saveDiagnosis(env.DB, d, site);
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
      await recordError(env.DB, msg.body.type, refOf(msg.body), msg.attempts, String(e), final);
      if (final) msg.ack(); // не блокуємо чергу; фінальна помилка лишається в таблиці errors
      else msg.retry({ delaySeconds: 30 * 4 ** (msg.attempts - 1) });
    }
  }));
}
