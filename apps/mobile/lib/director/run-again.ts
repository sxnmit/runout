// The phone's side of "Run this again" (docs/decisions/0045-run-this-again.md). The rule is
// @runout/domain/director/run-again, shared with the web; this file connects it to the phone's
// calls, passed in so Node tests run it (lib/director/run-again-app.ts passes the real ones).
// Reads of the old event take its id alone, through the same public routes the web reads. The
// new event is kept through DMS1's store (its key only in the secure store) and sent by DMS1's
// sync, as a new event is; its sign-ups go through DMS3's signup-server.ts and DMS8's
// team-signup-server.ts, and its hall through the memberships route with the signed-in token.

import type { SignupSummary } from "@runout/api/contract";
import type { FollowIo, Hall, HallStep, ReadIo, RunAgainIo, Step } from "@runout/domain/director/run-again";
import type { Rng } from "@runout/domain/engine";
import type { Saved, SaveState } from "@runout/domain/director/save-state";
import { route, type ApiCall } from "../api.ts";
import type { DirectorStore } from "./store.ts";
import type { SignupServer } from "./signup-server.ts";
import type { TeamCallResult, TeamSignupInfo } from "../team-signup-server.ts";

type PriceReply = { venueId: string | null; venueName: string | null };

export type PhoneDeps = {
  get<T>(path: string, opts: { auth: "none" }): Promise<ApiCall<T>>;
  post<T>(path: string, body: unknown, opts: { auth: "required" }): Promise<ApiCall<T>>;
  store: Pick<DirectorStore, "load" | "save">;
  send(id: string): Promise<SaveState>;
  settings: SignupServer["settings"];
  teamInfo(id: string): Promise<TeamCallResult<TeamSignupInfo | null>>;
  teamOpen(id: string, key: string, open: boolean): Promise<TeamCallResult<unknown>>;
  /** lib/device-access-app.ts madeHere and linkSoon. */
  madeHere(id: string): Promise<void> | void;
  linkSoon(id: string): void;
  rng: Rng;
  newKey(): string;
  newSaveId(): string;
};

export const SIGN_IN_FOR_HALL = "Sign in to ask the hall to take it.";
const UNREACHABLE = "Couldn't reach Runout.";

/** GET /api/v1/memberships/events/:id/price, as the web's membership client asks it. */
export const pricePath = (id: string, cents: number) => `${route`/memberships/events/${id}/price`}?entry=${Math.max(0, Math.round(cents))}`;
/** POST /api/v1/memberships/events/:id/hall-request (decision 0050): the hall's people never get the director key. */
export const hallAskPath = (id: string) => route`/memberships/events/${id}/hall-request`;

/** The old event's public reads: no key, no sign-in. */
export function phoneReads(d: PhoneDeps): ReadIo {
  return {
    signups: async (id) => {
      const r = await d.get<SignupSummary | null>(route`/events/${id}/signup`, { auth: "none" });
      return r.ok ? (r.data ? { open: r.data.open, cap: r.data.cap } : null) : "error";
    },
    teamSignups: async (id) => {
      const r = await d.teamInfo(id);
      return r.ok ? (r.value ? { open: r.value.open } : null) : "error";
    },
    hall: async (id, cents) => {
      const r = await d.get<PriceReply>(pricePath(id, cents), { auth: "none" });
      if (!r.ok) return "error";
      return r.data.venueId ? ({ venueId: r.data.venueId, venueName: r.data.venueName ?? "the hall" } satisfies Hall) : null;
    },
  };
}

function follow(d: PhoneDeps): FollowIo {
  return {
    setSignups: async (id, key, s): Promise<Step> => {
      const r = await d.settings({ id, key, open: s.open, cap: s.cap });
      if (r.status === "changed") return { ok: true };
      return { ok: false, message: r.status === "refused" ? r.message : UNREACHABLE };
    },
    setTeamSignups: async (id, key, open): Promise<Step> => {
      const r = await d.teamOpen(id, key, open);
      return r.ok ? { ok: true } : { ok: false, message: r.message };
    },
    setHall: async (id, key, venueId): Promise<HallStep> => {
      const r = await d.post<{ status: "linked" | "waiting" | "already" }>(hallAskPath(id), { venueId, directorKey: key }, { auth: "required" });
      if (r.ok) return { ok: true, waiting: r.data.status === "waiting" };
      return { ok: false, message: r.code === "not-signed-in" ? SIGN_IN_FOR_HALL : r.message };
    },
  };
}

/** Making the new event on this phone: kept here, sent once by DMS1's sync, linked to the signed-in account. */
export function phoneRunAgain(d: PhoneDeps): RunAgainIo {
  return {
    rng: d.rng,
    newKey: () => d.newKey(),
    heldHere: async (id) => (await d.store.load(id)) !== null,
    keep: async (e, key) => {
      const copy: Saved<typeof e> = { t: e, key, undo: [], rev: 0, unsent: true, saveId: d.newSaveId() };
      if (!(await d.store.save(copy))) return false;
      // Linked to the signed-in account once the server has it, as a new event is (decision 0041).
      await d.madeHere(e.id);
      return true;
    },
    publish: async (id) => {
      const state = await d.send(id);
      if (state.status === "saved") {
        d.linkSoon(id);
        return "saved";
      }
      if (state.status === "refused") return { refused: state.message ?? "The server refused it." };
      if (state.status === "stale" || state.status === "deleted") return { refused: "Another event already has this id." };
      return "later";
    },
    follow: follow(d),
  };
}

/** Where "Run this again" opens. Never carries the key. */
export const againPath = (id: string) => `/director/again/${encodeURIComponent(id)}`;
