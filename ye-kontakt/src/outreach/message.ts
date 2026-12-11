import type { Business, Diagnosis } from "../types";
import { visibleProblems } from "../report/page";

/** Людське формулювання знахідки для першого повідомлення (див. docs/messages.md). */
export const HUMAN: Record<string, string> = {
  no_booking: "записатися можна тільки дзвінком у робочий час, а ввечері клієнт іде до сусіда",
  domain_dead: "посилання з Google-карт веде на сайт, який уже не відкривається",
  site_not_found: "посилання з карт веде на сторінку, якої вже немає",
  ssl_invalid: "браузер показує клієнтам попередження «небезпечний сайт»",
  phone_not_clickable: "номер на сайті не натискається — з телефона його треба переписувати вручну",
  no_contacts_on_site: "на сайті не видно, куди подзвонити чи написати",
  no_mobile: "з телефона сайт відкривається дрібно, як на комп'ютері",
  no_hours: "на картах не вказано, коли ви працюєте",
  no_messenger: "немає кнопки Viber чи Telegram, щоб клієнт міг просто написати",
};

export const NICHE_WORD: Record<string, string> = {
  car_repair: "СТО", tyres: "шиномонтажів", vet: "ветклінік", dentist: "стоматологій", repair: "сервісів ремонту",
  solar: "компаній із сонячних станцій", kids: "садочків і курсів", sauna: "лазень і баз відпочинку", massage: "масажних кабінетів", beauty: "салонів",
};

export interface Composed { text: string; findingCode: string }

/** Перше повідомлення через форму сайту. null — немає знахідки, яку можна чесно назвати. */
export function composeFormMessage(biz: Business, d: Diagnosis, reportUrl: string, optoutUrl: string, signer = "Віктор"): Composed | null {
  const finding = visibleProblems(d).find((p) => HUMAN[p.code]);
  if (!finding) return null;
  const who = NICHE_WORD[biz.niche] ?? "бізнесів";
  const text = [
    "Добрий день!",
    "",
    `Ми перевіряємо, як сайти ${who} у місті ${biz.city} виглядають для клієнта з телефона. У вас побачили: ${HUMAN[finding.code]}. Схоже, частина клієнтів через це йде далі по списку.`,
    "",
    `Склали коротку сторінку, що саме не так і як виправити: ${reportUrl}`,
    "Там нічого не треба вводити чи платити.",
    "",
    `${signer}, «Є контакт!»`,
    `Якщо неактуально — ${optoutUrl}, більше не напишемо.`,
  ].join("\n");
  return { text, findingCode: finding.code };
}
