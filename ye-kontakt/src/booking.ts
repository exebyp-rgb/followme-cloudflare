import { normalizeUaPhone } from "./checks/contacts";
import { getBusiness } from "./db";
import { deliver, getSetting, notifyOperator, setSetting, type NotifyEnv } from "./notify";
import { has, t } from "./texts";

export interface Client { business_id: string; status: string; notify_tg_chat: string | null; notify_sms: string | null; link_code: string | null }

export async function getClient(db: D1Database, businessId: string): Promise<Client | null> {
  return db.prepare("SELECT * FROM clients WHERE business_id = ? AND status IN ('trial', 'active')").bind(businessId).first<Client>();
}

export const TIMES = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"];
export const servicesOf = (niche: string) =>
  (has(`services.${niche}`) ? t(`services.${niche}`) : "Консультація\nІнше").split("\n").map((s) => s.trim()).filter(Boolean);

export interface Booking { service: string; day: string; time: string; name: string; phone: string }

/** Перевірка форми: лише значення з наших списків, телефон — український. */
export function parseBooking(form: FormData, niche: string, now = new Date()): Booking | null {
  if (String(form.get("website") ?? "")) return null; // пастка для ботів
  const service = String(form.get("service") ?? "");
  const day = String(form.get("day") ?? "");
  const time = String(form.get("time") ?? "");
  const name = String(form.get("name") ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const phone = normalizeUaPhone(String(form.get("phone") ?? ""));
  if (!servicesOf(niche).includes(service) || !TIMES.includes(time) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const dt = Date.parse(day + "T12:00:00Z");
  if (Number.isNaN(dt) || dt < now.getTime() - 2 * 86400000 || dt > now.getTime() + 9 * 86400000) return null;
  if (name.length < 2 || !phone || !/^\+380\d{9}$/.test(phone)) return null;
  return { service, day, time, name, phone };
}

export const dayLabel = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

/** Зберігає запис. null — перевищено денний ліміт (захист від спаму). */
export async function saveBooking(db: D1Database, businessId: string, b: Booking): Promise<number | null> {
  const n = await db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE business_id = ? AND created_at > datetime('now', '-1 day')").bind(businessId).first<{ n: number }>();
  if ((n?.n ?? 0) >= 30) return null;
  const r = await db.prepare("INSERT INTO bookings (business_id, service, day, time, name, phone) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(businessId, b.service, b.day, b.time, b.name, b.phone).run();
  return Number(r.meta.last_row_id);
}

/** Задача черги: доставити запис власнику. Кидає — черга повторить; після останньої спроби — тривога оператору. */
export async function runNotifyBooking(env: NotifyEnv, bookingId: number, lastAttempt: boolean, f: typeof fetch = fetch): Promise<void> {
  const b = await env.DB.prepare("SELECT * FROM bookings WHERE id = ?").bind(bookingId).first<Record<string, string>>();
  if (!b || b.notified_at) return;
  const c = await env.DB.prepare("SELECT * FROM clients WHERE business_id = ?").bind(b.business_id).first<Client>();
  const vars = { service: b.service, day: dayLabel(b.day), time: b.time, name: b.name, phone: b.phone };
  try {
    const via = await deliver(env, { tg: c?.notify_tg_chat, sms: c?.notify_sms }, t("notify.booking", vars), t("notify.booking.sms", vars), f);
    await env.DB.prepare("UPDATE bookings SET notified_at = datetime('now'), notify_via = ?, notify_error = NULL WHERE id = ?").bind(via, bookingId).run();
  } catch (e) {
    await env.DB.prepare("UPDATE bookings SET notify_error = ? WHERE id = ?").bind(String(e).slice(0, 300), bookingId).run();
    if (lastAttempt) {
      const biz = await getBusiness(env.DB, b.business_id);
      await notifyOperator(env, `⚠️ Запис не доставлено власнику «${biz?.name ?? b.business_id}»: ${vars.service}, ${vars.day} ${vars.time}, ${vars.name} ${vars.phone}`, f).catch(() => {});
    }
    throw e;
  }
}

/** Вебхук Telegram-бота: прив'язка власника (/start код) або оператора (/start OPERATOR_LINK_CODE). */
export async function handleTelegram(req: Request, env: NotifyEnv & { TG_WEBHOOK_SECRET?: string; OPERATOR_LINK_CODE?: string }, f: typeof fetch = fetch): Promise<Response> {
  if (!env.TG_WEBHOOK_SECRET || req.headers.get("x-telegram-bot-api-secret-token") !== env.TG_WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
  const u = (await req.json().catch(() => null)) as { message?: { chat?: { id?: number }; text?: string; from?: { first_name?: string; username?: string } } } | null;
  const chat = u?.message?.chat?.id;
  const text = u?.message?.text ?? "";
  if (!chat) return new Response("ok");
  const code = text.match(/^\/start\s+([A-Za-z0-9_-]{6,64})/)?.[1];
  let reply = t("tg.unknown");
  // звичайне повідомлення (не /start з кодом): пересилаємо оператору — так з бота можна просто написати нам
  if (!code && text && !text.startsWith("/")) {
    const who = [u?.message?.from?.first_name, u?.message?.from?.username ? `@${u.message.from.username}` : ""].filter(Boolean).join(" ");
    const op = await getSetting(env.DB, "operator_tg_chat");
    if (op && op !== String(chat)) {
      await notifyOperator(env, `💬 ${who || "Клієнт"} (chat ${chat}):\n${text.slice(0, 1500)}`, f).catch(() => {});
      reply = t("tg.received");
    }
  }
  if (code && env.OPERATOR_LINK_CODE && code === env.OPERATOR_LINK_CODE) {
    await setSetting(env.DB, "operator_tg_chat", String(chat));
    reply = t("tg.operator");
  } else if (code) {
    const r = await env.DB.prepare("UPDATE clients SET notify_tg_chat = ? WHERE link_code = ?").bind(String(chat), code).run();
    if (r.meta.changes) reply = t("tg.linked");
  }
  await f(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: reply }),
  }).catch(() => {});
  return new Response("ok");
}
