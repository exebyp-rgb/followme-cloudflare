import { ensureReport, getBusiness, getReport, recordError, suppressBusiness } from "../db";
import { isSuppressed } from "../outreach/forms";
import { normalizeUaPhone } from "../checks/contacts";
import { buildCallPlan, CALL_TOOLS, isCallWindow } from "./script";
import { callAction, sipHeader, verifyWebhook, OPENAI } from "./openai";
import { originate, ProviderNotConfigured, type OriginateEnv } from "./originate";

export interface CallEnv extends OriginateEnv {
  DB: D1Database;
  CALLS_ENABLED?: string;
  OPENAI_API_KEY?: string;
  OPENAI_WEBHOOK_SECRET?: string;
  OPENAI_REALTIME_MODEL?: string;
  OPENAI_VOICE?: string;
  CALL_SESSION?: DurableObjectNamespace;
}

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
  const phone = [...rep.d.contacts.phones, biz.phone ?? ""].map((p) => normalizeUaPhone(p)).find((p) => p && /^\+380\d{9}$/.test(p));
  if (!phone) return "no_phone";
  const plan = buildCallPlan(biz, rep.d);
  if (!plan) return "no_teaser";

  const id = newRef();
  if (dryRun) {
    await env.DB.prepare("INSERT INTO calls (id, business_id, phone, status, instructions) VALUES (?, ?, ?, 'dry_run', ?)").bind(id, businessId, phone, plan.instructions).run();
    return "dry_run";
  }
  if (env.CALLS_ENABLED !== "1") return "calls_disabled";
  if (!isCallWindow(now)) return "outside_window";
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

