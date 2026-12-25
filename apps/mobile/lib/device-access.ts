// Getting a director's or captain's powers back on a new phone
// (docs/decisions/0041-get-my-events-back.md; the routes are @runout/api/access-contract).
// The same three steps as the web app's lib/device-access.ts:
//   autoLink    links an event this phone made, once the server has it (its copy has a
//               revision), to the signed-in account; quietly, once. Never an event opened from a
//               director link, so a co-director signed in here never becomes its owner.
//   linkAll     "Link this phone's events": every director key and captain code held here.
//   recoverHere "Get my events back": fresh device keys, kept where the phone keeps its own
//               (the director store's secure keys, the league codes). Leagues are run from a
//               browser, so the phone says so instead of keeping an operator key.
// Pure: every store and the api are passed in (tests/device-access.test.ts runs it in Node).
// Keys only ever go into the secure store and a request body; never a route, a log or a note.

import { isDeviceKey } from "@runout/domain/access";
import type { AccessKind, ClaimReply, RecoverReply, RecoveredThing } from "@runout/api/access-contract";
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
  return parts.length ? parts.join(" ") : "Nothing on this phone to link.";
}

/** "Link this phone's events": each own key and captain code held here, one at a time. */
export async function linkAll(deps: PhoneAccessDeps): Promise<{ ok: boolean; message: string }> {
  const asks: [AccessKind, string, string][] = [
    ...(await deps.events()).filter((e) => e.rev > 0).map((e) => ["event", e.id, e.key] as [AccessKind, string, string]),
    ...(await deps.teams.list()).filter((t) => t.captainCode).map((t) => ["team", t.teamId, t.captainCode as string] as [AccessKind, string, string]),
  ].filter(([, , key]) => !isDeviceKey(key));
  const s = { linked: 0, already: 0, taken: 0, failed: 0 };
  for (const [kind, id, key] of asks) {
    const r = await deps.api.post<ClaimReply>("/access/claim", { kind, id, key }, { auth: "required" });
    if (r.ok) {
      s[r.data.status === "claimed" ? "linked" : "already"]++;
      await mark(deps.notes, LINKED(kind, id));
    } else if (r.code === "not-signed-in" || (r.code === "conflict" && r.field === "account")) return { ok: false, message: r.message };
    else if (r.code === "conflict") s.taken++;
    else s.failed++;
  }
  return { ok: s.failed === 0, message: linkMessage(s) };
}

export function recoverMessage(r: { events: number; teams: number; leagues: number; missed: number }): string {
  const got = [r.events && words(r.events, "event", "events"), r.teams && words(r.teams, "team", "teams")].filter(Boolean) as string[];
  const parts: string[] = [];
  if (got.length) parts.push(`Got back ${got.join(" and ")} on this phone.`);
  if (r.missed) parts.push(`${words(r.missed, "event", "events")} couldn't be loaded just now. Try again in a moment.`);
  if (r.leagues) parts.push(`Your ${r.leagues === 1 ? "league runs" : `${r.leagues} leagues run`} from a browser: sign in there and tap Get my events back.`);
  return parts.length ? parts.join(" ") : "Nothing is linked to your account yet. Link events from the phone or browser that has them.";
}

export type Recovered = { ok: true; message: string; events: RecoveredThing[]; teams: RecoveredThing[] } | { ok: false; message: string };

/** "Get my events back" on this phone. */
export async function recoverHere(deps: PhoneAccessDeps): Promise<Recovered> {
  const r = await deps.api.post<RecoverReply>("/access/recover", { device: "phone", deviceId: await note(deps.notes, DEVICE_ID) }, { auth: "required" });
  if (!r.ok) return { ok: false, message: r.message };
  if (r.data.deviceId) {
    try {
      await deps.notes.setItem(DEVICE_ID, r.data.deviceId);
    } catch {
      // Not kept: the next recovery adds a device instead of replacing this one's keys.
    }
  }
  const heldEvents = await deps.events();
  const heldTeams = await deps.teams.list();
  const events: RecoveredThing[] = [];
  const teams: RecoveredThing[] = [];
  let missed = 0;
  let leagues = 0;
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
    } else if (t.kind === "league") leagues++;
  }
  return { ok: true, message: recoverMessage({ events: events.length, teams: teams.length, leagues, missed }), events, teams };
}
