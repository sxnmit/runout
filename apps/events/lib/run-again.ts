// The web's side of "Run this again" (docs/decisions/0045-run-this-again.md): the rule lives in
// @runout/domain/director/run-again, shared with the phone; this file only connects it to the
// browser's calls, passed in so Node tests can run it (lib/run-again-browser.ts passes the real
// ones). Reads of the old event take its id alone. Writes go to the new event with its new key.

import type { AgainEvent, FollowIo, Hall, HallStep, ReadIo, RunAgainIo, Step } from "@runout/domain/director/run-again";
import type { Rng } from "@runout/domain/engine";

/** What a web call answers (lib/signup-api.ts Result). */
type Answer<T> = { ok: true; value: T } | { ok: false; error: string };
/** What a memberships call answers (@runout/api/membership-client MembershipCall). */
type MemberAnswer<T> = { ok: true; data: T } | { ok: false; message: string };

/** The web copy as lib/store.ts keeps it. */
export type WebCopy = { t: AgainEvent; key: string; undo: AgainEvent[]; rev: number; unsent: boolean; saveId?: string };

export type PushAnswer = { status: "saved"; rev: number } | { status: "stale" } | { status: "deleted" } | { status: "refused"; message: string } | { status: "error" } | { status: "off" };

export type WebDeps = {
  fetchSignupInfo(id: string): Promise<Answer<{ open: boolean; cap: number | null } | null>>;
  fetchTeamSignupInfo(id: string): Promise<Answer<{ open: boolean } | null>>;
  saveSignup(id: string, key: string, open: boolean, cap: number | null): Promise<Answer<unknown>>;
  saveTeamSignup(id: string, key: string, open: boolean): Promise<Answer<unknown>>;
  /** GET /api/v1/memberships/events/:id/price with no sign-in. */
  eventPrice(id: string, entryCents: number): Promise<MemberAnswer<{ venueId: string | null; venueName: string | null }>>;
  /**
   * POST /api/v1/memberships/events/:id/hall-request with the signed-in token (decision 0050):
   * linked when the account runs the hall, waiting when the hall must say yes.
   */
  askHall(token: string, id: string, venueId: string, directorKey: string): Promise<MemberAnswer<{ status: "linked" | "waiting" | "already" }>>;
  /** The signed-in account's token, or null. */
  token(): Promise<string | null>;
  loadLocal(id: string): WebCopy | null;
  saveLocal(copy: WebCopy): boolean;
  /** lib/device-access-browser.ts madeHere and linkSoon. */
  madeHere(id: string): void;
  linkSoon(id: string, key: string): void;
  pushCloud(state: unknown, key: string, priv: AgainEvent, baseRev: number, saveId: string): Promise<PushAnswer>;
  /** The public copy (engine or teams toPublic). */
  publish(e: AgainEvent): unknown;
  rng: Rng;
  newKey(): string;
  newSaveId(): string;
};

export const SIGN_IN_FOR_HALL = "Sign in to ask the hall to take it.";

/** The old event's public reads. */
export function webReads(d: WebDeps): ReadIo {
  return {
    signups: async (id) => {
      const r = await d.fetchSignupInfo(id);
      return r.ok ? (r.value ? { open: r.value.open, cap: r.value.cap } : null) : "error";
    },
    teamSignups: async (id) => {
      const r = await d.fetchTeamSignupInfo(id);
      return r.ok ? (r.value ? { open: r.value.open } : null) : "error";
    },
    hall: async (id, cents) => {
      const r = await d.eventPrice(id, cents);
      if (!r.ok) return "error";
      const { venueId, venueName } = r.data;
      return venueId ? ({ venueId, venueName: venueName ?? "the hall" } satisfies Hall) : null;
    },
  };
}

const step = (r: Answer<unknown> | MemberAnswer<unknown>): Step => (r.ok ? { ok: true } : { ok: false, message: "error" in r ? r.error : r.message });

function follow(d: WebDeps): FollowIo {
  return {
    setSignups: async (id, key, s) => step(await d.saveSignup(id, key, s.open, s.cap)),
    setTeamSignups: async (id, key, open) => step(await d.saveTeamSignup(id, key, open)),
    setHall: async (id, key, venueId): Promise<HallStep> => {
      const token = await d.token();
      if (!token) return { ok: false, message: SIGN_IN_FOR_HALL };
      const r = await d.askHall(token, id, venueId, key);
      return r.ok ? { ok: true, waiting: r.data.status === "waiting" } : { ok: false, message: r.message };
    },
  };
}

/** Making the new event in this browser: kept here, sent once, linked to the signed-in account. */
export function webRunAgain(d: WebDeps): RunAgainIo {
  return {
    rng: d.rng,
    newKey: () => d.newKey(),
    heldHere: async (id) => d.loadLocal(id) !== null,
    keep: async (e, key) => {
      const ok = d.saveLocal({ t: e, key, undo: [], rev: 0, unsent: true, saveId: d.newSaveId() });
      // Linked to the signed-in account once the server has it, as a new event is (decision 0041).
      if (ok) d.madeHere(e.id);
      return ok;
    },
    publish: async (id) => {
      const copy = d.loadLocal(id);
      if (!copy) return "later";
      const saveId = copy.saveId ?? d.newSaveId();
      const r = await d.pushCloud(d.publish(copy.t), copy.key, copy.t, 0, saveId);
      if (r.status === "saved") {
        // The director screen opens it as saved: nothing to send twice. The same save id stays
        // on the copy until then, so a lost reply is answered again, never saved twice.
        const now = d.loadLocal(id) ?? copy;
        d.saveLocal({ t: now.t, key: now.key, undo: now.undo, rev: r.rev, unsent: false });
        d.linkSoon(id, copy.key);
        return "saved";
      }
      if (r.status === "refused") return { refused: r.message };
      if (r.status === "stale" || r.status === "deleted") return { refused: "Another event already has this id." };
      return "later";
    },
    follow: follow(d),
  };
}

/** The new event's director link, for co-directors (as use-event.ts's share makes it). */
export const directorLink = (origin: string, kind: "lives" | "team", id: string, key: string) =>
  `${origin}/${kind === "team" ? "team" : "t"}/${encodeURIComponent(id)}#k=${key}`;

/** Where the new event opens. */
export const eventPath = (kind: "lives" | "team", id: string) => `/${kind === "team" ? "team" : "t"}/${encodeURIComponent(id)}`;

/** Where "Run this again" goes from an event. */
export const againPath = (id: string) => `/again/${encodeURIComponent(id)}`;

/** This device's day, as the date fields write it (YYYY-MM-DD, local time). */
export function todayHere(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
