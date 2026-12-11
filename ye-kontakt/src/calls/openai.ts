/**
 * OpenAI Realtime SIP. Ендпоінти взято з публічних описів (офіційна документація з цієї сесії недоступна):
 *  - вебхук realtime.call.incoming { data: { call_id, sip_headers: [{name, value}] } }
 *  - POST /v1/realtime/calls/{id}/accept | /reject | /hangup
 *  - sideband: wss://api.openai.com/v1/realtime?call_id={id}
 * ПЕРЕВІРИТИ одним тестовим дзвінком, коли з'явиться ключ.
 */
export const OPENAI = "https://api.openai.com/v1";

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Standard Webhooks: підпис HMAC-SHA256 над `${id}.${ts}.${body}`, секрет whsec_<base64>. */
export async function verifyWebhook(secret: string, headers: Headers, body: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const id = headers.get("webhook-id");
  const ts = headers.get("webhook-timestamp");
  const sigs = headers.get("webhook-signature");
  if (!id || !ts || !sigs || !/^\d+$/.test(ts)) return false;
  if (Math.abs(nowSec - Number(ts)) > 300) return false; // захист від повтору
  let keyBytes: Uint8Array;
  try { keyBytes = b64(secret.replace(/^whsec_/, "")); } catch { return false; }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  const expected = btoa(String.fromCharCode(...mac));
  for (const part of sigs.split(" ")) {
    const [ver, sig] = part.split(",");
    if (ver === "v1" && sig && sig.length === expected.length) {
      let diff = 0;
      for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
      if (diff === 0) return true;
    }
  }
  return false;
}

export function sipHeader(data: { sip_headers?: Array<{ name: string; value: string }> }, name: string): string | null {
  const h = data.sip_headers?.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h?.value ?? null;
}

/** POST до calls/{id}/{action}. Accept інколи дає 404 одразу після вебхука — повторюємо. */
export async function callAction(key: string, callId: string, action: "accept" | "reject" | "hangup", body: unknown = {}, f: typeof fetch = fetch, tries = 3): Promise<Response> {
  let last: Response | null = null;
  for (let i = 0; i < tries; i++) {
    last = await f(`${OPENAI}/realtime/calls/${encodeURIComponent(callId)}/${action}`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (last.ok || last.status !== 404) return last;
    await new Promise((r) => setTimeout(r, 400 * (i + 1)));
  }
  return last!;
}
