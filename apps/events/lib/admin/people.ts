// The admin people screen's logic (/admin/people, components/admin.tsx), kept
// pure so tests run it with fake calls: find an account by exact email or
// part of a name, then grant or take away director, venue_staff or admin.
// Every change is two steps: ask() only opens a question that says what will
// change; confirm() sends it, once. The server repeats every rule (admins
// only, the last admin stays) and its answer is what the screen shows.

import type { AccountCall } from "@runout/api/account-client";
import type { FindAccountsReply, FoundAccount, RoleReply } from "@runout/api/account-contract";
import { GRANTABLE_ROLES, type GrantableRole } from "@runout/domain/accounts";

export type PeopleCalls = {
  findAccounts(query: string): Promise<AccountCall<FindAccountsReply>>;
  setRole(userId: string, role: string, grant: boolean): Promise<AccountCall<RoleReply>>;
};

export type RoleChange = { userId: string; name: string; role: GrantableRole; grant: boolean };

export type PeopleView = {
  /** The words of the last search sent. */
  query: string;
  /** Null before the first search. */
  found: FoundAccount[] | null;
  /** The change waiting for a yes, or null. */
  asking: RoleChange | null;
  busy: boolean;
  /** What the last step did, in plain words. */
  note: { kind: "done" | "error"; text: string } | null;
};

export const START: PeopleView = { query: "", found: null, asking: null, busy: false, note: null };

export const ROLE_NAMES: Record<GrantableRole, string> = { director: "director", venue_staff: "venue staff", admin: "admin" };

/** What each role lets someone do, for the question before a change. */
const ROLE_POWERS: Record<GrantableRole, string> = {
  director: "run events: set them up, take sign-ups and record results",
  venue_staff: "work the venue screens for the venues that add them",
  admin: "change anyone's roles and read the audit log",
};

export const LAST_ADMIN = "Runout needs at least one admin, so this one stays. Make someone else an admin first, then try again.";
export const NOTHING_FOUND = "Nobody matches that. Try part of their display name, or their whole email address.";

/** The question before a change: who, which role, and what it means for them. */
export function describe(change: RoleChange, self: string): string {
  const role = ROLE_NAMES[change.role];
  const you = change.userId === self;
  if (change.grant) return `Make ${you ? "yourself" : change.name} ${change.role === "admin" ? "an" : "a"} ${role}? ${you ? "You" : "They"} will be able to ${ROLE_POWERS[change.role]}.`;
  if (you && change.role === "admin") return "Remove your own admin role? You will no longer be able to change roles or read the audit log, and these pages will close for you.";
  return `Remove ${you ? "your own" : `${change.name}'s`} ${role} role? ${you ? "You" : "They"} will no longer be able to ${ROLE_POWERS[change.role]}.`;
}

/** The words on the yes button. */
export const yesLabel = (change: RoleChange) => (change.grant ? `Yes, make ${change.role === "admin" ? "an" : "a"} ${ROLE_NAMES[change.role]}` : `Yes, remove ${ROLE_NAMES[change.role]}`);

/** What a change did, for the status line. */
export function doneNote(change: RoleChange, changed: boolean): string {
  const role = ROLE_NAMES[change.role];
  if (!changed) return change.grant ? `${change.name} was already ${change.role === "admin" ? "an" : "a"} ${role}. Nothing changed.` : `${change.name} wasn't ${change.role === "admin" ? "an" : "a"} ${role}. Nothing changed.`;
  return change.grant ? `${change.name} is now ${change.role === "admin" ? "an" : "a"} ${role}.` : `${change.name} is no longer ${change.role === "admin" ? "an" : "a"} ${role}.`;
}

/** The buttons for one account: grant what it lacks, remove what it has. */
export const changesFor = (account: FoundAccount): { role: GrantableRole; grant: boolean }[] =>
  GRANTABLE_ROLES.map((role) => ({ role, grant: !account.roles.includes(role) }));

/** A short form of an id, for telling two accounts with one name apart. */
export const shortId = (id: string) => id.replace(/-/g, "").slice(0, 8);

/** True when a change takes the signed-in admin's own admin role away: the admin pages close for them. */
export const losesOwnAdmin = (change: RoleChange, self: string | undefined) => change.userId === self && change.role === "admin" && !change.grant;

/**
 * The screen's steps. `emit` gets every new view. A second confirm while one
 * is on its way, or a confirm with no question open, sends nothing. `self` is
 * the signed-in admin's user id; once the server takes their own admin role
 * away, `lostAdmin` runs (the screen reads the account again, so the pages
 * close without a reload) and the search isn't read again, since it would be refused.
 */
export function peopleController(
  calls: PeopleCalls,
  emit: (view: PeopleView) => void,
  initial: PeopleView = START,
  own: { self?: string; lostAdmin?: () => unknown } = {},
) {
  let view = initial;
  const set = (next: Partial<PeopleView>) => {
    view = { ...view, ...next };
    emit(view);
  };

  async function read(query: string): Promise<{ ok: true; found: FoundAccount[] } | { ok: false; message: string }> {
    const r = await calls.findAccounts(query);
    return r.ok ? { ok: true, found: r.data.accounts } : { ok: false, message: r.message };
  }

  return {
    get view() {
      return view;
    },

    async search(words: string) {
      const query = words.trim();
      if (view.busy) return;
      set({ busy: true, asking: null, note: null, query });
      const r = await read(query);
      if (!r.ok) return set({ busy: false, found: null, note: { kind: "error", text: r.message } });
      set({ busy: false, found: r.found, note: r.found.length ? null : { kind: "error", text: NOTHING_FOUND } });
    },

    /** Opens the question for a change. Sends nothing. */
    ask(change: RoleChange) {
      if (view.busy) return;
      set({ asking: change, note: null });
    },

    cancel() {
      if (view.busy) return;
      set({ asking: null });
    },

    /** Sends the change the question showed, once; then reads the same search again so the roles shown are the server's. */
    async confirm() {
      const change = view.asking;
      if (!change || view.busy) return;
      set({ busy: true });
      const r = await calls.setRole(change.userId, change.role, change.grant);
      if (!r.ok) {
        const lastAdmin = r.code === "refused" && change.role === "admin" && !change.grant;
        return set({ busy: false, asking: null, note: { kind: "error", text: lastAdmin ? LAST_ADMIN : r.message } });
      }
      if (losesOwnAdmin(change, own.self)) {
        set({ busy: false, asking: null, found: null, note: { kind: "done", text: doneNote(change, r.data.changed) } });
        void own.lostAdmin?.();
        return;
      }
      const again = view.query ? await read(view.query) : null;
      set({
        busy: false,
        asking: null,
        found: again?.ok ? again.found : view.found,
        note: { kind: "done", text: doneNote(change, r.data.changed) },
      });
    },
  };
}

export type PeopleController = ReturnType<typeof peopleController>;
