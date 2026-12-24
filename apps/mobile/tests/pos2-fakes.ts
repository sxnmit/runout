// POS2 test-first fixtures (tests/pos2-contract.md): a floor reply built with the real
// domain rules, a fake server behind lib/api.ts, a fake AppState and fake timers.

import type { MyVenuesReply } from "@runout/api/contract";
import type { FloorRate, FloorReply, FloorTab, FloorTable, FloorTableTime } from "@runout/api/venue-floor-contract";
import { tableTimeSoFarCents } from "@runout/domain/venue-floor";
import { createApi, type Api } from "../lib/api.ts";
import type { AppStateLike } from "../lib/venue/poller.ts";

export const VENUE = "6f1c1d0e-4b7a-4c9e-9d2a-0a1b2c3d4e01";
export const OTHER_VENUE = "6f1c1d0e-4b7a-4c9e-9d2a-0a1b2c3d4e02";
export const T1 = "11111111-1111-4111-8111-111111111111";
export const T2 = "22222222-2222-4222-8222-222222222222";
export const T3 = "33333333-3333-4333-8333-333333333333";
export const T4 = "44444444-4444-4444-8444-444444444444";
export const RATE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OLD_RATE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const TAB_ANN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const TAB_BO = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const TT_ANN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
export const TT_ANN_OLD = "ffffffff-ffff-4fff-8fff-ffffffffffff";

/** Friday Dec 11 2026, 18:00 in Toronto (23:00 UTC): the start of the venue's Friday peak. */
export const AS_OF = "2026-12-11T23:00:00.000Z";
export const AS_OF_MS = Date.parse(AS_OF);
/** 16:30 Toronto, 90 minutes before AS_OF. */
export const ANN_STARTED = "2026-12-11T21:30:00.000Z";
export const TZ = "America/Toronto";
export const MIN = 60_000;

/** The money of a table time snapshot at `atMs`, by the domain's own rule. */
export const centsAt = (tt: Omit<FloorTableTime, "soFarCents">, atMs: number) =>
  tableTimeSoFarCents(
    {
      startedAtMs: Date.parse(tt.startedAt),
      endedAtMs: tt.endedAt === null ? null : Date.parse(tt.endedAt),
      hourlyCents: tt.hourlyCents,
      peakHourlyCents: tt.peakHourlyCents,
      timezone: tt.timezone,
      peakDays: tt.peakDays,
      peakStartHour: tt.peakStartHour,
      peakEndHour: tt.peakEndHour,
    },
    atMs,
  );

export function tableTime(over: Partial<FloorTableTime> & { tableTimeId: string; tableId: string; tabId: string; startedAt: string }, asOfMs = AS_OF_MS): FloorTableTime {
  const base: Omit<FloorTableTime, "soFarCents"> = {
    rateId: RATE,
    label: null,
    hourlyCents: 1200,
    peakHourlyCents: 1600,
    currency: "CAD",
    timezone: TZ,
    peakDays: [5],
    peakStartHour: 18,
    peakEndHour: 0,
    endedAt: null,
    source: "walk_in",
    ...over,
  };
  return { ...base, soFarCents: over.soFarCents ?? centsAt(base, asOfMs) };
}

export function tab(over: Partial<FloorTab> & { tabId: string; label: string; tableTimes: FloorTableTime[] }): FloorTab {
  return {
    currency: "CAD",
    startedAt: over.tableTimes[0]?.startedAt ?? AS_OF,
    endedAt: null,
    tableCents: over.tableTimes.reduce((s, t) => s + t.soFarCents, 0),
    // POS3 gave every floor tab its lines; POS2's tabs have none.
    lines: [],
    itemsCents: 0,
    ...over,
  };
}

const table = (tableId: string, number: number, over: Partial<FloorTable> = {}): FloorTable => ({ tableId, number, name: null, size: "9ft", status: "available", tableTimeId: null, ...over });

const rates: FloorRate[] = [
  { rateId: RATE, label: "Standard", hourlyCents: 1200, peakHourlyCents: 1600, currency: "CAD", active: true, sortOrder: 0 },
  { rateId: OLD_RATE, label: "Old price", hourlyCents: 900, peakHourlyCents: null, currency: "CAD", active: false, sortOrder: 1 },
];

