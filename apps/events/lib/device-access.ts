// Getting a director's, league operator's or captain's powers back in a new browser
// (docs/decisions/0041-get-my-events-back.md; the routes are @runout/api/access-contract).
//
//   autoLink   links what this browser made (an event after its first save, a league or team
//              right after it is made) to the signed-in account, once, quietly. Only things made
//              here: a co-director who opens a director link while signed in never becomes owner.
//   linkAll    "Link this browser's events": what this browser made, on the person's tap, with
//              a count of what happened. Anything else held here (an event opened from a
//              director link) comes back as `others`, each linked only by its own tap (linkOne)
//              under a plain warning: whoever links first owns it.
//   recoverHere "Get my events back": asks the server for fresh device keys and keeps each
//              where its own key would go, so the director list, leagues and teams show them.
//
// Pure: storage, the server client and the event loader are passed in, so node tests run it.
// Keys go only into this browser's storage and the request body; never a URL, a log or a message.

import { isDeviceKey } from "@runout/domain/access";
import type { AccessClient } from "@runout/api/access-client";
import { MAX_RECOVERED, type AccessKind, type DeviceView, type RecoveredThing } from "@runout/api/access-contract";

export type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What this browser holds: its events with their keys, its leagues and captain codes. */
export type Held = {
  events: { id: string; name: string; key: string }[];
  leagues: { id: string; name: string; key: string }[];
  teams: { teamId: string; leagueId: string; seasonId: string; name: string; captainCode?: string }[];
};

export type Deps = {
  kv: KV | null;
  /** A client with the signed-in token, or null when nobody is signed in. */
  client: () => Promise<AccessClient | null>;
  held: () => Held;
  /** Keeps an event's copy with this key in the director list; false when it couldn't (no copy, full). */
  keepEvent: (id: string, key: string) => Promise<boolean>;
  keepLeague: (league: { id: string; name: string; key: string }) => boolean;
  keepTeam: (team: { leagueId: string; seasonId: string; teamId: string; name: string; captainCode: string }) => boolean;
};

const MADE = (kind: AccessKind, id: string) => `runout:made-here:${kind}:${id}`;
const LINKED = (kind: AccessKind, id: string) => `runout:linked:${kind}:${id}`;
export const DEVICE_ID = "runout:access-device";

const get = (kv: KV | null, k: string) => {
  try {
    return kv?.getItem(k) ?? null;
  } catch {
    return null;
  }
};
const put = (kv: KV | null, k: string, v: string) => {
  try {
    kv?.setItem(k, v);
  } catch {
    // Full or blocked: the link is tried again next time.
  }
};

/** Notes that this browser made the thing, so autoLink may link it. */
export const markMadeHere = (kv: KV | null, kind: AccessKind, id: string) => put(kv, MADE(kind, id), "1");

/**
 * Links a thing this browser made to the signed-in account, once. Does nothing when nobody is
 * signed in (it is tried again next time), when it wasn't made here, or when it's done already.
 * Never throws and never tells the person anything: their key keeps working either way.
 */
export async function autoLink(deps: Pick<Deps, "kv" | "client">, kind: AccessKind, id: string, key: string): Promise<"linked" | "skipped" | "later"> {
  if (!get(deps.kv, MADE(kind, id)) || get(deps.kv, LINKED(kind, id)) || isDeviceKey(key)) return "skipped";
  const client = await deps.client();
  if (!client) return "later";
  const r = await client.claim(kind, id, key);
  // Taken (another account linked it first) or a wrong key: asking again won't change it.
  if (r.ok || r.code === "conflict" || r.code === "wrong-key") {
    put(deps.kv, LINKED(kind, id), "1");
    return r.ok ? "linked" : "skipped";
  }
  return "later";
}

/** Something held here that this browser didn't make: linked only by its own tap. Never carries a key. */
export type Other = { kind: AccessKind; id: string; name: string };
export type LinkSummary = { linked: number; already: number; taken: number; failed: number; message: string; others: Other[] };

/** Shown beside each thing this browser didn't make, before its own Link tap. */
export const OTHER_WARNING = "Not made on this browser. Whoever links it first owns it for good, so only link events you made, not ones a director link gave you.";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function linkMessage(s: Omit<LinkSummary, "message" | "others">): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const parts: string[] = [];
  if (s.linked) parts.push(`Linked ${s.linked} to your account.`);
  if (s.already) parts.push(`${n(s.already, "was", "were")} linked already.`);
  if (s.taken) parts.push(`${n(s.taken, "is", "are")} linked to another account. Their keys still work here.`);
  if (s.failed) parts.push(`${s.failed} couldn't be linked just now. Try again in a moment.`);
  return parts.length ? parts.join(" ") : "Nothing made on this browser to link.";
}

