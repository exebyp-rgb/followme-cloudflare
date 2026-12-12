import { ensureReport, getBusiness, getReport, recordError, saveDiagnosis, suppressBusiness } from "../db";
import { isSuppressed } from "../outreach/forms";
import { normalizeUaPhone } from "../checks/contacts";
import { buildCallPlan, CALL_TOOLS, INBOUND_INSTRUCTIONS, isCallWindow } from "./script";
import { callAction, sipHeader, verifyWebhook, OPENAI } from "./openai";
import { originate, providerConfigured, ProviderNotConfigured, type OriginateEnv } from "./originate";

export interface CallEnv extends OriginateEnv {
  DB: D1Database;
  CALLS_ENABLED?: string;
  OPENAI_API_KEY?: string;
  OPENAI_WEBHOOK_SECRET?: string;
  OPENAI_REALTIME_MODEL?: string;
  OPENAI_VOICE?: string;
  /** вихідний: покласти трубку, якщо ніхто не озвався за стільки секунд */
  SILENCE_HANGUP_SEC?: string;
  CALL_SESSION?: DurableObjectNamespace;
  /** черга задач: сюди ставимо надсилання звіту після згоди */
  SCAN_QUEUE?: Queue<any>;
}

/** Телефонний звук: шумоподавлення і спокійне визначення кінця фрази (за змістом, а не за паузою). */
export const callAudio = (env: { OPENAI_VOICE?: string }) => ({
  input: { noise_reduction: { type: "near_field" }, turn_detection: { type: "semantic_vad", eagerness: "low" } },
  output: { voice: env.OPENAI_VOICE || "cedar" },
});

const newRef = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function setCall(db: D1Database, id: string, fields: Record<string, string | null>) {
  const keys = Object.keys(fields);
  await db.prepare(`UPDATE calls SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`)
    .bind(...keys.map((k) => fields[k]), id).run();
}

/**
 * Готує і (якщо дозволено) запускає дзвінок. dryRun — лише зберігає план розмови.
 * Бізнесові причини пропуску — у таблицю calls; виняток лише на збоях інфраструктури.
 */
export async function runCallJob(env: CallEnv, businessId: string, dryRun: boolean, now = new Date()): Promise<string> {
  const biz = await getBusiness(env.DB, businessId);
  if (!biz) return "no_business";
  const prev = await env.DB.prepare("SELECT status FROM calls WHERE business_id = ?").bind(businessId).all<{ status: string }>();
  if (prev.results.some((r) => r.status !== "dry_run")) return "already_called"; // один дзвінок на бізнес
  if (dryRun && prev.results.length) return "already_planned";

  const token = await ensureReport(env.DB, businessId);
  const rep = await getReport(env.DB, token);
  if (!rep) return "no_diagnosis";
  if (await isSuppressed(env.DB, biz, rep.d)) return "suppressed";
  const phone = [biz.phone ?? "", ...rep.d.contacts.phones].map((p) => normalizeUaPhone(p)).find((p) => p && /^\+380\d{9}$/.test(p));
  if (!phone) return "no_phone";
  if (await env.DB.prepare("SELECT 1 FROM suppression WHERE value IN (?, ?) LIMIT 1").bind(phone, `phone:${phone}`).first()) return "suppressed";
  const plan = buildCallPlan(biz, rep.d);
  if (!plan) return "no_teaser";

  const id = newRef();
  if (dryRun) {
    await env.DB.prepare("INSERT INTO calls (id, business_id, phone, status, instructions) VALUES (?, ?, ?, 'dry_run', ?)").bind(id, businessId, phone, plan.instructions).run();
    return "dry_run";
  }
  if (env.CALLS_ENABLED !== "1") return "calls_disabled";
  if (!isCallWindow(now)) return "outside_window";
  if (!providerConfigured(env)) return "no_provider"; // нічого не записуємо — бізнес не «згорає»
  // по одному дзвінку за раз: так вебхук однозначно знаходить, чий це дзвінок
  if (await env.DB.prepare("SELECT 1 FROM calls WHERE status IN ('dialing', 'accepting', 'in_call') AND updated_at > datetime('now', '-5 minutes') LIMIT 1").first()) return "busy";
  // унікальний індекс гарантує один реальний дзвінок навіть при гонці
  const ins = await env.DB.prepare("INSERT OR IGNORE INTO calls (id, business_id, phone, status, instructions) VALUES (?, ?, ?, 'dialing', ?)")
    .bind(id, businessId, phone, plan.instructions).run();
  if (!ins.meta.changes) return "already_called";
  try {
    await originate(env, phone, id);
  } catch (e) {
    const reason = e instanceof ProviderNotConfigured ? "no_provider" : String((e as Error).message ?? e).slice(0, 300);
    await setCall(env.DB, id, { status: "failed", reason });
    if (!(e instanceof ProviderNotConfigured)) await recordError(env.DB, "call", businessId, 1, reason, true);
    return "failed";
  }
  return "dialing";
}

