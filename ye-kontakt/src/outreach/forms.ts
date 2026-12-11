import puppeteer from "@cloudflare/puppeteer";
import type { Business, Diagnosis } from "../types";
import { ensureReport, getBusiness, getReport } from "../db";
import { composeFormMessage } from "./message";
import { CAPTCHA_RE, planForm, type FormInfo, type Kind } from "./formplan";

// Код у page.evaluate виконується в браузері; DOM-типи не підключаємо, щоб не конфліктувати з типами Workers.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const document: any;
declare const CSS: any;
declare const HTMLTextAreaElement: any;
declare const HTMLInputElement: any;
declare const Event: any;

export interface OutreachEnv {
  DB: D1Database;
  BROWSER?: Fetcher;
  FILES?: R2Bucket;
  PUBLIC_BASE_URL?: string;
  REPLY_EMAIL?: string;
  /** "1" — дозволено РЕАЛЬНЕ відправлення. Без цього працює лише пробний режим. */
  OUTREACH_ENABLED?: string;
}

/** Чи є бізнес (або будь-який його дублікат) у стоп-листі. */
export async function isSuppressed(db: D1Database, biz: Business, d: Diagnosis | null): Promise<boolean> {
  const values = new Set<string>([`biz:${biz.id}`]);
  for (const e of d?.contacts.emails ?? []) values.add(e.toLowerCase());
  for (const p of d?.contacts.phones ?? []) values.add(p);
  let host = "";
  try {
    if (biz.website) host = new URL(/^https?:/i.test(biz.website) ? biz.website : `http://${biz.website}`).host.replace(/^www\./, "").toLowerCase();
  } catch { /* ignore */ }
  if (host) values.add(`domain:${host}`);
  // дублікати з іншого джерела (OSM ↔ Google): той самий домен або телефон
  const dups = await db.prepare(
    "SELECT id FROM businesses WHERE id != ?1 AND ((?2 != '' AND website LIKE '%' || ?2 || '%') OR (?3 != '' AND phone = ?3))",
  ).bind(biz.id, host, biz.phone ?? "").all<{ id: string }>();
  for (const r of dups.results) values.add(`biz:${r.id}`);
  const list = [...values];
  const ph = list.map(() => "?").join(",");
  const hit = await db.prepare(`SELECT 1 AS x FROM suppression WHERE value IN (${ph}) LIMIT 1`).bind(...list).first();
  return !!hit;
}

async function log(db: D1Database, businessId: string, status: string, reason: string | null, message: string | null, key: string | null) {
  await db.prepare("INSERT INTO outreach (business_id, channel, status, reason, message, screenshot_key) VALUES (?, 'form', ?, ?, ?, ?)")
    .bind(businessId, status, reason, message, key).run();
}

const SUCCESS_RE = /дякуємо|дякую|спасибо|отримали|получили|відправлено|отправлено|надіслано|успішно|thank|success|sent/i;

/**
 * Заповнює форму зворотного зв'язку на сайті бізнесу.
 * dryRun=true: заповнює, робить знімок, НЕ натискає «Відправити».
 * Кидає виняток лише на інфраструктурних збоях (черга повторить); бізнесові причини пропуску — у журнал.
 */
