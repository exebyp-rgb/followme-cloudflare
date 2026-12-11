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
  await db.prepare(`INSERT INTO diagnoses (business_id, http_status, response_ms, problems, contacts, outdated_score, competitor_present, reachable, offer)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
    ON CONFLICT(business_id) DO UPDATE SET checked_at=datetime('now'), http_status=excluded.http_status, response_ms=excluded.response_ms,
      problems=excluded.problems, contacts=excluded.contacts, outdated_score=excluded.outdated_score,
      competitor_present=excluded.competitor_present, reachable=excluded.reachable, offer=excluded.offer`)
    .bind(d.businessId, site?.status ?? null, site?.ms ?? null, JSON.stringify(d.problems), JSON.stringify(d.contacts),
      d.outdatedScore, d.competitorPresent ? 1 : 0, d.reachable ? 1 : 0, d.offer).run();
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
  return r!.token;
}

export async function getReport(db: D1Database, token: string): Promise<{ businessId: string; d: Diag; checkedAt: string } | null> {
  if (!/^[a-z0-9]{8,32}$/.test(token)) return null;
  const r = await db.prepare(`SELECT r.business_id, d.problems, d.contacts, d.outdated_score, d.competitor_present, d.reachable, d.offer, d.checked_at
    FROM reports r JOIN diagnoses d ON d.business_id = r.business_id WHERE r.token = ?`).bind(token).first<Record<string, any>>();
  if (!r) return null;
  return {
    businessId: r.business_id,
    checkedAt: r.checked_at,
    d: { businessId: r.business_id, problems: JSON.parse(r.problems), contacts: JSON.parse(r.contacts), outdatedScore: r.outdated_score,
      competitorPresent: !!r.competitor_present, reachable: !!r.reachable, offer: r.offer },
  };
}

export async function markReport(db: D1Database, token: string, kind: "view" | "interest"): Promise<void> {
  const sql = kind === "view"
    ? "UPDATE reports SET views = views + 1, last_viewed = datetime('now') WHERE token = ?"
    : "UPDATE reports SET interest_at = COALESCE(interest_at, datetime('now')) WHERE token = ?";
  await db.prepare(sql).bind(token).run();
}

/** Відписка: у стоп-лист ідуть усі email, телефони і домен бізнесу. */
export async function suppressBusiness(db: D1Database, biz: { id: string; website?: string }, d: Diag): Promise<number> {
  const values = new Set<string>([`biz:${biz.id}`, ...d.contacts.emails, ...d.contacts.phones]);
  if (biz.website) {
    try { values.add("domain:" + new URL(/^https?:/i.test(biz.website) ? biz.website : `http://${biz.website}`).host.replace(/^www\./, "")); } catch { /* ignore */ }
  }
  const stmt = db.prepare("INSERT OR IGNORE INTO suppression (value, reason) VALUES (?, 'optout')");
  await db.batch([...values].map((v) => stmt.bind(v)));
  return values.size;
}
