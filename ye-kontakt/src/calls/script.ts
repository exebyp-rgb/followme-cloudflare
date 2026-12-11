import type { Business, Diagnosis } from "../types";
import { visibleProblems } from "../report/page";
import { NICHE_WORD } from "../outreach/message";

/** ДЕ губляться клієнти, але не ЩО (продаємо цікавість, деталі — у Viber). */
const WHERE: Record<string, string> = {
  no_booking: "одне місце ввечері",
  domain_dead: "одне місце на Google-картах",
  site_not_found: "одне місце на Google-картах",
  ssl_invalid: "одне місце на вашому сайті з телефона",
  phone_not_clickable: "одне місце на вашому сайті з телефона",
  no_mobile: "одне місце на вашому сайті з телефона",
  no_contacts_on_site: "одне місце на вашому сайті",
  no_hours: "одне місце на Google-картах",
};

export function teaser(d: Diagnosis): string | null {
  const hits = visibleProblems(d).filter((p) => WHERE[p.code]);
  if (!hits.length) return null;
  return hits.length > 1 ? "два місця" : WHERE[hits[0].code];
}

/** Будні 10:00–12:00 і 15:00–17:00 за Києвом. */
export function isCallWindow(now = new Date()): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", weekday: "short", hour: "2-digit", hour12: false }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  const h = Number(parts.hour);
  return (h >= 10 && h < 12) || (h >= 15 && h < 17);
}

/** Без англійського акценту: просимо вимову носія. */
/** Без повторних привітань: після перебивання чи шуму продовжуємо з того самого місця. */
const ONCE = "Вітайся і представляйся лише ОДИН раз на початку розмови. Якщо тебе перебили, була пауза, шум чи незрозуміла фраза — не починай спочатку і не вітайся вдруге: коротко перепитай або продовж з того місця, де зупинився. Ти — чоловік, говори про себе в чоловічому роді.";
const ACCENT = "Вимова — як у носія української з Києва: чисте українське «г», м'яке «ч», наголоси за нормою, без англійського акценту й інтонацій. Числа й назви вимовляй українською.";

export interface CallPlan { teaser: string; instructions: string; greeting: string }

/** Інструкції для голосового ШІ. null — нема що чесно сказати, не дзвонимо. */
export function buildCallPlan(biz: Business, d: Diagnosis, humanName = "Віктор"): CallPlan | null {
  const t = teaser(d);
  if (!t) return null;
  const who = NICHE_WORD[biz.niche] ?? "бізнесів";
  const greeting = `Добрий день! Ми порівнюємо ${who} у місті ${biz.city}: у кого клієнти з інтернету доходять до запису, а в кого губляться по дорозі. У вас знайшли ${t}, де губляться клієнти. Мене звати Андрій, я віртуальний помічник «Є контакт!». Можу скинути на Viber на цей номер — що саме і як у сусідів. Скинути?`;
  const instructions = [
    "Ти — Андрій, віртуальний помічник сервісу «Є контакт!». Говориш лише українською, тепло, коротко, як жива людина: одне-два речення за раз. Не тараторь.",
    ACCENT,
    ONCE,
    `Ти телефонуєш у «${biz.name}». Почни дослівно з цього: «${greeting}»`,
    "Мета — лише одна: отримати згоду надіслати сторінку з деталями у Viber на цей номер. Нічого не продаєш голосом, цін не називаєш.",
    "Не розкривай голосом, ЩО саме знайшли. На «що саме?» відповідай: «Там з картинкою, так зрозуміліше. Скинути на Viber?».",
    "На «а що у сусідів?» — «Теж у Viber, порівняння з вашим районом». Не називай інших бізнесів і не вигадуй цифр.",
    "Якщо питають «ви робот?» чи «хто це?» — чесно: «Так, я віртуальний помічник, програма. Можу передати Віктору — він людина.» Ніколи не кажи, що ти людина.",
    `Згода («так», «скидайте», «давайте») → виклич record_consent, скажи «Скидаю зараз. Гарного дня!» і виклич end_call.`,
    `Просять людину → виклич request_human, скажи «Добре, ${humanName} передзвонить сьогодні-завтра. Гарного дня!» і виклич end_call.`,
    "Відмова, «не цікаво», «не дзвоніть», роздратування, зайнято → виклич opt_out, скажи «Зрозумів, вибачте. Більше не телефонуватимемо.» і виклич end_call.",
    "Автовідповідач, IVR, тиша або це явно не той бізнес → виклич end_call з reason=no_answer, нічого не залишай.",
    "Не більше 90 секунд розмови. Не сперечайся і не тисни.",
  ].join("\n");
  return { teaser: t, instructions, greeting };
}

export const CALL_TOOLS = [
  { type: "function", name: "record_consent", description: "Співрозмовник погодився отримати деталі у Viber на цей номер.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { type: "function", name: "opt_out", description: "Відмова або прохання не телефонувати.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { type: "function", name: "request_human", description: "Просять поговорити з людиною.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  {
    type: "function", name: "end_call", description: "Завершити дзвінок після прощання.",
    parameters: { type: "object", properties: { reason: { type: "string", enum: ["done", "no_answer"] } }, additionalProperties: false },
  },
] as const;

export const INBOUND_INSTRUCTIONS = [
  ACCENT,
  ONCE,
  "Ти — Андрій, віртуальний помічник сервісу «Є контакт!». Говориш українською, коротко і тепло. Почни: «Добрий день! «Є контакт!», я Андрій, віртуальний помічник. Чим допомогти?»",
  "«Є контакт!» допомагає малому бізнесу не втрачати клієнтів: перевіряємо сайт, Google-карти й контакти та виправляємо, що заважає клієнтам записатися.",
  "Якщо людина передзвонює після нашого дзвінка чи повідомлення — подякуй, попроси назву бізнесу і скажи, що Віктор передзвонить сьогодні-завтра й надішле деталі у Viber.",
  "Якщо просять більше не турбувати — пообіцяй, попроси назву бізнесу, щоб внести у стоп-лист.",
  "Цін не називай, нічого не вигадуй. Якщо питають, чи ти робот — так, віртуальний помічник. Попрощайся і виклич end_call. Розмова до 2 хвилин.",
].join("\n");
