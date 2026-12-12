/**
 * Вихідний дзвінок через SIP-провайдера.
 * Zadarma: GET /v1/request/callback/?from=<внутрішній номер АТС, переадресований на
 * sip:<OPENAI_PROJECT_ID>@sip.api.openai.com;transport=tls>&to=<клієнт>&predicted=1
 * (predicted — спершу дзвонимо клієнту, з'єднуємо після відповіді). ПЕРЕВІРИТИ тестом на свій мобільний.
 */
import { createHash, createHmac } from "node:crypto";

export interface OriginateEnv {
  SIP_PROVIDER?: string;
  OPENAI_PROJECT_ID?: string;
  ZADARMA_KEY?: string;
  ZADARMA_SECRET?: string;
  /** внутрішній номер / SIP АТС Zadarma, що переадресує на OpenAI */
  ZADARMA_FROM?: string;
  /** номер, який бачить клієнт */
  ZADARMA_CALLER_ID?: string;
  ZADARMA_SEND_SIP?: string;
  /** "asterisk": дзвонить Asterisk на нашому київському сервері (ARI через реле), а не Zadarma callback */
  CALL_VIA?: string;
  /** база API: напряму або через українське реле (Zadarma приймає дзвінки лише з UA IP) */
  ZADARMA_API_BASE?: string;
  ZADARMA_RELAY_KEY?: string;
}

/** URL і заголовки запиту до Zadarma — напряму або через реле (підпис від хоста не залежить). */
export function zadarmaReq(env: { ZADARMA_API_BASE?: string; ZADARMA_RELAY_KEY?: string }, path: string, auth: string): { url: string; headers: Record<string, string> } {
  const base = (env.ZADARMA_API_BASE || "https://api.zadarma.com").replace(/\/+$/, "");
  const headers: Record<string, string> = { authorization: auth };
  if (env.ZADARMA_RELAY_KEY) headers["x-relay-key"] = env.ZADARMA_RELAY_KEY.trim();
  return { url: base + path, headers };
}

export const providerConfigured = (env: OriginateEnv) =>
  env.SIP_PROVIDER === "zadarma" && !!env.ZADARMA_KEY && !!env.ZADARMA_SECRET && !!env.ZADARMA_FROM;

export class ProviderNotConfigured extends Error {}

/** PHP http_build_query (RFC1738): пробіл → +. */
const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, "+").replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** Підпис Zadarma: base64( hex( HMAC-SHA1(method + params + md5(params), secret) ) ), params відсортовані за ключем. */
export function zadarmaSign(method: string, params: Record<string, string>, secret: string): { query: string; signature: string } {
  params = { format: "json", ...params }; // офіційні клієнти Zadarma завжди додають format і підписують його
  const query = Object.keys(params).sort().map((k) => `${enc(k)}=${enc(params[k])}`).join("&");
  const md5 = createHash("md5").update(query).digest("hex");
  const mac = createHmac("sha1", secret).update(method + query + md5).digest("hex");
  return { query, signature: Buffer.from(mac).toString("base64") };
}

/**
 * Дзвінок з України: Asterisk (внутрішній 101, зареєстрований з Києва) набирає клієнта,
 * після відповіді з'єднує з внутрішнім 100 → OpenAI. Zadarma пропускає мобільні UA лише так.
 */
export async function originateAsterisk(env: OriginateEnv, to: string, ref: string, f: typeof fetch = fetch): Promise<void> {
  const num = to.startsWith("+") ? to : `+${to}`;
  if (!/^\+380\d{9}$/.test(num)) throw new Error(`bad number ${num}`);
  const q = new URLSearchParams({ endpoint: `PJSIP/${num}@zadarma`, context: "outbound", extension: "s", priority: "1", timeout: "30" });
  const r = zadarmaReq(env, `/ari/channels?${q}`, "");
  delete r.headers.authorization;
  const res = await f(r.url, { method: "POST", headers: { ...r.headers, "content-type": "application/json" }, body: JSON.stringify({ variables: { YK_REF: ref } }) });
  if (!res.ok) throw new Error(`asterisk ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
}

export async function originate(env: OriginateEnv, to: string, ref: string, f: typeof fetch = fetch): Promise<void> {
  if (!providerConfigured(env)) throw new ProviderNotConfigured(`SIP provider not configured (${env.SIP_PROVIDER ?? "none"}) for ${ref}`);
  if (env.CALL_VIA === "asterisk") return originateAsterisk(env, to, ref, f);
  const method = "/v1/request/callback/";
  const params: Record<string, string> = { from: env.ZADARMA_FROM!, to: to.startsWith("+") ? to : `+${to}`, predicted: "1" };
  // sip=<логін> змушує Zadarma маршрутизувати через SIP-реєстрацію (її IP); за замовчуванням не передаємо
  if (env.ZADARMA_CALLER_ID && env.ZADARMA_SEND_SIP === "1") params.sip = env.ZADARMA_CALLER_ID;
  const { query, signature } = zadarmaSign(method, params, env.ZADARMA_SECRET!.trim());
  const r = zadarmaReq(env, `${method}?${query}`, `${env.ZADARMA_KEY!.trim()}:${signature}`);
  const res = await f(r.url, { headers: r.headers });
  const text = await res.text().catch(() => "");
  if (!res.ok || !/"status"\s*:\s*"success"/.test(text)) throw new Error(`zadarma ${res.status}: ${text.slice(0, 200)}`);
}

/** Діагностика: довільний GET-метод Zadarma (лише з черги, ззовні недоступно). */
export async function zadarmaGet(env: OriginateEnv, method: string, params: Record<string, string>, f: typeof fetch = fetch): Promise<string> {
  if (!/^\/v1\/[a-z0-9_/]+\/$/.test(method)) return "bad method";
  const { query, signature } = zadarmaSign(method, params, (env.ZADARMA_SECRET ?? "").trim());
  const r = zadarmaReq(env, `${method}?${query}`, `${(env.ZADARMA_KEY ?? "").trim()}:${signature}`);
  const res = await f(r.url, { headers: r.headers });
  return `${res.status} ${(await res.text()).slice(0, 1500)}`;
}

/** Перевірка ключів: GET /v1/info/balance/ (без параметрів). */
export async function zadarmaPing(env: OriginateEnv, f: typeof fetch = fetch): Promise<string> {
  const key = (env.ZADARMA_KEY ?? "").trim(), secret = (env.ZADARMA_SECRET ?? "").trim();
  const method = "/v1/info/balance/";
  const { query, signature } = zadarmaSign(method, {}, secret);
  const r = zadarmaReq(env, `${method}?${query}`, `${key}:${signature}`);
  const res = await f(r.url, { headers: r.headers });
  return `${res.status} ${(await res.text()).slice(0, 200)} keylen=${key.length}/${(env.ZADARMA_KEY ?? "").length} seclen=${secret.length}/${(env.ZADARMA_SECRET ?? "").length}`;
}
