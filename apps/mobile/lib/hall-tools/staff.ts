// A venue account's staff on the phone (/venues/manage/<venueId>): who is on it and their
// roles; for an owner also inviting by email, open invites, changing a role and removing
// someone (or leaving). The same routes and rules as the web's staff page
// (apps/events/components/venue-staff.tsx, @runout/domain/venue-access):
//   GET    /api/v1/venues/:id/staff            the list (anyone on the staff), with the caller's role
//   POST   /api/v1/venues/:id/invites          { role, email } -> a token shown once (owner)
//   DELETE /api/v1/venues/:id/invites/:inviteId (owner)
//   PATCH  /api/v1/venues/:id/staff/:userId    { role } (owner; never the last owner)
//   DELETE /api/v1/venues/:id/staff/:userId    remove, or leave when it's you (owner)
//   DELETE /api/v1/venues/:id                  { confirm: its name } delete a venue account that
//                                              keeps nothing (owner, decision 0053)
// Nothing is emailed or texted: the owner shares the invite link themselves. The link is
// never stored on the phone, only held in this screen's state: it stays while the screen is
// open (also under a screen pushed on top of it) and is gone once Done is tapped, the screen
// closes, or the account changes (cancel the invite and make a new one to see a link again).

import type { InviteReply, MyVenuesReply, PendingInviteReply, StaffListReply, StaffMemberReply, StaffRoleReply } from "@runout/api/contract";
import { checkInviteEmail, inviteLink, lastOwnerRefusal, may, ROLE_LABELS, type VenueRole } from "@runout/domain/venue-access";
import { VENUE_DELETE_WORDS, isVenueDeleteConfirmation } from "@runout/domain/venue-close";
import type { ApiCall } from "../api.ts";
import { dayText, failedLoad, HALL_PATHS, OFF_WORDS, problemOf, type HallDeps, type Load, type Problem } from "./common.ts";

export type StaffView = { name: string; list: StaffListReply };

/** The invite link the server gave, shown once. */
export type Shown = { email: string | null; link: string; until: string };

export type StaffAsk = { kind: "remove"; userId: string };

export type StaffState = {
  load: Load<StaffView>;
  busy: boolean;
  said: string | null;
  problem: Problem | null;
  shown: Shown | null;
  ask: StaffAsk | null;
  /** The caller left this venue, or deleted it: the screen goes back to Your venues. */
  left: boolean;
  refreshing: boolean;
};

export const STAFF_START: StaffState = { load: { kind: "loading" }, busy: false, said: null, problem: null, shown: null, ask: null, left: false, refreshing: false };

export const whoOf = (m: Pick<StaffMemberReply, "displayName" | "email">) => m.displayName ?? m.email ?? "Someone without an account name";

const roleWord = (r: VenueRole) => ROLE_LABELS[r].toLowerCase();

export const youAre = (role: VenueRole) => (role === "owner" ? "You're an owner here." : role === "manager" ? "You're a manager here." : "You're on the staff here.");

/** What the screen offers the caller, from their role (the server checks again). */
export const staffCan = (role: VenueRole) => ({
  invite: may(role, "invite"),
  changeRole: may(role, "change-role"),
  remove: may(role, "remove-staff"),
  seeInvites: may(role, "read-invites"),
});

/** The owner count the last-owner rule needs. */
export const ownersIn = (list: StaffListReply) => list.staff.filter((m) => m.role === "owner").length;

export const inviteLine = (i: PendingInviteReply) => `${i.email ?? "Link for anyone"} · ${ROLE_LABELS[i.role]} · ${i.expired ? "expired" : `until ${dayText(Date.parse(i.expiresAt))}`}`;

/** The confirm sheet's words for removing someone, or leaving. */
export function removeWords(m: StaffMemberReply, venueName: string) {
  if (m.you) {
    return {
      title: `Leave ${venueName}?`,
      body: `You come off this venue's staff and lose its tools on every device. An owner can invite you again.`,
      confirm: "Leave venue",
      busy: "Leaving",
      keep: "Stay",
    };
  }
  return {
    title: `Remove ${whoOf(m)}?`,
    body: `They come off ${venueName}'s staff and lose its tools on every device. You can invite them again later.`,
    confirm: "Remove",
    busy: "Removing",
    keep: "Keep them",
  };
}

export type StaffDeps = HallDeps & { venueId: string; origin: string };