export async function runFormJob(env: OutreachEnv, businessId: string, dryRun: boolean): Promise<void> {
  if (!dryRun && env.OUTREACH_ENABLED !== "1") {
    await log(env.DB, businessId, "skipped", "outreach_disabled", null, null);
    return;
  }
  if (!env.BROWSER) throw new Error("BROWSER binding missing");
  const biz = await getBusiness(env.DB, businessId);
  if (!biz?.website) return log(env.DB, businessId, "skipped", "no_website", null, null);

  const already = await env.DB.prepare("SELECT status FROM outreach WHERE business_id = ? AND channel = 'form' AND status IN ('sent', 'dry_run')")
    .bind(businessId).all<{ status: string }>();
  if (already.results.some((r) => r.status === "sent")) return; // ніколи не пишемо двічі
  if (dryRun && already.results.length) return;

  const token = await ensureReport(env.DB, businessId);
  const rep = await getReport(env.DB, token);
  if (!rep) return log(env.DB, businessId, "skipped", "no_diagnosis", null, null);
  if (await isSuppressed(env.DB, biz, rep.d)) return log(env.DB, businessId, "skipped", "suppressed", null, null);

  const base = (env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "");
  const msg = composeFormMessage(biz, rep.d, `${base}/r/${token}`, `${base}/optout/${token}`);
  if (!msg) return log(env.DB, businessId, "skipped", "no_human_finding", null, null);

  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    const url = /^https?:/i.test(biz.website) ? biz.website : `http://${biz.website}`;
    await page.goto(url, { waitUntil: "networkidle2", timeout: 30_000 });
    const html = await page.content();
    if (CAPTCHA_RE.test(html)) return log(env.DB, businessId, "skipped", "captcha", msg.text, null);

    const forms = (await page.evaluate(() => {
      const vis = (el: any) => { const r = (el as any).getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      return [...document.querySelectorAll("form")].map((f: any, fi: number) => ({
        fi, role: f.getAttribute("role") ?? "", action: f.getAttribute("action") ?? "", cls: f.className?.toString() ?? "",
        text: (f.textContent ?? "").slice(0, 300),
        fields: [...f.querySelectorAll("input,textarea,select")].map((el: any, ei: number) => {
          const id = el.id;
          const lab = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) || el.closest("label")?.textContent || "";
          return {
            ei, tag: el.tagName.toLowerCase(), type: (el.getAttribute("type") ?? "").toLowerCase(), name: el.getAttribute("name") ?? "",
            id, placeholder: el.getAttribute("placeholder") ?? "", label: lab.trim().slice(0, 80),
            required: (el as any).required || el.getAttribute("aria-required") === "true", visible: vis(el),
          };
        }),
      }));
    })) as FormInfo[];

    const res = planForm(forms);
    if (!res.ok) return log(env.DB, businessId, "skipped", res.reason, msg.text, null);

    const values: Record<Kind, string> = {
      name: "Віктор", email: env.REPLY_EMAIL ?? "", phone: "", subject: `Перевірка сайту: ${biz.name}`.slice(0, 100), message: msg.text, other: "",
    };
    await page.evaluate((fi: number, fills: Array<{ ei: number; v: string }>) => {
      const els = document.querySelectorAll("form")[fi].querySelectorAll("input,textarea,select");
      for (const { ei, v } of fills) {
        const el = els[ei] as any;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v); // працює і з React-формами
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      document.querySelectorAll("form")[fi].scrollIntoView({ block: "center" });
    }, res.plan.fi, res.plan.fills.map((f) => ({ ei: f.ei, v: values[f.kind] })).filter((f) => f.v));

    const formEl = (await page.$$("form"))[res.plan.fi];
    const shot = (await (formEl ?? page).screenshot({ type: "png" })) as Uint8Array;
    const key = `forms/${new Date().toISOString().slice(0, 10)}/${encodeURIComponent(businessId)}${dryRun ? "-dry" : ""}.png`;
    await env.FILES?.put(key, shot, { httpMetadata: { contentType: "image/png" } });

    if (dryRun) return log(env.DB, businessId, "dry_run", null, msg.text, key);

    // Реальне відправлення: requestSubmit запускає валідацію та обробники сайту, як клік людини
    await page.evaluate((fi: number) => {
      const f = document.querySelectorAll("form")[fi] as any;
      const btn = f.querySelector('button[type="submit"],input[type="submit"],button:not([type])') as any;
      if (btn) btn.click(); else f.requestSubmit();
    }, res.plan.fi);
    await new Promise((ok) => setTimeout(ok, 6000));
    const after = await page.evaluate(() => document.body?.innerText?.slice(0, 5000) ?? "");
    const afterShot = (await page.screenshot({ type: "png" })) as Uint8Array;
    const afterKey = key.replace(/\.png$/, "-after.png");
    await env.FILES?.put(afterKey, afterShot, { httpMetadata: { contentType: "image/png" } });
    await log(env.DB, businessId, "sent", SUCCESS_RE.test(after) ? "success_text" : "no_confirmation", msg.text, afterKey);
  } catch (e) {
    // сайт не відкрився / таймаут — це не збій інфраструктури, фіксуємо і йдемо далі
    if (/timeout|net::|Navigation/i.test(String(e))) return log(env.DB, businessId, "skipped", `site: ${String(e).slice(0, 120)}`, null, null);
    throw e;
  } finally {
    await browser.close().catch(() => {});
  }
}
