import { ensureReport, getBusiness } from "../db";
import { sendSms, type NotifyEnv } from "../notify";
import { t } from "../texts";

/**
 * Після згоди на дзвінку: надсилаємо посилання на звіт.
 * Поки що всі канали йдуть через SMS (Viber для бізнесу потребує реєстрації відправника,
 * Telegram-бот не може написати першим). Обраний канал зберігаємо — перейдемо на нього, щойно буде доступний.
 * Ідемпотентно: повтор черги не надішле вдруге.
 */
export async function runSendReport(env: NotifyEnv & { PUBLIC_BASE_URL?: string }, callRef: string, f: typeof fetch = fetch): Promise<string> {
  const c = await env.DB.prepare("SELECT business_id, phone, outcome, report_sent_at FROM calls WHERE id = ?").bind(callRef)
    .first<{ business_id: string; phone: string; outcome: string | null; report_sent_at: string | null }>();
  if (!c || c.outcome !== "consent") return "no_consent";
  if (c.report_sent_at) return "already_sent";
  const biz = await getBusiness(env.DB, c.business_id);
  if (!biz) return "no_business";
  const token = await ensureReport(env.DB, c.business_id);
  const url = `${(env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "")}/r/${token}`;
  // спершу «бронюємо» відправку, щоб паралельний повтор не надіслав двічі
  const claim = await env.DB.prepare("UPDATE calls SET report_sent_at = 'sending' WHERE id = ? AND report_sent_at IS NULL").bind(callRef).run();
  if (!claim.meta.changes) return "already_sent";
  try {
    await sendSms(env, c.phone, t("msg.after_call.sms", { name: biz.name, url }), f);
  } catch (e) {
    await env.DB.prepare("UPDATE calls SET report_sent_at = NULL WHERE id = ?").bind(callRef).run();
    throw e; // черга повторить
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE calls SET report_sent_at = datetime('now') WHERE id = ?").bind(callRef),
    env.DB.prepare("INSERT OR IGNORE INTO outreach (business_id, channel, status, message) VALUES (?, 'sms', 'sent', ?)").bind(c.business_id, url),
  ]);
  return "sent";
}
