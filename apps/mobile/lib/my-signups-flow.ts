// What Me > My sign-ups does, apart from drawing: load the rows, check each one, cancel, clear.
// Pure: the stores, the server address and the request function are passed in, so tests run
// the whole journey with stand-ins. lib/use-my-signups.ts wires it to the phone.
//
// Checks happen only when the screen opens and on pull to refresh, never in the background,
// and each row has at most one check in flight: a second ask while one runs gets the same one.

import { buildRows, needsCheck, rowStatus, type Row, type Seen } from "./my-signups.ts";
import { cancelMine, checkRow, type CancelOutcome } from "./my-signups-remote.ts";
import type { SeenStore } from "./my-signups-seen.ts";
import type { Config } from "./public-event.ts";
import type { SignupCodes } from "./signup-codes.ts";

export type FlowDeps = {
  codes: SignupCodes;
  seen: SeenStore;
  /** The Runout database's REST address and publishable key. Null in a build without them. */
  config: Config | null;
  request?: typeof fetch;
  now?: () => Date;
};

export type CheckResult = { eventId: string; ok: boolean };

export function createMySignupsFlow(deps: FlowDeps) {
  const now = deps.now ?? (() => new Date());
  const inFlight = new Map<string, Promise<CheckResult>>();

  const load = async (): Promise<Row[]> => buildRows(await deps.codes.list(), await deps.seen.list());

  const remember = (row: Row, change: Partial<Seen> & Pick<Seen, "status">) =>
    deps.seen.put({
      eventId: row.eventId,
      eventName: row.seen?.eventName ?? null,
      date: row.seen?.date ?? null,
      playerName: row.playerName,
      checkedAt: row.seen?.checkedAt ?? null,
      ...change,
    });

  async function runCheck(row: Row): Promise<CheckResult> {
    const fail = { eventId: row.eventId, ok: false };
    if (!deps.config || !row.code) return fail;
    const reads = await checkRow(deps.config, { eventId: row.eventId, code: row.code }, { request: deps.request });
    const status = rowStatus(reads, row.seen?.status ?? null);
    if (status === null) return fail;
    // The answer is about this code. If the sign-up was cancelled or replaced on this phone
    // while the check ran, it is out of date: keep what the newer step saved (as #269 on the web).
    if ((await deps.codes.get(row.eventId))?.code !== row.code) return { eventId: row.eventId, ok: true };
    const facts = reads.event.kind === "found" ? reads.event.facts : null;
    await remember(row, {
      status,
      checkedAt: now().toISOString(),
      ...(facts ? { eventName: facts.name, date: facts.date } : {}),
    });
    return { eventId: row.eventId, ok: true };
  }

  /** Checks one row, unless a check of it is already running (then that one is answered). */
  function check(row: Row): Promise<CheckResult> {
    const running = inFlight.get(row.eventId);
    if (running) return running;
    const started = runCheck(row).finally(() => inFlight.delete(row.eventId));
    inFlight.set(row.eventId, started);
    return started;
  }

  return {
    load,
    check,

    /** One check for every row that can still change. Answers the event ids that couldn't be checked. */
    async checkAll(rows: Row[]): Promise<Set<string>> {
      const results = await Promise.all(rows.filter(needsCheck).map(check));
      return new Set(results.filter((r) => !r.ok).map((r) => r.eventId));
    },

    /**
     * Cancels the sign-up (or leaves the waiting list). Once the server says it is off the
     * list, the code is removed from this phone and the row is kept as cancelled.
     */
    async cancel(row: Row): Promise<CancelOutcome> {
      if (!deps.config) return { ok: false, kind: "offline", message: "This version of the app isn't set up to reach Runout." };
      if (!row.code) return { ok: false, kind: "no-match", message: "This sign-up is already cancelled." };
      const outcome = await cancelMine(deps.config, row.eventId, row.code, { request: deps.request });
      if (outcome.ok) {
        const status = outcome.signup.withdrawnBy === "director" ? "removed" : "cancelled";
        await remember(row, { status, checkedAt: now().toISOString() });
        await deps.codes.remove(row.eventId);
      } else if (outcome.kind === "no-match") {
        await remember(row, { status: "not-found", checkedAt: now().toISOString() });
      } else if (outcome.kind === "started") {
        // The list said it hadn't started: read it again so the row shows where it stands.
        await check(row);
      }
      return outcome;
    },

    /** Forgets a sign-up on this phone: its code and what was known about it. */
    async clear(row: Row): Promise<void> {
      await deps.codes.remove(row.eventId);
      await deps.seen.remove(row.eventId);
    },
  };
}

export type MySignupsFlow = ReturnType<typeof createMySignupsFlow>;
