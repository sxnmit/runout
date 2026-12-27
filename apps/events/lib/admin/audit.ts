// The admin audit screen's logic (/admin/audit, components/admin.tsx), kept
// pure so tests run it with fake calls: the audit log newest first, a page at
// a time, filtered by one action and by one account (who acted or to whom).
// Each entry reads as who, to whom, what and when. Ids show only in a short
// form, and the screen shows nothing the log doesn't already hold, apart from
// a display name read now for each id.

import type { AccountCall } from "@runout/api/account-client";
import type { AuditEntry, AuditFilter, AuditReply } from "@runout/api/account-contract";
import { shortId } from "./people.ts";

export const AUDIT_PAGE = 50;

export type AuditCalls = { audit(limit?: number, before?: number, filter?: AuditFilter): Promise<AccountCall<AuditReply>> };

/** The account filter: its id, and the name shown on its chip. */
export type AccountPick = { id: string; label: string };

export type AuditView = {
  action: string | null;
  account: AccountPick | null;
  entries: AuditEntry[];
  /** The id to read older entries before, or null at the end of the log. */
  nextBefore: number | null;
  /** Every action the log holds, for the action filter. */
  actions: string[];
  busy: boolean;
  /** True once the first page for this filter has come back. */
  loaded: boolean;
  error: string | null;
};

export const START: AuditView = { action: null, account: null, entries: [], nextBefore: null, actions: [], busy: false, loaded: false, error: null };

const ACTION_NAMES: Record<string, string> = {
  "account.created": "Made an account",
  "account.updated": "Changed their display name",
  "account.exported": "Downloaded their data",
  "account.deleted": "Deleted their account",
  "account.deletion_unfinished": "Account deletion didn't finish",
  "account.deletion_failed": "Account deletion is stuck, skipped for now",
  "venue.deleted": "Deleted a venue account",
  "consent.changed": "Changed a consent",
  "player.linked": "Linked a player record",
  "player.unlinked": "Unlinked a player record",
  "player.claim_code_issued": "A director made a claim code",
  "player.claimed": "Claimed a walk-in's results",
  "player.link_removed": "Removed a player record's link",
  "role.granted": "Gave a role",
  "role.revoked": "Took a role away",
  "audit.purged": "Cleared old log entries",
};

/** An action in plain words: known ones by name, others from their parts (venue.staff_added: "Venue: staff added"). */
export function actionName(action: string): string {
  const known = ACTION_NAMES[action];
  if (known) return known;
  const [area, what = ""] = action.split(".");
  const words = what.replace(/_/g, " ");
  return `${area.charAt(0).toUpperCase()}${area.slice(1)}: ${words}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A person in an entry: their display name, or "Account" and a short id once it's gone. Null actor: Runout itself (the retention job). */
export function personName(id: string | null, name: string | null): string {
  if (name) return name;
  if (!id) return "Runout";
  return `Account ${shortId(id)}`;
}

function detailValue(value: unknown): string {
  if (typeof value === "string") return UUID.test(value) ? shortId(value) : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(detailValue).join(", ");
  if (value && typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k} ${detailValue(v)}`).join(", ");
  return "";
}

/** The entry's detail as the log holds it, one "key: value" per part, any id cut to its short form. */
export function detailParts(detail: unknown): string[] {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return [];
  return Object.entries(detail as Record<string, unknown>)
    .map(([key, value]) => [key, detailValue(value)] as const)
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key}: ${value}`);
}

/** When, in the viewer's own time zone (a zone may be given for tests). */
export function whenText(at: string, timeZone?: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(d);
}

/** One entry as the screen reads it. */
export function entryView(e: AuditEntry, timeZone?: string) {
  return {
    id: e.id,
    who: personName(e.actor, e.actorName),
    whom: e.subject ? personName(e.subject, e.subjectName) : null,
    what: actionName(e.action),
    details: detailParts(e.detail),
    when: whenText(e.at, timeZone),
    at: e.at,
  };
}

/**
 * The account link an entry made (a sign-up's link or a walk-in's claim), for
 * an admin's "Remove link" (decision 0046), or null for any other entry. Read
 * from the entry's own ids only: the account it was done to and the player record.
 */
export function linkInEntry(e: AuditEntry): { userId: string; playerId: string } | null {
  if (e.action !== "player.linked" && e.action !== "player.claimed") return null;
  const playerId = (e.detail as { playerId?: unknown } | null)?.playerId;
  if (!e.subject || !UUID.test(e.subject) || typeof playerId !== "string" || !UUID.test(playerId)) return null;
  return { userId: e.subject.toLowerCase(), playerId: playerId.toLowerCase() };
}

/** The question before an admin removes a link. */
export const REMOVE_LINK_QUESTION = "Remove this account's link to this player record? The results stay with the event; the account loses them.";

/** The account filter from the address (?account=<id>), or null. */
export function accountFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get("account");
  return id && UUID.test(id) ? id.toLowerCase() : null;
}

/** A label for a filtered account, from the entries that name it, else its short id. */
export function labelFor(id: string, entries: AuditEntry[]): string {
  for (const e of entries) {
    if (e.actor === id && e.actorName) return e.actorName;
    if (e.subject === id && e.subjectName) return e.subjectName;
  }
  return `Account ${shortId(id)}`;
}

/**
 * The screen's steps. A filter change reads the first page again; more()
 * reads the next page for the same filter and adds it below. An answer that
 * comes back after the filter changed is dropped.
 */
export function auditController(calls: AuditCalls, emit: (view: AuditView) => void, initial: AuditView = START) {
  let view = initial;
  let asked = 0;
  const set = (next: Partial<AuditView>) => {
    view = { ...view, ...next };
    emit(view);
  };
  const filterOf = (v: AuditView): AuditFilter => ({ action: v.action, account: v.account?.id ?? null });

  async function first(next: Partial<AuditView>) {
    const ask = ++asked;
    set({ ...next, entries: [], nextBefore: null, busy: true, loaded: false, error: null });
    const r = await calls.audit(AUDIT_PAGE, undefined, filterOf(view));
    if (ask !== asked) return;
    if (!r.ok) return set({ busy: false, loaded: true, error: r.message });
    const account = view.account && view.account.label.startsWith("Account ") ? { ...view.account, label: labelFor(view.account.id, r.data.entries) } : view.account;
    set({ busy: false, loaded: true, entries: r.data.entries, nextBefore: r.data.nextBefore, actions: r.data.actions, account });
  }

  return {
    get view() {
      return view;
    },
    load: () => first({}),
    setAction: (action: string | null) => first({ action: action || null }),
    setAccount: (account: AccountPick | null) => first({ account }),
    /** Older entries, after the ones shown, for the same filter. */
    async more() {
      if (view.busy || view.nextBefore === null) return;
      const ask = ++asked;
      set({ busy: true, error: null });
      const r = await calls.audit(AUDIT_PAGE, view.nextBefore, filterOf(view));
      if (ask !== asked) return;
      if (!r.ok) return set({ busy: false, error: r.message });
      const seen = new Set(view.entries.map((e) => e.id));
      set({ busy: false, entries: [...view.entries, ...r.data.entries.filter((e) => !seen.has(e.id))], nextBefore: r.data.nextBefore, actions: r.data.actions });
    },
  };
}

export type AuditController = ReturnType<typeof auditController>;
