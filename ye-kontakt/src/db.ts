import type { Business, Diagnosis, SiteFetch } from "./types";

export async function upsertBusinesses(db: D1Database, list: Business[]): Promise<void> {
  if (!list.length) return;
  const stmt = db.prepare(`INSERT INTO businesses (id, source, source_id, niche, city, name, website, phone, email, address, rating, reviews_count, links)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, website=COALESCE(excluded.website, businesses.website),
      phone=COALESCE(excluded.phone, businesses.phone), email=COALESCE(excluded.email, businesses.email),
      rating=COALESCE(excluded.rating, businesses.rating), reviews_count=COALESCE(excluded.reviews_count, businesses.reviews_count),
      links=excluded.links, updated_at=datetime('now')`);
  // D1 batch ліміт — шматками по 50
  for (let i = 0; i < list.length; i += 50) {
    await db.batch(list.slice(i, i + 50).map((b) => stmt.bind(
      b.id, b.source, b.sourceId, b.niche, b.city, b.name, b.website ?? null, b.phone ?? null, b.email ?? null,
      b.address ?? null, b.rating ?? null, b.reviewsCount ?? null, JSON.stringify(b.links ?? []),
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

export async function recordError(db: D1Database, stage: string, ref: string, attempt: number, message: string, final: boolean): Promise<void> {
  try {
    await db.prepare("INSERT INTO errors (stage, ref, attempt, message, final) VALUES (?, ?, ?, ?, ?)")
      .bind(stage, ref, attempt, message.slice(0, 2000), final ? 1 : 0).run();
  } catch {
    // журнал помилок не має права зламати обробку
  }
}

/** true = запуск уже йде або завершився сьогодні (пропускаємо). Невдалий запуск можна повторити. */
export async function claimRun(db: D1Database, id: string): Promise<boolean> {
  const r = await db.prepare("INSERT OR IGNORE INTO scan_runs (id, status) VALUES (?, 'running')").bind(id).run();
  if ((r.meta.changes ?? 0) > 0) return false;
  const retry = await db.prepare("UPDATE scan_runs SET status = 'running' WHERE id = ? AND status = 'failed'").bind(id).run();
  return (retry.meta.changes ?? 0) === 0;
}

export async function finishRun(db: D1Database, id: string, status: string, found: number): Promise<void> {
  await db.prepare("UPDATE scan_runs SET status = ?, found = ? WHERE id = ?").bind(status, found, id).run();
}
