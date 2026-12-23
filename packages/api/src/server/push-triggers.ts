// When the server sends a push (PH8): a match newly on a table (read from the
// director's saved copy) and a sign-up let off the waiting list. Each
// notification is claimed in the database first (server_push_claim), so it
// goes out at most once per event, however often the same copy is saved.
// Runs after the answer is sent (handle.ts, deps.defer): nothing here can
// change a save's or a sign-up change's answer, and nothing here throws.
// Never logs; an error reaches `report` and the caller keeps its code only.

import type { PushClaim, PushStore } from "@runout/db/push";
import { PUSH_CHANNEL_ID } from "../push-contract.ts";
import type { PushMessage, PushSender } from "./push-send.ts";

/** One match newly on a table, read from a saved director copy. Pure. */
export type TableCall = {
  key: string; // `table:${matchId}:${table}`
  matchId: string;
  table: number;
  /** registrationId -> the opponent's name ("" when unknown). Only players that came from a sign-up. */
  players: { registrationId: string; opponent: string }[];
};

/** The ids a tap can carry (isPushData in push-contract.ts); a match id outside them is never called. */
const MATCH_ID = /^[A-Za-z0-9_-]{1,40}$/;
/** A registration id as the database keeps it (uuid). Anything else is a typed-in player or a broken copy. */
const REGISTRATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The longest opponent name a notification carries. */
const MAX_NAME = 60;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isCancelled = (e: Obj) => e.cancelled !== undefined && e.cancelled !== null && e.cancelled !== false;

/** "done", or cancelled set: the event's tokens are deleted. */
export function eventOver(event: unknown): boolean {
  if (!isObj(event)) return false;
  return event.status === "done" || isCancelled(event);
}

/**
 * Matches of the current round with a table and no winner whose players have a registrationId.
 * Reads the copy defensively (it passed checkSnapshot, but this never throws). Status other
 * than "running", or a cancelled event: none.
 */
export function tableCalls(event: unknown): TableCall[] {
  try {
    if (!isObj(event) || event.kind === "team" || event.status !== "running" || isCancelled(event)) return [];
    const { round, players, matches } = event;
    if (!Number.isInteger(round) || !Array.isArray(players) || !Array.isArray(matches)) return [];
    const byId = new Map<string, Obj>();
    for (const p of players) if (isObj(p) && typeof p.id === "string") byId.set(p.id, p);
    const name = (p: Obj | undefined) => (typeof p?.name === "string" ? p.name.trim().slice(0, MAX_NAME) : "");
    const registration = (p: Obj | undefined) =>
      typeof p?.registrationId === "string" && REGISTRATION_ID.test(p.registrationId) ? p.registrationId.toLowerCase() : null;
    const calls: TableCall[] = [];
    const seen = new Set<string>();
    for (const m of matches) {
      if (!isObj(m) || m.round !== round || m.winner !== null) continue;
      if (typeof m.id !== "string" || !MATCH_ID.test(m.id)) continue;
      const table = m.table;
      if (typeof table !== "number" || !Number.isInteger(table) || table <= 0) continue;
      if (typeof m.a !== "string" || typeof m.b !== "string") continue;
      const a = byId.get(m.a);
      const b = byId.get(m.b);
      const callPlayers: TableCall["players"] = [];
      for (const [me, them] of [
        [a, b],
        [b, a],
      ] as const) {
        const id = registration(me);
        if (id && !callPlayers.some((p) => p.registrationId === id)) callPlayers.push({ registrationId: id, opponent: name(them) });
      }
      const key = `table:${m.id}:${table}`;
      if (callPlayers.length === 0 || seen.has(key)) continue;
      seen.add(key);
      calls.push({ key, matchId: m.id, table, players: callPlayers });
    }
    return calls;
  } catch {
    return [];
  }
}

const message = (token: string, title: string, body: string, data: PushMessage["data"]): PushMessage => ({
  to: token,
  title,
  body,
  data,
  channelId: PUSH_CHANNEL_ID,
  sound: "default",
  priority: "high",
});

export function tableMessage(call: TableCall, player: TableCall["players"][number], eventName: string, token: string, eventId: string): PushMessage {
  const body = player.opponent ? `${eventName}: you play ${player.opponent}.` : eventName;
  return message(token, `Your match is on table ${call.table}`, body, { kind: "table", eventId, matchId: call.matchId, table: call.table });
}

export function promotedMessage(eventId: string, eventName: string, token: string): PushMessage {
  return message(token, `You're off the waiting list for ${eventName || "the event"}`, "Your spot is confirmed.", { kind: "promoted", eventId });
}

export type Notifier = {
  /** After a director save committed. `event` is the saved director copy (the save body's `event`). */
  saved(eventId: string, event: unknown): Promise<void>;
  /** After a sign-up change committed that let these sign-ups off the waiting list. */
  promoted(eventId: string, registrationIds: string[]): Promise<void>;
};

/** claim -> send -> forgetTokens(dead). Errors go to `report` (kind "internal", code only), never thrown. */
export function createNotifier(deps: { push: PushStore; sender: PushSender; report?: (e: unknown) => void }): Notifier {
  const report = (e: unknown) => {
    try {
      deps.report?.(e);
    } catch {
      // A broken reporter must not turn into a thrown push.
    }
  };

  /** Claims, sends what this call claimed, then forgets the tokens Expo says are gone. */
  async function claimAndSend(eventId: string, claims: PushClaim[], build: (target: { key: string; registrationId: string; token: string; eventName: string }) => PushMessage | null) {
    if (claims.length === 0) return;
    let targets;
    try {
      targets = await deps.push.claim(eventId, claims);
    } catch (e) {
      report(e);
      return;
    }
    const messages = targets.map(build).filter((m): m is PushMessage => m !== null);
    if (messages.length === 0) return;
    let dead: string[];
    try {
      dead = (await deps.sender.send(messages)).deadTokens;
    } catch (e) {
      // The sender never throws by contract; a stand-in that does is still caught.
      report(e);
      return;
    }
    if (dead.length === 0) return;
    try {
      await deps.push.forgetTokens([...new Set(dead)]);
    } catch (e) {
      report(e);
    }
  }

  return {
    async saved(eventId, event) {
      try {
        if (eventOver(event)) {
          await deps.push.forgetEvent(eventId);
          return;
        }
        const calls = tableCalls(event);
        const byKey = new Map(calls.map((c) => [c.key, c]));
        await claimAndSend(
          eventId,
          calls.map((c) => ({ key: c.key, registrationIds: c.players.map((p) => p.registrationId) })),
          (t) => {
            const call = byKey.get(t.key);
            const player = call?.players.find((p) => p.registrationId === t.registrationId);
            return call && player ? tableMessage(call, player, t.eventName, t.token, eventId) : null;
          },
        );
      } catch (e) {
        report(e);
      }
    },
    async promoted(eventId, registrationIds) {
      try {
        const ids = [...new Set(registrationIds.filter((id) => REGISTRATION_ID.test(id)).map((id) => id.toLowerCase()))];
        await claimAndSend(
          eventId,
          ids.map((id) => ({ key: `promoted:${id}`, registrationIds: [id] })),
          (t) => (t.key.startsWith("promoted:") ? promotedMessage(eventId, t.eventName, t.token) : null),
        );
      } catch (e) {
        report(e);
      }
    },
  };
}