type Ask = { kind: AccessKind; id: string; name: string; key: string };

/** Every own key and captain code held here (device keys are owned already), not yet linked from here. */
function asksHere(deps: Pick<Deps, "kv" | "held">): Ask[] {
  const h = deps.held();
  return [
    ...h.events.map((e) => ({ kind: "event" as const, id: e.id, name: e.name, key: e.key })),
    ...h.leagues.map((l) => ({ kind: "league" as const, id: l.id, name: l.name, key: l.key })),
    ...h.teams.flatMap((t) => (t.captainCode ? [{ kind: "team" as const, id: t.teamId, name: t.name, key: t.captainCode }] : [])),
  ].filter((a) => !isDeviceKey(a.key));
}

type ClaimOutcome = "linked" | "already" | "taken" | "failed" | { error: string };

async function claimOne(deps: Pick<Deps, "kv">, client: AccessClient, a: Ask): Promise<ClaimOutcome> {
  const r = await client.claim(a.kind, a.id, a.key);
  if (r.ok) {
    put(deps.kv, LINKED(a.kind, a.id), "1");
    return r.data.status === "claimed" ? "linked" : "already";
  }
  if (r.code === "conflict" && r.field === "account") return { error: r.message };
  if (r.code === "conflict") {
    put(deps.kv, LINKED(a.kind, a.id), "1");
    return "taken";
  }
  return "failed";
}

/**
 * "Link this browser's events": what this browser made, one at a time, with no question (it is
 * theirs). Everything else held here is answered as `others`, for linkOne on its own tap.
 */
export async function linkAll(deps: Deps): Promise<LinkSummary | { error: string }> {
  const client = await deps.client();
  if (!client) return { error: "Sign in first." };
  const s = { linked: 0, already: 0, taken: 0, failed: 0 };
  const others: Other[] = [];
  for (const a of asksHere(deps)) {
    if (!get(deps.kv, MADE(a.kind, a.id))) {
      if (!get(deps.kv, LINKED(a.kind, a.id))) others.push({ kind: a.kind, id: a.id, name: a.name });
      continue;
    }
    const r = await claimOne(deps, client, a);
    if (typeof r === "object") return r;
    s[r]++;
  }
  return { ...s, message: linkMessage(s), others };
}

/** One thing this browser didn't make, on its own tap after OTHER_WARNING. */
export async function linkOne(deps: Deps, kind: AccessKind, id: string): Promise<{ ok: boolean; message: string }> {
  const client = await deps.client();
  if (!client) return { ok: false, message: "Sign in first." };
  const a = asksHere(deps).find((x) => x.kind === kind && x.id === id);
  if (!a) return { ok: false, message: "This browser no longer holds its key." };
  const r = await claimOne(deps, client, a);
  if (typeof r === "object") return { ok: false, message: r.error };
  const name = a.name || "It";
  if (r === "linked") return { ok: true, message: `${name} is linked to your account.` };
  if (r === "already") return { ok: true, message: `${name} was linked already.` };
  if (r === "taken") return { ok: false, message: `${name} is linked to another account. Its key still works here.` };
  return { ok: false, message: `${name} couldn't be linked just now. Try again in a moment.` };
}

export type Recovered = {
  events: (RecoveredThing & { kept: boolean })[];
  leagues: RecoveredThing[];
  teams: RecoveredThing[];
  message: string;
};

/** Said when a recovery hands back as many things as it can at once (MAX_RECOVERED). */
export const CAPPED = `Only the ${MAX_RECOVERED} most recently linked came back here; any older ones are still linked to your account.`;

export function recoverMessage(r: { events: number; leagues: number; teams: number; missed: number; capped?: boolean }): string {
  const parts = [
    r.events && plural(r.events, "event"),
    r.leagues && plural(r.leagues, "league"),
    r.teams && plural(r.teams, "team"),
  ].filter(Boolean) as string[];
  if (!parts.length) return r.missed ? "Your events couldn't be loaded here just now. Try again in a moment." : "Nothing is linked to your account yet. Link events from the phone or browser that has them.";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `Got back ${list} on this browser.${r.missed ? ` ${plural(r.missed, "event")} couldn't be loaded just now; try again in a moment.` : ""}${r.capped ? ` ${CAPPED}` : ""}`;
}