/** Вебхук OpenAI: приймає лише наші дзвінки (заголовок X-YK-Ref), решту відхиляє. */
export async function handleOpenAIWebhook(req: Request, env: CallEnv, ctx: { waitUntil(p: Promise<unknown>): void }, f: typeof fetch = fetch): Promise<Response> {
  const body = await req.text();
  if (!env.OPENAI_WEBHOOK_SECRET || !env.OPENAI_API_KEY) return new Response("not configured", { status: 503 });
  if (!(await verifyWebhook(env.OPENAI_WEBHOOK_SECRET, req.headers, body))) return new Response("bad signature", { status: 401 });
  let ev: { type?: string; data?: { call_id?: string; sip_headers?: Array<{ name: string; value: string }> } };
  try { ev = JSON.parse(body); } catch { return new Response("bad json", { status: 400 }); }
  if (ev.type !== "realtime.call.incoming" || !ev.data?.call_id) return new Response("ignored");
  const callId = ev.data.call_id;
  const ref = sipHeader(ev.data, "X-YK-Ref");
  const row = ref ? await env.DB.prepare("SELECT id, instructions, status FROM calls WHERE id = ?").bind(ref).first<{ id: string; instructions: string; status: string }>() : null;
  if (!row || row.status !== "dialing" || env.CALLS_ENABLED !== "1") {
    ctx.waitUntil(callAction(env.OPENAI_API_KEY, callId, "reject", { status_code: 603 }, f, 1).catch(() => {}));
    return new Response("rejected");
  }
  const res = await callAction(env.OPENAI_API_KEY, callId, "accept", {
    type: "realtime",
    model: env.OPENAI_REALTIME_MODEL || "gpt-realtime",
    instructions: row.instructions,
    audio: { output: { voice: env.OPENAI_VOICE || "marin" } },
    tools: CALL_TOOLS,
    tool_choice: "auto",
  }, f);
  if (!res.ok) {
    const reason = `accept ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
    await setCall(env.DB, row.id, { status: "failed", reason, openai_call_id: callId });
    await recordError(env.DB, "call_accept", row.id, 1, reason, true);
    return new Response("accept failed");
  }
  await setCall(env.DB, row.id, { status: "in_call", openai_call_id: callId });
  if (env.CALL_SESSION) {
    const stub = env.CALL_SESSION.get(env.CALL_SESSION.idFromName(row.id));
    ctx.waitUntil(stub.fetch("https://do/start", { method: "POST", body: JSON.stringify({ ref: row.id, callId }) }));
  }
  return new Response("accepted");
}

/** Що робить кожен інструмент ШІ. Повертає текст для моделі. */
export async function applyTool(env: CallEnv, ref: string, name: string): Promise<string> {
  const row = await env.DB.prepare("SELECT business_id FROM calls WHERE id = ?").bind(ref).first<{ business_id: string }>();
  if (!row) return "unknown call";
  if (name === "record_consent") {
    await setCall(env.DB, ref, { outcome: "consent", consent_at: new Date().toISOString() });
    return "ok, consent recorded";
  }
  if (name === "opt_out") {
    const biz = await getBusiness(env.DB, row.business_id).catch(() => null);
    const rep = await getReport(env.DB, await ensureReport(env.DB, row.business_id)).catch(() => null);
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
export class CallSession {
  private ws: WebSocket | null = null;
  private ref = "";
  private callId = "";
  constructor(private state: DurableObjectState, private env: CallEnv) {}

  async fetch(req: Request): Promise<Response> {
    const { ref, callId } = (await req.json()) as { ref: string; callId: string };
    this.ref = ref; this.callId = callId;
    await this.state.storage.put({ ref, callId });
    await this.state.storage.setAlarm(Date.now() + 150_000);
    const resp = await fetch(`${OPENAI}/realtime?call_id=${encodeURIComponent(callId)}`, {
      headers: { Upgrade: "websocket", authorization: `Bearer ${this.env.OPENAI_API_KEY}` },
    });
    const ws = resp.webSocket;
    if (!ws) {
      await recordError(this.env.DB, "call_sideband", ref, 1, `ws ${resp.status}`, true);
      return new Response("no ws", { status: 502 });
    }
    ws.accept();
    this.ws = ws;
    ws.addEventListener("message", (m) => { this.onMessage(String(m.data)).catch((e) => recordError(this.env.DB, "call_tool", ref, 1, String(e), false)); });
    ws.addEventListener("close", () => { this.finish("done").catch(() => {}); });
    // вихідний дзвінок: говоримо першими
    ws.send(JSON.stringify({ type: "response.create" }));
    return new Response("started");
  }

  private async onMessage(raw: string) {
    let ev: { type?: string; name?: string; call_id?: string; arguments?: string };
    try { ev = JSON.parse(raw); } catch { return; }
    if (ev.type !== "response.function_call_arguments.done" || !ev.name) return;
    if (ev.name === "end_call") {
      let reason = "done";
      try { reason = (JSON.parse(ev.arguments || "{}") as { reason?: string }).reason ?? "done"; } catch { /* ignore */ }
      if (reason === "no_answer") await setCall(this.env.DB, this.ref, { outcome: "no_answer" });
      await this.state.storage.setAlarm(Date.now() + 5_000); // дати договорити прощання
      return;
    }
    const output = await applyTool(this.env, this.ref, ev.name);
    this.ws?.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: ev.call_id, output } }));
    this.ws?.send(JSON.stringify({ type: "response.create" }));
  }

  async alarm() {
    const s = await this.state.storage.get<string>(["ref", "callId"]);
    this.ref ||= (s.get("ref") as string) ?? "";
    this.callId ||= (s.get("callId") as string) ?? "";
    if (this.callId && this.env.OPENAI_API_KEY) await callAction(this.env.OPENAI_API_KEY, this.callId, "hangup", {}, fetch, 1).catch(() => {});
    try { this.ws?.close(1000, "end"); } catch { /* ignore */ }
    await this.finish("done");
  }

  private async finish(status: string) {
    if (!this.ref) return;
    await this.env.DB.prepare("UPDATE calls SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = 'in_call'").bind(status, this.ref).run();
  }
}
