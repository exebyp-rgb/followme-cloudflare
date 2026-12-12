import type { Business } from "../types";
import { nicheByCode } from "../niches";
import { runFormJob } from "../outreach/forms";
import { runCallJob, runTestCall, type CallEnv } from "../calls/run";
import { runNotifyBooking } from "../booking";
import { runSendReport } from "../calls/followup";
import { zadarmaGet, zadarmaPing } from "../calls/originate";
import { notifyOperator, type NotifyEnv } from "../notify";
import { fetchOsm } from "../sources/osm";
import { fetchGoogle } from "../sources/google";
import { analyzeSite, fetchSiteChecked, firstUrl } from "../checks/site";
import { claimRun, ensureReport, recentDiagnosis, finishRun, getBusiness, recordError, saveDiagnosis, upsertBusinesses } from "../db";

export interface Env extends CallEnv, NotifyEnv {
  TG_WEBHOOK_SECRET?: string;
  PUBLIC_PHONE?: string;
  TG_BOT_USERNAME?: string;
  OPERATOR_LINK_CODE?: string;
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
  BROWSER?: Fetcher;
  FILES?: R2Bucket;
  PUBLIC_BASE_URL?: string;
  REPLY_EMAIL?: string;
  OUTREACH_ENABLED?: string;
}

export type Job =
  | { type: "discover"; source: "osm" | "google"; niche: string; city: string; day: string }
  | { type: "diagnose"; businessId: string; force?: boolean }
  | { type: "form"; businessId: string; dryRun: boolean }
  | { type: "call"; businessId: string; dryRun: boolean }
  | { type: "call_test"; phone: string }
  | { type: "notify"; bookingId: number }
  | { type: "notify_op"; text: string }
  | { type: "tg_setup" }
  | { type: "send_report"; callRef: string }
  | { type: "zadarma_ping" }
  | { type: "zadarma_get"; method: string; params: Record<string, string> };

export const MAX_ATTEMPTS = 3;
export const RECHECK_DAYS = 7;

/** Обробляє одну задачу. Кидає виняток → черга повторить. */
export async function runJob(job: Job, env: Env, deps: { fetch: typeof fetch } = { fetch: (i, init) => fetch(i, init) }, attempt = 1): Promise<void> {
  if (job.type === "notify") return runNotifyBooking(env, job.bookingId, attempt >= MAX_ATTEMPTS, deps.fetch);
  if (job.type === "notify_op") { await notifyOperator(env, job.text, deps.fetch); return; }
  if (job.type === "zadarma_get") { await recordError(env.DB, "zadarma_get", job.method, 1, await zadarmaGet(env, job.method, job.params ?? {}, deps.fetch), false); return; }
  if (job.type === "zadarma_ping") { await recordError(env.DB, "zadarma_ping", "-", 1, await zadarmaPing(env, deps.fetch), false); return; }
  if (job.type === "send_report") { await runSendReport(env, job.callRef, deps.fetch); return; }
  if (job.type === "tg_setup") {
    // реєструє вебхук бота на нашу адресу з секретом
    const base = (env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
    const res = await deps.fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/setWebhook`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: `${base}/tg/webhook`, secret_token: env.TG_WEBHOOK_SECRET, allowed_updates: ["message"] }),
    });
    await recordError(env.DB, "tg_setup", base, 1, `${res.status} ${(await res.text()).slice(0, 200)}`, false);
    return;
  }
  if (job.type === "form") return runFormJob(env, job.businessId, job.dryRun !== false);
  if (job.type === "call_test") { await recordError(env.DB, "call_test", job.phone, 1, await runTestCall(env, job.phone), false); return; }
  if (job.type === "call") { await runCallJob(env, job.businessId, job.dryRun !== false); return; }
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

  if (job.force !== true) {
    const prev = await recentDiagnosis(env.DB, job.businessId, RECHECK_DAYS);
    if (prev) {
      // Якщо минулого разу звіт не встиг створитися — доробляємо зараз.
      if (prev.offer !== "none" && !prev.token) await ensureReport(env.DB, job.businessId);
      return;
    }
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
  return job.type === "discover" ? `${job.source}:${job.niche}:${job.city}` : job.type === "call_test" ? "call_test" : job.type === "notify" ? `notify:${job.bookingId}` : job.type === "notify_op" || job.type === "tg_setup" ? job.type : job.type === "zadarma_ping" || job.type === "zadarma_get" ? job.type : job.type === "send_report" ? `send_report:${job.callRef}` : `${job.type}:${job.businessId}`;
}

/** Споживач черги: кожне повідомлення ізольоване, backoff 30с → 2хв → 8хв, потім фінальна помилка. */
export async function handleBatch(batch: MessageBatch<Job>, env: Env): Promise<void> {
  await Promise.all(batch.messages.map(async (msg) => {
    try {
      await runJob(msg.body, env, undefined, msg.attempts);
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
