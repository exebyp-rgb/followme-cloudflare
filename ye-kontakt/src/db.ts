import type { Diagnosis as Diag } from "./types";
import { newToken } from "./report/page";
import type { Business, Diagnosis, SiteFetch } from "./types";

export async function upsertBusinesses(db: D1Database, list: Business[]): Promise<void> {
  if (!list.length) return;
  const stmt = db.prepare(`INSERT INTO businesses (id, source, source_id, niche, city, name, website, phone, email, address, rating, reviews_count, links, has_hours)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, website=COALESCE(excluded.website, businesses.website),
      phone=COALESCE(excluded.phone, businesses.phone), email=COALESCE(excluded.email, businesses.email),
      rating=COALESCE(excluded.rating, businesses.rating), reviews_count=COALESCE(excluded.reviews_count, businesses.reviews_count),
      links=excluded.links, has_hours=COALESCE(excluded.has_hours, businesses.has_hours), updated_at=datetime('now')`);
  // D1 batch ліміт — шматками по 50
  for (let i = 0; i < list.length; i += 50) {
    await db.batch(list.slice(i, i + 50).map((b) => stmt.bind(
      b.id, b.source, b.sourceId, b.niche, b.city, b.name, b.website ?? null, b.phone ?? null, b.email ?? null,
      b.address ?? null, b.rating ?? null, b.reviewsCount ?? null, JSON.stringify(b.links ?? []),
      b.hasHours === undefined ? null : b.hasHours ? 1 : 0,
    )));
  }
}

export async function getBusiness(db: D1Database, id: string): Promise<Business | null> {
  const r = await db.prepare("SELECT * FROM businesses WHERE id = ?").bind(id).first<Record<string, any>>();
  if (!r) return null;
  return {
    id: r.id, source: r.source, sourceId: r.source_id, niche: r.niche, city: r.city, name: r.name,
    website: r.website ?? undefined, phone: r.phone ?? undefined, email: r.email ?? undefined,
    address: r.address ?? undefined, rating: r.rating ?? undefined, reviewsCount: r.reviews_count ?? undefined,
    links: JSON.parse(r.links ?? "[]"),
    hasHours: r.has_hours === null || r.has_hours === undefined ? undefined : !!r.has_hours,
  };
}

export async function saveDiagnosis(db: D1Database, d: Diagnosis, site: SiteFetch | null): Promise<void> {
  await db.prepare(`INSERT INTO diagnoses (business_id, http_status, response_ms, problems, contacts, outdated_score, competitor_present, reachable, offer, site_read)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    ON CONFLICT(business_id) DO UPDATE SET checked_at=datetime('now'), http_status=excluded.http_status, response_ms=excluded.response_ms,
      problems=excluded.problems, contacts=excluded.contacts, outdated_score=excluded.outdated_score,
      competitor_present=excluded.competitor_present, reachable=excluded.reachable, offer=excluded.offer, site_read=excluded.site_read`)
    .bind(d.businessId, site?.status ?? null, site?.ms ?? null, JSON.stringify(d.problems), JSON.stringify(d.contacts),
      d.outdatedScore, d.competitorPresent ? 1 : 0, d.reachable ? 1 : 0, d.offer, d.siteRead ? 1 : 0).run();
}

/** true = записано. Ніколи не кидає виняток. */
export async function recordError(db: D1Database, stage: string, ref: string, attempt: number, message: string, final: boolean): Promise<boolean> {
  try {
    await db.prepare("INSERT INTO errors (stage, ref, attempt, message, final) VALUES (?, ?, ?, ?, ?)")
      .bind(stage, ref, attempt, message.slice(0, 2000), final ? 1 : 0).run();
    return true;
  } catch {
    return false;
  }
}

/** Для нічного пропуску: одна вибірка замість трьох. */
export async function recentDiagnosis(db: D1Database, id: string, days: number): Promise<{ offer: string; token: string | null } | null> {
  return db.prepare(`SELECT d.offer, r.token FROM diagnoses d LEFT JOIN reports r ON r.business_id = d.business_id
    WHERE d.business_id = ? AND d.checked_at > datetime('now', ?)`).bind(id, `-${days} days`).first<{ offer: string; token: string | null }>();
}

/** Чи перевіряли бізнес нещодавно (щоб не завантажувати чужі сайти щодня). */
export async function diagnosedWithin(db: D1Database, id: string, days: number): Promise<boolean> {
  const r = await db.prepare("SELECT 1 AS x FROM diagnoses WHERE business_id = ? AND checked_at > datetime('now', ?)").bind(id, `-${days} days`).first();
  return !!r;
}

/** true = запуск уже йде або завершився сьогодні (пропускаємо). */
export async function claimRun(db: D1Database, id: string): Promise<boolean> {
  const r = await db.prepare("INSERT OR IGNORE INTO scan_runs (id, status) VALUES (?, 'running')").bind(id).run();
  if ((r.meta.changes ?? 0) > 0) return false;
  // Черга пошуку має max_concurrency=1: рядок 'running' може лишити лише вбитий воркер →
  // одразу перехоплюємо. Пропускаємо тільки завершені ('done').
  const retry = await db.prepare(`UPDATE scan_runs SET status = 'running', claimed_at = datetime('now')
    WHERE id = ? AND status != 'done'`).bind(id).run();
  return (retry.meta.changes ?? 0) === 0;
}

export async function finishRun(db: D1Database, id: string, status: string, found: number): Promise<void> {
  await db.prepare("UPDATE scan_runs SET status = ?, found = ? WHERE id = ?").bind(status, found, id).run();
}