/** "Get my events back": fresh device keys for this browser, kept where their own keys would go. */
export async function recoverHere(deps: Deps): Promise<Recovered | { error: string }> {
  const client = await deps.client();
  if (!client) return { error: "Sign in first." };
  const r = await client.recover("browser", get(deps.kv, DEVICE_ID));
  if (!r.ok) return { error: r.message };
  if (r.data.deviceId) put(deps.kv, DEVICE_ID, r.data.deviceId);
  const h = deps.held();
  const events: Recovered["events"] = [];
  const leagues: RecoveredThing[] = [];
  const teams: RecoveredThing[] = [];
  let missed = 0;
  for (const t of r.data.things) {
    if (t.kind === "event") {
      // An event this browser already runs keeps its own copy and key (it may hold unsent changes).
      const here = h.events.find((e) => e.id === t.id && !isDeviceKey(e.key));
      const kept = here ? true : await deps.keepEvent(t.id, t.key);
      if (!kept) missed++;
      events.push({ ...t, kept });
    } else if (t.kind === "league") {
      if (!h.leagues.some((l) => l.id === t.id && !isDeviceKey(l.key))) deps.keepLeague({ id: t.id, name: t.name, key: t.key });
      leagues.push(t);
    } else if (t.leagueId && t.seasonId) {
      if (!h.teams.some((x) => x.teamId === t.id && x.captainCode && !isDeviceKey(x.captainCode))) {
        deps.keepTeam({ leagueId: t.leagueId, seasonId: t.seasonId, teamId: t.id, name: t.name, captainCode: t.key });
      }
      teams.push(t);
    }
  }
  const capped = r.data.things.length >= MAX_RECOVERED;
  const message = recoverMessage({ events: events.filter((e) => e.kept).length, leagues: leagues.length, teams: teams.length, missed, capped });
  return { events, leagues, teams, message };
}

/** What keepEventCopy needs: the server load (null when refused or unreachable) and this browser's copy. */
export type CopyDeps<T> = {
  fetch: (id: string, key: string) => Promise<{ t: T | null; rev: number } | null>;
  load: (id: string) => { t: T; key: string; undo: T[]; rev?: number; unsent?: boolean } | null;
  save: (saved: { t: T; key: string; undo: T[]; rev?: number; unsent?: boolean }) => boolean;
};

/**
 * Keeps a recovered event in this browser's director list under its new key. The key is checked
 * with the server first. A copy already held here (under this browser's older device key, say)
 * keeps everything it has, unsent changes and undo included, and only swaps the key, as the
 * phone's openWithKey does. Only an event with no copy here takes the server's copy.
 */
export async function keepEventCopy<T extends { id: string }>(deps: CopyDeps<T>, id: string, key: string): Promise<boolean> {
  const here = deps.load(id);
  if (here && here.key === key) return true;
  const loaded = await deps.fetch(id, key);
  if (!loaded) return false;
  if (here) return deps.save({ ...here, key });
  if (!loaded.t || loaded.t.id !== id) return false;
  return deps.save({ t: loaded.t, key, undo: [], rev: loaded.rev, unsent: false });
}

/** "Browser 3f2a (this browser)": the kind, a short code from its id so two alike can be told apart. */
export function deviceName(d: Pick<DeviceView, "id" | "kind">, hereId: string | null, hereWord: "browser" | "phone"): string {
  const word = d.kind === "phone" ? "Phone" : "Browser";
  const code = d.id.replace(/[^0-9a-f]/gi, "").slice(0, 4).toLowerCase();
  return `${word} ${code}${d.id === hereId ? ` (this ${hereWord})` : ""}`;
}

/** The path that opens a recovered thing. Never carries a key. */
export function openPath(t: RecoveredThing): string {
  if (t.kind === "event") return t.eventKind === "team" ? `/team/${encodeURIComponent(t.id)}` : `/t/${encodeURIComponent(t.id)}`;
  if (t.kind === "league") return `/leagues/${encodeURIComponent(t.id)}/manage`;
  return `/leagues/team/${encodeURIComponent(t.leagueId ?? "")}/${encodeURIComponent(t.seasonId ?? "")}/${encodeURIComponent(t.id)}`;
}

/** "Linked to your account: 3 events, 1 league and 1 team." */
export function ownedLine(owned: { kind: AccessKind }[]): string {
  const count = (k: AccessKind) => owned.filter((o) => o.kind === k).length;
  const n = (c: number, one: string) => `${c} ${one}${c === 1 ? "" : "s"}`;
  const parts = [count("event") && n(count("event"), "event"), count("league") && n(count("league"), "league"), count("team") && n(count("team"), "team")].filter(Boolean) as string[];
  if (!parts.length) return "Nothing is linked to your account yet.";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `Linked to your account: ${list}.`;
}
