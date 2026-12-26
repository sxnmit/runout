// Getting a director's or captain's powers back on a new phone
// (docs/decisions/0041-get-my-events-back.md; the routes are @runout/api/access-contract).
// The same three steps as the web app's lib/device-access.ts:
//   autoLink    links an event this phone made, once the server has it (its copy has a
//               revision), to the signed-in account; quietly, once. Never an event opened from a
//               director link, so a co-director signed in here never becomes its owner.
//   linkAll     "Link this phone's events": the events this phone made. Anything else held here
//               (an event opened from a director link, a captain code) comes back as `others`,
//               each linked only by its own tap (linkOne) under OTHER_WARNING.
//   claimHere   links one thing and gets this phone's key for it alone (0234), after making a league.
//   recoverHere "Get my events back": fresh device keys, kept where the phone keeps its own
//               (the director store's secure keys, the league codes, and for a league the
//               operator key store, which keeps only device keys: docs/decisions/0043).
// Pure: every store and the api are passed in (tests/device-access.test.ts runs it in Node).
// Keys only ever go into the secure store and a request body; never a route, a log or a note.

import { isDeviceKey } from "@runout/domain/access";
import { MAX_RECOVERED, type AccessKind, type ClaimReply, type DeviceView, type RecoverReply, type RecoveredThing } from "@runout/api/access-contract";
import type { ApiCall } from "./api.ts";

/** Small notes kept beside events (lib/director/device.ts copyStore): never a key. */
export type Notes = { getItem(name: string): Promise<string | null>; setItem(name: string, value: string): Promise<void> };

type Post = <T>(path: string, body?: unknown, opts?: { auth?: "required" }) => Promise<ApiCall<T>>;

export type PhoneAccessDeps = {
  api: { post: Post };
  notes: Notes;
  /** The director events on this phone with their keys and revisions. */
  events: () => Promise<{ id: string; name: string; key: string; rev: number }[]>;
  /** Checks the key with the server and keeps the event on this phone (events-here.ts openWithKey). */
  keepEvent: (id: string, key: string) => Promise<boolean>;
  teams: {
    list(): Promise<{ teamId: string; leagueId: string; seasonId: string; teamName: string; captainCode?: string }[]>;
    putCaptain(entry: { teamId: string; leagueId: string; seasonId: string; teamName: string; captainCode: string }): Promise<void>;
  };
  /** The Supabase user id signed in on this phone now, or null (components/leagues/operator-app.ts). */
  account: () => Promise<string | null>;
  /** Keeps a league's device key for the given account (components/leagues/operator-keys.ts). False when it couldn't. */
  keepLeague: (league: { leagueId: string; leagueName: string; key: string; accountId: string }) => Promise<boolean>;
};

export const DEVICE_ID = "runout.access-device";
const MADE = (id: string) => `runout.made-here.${id}`;
const LINKED = (kind: AccessKind, id: string) => `runout.linked.${kind}.${id}`;

const note = async (notes: Notes, name: string) => {
  try {
    return await notes.getItem(name);
  } catch {
    return null;
  }
};
const mark = async (notes: Notes, name: string) => {
  try {
    await notes.setItem(name, "1");
  } catch {
    // Full or unreadable: the link is tried again next time.
  }
};

/** Notes that this phone made the event, so autoLink may link it. */
export const markMadeHere = (notes: Notes, eventId: string) => mark(notes, MADE(eventId));

/**
 * Links the events this phone made, once the server has them, to the signed-in account. Quiet:
 * nobody signed in or no answer leaves it for next time; taken or refused stops asking.
 */
export async function autoLink(deps: Pick<PhoneAccessDeps, "api" | "notes" | "events">, only?: string): Promise<number> {
  let linked = 0;
  for (const e of await deps.events()) {
    if (only && e.id !== only) continue;
    if (e.rev < 1 || isDeviceKey(e.key) || !(await note(deps.notes, MADE(e.id))) || (await note(deps.notes, LINKED("event", e.id)))) continue;
    const r = await deps.api.post<ClaimReply>("/access/claim", { kind: "event", id: e.id, key: e.key }, { auth: "required" });
    if (r.ok || r.code === "conflict" || r.code === "wrong-key") await mark(deps.notes, LINKED("event", e.id));
    if (r.ok) linked++;
    // Not signed in: nothing more to try now.
    if (!r.ok && r.code === "not-signed-in") break;
  }
  return linked;
}

const words = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function linkMessage(s: { linked: number; already: number; taken: number; failed: number }): string {
  const parts: string[] = [];
  if (s.linked) parts.push(`Linked ${s.linked} to your account.`);
  if (s.already) parts.push(`${words(s.already, "was", "were")} linked already.`);
  if (s.taken) parts.push(`${words(s.taken, "is", "are")} linked to another account. Their keys still work here.`);
  if (s.failed) parts.push(`${s.failed} couldn't be linked just now. Try again in a moment.`);
  return parts.length ? parts.join(" ") : "Nothing made on this phone to link.";
}

