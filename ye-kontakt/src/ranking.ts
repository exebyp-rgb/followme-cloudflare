import type { Diagnosis } from "./types";
import { nicheByCode } from "./niches";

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

/**
 * Рейтинг ніш: частка з проблемами × здатність платити × (1 − насиченість конкурентами) × досяжність.
 * Мінімум 20 бізнесів для довіри, інакше score штрафується.
 */
export function rankNiches(rows: Array<{ niche: string; d: Diagnosis }>): NicheStats[] {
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
