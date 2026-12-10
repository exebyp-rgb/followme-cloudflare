import type { Diagnosis } from "./types";
import { nicheByCode } from "./niches";
import { splitPhones } from "./checks/contacts";

export interface NicheStats {
  niche: string;
  total: number;
  withProblems: number;
  serious: number; // є проблема severity 3
  reachable: number;
  competitor: number;
  modernize: number;
  score: number; // 0..100
}

export interface Row { niche: string; key?: string; d: Diagnosis }

/** Один і той самий бізнес з OSM і Google → один ключ (домен сайту, інакше телефон, інакше назва+місто). */
export function dedupeKey(r: { website?: string | null; phone?: string | null; name?: string; city?: string }): string {
  if (r.website) {
    try {
      const u = new URL(/^https?:/i.test(r.website) ? r.website : `http://${r.website.split(/[;\s]/)[0]}`);
      const host = u.host.replace(/^www\./, "").toLowerCase();
      // загальні хостинги профілів не унікальні — додаємо шлях
      return /instagram\.com|facebook\.com|t\.me|business\.site|google\.com/.test(host) ? `w:${host}${u.pathname.toLowerCase()}` : `w:${host}`;
    } catch { /* далі */ }
  }
  const p = splitPhones(r.phone ?? undefined)[0];
  if (p) return `p:${p}`;
  return `n:${(r.name ?? "").toLowerCase().replace(/\s+/g, " ").trim()}|${r.city ?? ""}`;
}

/** Дублікати прибираємо; лишаємо запис із більшою кількістю знайдених контактів. */
export function dedupe(rows: Row[]): Row[] {
  const best = new Map<string, Row>();
  const weight = (r: Row) => r.d.contacts.emails.length + r.d.contacts.phones.length + Object.keys(r.d.contacts.socials).length;
  const rest: Row[] = [];
  for (const r of rows) {
    if (!r.key) { rest.push(r); continue; }
    const k = `${r.niche}|${r.key}`;
    const cur = best.get(k);
    if (!cur || weight(r) > weight(cur)) best.set(k, r);
  }
  return [...best.values(), ...rest];
}

/**
 * Рейтинг ніш: частка з проблемами × здатність платити × (1 − насиченість конкурентами) × досяжність.
 * Досяжність не обнуляє нішу (0.3 + 0.7·reach): без email лишаються форма, дзвінок після згоди, соцмережі.
 * Менше 20 бізнесів → score штрафується (мало даних).
 */
export function rankNiches(input: Row[]): NicheStats[] {
  const rows = dedupe(input);
  const by = new Map<string, NicheStats>();
  for (const { niche, d } of rows) {
    const s = by.get(niche) ?? { niche, total: 0, withProblems: 0, serious: 0, reachable: 0, competitor: 0, modernize: 0, score: 0 };
    s.total++;
    if (d.problems.some((p) => p.severity >= 2)) s.withProblems++;
    if (d.problems.some((p) => p.severity === 3)) s.serious++;
    if (d.reachable) s.reachable++;
    if (d.competitorPresent) s.competitor++;
    if (d.offer === "modernize") s.modernize++;
    by.set(niche, s);
  }
  for (const s of by.values()) {
    const pay = (nicheByCode(s.niche)?.payWeight ?? 3) / 5;
    const problemShare = s.withProblems / s.total;
    const free = 1 - s.competitor / s.total;
    const reach = s.reachable / s.total;
    const confidence = Math.min(1, s.total / 20);
    s.score = Math.round(100 * problemShare * pay * free * (0.3 + 0.7 * reach) * confidence);
  }
  return [...by.values()].sort((a, b) => b.score - a.score);
}

/** Звіт + критерій зупинки з PLAN.md: < 30% бізнесів мають серйозні проблеми → ідею переглядаємо. */
export function nicheReport(rows: Row[]) {
  const niches = rankNiches(rows);
  const total = niches.reduce((a, n) => a + n.total, 0);
  const withProblems = niches.reduce((a, n) => a + n.withProblems, 0);
  const share = total ? withProblems / total : 0;
  return {
    total,
    problemShare: Math.round(share * 100) / 100,
    stopCriterion: total >= 200 ? (share < 0.3 ? "STOP: менше 30% з проблемами — змінюємо пропозицію" : "OK") : "мало даних (< 200)",
    niches,
  };
}
