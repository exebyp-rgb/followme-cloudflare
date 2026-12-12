import { zadarmaReq, zadarmaSign } from "./calls/originate";

export interface NotifyEnv {
  DB: D1Database;
  TG_BOT_TOKEN?: string;
  ZADARMA_KEY?: string;
  ZADARMA_SECRET?: string;
  ZADARMA_API_BASE?: string;
  ZADARMA_RELAY_KEY?: string;
  /** телефон оператора для SMS, якщо Telegram недоступний */
  OPERATOR_PHONE?: string;
}

export async function sendTelegram(env: NotifyEnv, chatId: string, text: string, f: typeof fetch = fetch): Promise<void> {
  if (!env.TG_BOT_TOKEN) throw new Error("no TG_BOT_TOKEN");
  const res = await f(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`telegram ${res.status}: ${(await res.text().catch(() => "")).slice(0, 150)}`);
}

/** SMS через Zadarma (POST /v1/sms/send/, підпис як для callback). */
export async function sendSms(env: NotifyEnv, to: string, text: string, f: typeof fetch = fetch): Promise<void> {
  if (!env.ZADARMA_KEY || !env.ZADARMA_SECRET) throw new Error("no zadarma keys");
  const method = "/v1/sms/send/";
  const { query, signature } = zadarmaSign(method, { number: to.replace(/^\+/, ""), message: text }, env.ZADARMA_SECRET.trim());
  const r = zadarmaReq(env, method, `${env.ZADARMA_KEY.trim()}:${signature}`);
  const res = await f(r.url, { method: "POST", body: query, headers: { ...r.headers, "content-type": "application/x-www-form-urlencoded" } });
  const body = await res.text().catch(() => "");
  if (!res.ok || !/"status"\s*:\s*"success"/.test(body)) throw new Error(`sms ${res.status}: ${body.slice(0, 150)}`);
}

/** Пробує канали по черзі. Повертає, через що дійшло; кидає, якщо жоден не спрацював (черга повторить). */
export async function deliver(env: NotifyEnv, to: { tg?: string | null; sms?: string | null }, text: string, smsText = text, f: typeof fetch = fetch): Promise<string> {
  const errors: string[] = [];
  if (to.tg) { try { await sendTelegram(env, to.tg, text, f); return "telegram"; } catch (e) { errors.push(String(e)); } }
  if (to.sms) { try { await sendSms(env, to.sms, smsText.slice(0, 300), f); return "sms"; } catch (e) { errors.push(String(e)); } }
  throw new Error(errors.join("; ") || "no channel");
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  return (await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>())?.value ?? null;
}
export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value).run();
}

/** Повідомлення оператору (Віктору): Telegram, інакше SMS. */
export async function notifyOperator(env: NotifyEnv, text: string, f: typeof fetch = fetch): Promise<string> {
  return deliver(env, { tg: await getSetting(env.DB, "operator_tg_chat"), sms: env.OPERATOR_PHONE ?? null }, text, text, f);
}
