import { describe, expect, it, vi } from "vitest";
import { handleBatch, type Env, type Job } from "../src/pipeline/jobs";
import { rankNiches } from "../src/ranking";
import { parseOverpass } from "../src/sources/osm";
import type { Diagnosis } from "../src/types";

function msg(body: Job, attempts: number) {
  return { body, attempts, id: "m", timestamp: new Date(), ack: vi.fn(), retry: vi.fn() };
}

/** D1, що падає на читанні бізнесу, але дозволяє писати помилки. */
function flakyEnv(errors: unknown[][]): Env {
  return {
    DB: {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          first: async () => { throw new Error("D1 unavailable"); },
          run: async () => { if (sql.startsWith("INSERT INTO errors")) errors.push(args); return { meta: { changes: 1 } }; },
        }),
      }),
    } as unknown as D1Database,
    SCAN_QUEUE: { sendBatch: vi.fn() } as unknown as Queue<Job>,
    DISCOVER_QUEUE: { sendBatch: vi.fn() } as unknown as Queue<Job>,
  };
}

describe("handleBatch resilience", () => {
  it("one failing message does not stop others; backoff then final ack", async () => {
    const errors: unknown[][] = [];
    const env = flakyEnv(errors);
    const m1 = msg({ type: "diagnose", businessId: "a" }, 1);
    const m2 = msg({ type: "diagnose", businessId: "b" }, 3);
    const m3 = msg({ type: "discover", source: "osm", niche: "unknown_niche", city: "Київ", day: "2026-12-10" }, 1);
    await handleBatch({ messages: [m1, m2, m3], queue: "q", ackAll() {}, retryAll() {} } as unknown as MessageBatch<Job>, env);
    expect(m1.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(m1.ack).not.toHaveBeenCalled();
    expect(m2.ack).toHaveBeenCalled(); // спроби вичерпано — не блокуємо чергу
    expect(m3.ack).toHaveBeenCalled(); // невідома ніша — тихо пропускаємо
    expect(errors.map((e) => e[4])).toEqual([0, 1]); // final прапорці
  });
});

describe("parseOverpass", () => {
  it("maps tags and skips unnamed", () => {
    const list = parseOverpass({ elements: [
      { type: "node", id: 1, tags: { name: "СТО Мотор", website: "sto.example", "contact:instagram": "https://instagram.com/sto" } },
      { type: "way", id: 2, tags: {} },
    ] }, "car_repair", "Київ");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "osm:node/1", website: "sto.example", links: ["https://instagram.com/sto"] });
  });
});

describe("rankNiches", () => {
  const d = (p: Partial<Diagnosis>): Diagnosis => ({ businessId: "x", problems: [], contacts: { emails: [], phones: [], socials: {}, booking: [], telephony: [], hasForm: false }, outdatedScore: 0, competitorPresent: false, reachable: true, offer: "none", ...p });
  it("problem-rich, uncontested niche ranks above saturated one", () => {
    const sev2 = [{ code: "no_booking", severity: 2 as const, text: "", fixableByUs: true }];
    const rows = [
      ...Array.from({ length: 20 }, () => ({ niche: "car_repair", d: d({ problems: sev2 }) })),
      ...Array.from({ length: 20 }, () => ({ niche: "beauty", d: d({ problems: sev2, competitorPresent: true }) })),
    ];
    const r = rankNiches(rows);
    expect(r[0].niche).toBe("car_repair");
    expect(r[1].score).toBe(0);
  });
});