export function createStaff(deps: StaffDeps, emit: (s: StaffState) => void, first: StaffState = STAFF_START) {
  let state: StaffState = deps.signInOn ? first : { ...first, load: { kind: "off", message: OFF_WORDS } };
  let reading = false;
  let gen = 0;
  const set = (patch: Partial<StaffState>) => {
    state = { ...state, ...patch };
    emit(state);
  };
  const view = () => (state.load.kind === "ready" ? state.load.data : null);

  async function load(pull = false): Promise<void> {
    if (!deps.signInOn) return emit(state);
    if (reading) return;
    reading = true;
    const g = gen;
    if (pull) set({ refreshing: true });
    else if (state.load.kind !== "ready") set({ load: { kind: "loading" } });
    const [list, mine] = await Promise.all([
      deps.api.get<StaffListReply>(HALL_PATHS.staff(deps.venueId), { auth: "required" }),
      deps.api.get<MyVenuesReply>(HALL_PATHS.accounts, { auth: "required" }),
    ]);
    if (g !== gen) return;
    reading = false;
    if (!list.ok) {
      // Refused or signed out: the shown link and an open confirm go with the list, so a later good read can't bring them back.
      const gone = list.code === "forbidden" || list.code === "not-found" || list.code === "not-signed-in";
      return set({ load: failedLoad(list, state.load), refreshing: false, ...(gone ? { shown: null, ask: null } : {}) });
    }
    const name = (mine.ok ? mine.data.venues.find((v) => v.venueId === deps.venueId)?.name : null) ?? view()?.name ?? "Venue";
    set({ load: { kind: "ready", data: { name, list: list.data }, stale: null }, refreshing: false });
  }

  async function step<T>(send: () => Promise<ApiCall<T>>, done: (data: T) => Partial<StaffState>, reread = true): Promise<boolean> {
    if (state.busy) return false;
    const g = gen;
    set({ busy: true, said: null, problem: null });
    const reply = await send();
    if (g !== gen) return false;
    if (!reply.ok) {
      set({ busy: false, problem: problemOf(reply) });
      if (reply.code === "not-signed-in") set({ ask: null, shown: null, load: { kind: "signed-out" } });
      return false;
    }
    set({ busy: false, ...done(reply.data) });
    if (reread) await load(true);
    return true;
  }

  /** Makes an invite link for an email and role (owners only). The email is checked first, as on the web. */
  async function invite(email: string, role: VenueRole): Promise<boolean> {
    const v = view();
    if (!v || !staffCan(v.list.role).invite) return false;
    const checked = checkInviteEmail(email);
    if (!checked.ok) {
      set({ problem: { message: checked.message, field: "email" }, said: null });
      return false;
    }
    return step(
      () => deps.api.post<InviteReply>(HALL_PATHS.invites(deps.venueId), { role, email: checked.email }, { auth: "required" }),
      (d) => ({ shown: { email: d.email ?? checked.email, link: inviteLink(deps.origin, d.token), until: dayText(Date.parse(d.expiresAt)) } }),
    );
  }

  async function cancelInvite(inviteId: string): Promise<boolean> {
    const v = view();
    if (!v || !staffCan(v.list.role).seeInvites || !v.list.invites.some((i) => i.inviteId === inviteId)) return false;
    return step(
      () => deps.api.delete<null>(HALL_PATHS.invite(deps.venueId, inviteId), undefined, { auth: "required" }),
      () => ({ said: "Invite cancelled. Its link no longer works." }),
    );
  }

  async function setRole(userId: string, to: VenueRole): Promise<boolean> {
    const v = view();
    const m = v?.list.staff.find((s) => s.userId === userId);
    if (!v || !m || !staffCan(v.list.role).changeRole || m.role === to) return false;
    const last = lastOwnerRefusal(m.role, to, ownersIn(v.list));
    if (last) {
      set({ problem: { message: last, field: null }, said: null });
      return false;
    }
    return step(
      () => deps.api.patch<StaffRoleReply>(HALL_PATHS.member(deps.venueId, userId), { role: to }, { auth: "required" }),
      () => ({ said: `${whoOf(m)} is now ${roleWord(to)}.` }),
    );
  }

  /** Opens the confirm sheet for removing someone (or leaving). Sends nothing. */
  function askRemove(userId: string) {
    const v = view();
    const m = v?.list.staff.find((s) => s.userId === userId);
    if (state.busy || !v || !m || !staffCan(v.list.role).remove) return;
    const last = lastOwnerRefusal(m.role, null, ownersIn(v.list));
    if (last) return set({ problem: { message: last, field: null }, said: null });
    set({ ask: { kind: "remove", userId }, problem: null, said: null });
  }

  function close() {
    if (!state.busy) set({ ask: null, problem: null });
  }

  async function confirm(): Promise<boolean> {
    const v = view();
    const ask = state.ask;
    const m = ask ? v?.list.staff.find((s) => s.userId === ask.userId) : null;
    if (!v || !ask || !m) return false;
    return step(
      () => deps.api.delete<null>(HALL_PATHS.member(deps.venueId, m.userId), undefined, { auth: "required" }),
      () => (m.you ? { ask: null, left: true, shown: null, said: `You left ${v.name}.` } : { ask: null, said: `${whoOf(m)} is off the staff.` }),
      !m.you,
    );
  }

  /**
   * Deletes the venue account (owners only), once its name is typed as it shows. The server
   * refuses one that keeps members, results or table records, in words the screen shows.
   */
  async function deleteVenue(typed: string): Promise<boolean> {
    const v = view();
    if (!v || v.list.role !== "owner") return false;
    if (!isVenueDeleteConfirmation(typed, v.name)) {
      set({ problem: { message: VENUE_DELETE_WORDS.mismatch, field: "confirm" }, said: null });
      return false;
    }
    const done = await step(
      () => deps.api.delete<{ venueId: string; deleted: true }>(HALL_PATHS.venueAccount(deps.venueId), { confirm: typed }, { auth: "required" }),
      () => ({ ask: null, left: true, shown: null, said: VENUE_DELETE_WORDS.done(v.name) }),
      false,
    );
    // The server's refusal (it keeps records, no longer an owner) shows by the delete box, not at the top.
    if (!done && state.problem && state.problem.field === null) set({ problem: { ...state.problem, field: "confirm" } });
    return done;
  }

  /** The shown link is forgotten (the person moved on, or copied it). */
  function hideLink() {
    set({ shown: null });
  }

  function note(said: string) {
    set({ said, problem: null });
  }

  /** Someone signed in or out: nothing of the last person's view stays, the invite link least of all. */
  async function reset(): Promise<void> {
    if (!deps.signInOn) return;
    gen += 1;
    reading = false;
    set({ ...STAFF_START });
    await load();
  }

  return { load, invite, cancelInvite, setRole, askRemove, close, confirm, deleteVenue, hideLink, note, reset, state: () => state };
}

export type StaffController = ReturnType<typeof createStaff>;