/**
 * The floor at AS_OF: table 1 has Ann's table time running (started 16:30, an earlier
 * stretch on table 2 from 15:00 to 16:30 already ended), table 2 free, table 3 in
 * maintenance, table 4 named "Snooker" and free. Bo's walk-up tab has no table time yet.
 */
export function floorReply(over: Partial<FloorReply> = {}): FloorReply {
  const annNow = tableTime({ tableTimeId: TT_ANN, tableId: T1, tabId: TAB_ANN, startedAt: ANN_STARTED, label: "Ann and Cy" });
  const annOld = tableTime({ tableTimeId: TT_ANN_OLD, tableId: T2, tabId: TAB_ANN, startedAt: "2026-12-11T20:00:00.000Z", endedAt: ANN_STARTED });
  return {
    venueId: VENUE,
    currency: "CAD",
    timezone: TZ,
    taxRateBp: 1300,
    asOf: AS_OF,
    tables: [table(T1, 1, { tableTimeId: TT_ANN }), table(T2, 2), table(T3, 3, { status: "maintenance" }), table(T4, 4, { name: "Snooker" })],
    rates,
    tabs: [tab({ tabId: TAB_ANN, label: "Ann", tableTimes: [annOld, annNow] }), tab({ tabId: TAB_BO, label: "Bo", startedAt: AS_OF, tableTimes: [] })],
    ...over,
  };
}

export const myVenuesReply = (venues: MyVenuesReply["venues"]): MyVenuesReply => ({ venues });

export type Sent = { method: string; url: string; path: string; body: unknown; headers: Record<string, string> };
export type Answer = { status: number; body: unknown } | "offline" | "hang";

/** A fake server behind the real lib/api.ts. `answer` decides each reply; every request is recorded. */
export function fakeServer(answer: (sent: Sent) => Answer, opts: { token?: string | null } = {}) {
  const sent: Sent[] = [];
  const token = opts.token === undefined ? "token-abc" : opts.token;
  const api: Api = createApi({
    baseUrl: "https://runout.test",
    getToken: async () => token,
    timeoutMs: 50,
    fetch: async (input, init) => {
      const url = String(input);
      const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
      const s: Sent = { method: init?.method ?? "GET", url, path: url.replace("https://runout.test/api/v1", ""), body: init?.body === undefined ? undefined : JSON.parse(String(init.body)), headers };
      sent.push(s);
      const a = answer(s);
      if (a === "offline") throw new TypeError("Network request failed");
      if (a === "hang") {
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
    },
  });
  return { api, sent };
}

export const ok = (data: unknown, status = 200): Answer => ({ status, body: { data } });
export const err = (status: number, code: string, message: string, fields?: { path: string; message: string }[]): Answer => ({
  status,
  body: { error: { code, message, requestId: "req-1", ...(fields ? { fields } : {}) } },
});

/** A fake AppState the test moves between foreground and background. */
export function fakeAppState(initial = "active") {
  const listeners = new Set<(s: string) => void>();
  const app: AppStateLike & { set(s: string): void; listeners(): number } = {
    currentState: initial,
    addEventListener(_type, listener) {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
    set(s: string) {
      app.currentState = s;
      for (const l of listeners) l(s);
    },
    listeners: () => listeners.size,
  };
  return app;
}

/** Fake timers: the test fires the interval itself. */
export function fakeTimers() {
  const live = new Map<number, { fn: () => void; ms: number }>();
  let next = 1;
  return {
    setInterval: (fn: () => void, ms: number) => {
      const id = next++;
      live.set(id, { fn, ms });
      return id;
    },
    clearInterval: (id: unknown) => void live.delete(id as number),
    fire: () => [...live.values()].forEach((t) => t.fn()),
    count: () => live.size,
    periods: () => [...live.values()].map((t) => t.ms),
  };
}

/** Lets pending promise callbacks run. */
export const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/** A promise the test resolves itself. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
