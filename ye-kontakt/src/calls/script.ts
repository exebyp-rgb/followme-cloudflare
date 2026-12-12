import type { Business, Diagnosis } from "../types";
import { visibleProblems } from "../report/page";
import { nicheWord } from "../outreach/message";
import { t } from "../texts";

/** ДЕ губляться клієнти, але не ЩО (продаємо цікавість, деталі — у Viber). */
const WHERE: Record<string, string> = {
  no_booking: "evening",
  domain_dead: "maps", site_not_found: "maps", no_hours: "maps",
  ssl_invalid: "site_phone", phone_not_clickable: "site_phone", no_mobile: "site_phone",
  no_contacts_on_site: "site",
};

export function teaser(d: Diagnosis): string | null {
  const hits = visibleProblems(d).filter((p) => WHERE[p.code]);
  if (!hits.length) return null;
  return t(`call.teaser.${hits.length > 1 ? "two" : WHERE[hits[0].code]}`);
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
/** Мінімалізм: люди втомлені, війна, нема часу — жодного зайвого слова. */
const TONE = "Тон: стриманий, діловий, рівний — як зайнята людина, що поважає чужий час. Без емоцій і бадьорості. Заборонено: «чудово», «супер», «з радістю», «дякую, що відповіли», компліменти, зайві вибачення, пояснення, яких не питали, повтор уже сказаного. Кожна відповідь — до 10 слів. Говори неквапливо й чітко, не ковтай закінчень, наголос на головному слові фрази. Якщо людина заговорила — одразу замовкни і слухай.";
const ACCENT = "Вимова — як у носія української з Києва: чисте українське «г», м'яке «ч», наголоси за нормою, без англійського акценту й інтонацій. Числа й назви вимовляй українською.";

export interface CallPlan { teaser: string; instructions: string; greeting: string }

/** Інструкції для голосового ШІ. null — нема що чесно сказати, не дзвонимо. */
export function buildCallPlan(biz: Business, d: Diagnosis, humanName = "Віктор"): CallPlan | null {
  const tz = teaser(d);
  if (!tz) return null;
  const greeting = t("call.greeting", { who: nicheWord(biz.niche), city: biz.city, teaser: tz });
  const instructions = [
    "Ти — Андрій, віртуальний помічник сервісу «Одразу». Говориш лише українською.",
    TONE,
    ACCENT,
    ONCE,
    `Ти телефонуєш у «${biz.name}». Почни дослівно з цього: «${greeting}»`,
    "Мета — лише одна: отримати згоду надіслати сторінку з деталями SMS з посиланням на цей номер. Нічого не продаєш голосом, цін не називаєш.",
    `Не розкривай голосом, ЩО саме знайшли. На «що саме?» відповідай: «${t("call.what")}»`,
    `На «а що у сусідів?» — «${t("call.neighbours")}» Не називай інших бізнесів і не вигадуй цифр.`,
    `Якщо питають «ви робот?» чи «хто це?» — чесно: «${t("call.robot")}» Ніколи не кажи, що ти людина.`,
    `Згода («так», «скидайте», «давайте») → виклич record_consent з channel: sms (якщо просять Viber чи Telegram — скажи, що поки надсилаємо SMS, і передай channel, який просили), скажи «${t("call.yes")}» і виклич end_call.`,
    `Просять людину → виклич request_human, скажи «${t("call.human").replace("Віктор", humanName)}» і виклич end_call.`,
    `Відмова, «не цікаво», «не дзвоніть», роздратування, зайнято → виклич opt_out, скажи «${t("call.no")}» і виклич end_call.`,
    "Автовідповідач, IVR, тиша або це явно не той бізнес → виклич end_call з reason=no_answer, нічого не залишай.",
    "Не більше 60 секунд розмови. Не сперечайся, не вмовляй, не повторюй пропозицію більше одного разу.",
  ].join("\n");
  return { teaser: tz, instructions, greeting };
}

export const CALL_TOOLS = [
  {
    type: "function", name: "record_consent", description: "Співрозмовник погодився отримати деталі на цей номер.",
    parameters: { type: "object", properties: { channel: { type: "string", enum: ["viber", "telegram", "sms"] } }, additionalProperties: false },
  },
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
  "Ти — Андрій, віртуальний помічник сервісу «Одразу». Характер: спокійна впевненість, дружелюбність, уміння вислухати. Говориш українською, неквапливо, коротко.",
  `Привітання — одне коротке речення: «${t("inbound.greeting")}» Нічого не розповідай про себе чи сервіс, поки не спитають.`,
  "Далі головне — слухати. Дай людині договорити. Відповідай м'яко, по суті й на те, що спитали: «Що сталося? Чим можу допомогти?», «Зрозумів, зараз усе вирішимо».",
  "Одна думка за раз, одне-два речення. Доводь думку до кінця; якщо людина почала говорити — замовкни і слухай.",
  `Якщо питають, хто ви: «${t("inbound.about")}»`,
  `Якщо людина передзвонює після нашого дзвінка чи повідомлення: «${t("inbound.callback")}»`,
  `Якщо просять більше не турбувати: «${t("inbound.stop")}»`,
  "Цін не називай, нічого не вигадуй. Якщо питають, чи ти робот — так, віртуальний помічник. Попрощайся і виклич end_call. Розмова до 2 хвилин.",
].join("\n");
