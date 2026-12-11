import type { Business, Diagnosis } from "../types";
import { visibleProblems } from "../report/page";

import { has, t } from "../texts";

/** Назва ніші в родовому відмінку множини («порівнюємо СТО», «… ветклінік»). */
export const nicheWord = (niche: string) => (has(`niche.${niche}`) ? t(`niche.${niche}`) : "бізнесів");

export interface Composed { text: string; findingCode: string }

/** Перше повідомлення через форму сайту. null — немає знахідки, яку можна чесно назвати. */
export function composeFormMessage(biz: Business, d: Diagnosis, reportUrl: string, optoutUrl: string, signer = "Віктор"): Composed | null {
  const finding = visibleProblems(d).find((p) => has(`finding.${p.code}`));
  if (!finding) return null;
  const text = t("form.message", {
    who: nicheWord(biz.niche), city: biz.city, finding: t(`finding.${finding.code}`), report: reportUrl, optout: optoutUrl, signer,
  });
  return { text, findingCode: finding.code };
}
