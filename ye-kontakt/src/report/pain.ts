import type { Business, Diagnosis } from "../types";
import { visibleProblems } from "./page";
import { has, t } from "../texts";

/** Чек одного клієнта в ніші, грн: [звичайний, великий]. Орієнтир для власника, не обіцянка. */
export const NICHE_CHECK: Record<string, [number, number]> = {
  car_repair: [2500, 20000], tyres: [800, 6000], vet: [600, 8000], dentist: [1000, 30000], repair: [500, 5000],
  solar: [50000, 300000], kids: [2000, 10000], sauna: [1500, 10000], massage: [600, 3000], beauty: [500, 5000],
};

const fmt = (n: number) => n.toLocaleString("uk-UA").replace(/\s/g, "\u00a0");

export interface Pain { scene: string; check: [number, number]; perYear: number }

/** Найболючіша знахідка у вигляді сцени + скільки коштує один такий клієнт. */
export function painOf(biz: Business, d: Diagnosis): Pain | null {
  const p = visibleProblems(d).find((x) => has(`scene.${x.code}`));
  if (!p) return null;
  const check = NICHE_CHECK[biz.niche] ?? [1000, 10000];
  return { scene: t(`scene.${p.code}`), check, perYear: check[0] * 12 };
}

export function painHtml(biz: Business, d: Diagnosis, esc: (s: string) => string): string {
  const pain = painOf(biz, d);
  if (!pain) return "";
  const amount = `<b style="white-space:nowrap">${fmt(pain.check[0])}–${fmt(pain.check[1])}&nbsp;грн</b>`;
  const year = `<b>${fmt(pain.perYear)}&nbsp;грн на рік</b>`;
  return `<section class="pain"><h2>${esc(t("report.pain.title"))}</h2>
<p class="scene">${esc(pain.scene)}</p>
<div class="loss"><div>${esc(t("report.loss.one", { amount: "\u0000A" })).replace("\u0000A", amount)}</div>
<div>${esc(t("report.loss.year", { year: "\u0000Y" })).replace("\u0000Y", year)}</div></div>
<p class="note">${esc(t("report.loss.note"))}</p></section>`;
}

export const PLAN = { month: 490, year: 3900 };

const paras = (s: string, esc: (s: string) => string) => s.split(/\n\s*\n/).map((x) => `<p>${esc(x.trim())}</p>`).join("");

export function planHtml(token: string, esc: (s: string) => string): string {
  const btn = (plan: string, key: string, cls = "") =>
    `<form method="post" action="/r/${esc(token)}/interest"><input type="hidden" name="plan" value="${plan}"><button class="btn${cls}" type="submit">${esc(t(key))}</button></form>`;
  return `<section class="offer"><h2>${esc(t("report.plan.title", { month: PLAN.month }))}</h2>
${paras(t("report.plan.what"), esc)}
<ul class="plans"><li>${esc(t("report.plan.month", { month: PLAN.month }))}</li><li>${esc(t("report.plan.year", { year: fmt(PLAN.year) }))}</li></ul>
${btn("start", "report.btn.start")}
${btn("callback", "report.btn.callback", " alt")}
<p class="note">${esc(t("report.plan.note"))}</p></section>`;
}