export const TEST_BIZ = "manual:owner-test";

/** Тестовий дзвінок на номер власника: та сама розмова, без вікна, вимикача і «один раз». */
export async function runTestCall(env: CallEnv, phone: string): Promise<string> {
  if (!/^\+380\d{9}$/.test(phone)) return "bad_phone";
  if (!providerConfigured(env)) return "no_provider";
  await env.DB.prepare("INSERT OR IGNORE INTO businesses (id, source, source_id, niche, city, name) VALUES (?, 'manual', 'owner-test', 'car_repair', 'Київ', 'СТО Тест')").bind(TEST_BIZ).run();
  await env.DB.prepare("DELETE FROM calls WHERE business_id = ? OR (phone = ? AND status != 'dry_run')").bind(TEST_BIZ, phone).run();
  const biz = { id: TEST_BIZ, source: "manual" as const, sourceId: "owner-test", niche: "car_repair", city: "Київ", name: "СТО Тест" };
  const diag = {
    businessId: TEST_BIZ, outdatedScore: 0, competitorPresent: false, reachable: true, offer: "quick_fix" as const, siteRead: true,
    contacts: { emails: [], phones: [phone], socials: {}, booking: [], telephony: [], hasForm: false },
    problems: [{ code: "no_booking", severity: 3 as const, text: "", fixableByUs: true }],
  };
  await saveDiagnosis(env.DB, diag, null); // щоб посилання зі звітом у тестовому SMS відкривалося
  const plan = buildCallPlan(biz, diag)!;
  const id = newRef();
  await env.DB.prepare("INSERT INTO calls (id, business_id, phone, status, instructions) VALUES (?, ?, ?, 'dialing', ?)").bind(id, TEST_BIZ, phone, plan.instructions).run();
  try { await originate(env, phone, id); } catch (e) {
    const reason = String((e as Error).message ?? e).slice(0, 300);
    await setCall(env.DB, id, { status: "failed", reason });
    return "failed: " + reason;
  }
  return "dialing";
}