/** Something held here that this phone didn't make: linked only by its own tap. Never carries a key. */
export type Other = { kind: AccessKind; id: string; name: string };

/** Shown beside each thing this phone didn't make, before its own Link tap. */
export const OTHER_WARNING = "Not made on this phone. Whoever links it first owns it for good, so only link events you made, not ones a director link gave you.";

type Ask = Other & { key: string };

/** Every own key and captain code held here that the server has (device keys are owned already). */
async function asksHere(deps: PhoneAccessDeps): Promise<Ask[]> {
  return [
    ...(await deps.events()).filter((e) => e.rev > 0).map((e) => ({ kind: "event" as const, id: e.id, name: e.name, key: e.key })),
    ...(await deps.teams.list()).flatMap((t) => (t.captainCode ? [{ kind: "team" as const, id: t.teamId, name: t.teamName, key: t.captainCode }] : [])),
  ].filter((a) => !isDeviceKey(a.key));
}

type ClaimOutcome = "linked" | "already" | "taken" | "failed" | { error: string };

async function claimOne(deps: PhoneAccessDeps, a: Ask): Promise<ClaimOutcome> {
  const r = await deps.api.post<ClaimReply>("/access/claim", { kind: a.kind, id: a.id, key: a.key }, { auth: "required" });
  if (r.ok) {
    await mark(deps.notes, LINKED(a.kind, a.id));
    return r.data.status === "claimed" ? "linked" : "already";
  }
  if (r.code === "not-signed-in" || (r.code === "conflict" && r.field === "account")) return { error: r.message };
  if (r.code === "conflict") {
    await mark(deps.notes, LINKED(a.kind, a.id));
    return "taken";
  }
  return "failed";
}

/** "Link this phone's events": the events this phone made, with no question; the rest as `others`. */
export async function linkAll(deps: PhoneAccessDeps): Promise<{ ok: boolean; message: string; others: Other[] }> {
  const s = { linked: 0, already: 0, taken: 0, failed: 0 };
  const others: Other[] = [];
  for (const a of await asksHere(deps)) {
    if (a.kind !== "event" || !(await note(deps.notes, MADE(a.id)))) {
      if (!(await note(deps.notes, LINKED(a.kind, a.id)))) others.push({ kind: a.kind, id: a.id, name: a.name });
      continue;
    }
    const r = await claimOne(deps, a);
    if (typeof r === "object") return { ok: false, message: r.error, others: [] };
    s[r]++;
  }
  return { ok: s.failed === 0, message: linkMessage(s), others };
}

/** One thing this phone didn't make, on its own tap after OTHER_WARNING. */
export async function linkOne(deps: PhoneAccessDeps, kind: AccessKind, id: string): Promise<{ ok: boolean; message: string }> {
  const a = (await asksHere(deps)).find((x) => x.kind === kind && x.id === id);
  if (!a) return { ok: false, message: "This phone no longer holds its key." };
  const r = await claimOne(deps, a);
  if (typeof r === "object") return { ok: false, message: r.error };
  const name = a.name || "It";
  if (r === "linked") return { ok: true, message: `${name} is linked to your account.` };
  if (r === "already") return { ok: true, message: `${name} was linked already.` };
  if (r === "taken") return { ok: false, message: `${name} is linked to another account. Its key still works here.` };
  return { ok: false, message: `${name} couldn't be linked just now. Try again in a moment.` };
}

/** Said when a recovery hands back as many things as it can at once (MAX_RECOVERED). */
export const CAPPED = `Only the ${MAX_RECOVERED} most recently linked came back here; any older ones are still linked to your account.`;

/** "Linked to your account: 3 events and 1 team." (the web's words) */
export function ownedLine(owned: { kind: AccessKind }[]): string {
  const count = (k: AccessKind) => owned.filter((o) => o.kind === k).length;
  const n = (c: number, one: string) => `${c} ${one}${c === 1 ? "" : "s"}`;
  const parts = [count("event") && n(count("event"), "event"), count("league") && n(count("league"), "league"), count("team") && n(count("team"), "team")].filter(Boolean) as string[];
  if (!parts.length) return "Nothing is linked to your account yet.";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `Linked to your account: ${list}.`;
}

/** "Phone 3f2a (this phone)": the kind and a short code from its id, so two alike can be told apart. */
export function deviceName(d: Pick<DeviceView, "id" | "kind">, hereId: string | null): string {
  const code = d.id.replace(/[^0-9a-f]/gi, "").slice(0, 4).toLowerCase();
  return `${d.kind === "phone" ? "Phone" : "Browser"} ${code}${d.id === hereId ? " (this phone)" : ""}`;
}