// ---------- Етап 2: звіти ----------

/** Створює код звіту, якщо ще немає. Ідемпотентно. */
export async function ensureReport(db: D1Database, businessId: string): Promise<string> {
  await db.prepare("INSERT OR IGNORE INTO reports (token, business_id) VALUES (?, ?)").bind(newToken(), businessId).run();
  const r = await db.prepare("SELECT token FROM reports WHERE business_id = ?").bind(businessId).first<{ token: string }>();
  if (!r?.token) throw new Error(`report token missing for ${businessId}`);
  return r.token;
}

/** Лише рядок звіту — для відписки, яка має працювати навіть без діагнозу. */
export async function getReportRef(db: D1Database, token: string): Promise<{ businessId: string } | null> {
  if (!/^[a-z0-9]{8,32}$/.test(token)) return null;
  const r = await db.prepare("SELECT business_id FROM reports WHERE token = ?").bind(token).first<{ business_id: string }>();
  return r ? { businessId: r.business_id } : null;
}

const safeJson = <T>(s: unknown, dflt: T): T => { try { return typeof s === "string" ? JSON.parse(s) : dflt; } catch { return dflt; } };
const EMPTY_CONTACTS = { emails: [], phones: [], socials: {}, booking: [], telephony: [], hasForm: false };

export async function getReport(db: D1Database, token: string): Promise<{ businessId: string; d: Diag; checkedAt: string; siteRead: boolean } | null> {
  if (!/^[a-z0-9]{8,32}$/.test(token)) return null;
  const r = await db.prepare(`SELECT r.business_id, d.http_status, d.site_read, d.problems, d.contacts, d.outdated_score, d.competitor_present, d.reachable, d.offer, d.checked_at
    FROM reports r JOIN diagnoses d ON d.business_id = r.business_id WHERE r.token = ?`).bind(token).first<Record<string, any>>();
  if (!r) return null;
  const status = Number(r.http_status ?? 0);
  return {
    businessId: r.business_id,
    checkedAt: r.checked_at,
    siteRead: r.site_read === null || r.site_read === undefined ? status >= 200 && status < 400 : !!r.site_read,
    d: { businessId: r.business_id, problems: safeJson(r.problems, []), contacts: { ...EMPTY_CONTACTS, ...safeJson(r.contacts, {}) },
      outdatedScore: r.outdated_score, competitorPresent: !!r.competitor_present, reachable: !!r.reachable, offer: r.offer },
  };
}

export async function listInterest(db: D1Database): Promise<unknown[]> {
  const { results } = await db.prepare(`SELECT r.interest_at, r.interest_plan, r.token, b.name, b.city, b.niche, b.phone, b.website, d.offer, d.contacts,
      EXISTS(SELECT 1 FROM suppression s WHERE s.value = 'biz:' || b.id) AS opted_out
    FROM reports r JOIN businesses b ON b.id = r.business_id LEFT JOIN diagnoses d ON d.business_id = r.business_id
    WHERE r.interest_at IS NOT NULL ORDER BY r.interest_at DESC LIMIT 500`).all();
  return results;
}

export async function markReport(db: D1Database, token: string, kind: "view" | "interest", plan?: string): Promise<void> {
  if (kind === "view") {
    await db.prepare("UPDATE reports SET views = views + 1, last_viewed = datetime('now') WHERE token = ?").bind(token).run();
    return;
  }
  const p = plan === "start" || plan === "callback" ? plan : null;
  await db.prepare("UPDATE reports SET interest_at = COALESCE(interest_at, datetime('now')), interest_plan = COALESCE(?, interest_plan) WHERE token = ?").bind(p, token).run();
}

/** Платформи, домен яких спільний для тисяч бізнесів: блокувати їх цілком не можна. */
const SHARED_HOSTS = /(^|\.)(facebook\.com|fb\.com|instagram\.com|t\.me|telegram\.me|tiktok\.com|youtube\.com|linktr\.ee|taplink\.cc|business\.site|google\.com|prom\.ua|olx\.ua|wixsite\.com|tilda\.ws|blogspot\.com|uaprom\.net|satu\.kz|horoshop\.ua|ukr\.net|gmail\.com)$/i;

/**
 * Відписка: biz:<id> — головний ключ (завжди). Додатково email, телефони і власний домен, якщо відомі.
 * Етап 3 зобов'язаний перевіряти biz:<id> УСІХ дублікатів бізнесу (dedupeKey), email і телефон.
 */
export async function suppressBusiness(db: D1Database, biz: { id: string; website?: string } | null, businessId: string, d: Diag | null): Promise<number> {
  const values = new Set<string>([`biz:${businessId}`]);
  for (const e of d?.contacts.emails ?? []) values.add(e.trim().toLowerCase());
  for (const p of d?.contacts.phones ?? []) values.add(p);
  if (biz?.website) {
    try {
      const u = new URL(/^https?:/i.test(biz.website) ? biz.website : `http://${biz.website}`);
      const host = u.host.replace(/^www\./, "").toLowerCase();
      // Лише власний кореневий домен: сторінка на платформі (booksy.com/x, bit.ly/y) не блокує платформу.
      const isRoot = u.pathname === "/" || u.pathname === "" || /^\/(index\.\w+)?$/i.test(u.pathname);
      if (isRoot && !SHARED_HOSTS.test(host)) values.add("domain:" + host);
    } catch { /* ignore */ }
  }
  const stmt = db.prepare("INSERT OR IGNORE INTO suppression (value, reason) VALUES (?, 'optout')");
  await db.batch([...values].map((v) => stmt.bind(v)));
  return values.size;
}