/** Вебхук OpenAI: приймає лише наші дзвінки (заголовок X-YK-Ref), решту відхиляє. */
export async function handleOpenAIWebhook(req: Request, env: CallEnv, ctx: { waitUntil(p: Promise<unknown>): void }, f: typeof fetch = fetch): Promise<Response> {
  const body = await req.text();
  if (!env.OPENAI_WEBHOOK_SECRET || !env.OPENAI_API_KEY) {
    await recordError(env.DB, "voice_webhook", "config", 1, "OPENAI_WEBHOOK_SECRET or OPENAI_API_KEY missing", true).catch(() => false);
    return new Response("not configured", { status: 503 });
  }
  if (!(await verifyWebhook(env.OPENAI_WEBHOOK_SECRET, req.headers, body))) {
    await recordError(env.DB, "voice_webhook", "signature", 1, `bad signature; id=${req.headers.get("webhook-id")} ts=${req.headers.get("webhook-timestamp")} body=${body.slice(0, 120)}`, true).catch(() => false);
    return new Response("bad signature", { status: 401 });
  }
  let ev: { type?: string; data?: { call_id?: string; sip_headers?: Array<{ name: string; value: string }> } };
  try { ev = JSON.parse(body); } catch { return new Response("bad json", { status: 400 }); }
  await recordError(env.DB, "voice_webhook", String(ev.type), 1, `call ${ev.data?.call_id ?? "-"}`, false).catch(() => false);
  if (ev.type !== "realtime.call.incoming" || !ev.data?.call_id) return new Response("ignored");
  const callId = ev.data.call_id;
  type Row = { id: string; instructions: string; status: string; openai_call_id: string | null; phone: string; business_id: string };
  const cols = "SELECT id, instructions, status, openai_call_id, phone, business_id FROM calls";
  const ref = sipHeader(ev.data, "X-YK-Ref");
  let row = ref ? await env.DB.prepare(`${cols} WHERE id = ?`).bind(ref).first<Row>() : null;
  if (!row) row = await env.DB.prepare(`${cols} WHERE openai_call_id = ?`).bind(callId).first<Row>();
  if (!row) {
    // провайдер не передає наш заголовок: беремо свіжий дзвінок за номером з SIP-заголовків, інакше єдиний свіжий
    const fresh = (await env.DB.prepare(`${cols} WHERE status = 'dialing' AND created_at > datetime('now', '-3 minutes')`).all<Row>()).results;
    const hdrs = (ev.data.sip_headers ?? []).map((h) => h.value.replace(/\D/g, "")).join(" ");
    row = fresh.find((r) => hdrs.includes(r.phone.slice(-9))) ?? (fresh.length === 1 ? fresh[0] : null);
  }
  if (row && row.openai_call_id === callId) return new Response("duplicate"); // повтор вебхука — нічого не чіпаємо
  if (!row) return acceptInbound(env, ctx, callId, ev.data.sip_headers ?? [], f);
  // атомарно забираємо дзвінок: лише свіжий (≤3 хв) і лише один раз
  const claimed = env.CALLS_ENABLED === "1" || row.business_id === TEST_BIZ
    ? (await env.DB.prepare("UPDATE calls SET status = 'accepting', openai_call_id = ?, updated_at = datetime('now') WHERE id = ? AND status = 'dialing' AND created_at > datetime('now', '-3 minutes')").bind(callId, row.id).run()).meta.changes
    : 0;
  if (!claimed) {
    ctx.waitUntil(callAction(env.OPENAI_API_KEY, callId, "reject", { status_code: 603 }, f, 1).catch(() => {}));
    return new Response("rejected");
  }
  const res = await callAction(env.OPENAI_API_KEY, callId, "accept", {
    type: "realtime",
    model: env.OPENAI_REALTIME_MODEL || "gpt-realtime",
    instructions: row.instructions,
    audio: callAudio(env),
    tools: CALL_TOOLS,
    tool_choice: "auto",
  }, f);
  if (!res.ok) {
    const reason = `accept ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
    await setCall(env.DB, row.id, { status: "failed", reason });
    await recordError(env.DB, "call_accept", row.id, 1, reason, true);
    return new Response("accept failed");
  }
  await setCall(env.DB, row.id, { status: "in_call" });
  const key = env.OPENAI_API_KEY;
  const abort = async (why: string) => {
    await callAction(key, callId, "hangup", {}, f, 1).catch(() => {});
    await setCall(env.DB, row.id, { status: "failed", reason: why });
  };
  // без sideband ШІ не може записати відмову — тоді краще одразу покласти трубку
  if (!env.CALL_SESSION) ctx.waitUntil(abort("no_session_binding"));
  else {
    const stub = env.CALL_SESSION.get(env.CALL_SESSION.idFromName(row.id));
    ctx.waitUntil(stub.fetch("https://do/start", { method: "POST", body: JSON.stringify({ ref: row.id, callId }) })
      .then((r) => (r.ok ? undefined : abort(`sideband ${r.status}`)))
      .catch((e) => abort(`sideband ${String(e).slice(0, 100)}`)));
  }
  return new Response("accepted");
}

/** Хтось сам дзвонить на наш номер (часто — бізнес передзвонює). Відповідаємо, номер — у журнал. */
async function acceptInbound(env: CallEnv, ctx: { waitUntil(p: Promise<unknown>): void }, callId: string, headers: Array<{ name: string; value: string }>, f: typeof fetch): Promise<Response> {
  const from = headers.find((h) => h.name.toLowerCase() === "from")?.value ?? "?";
  await recordError(env.DB, "inbound_call", from.slice(0, 200), 1, `callId ${callId}`, false).catch(() => false);
  const res = await callAction(env.OPENAI_API_KEY!, callId, "accept", {
    type: "realtime",
    model: env.OPENAI_REALTIME_MODEL || "gpt-realtime",
    instructions: INBOUND_INSTRUCTIONS,
    audio: callAudio(env),
    tools: CALL_TOOLS.filter((t) => t.name === "end_call"),
    tool_choice: "auto",
  }, f);
  if (!res.ok) return new Response("inbound accept failed");
  if (env.CALL_SESSION) {
    const ref = `in:${callId}`;
    const stub = env.CALL_SESSION.get(env.CALL_SESSION.idFromName(ref));
    ctx.waitUntil(stub.fetch("https://do/start", { method: "POST", body: JSON.stringify({ ref, callId }) }).catch(() => {}));
  }
  return new Response("inbound");
}

/** Що робить кожен інструмент ШІ. Повертає текст для моделі. */
export async function applyTool(env: CallEnv, ref: string, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const row = await env.DB.prepare("SELECT business_id, phone FROM calls WHERE id = ?").bind(ref).first<{ business_id: string; phone: string }>();
  if (!row) return "unknown call";
  if (name === "record_consent") {
    const ch = ["viber", "telegram", "sms"].includes(String(args.channel)) ? String(args.channel) : "viber";
    await setCall(env.DB, ref, { outcome: "consent", consent_at: new Date().toISOString(), consent_channel: ch });
    // звіт надсилаємо через чергу (з повторами), щоб збій SMS не зачепив розмову
    await Promise.resolve().then(() => env.SCAN_QUEUE?.send({ type: "send_report", callRef: ref }, { delaySeconds: 5 }))
      .catch((e) => recordError(env.DB, "send_report_enqueue", ref, 1, String(e), true));
    return "ok, consent recorded";
  }
  if (name === "opt_out") {
    const biz = await getBusiness(env.DB, row.business_id).catch(() => null);
    const rep = await getReport(env.DB, await ensureReport(env.DB, row.business_id)).catch(() => null);
    await env.DB.prepare("INSERT OR IGNORE INTO suppression (value, reason) VALUES (?, 'optout_call')").bind(`phone:${row.phone}`).run();
    await suppressBusiness(env.DB, biz, row.business_id, rep?.d ?? null);
    await setCall(env.DB, ref, { outcome: "refused" });
    return "ok, will not call again";
  }
  if (name === "request_human") {
    await setCall(env.DB, ref, { outcome: "human" });
    return "ok, human will call back";
  }
  return "ok";
}

/**
 * Sideband-сесія одного дзвінка: слухає виклики інструментів, починає розмову першою,
 * кладе трубку після end_call або через 150 с.
 */
const MAX_CALL_MS = 150_000;

export class CallSession {
  private ws: WebSocket | null = null;
  private ref = "";
  private callId = "";
  constructor(private state: DurableObjectState, private env: CallEnv) {}

  async fetch(req: Request): Promise<Response> {
    const { ref, callId } = (await req.json()) as { ref: string; callId: string };
    this.ref = ref; this.callId = callId;
    this.outbound = !ref.startsWith("in:");
    this.startedAt = Date.now();
    await this.state.storage.put({ ref, callId, startedAt: this.startedAt });
    // вихідний: якщо ніхто не озвався за SILENCE_HANGUP_SEC — кладемо трубку, не говоримо в порожнечу
    // 0 = клієнт уже взяв трубку (дзвонить Asterisk): Андрій говорить першим, без правила тиші
    const silence = Number(this.env.SILENCE_HANGUP_SEC ?? "2") * 1000;
    this.waitForHello = this.outbound && silence > 0;
    await this.state.storage.setAlarm(Date.now() + (this.waitForHello ? silence : MAX_CALL_MS));
    const resp = await fetch(`${OPENAI}/realtime?call_id=${encodeURIComponent(callId)}`, {
      headers: { Upgrade: "websocket", authorization: `Bearer ${this.env.OPENAI_API_KEY}` },
    });
    const ws = resp.webSocket;
    if (!ws) {
      await recordError(this.env.DB, "call_sideband", ref, 1, `ws ${resp.status}`, true);
      await this.state.storage.deleteAlarm();
      return new Response("no ws", { status: 502 }); // викликач покладе трубку
    }
    ws.accept();
    this.ws = ws;
    ws.addEventListener("message", (m) => { this.onMessage(String(m.data)).catch((e) => recordError(this.env.DB, "call_tool", ref, 1, String(e), false)); });
    ws.addEventListener("close", () => { this.finish("done").catch(() => {}); });
    // вхідний: вітаємось першими; вихідний: чекаємо «Алло» (відповідь створить VAD)
    if (!this.waitForHello) ws.send(JSON.stringify({ type: "response.create" }));
    return new Response("started");
  }

  private pendingReply = false;
  private seen = new Set<string>();
  private outbound = false;
  private waitForHello = false;
  private responding = false;
  private heard = false;
  private startedAt = 0;

  private async onMessage(raw: string) {
    let ev: { type?: string; name?: string; call_id?: string; arguments?: string; item?: { type?: string; name?: string; call_id?: string; arguments?: string } };
    try { ev = JSON.parse(raw); } catch { return; }
    if (ev.type === "input_audio_buffer.speech_started" && !this.heard) {
      this.heard = true;
      await this.state.storage.put("heard", true);
      await recordError(this.env.DB, "call_heard", this.ref, 1, `speech after ${Date.now() - this.startedAt} ms`, false).catch(() => false);
      await this.state.storage.setAlarm((this.startedAt || Date.now()) + MAX_CALL_MS);
      return;
    }
    if (ev.type === "response.created") { this.responding = true; return; }
    if (ev.type === "response.done") {
      this.responding = false;
      if (this.pendingReply) {
        this.pendingReply = false;
        this.ws?.send(JSON.stringify({ type: "response.create" }));
      }
      return;
    }
    // виклик інструмента: беремо з будь-якої з двох подій, без повторів
    const fc = ev.type === "response.function_call_arguments.done" ? ev
      : ev.type === "response.output_item.done" && ev.item?.type === "function_call" ? ev.item : null;
    if (!fc?.name || !fc.call_id || this.seen.has(fc.call_id)) return;
    this.seen.add(fc.call_id);
    if (fc.name === "end_call") {
      let reason = "done";
      try { reason = (JSON.parse(fc.arguments || "{}") as { reason?: string }).reason ?? "done"; } catch { /* ignore */ }
      if (reason === "no_answer") await setCall(this.env.DB, this.ref, { outcome: "no_answer" });
      await this.state.storage.setAlarm(Date.now() + 5_000); // дати договорити прощання
      return;
    }
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(fc.arguments || "{}"); } catch { /* ignore */ }
    const output = await applyTool(this.env, this.ref, fc.name, args);
    this.ws?.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: fc.call_id, output } }));
    // нова відповідь — після завершення поточної; якщо вона вже завершилась (інструмент виконувався довго) — одразу
    if (this.responding) this.pendingReply = true;
    else this.ws?.send(JSON.stringify({ type: "response.create" }));
  }

  async alarm() {
    const s = await this.state.storage.get<string>(["ref", "callId"]);
    this.ref ||= (s.get("ref") as string) ?? "";
    this.callId ||= (s.get("callId") as string) ?? "";
    const heard = this.heard || (await this.state.storage.get<boolean>("heard")) === true;
    if (!this.ref.startsWith("in:") && !heard && Number(this.env.SILENCE_HANGUP_SEC ?? "2") > 0) await setCall(this.env.DB, this.ref, { outcome: "no_answer" }).catch(() => {});
    await recordError(this.env.DB, "call_end", this.ref, 1, heard ? "alarm" : "silence hangup", false).catch(() => false);
    if (this.callId && this.env.OPENAI_API_KEY) await callAction(this.env.OPENAI_API_KEY, this.callId, "hangup", {}, fetch, 1).catch(() => {});
    try { this.ws?.close(1000, "end"); } catch { /* ignore */ }
    await this.finish("done");
    await this.state.storage.deleteAll();
  }

  private async finish(status: string) {
    if (!this.ref) return;
    await this.env.DB.prepare("UPDATE calls SET status = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('in_call', 'accepting')").bind(status, this.ref).run();
  }
}

/** Нічне прибирання: завислі дзвінки не лишаються «живими». */
export async function sweepCalls(db: D1Database): Promise<void> {
  await db.prepare("UPDATE calls SET status = 'failed', reason = COALESCE(reason, 'stale'), updated_at = datetime('now') WHERE status IN ('dialing', 'accepting', 'in_call') AND updated_at < datetime('now', '-15 minutes')").run();
}