export function recoverMessage(r: { events: number; teams: number; leagues: number; missed: number; leaguesMissed?: number; capped?: boolean }): string {
  const got = [r.events && words(r.events, "event", "events"), r.leagues && words(r.leagues, "league", "leagues"), r.teams && words(r.teams, "team", "teams")].filter(Boolean) as string[];
  const list = got.length > 1 ? `${got.slice(0, -1).join(", ")} and ${got.at(-1)}` : got[0];
  const parts: string[] = [];
  if (got.length) parts.push(`Got back ${list} on this phone.`);
  if (r.missed) parts.push(`${words(r.missed, "event", "events")} couldn't be loaded just now. Try again in a moment.`);
  if (r.leaguesMissed) parts.push(`${words(r.leaguesMissed, "league", "leagues")} couldn't be kept on this phone. Try again in a moment.`);
  if (r.capped) parts.push(CAPPED);
  return parts.length ? parts.join(" ") : "Nothing is linked to your account yet. Link events from the phone or browser that has them.";
}

export type Recovered = { ok: true; message: string; events: RecoveredThing[]; teams: RecoveredThing[]; leagues: RecoveredThing[] } | { ok: false; message: string };

const keepDeviceId = async (notes: Notes, id: string | undefined | null) => {
  if (!id) return;
  try {
    await notes.setItem(DEVICE_ID, id);
  } catch {
    // Not kept: the next recovery adds a device instead of replacing this one's keys.
  }
};

/**
 * Links one thing to the signed-in account with the key this phone holds, and has the server
 * give this phone its own device key for that thing only (0234): no other key on this phone, and
 * no other device's, changes. Used right after making a league here (docs/decisions/0043 D-P03).
 */
export async function claimHere(deps: Pick<PhoneAccessDeps, "api" | "notes">, kind: AccessKind, id: string, key: string): Promise<ApiCall<ClaimReply>> {
  const r = await deps.api.post<ClaimReply>("/access/claim", { kind, id, key, device: "phone", deviceId: await note(deps.notes, DEVICE_ID) }, { auth: "required" });
  if (r.ok) await keepDeviceId(deps.notes, r.data.deviceId);
  return r;
}

/** "Get my events back" on this phone. */
export async function recoverHere(deps: PhoneAccessDeps): Promise<Recovered> {
  // The account is read before the call: league keys are kept only for it, and only if it is
  // still the one signed in when they come back (0043 D-P02).
  const accountId = await deps.account();
  const r = await deps.api.post<RecoverReply>("/access/recover", { device: "phone", deviceId: await note(deps.notes, DEVICE_ID) }, { auth: "required" });
  if (!r.ok) return { ok: false, message: r.message };
  await keepDeviceId(deps.notes, r.data.deviceId);
  const heldEvents = await deps.events();
  const heldTeams = await deps.teams.list();
  const events: RecoveredThing[] = [];
  const teams: RecoveredThing[] = [];
  const leagues: RecoveredThing[] = [];
  let missed = 0;
  let leaguesMissed = 0;
  for (const t of r.data.things) {
    if (t.kind === "event") {
      // An event this phone already runs keeps its own copy and key (it may hold unsent changes).
      const here = heldEvents.some((e) => e.id === t.id && !isDeviceKey(e.key));
      if (here || (await deps.keepEvent(t.id, t.key))) events.push(t);
      else missed++;
    } else if (t.kind === "team" && t.leagueId && t.seasonId) {
      if (!heldTeams.some((x) => x.teamId === t.id && x.captainCode && !isDeviceKey(x.captainCode))) {
        await deps.teams.putCaptain({ teamId: t.id, leagueId: t.leagueId, seasonId: t.seasonId, teamName: t.name, captainCode: t.key });
      }
      teams.push(t);
    } else if (t.kind === "league") {
      // Always the fresh key: recovering again stopped the one this phone held (0041 D-K05).
      let kept = false;
      try {
        // Someone else signed in (or out) since the call: the key is dropped, never kept for them.
        kept = accountId !== null && (await deps.account()) === accountId && (await deps.keepLeague({ leagueId: t.id, leagueName: t.name, key: t.key, accountId }));
      } catch {
        kept = false;
      }
      if (kept) leagues.push(t);
      else leaguesMissed++;
    }
  }
  const capped = r.data.things.length >= MAX_RECOVERED;
  return { ok: true, message: recoverMessage({ events: events.length, teams: teams.length, leagues: leagues.length, missed, leaguesMissed, capped }), events, teams, leagues };
}
