// Player sign-up rules. Pure functions, no I/O. The one copy of the input
// checks and of the rule that decides a sign-up: the form checks with them
// before anything is sent, and the server's sign-up route (logic migration
// slice 3B, docs/decisions/0006-logic-in-repo.md) checks and decides with them.
// register_player (packages/db/supabase/migrations/0002_signups.sql) still
// holds its own copy until slice 3's close-out revokes it.

import { addPlayer, livesForRating, removePlayer, type Tournament } from "./engine.ts";
import { findSameName, sameNameSignupMessage, tidyName } from "./names.ts";

export type RegistrationStatus = "confirmed" | "waitlisted" | "withdrawn";

/** What a player types on the sign-up page. */
export type SignupInput = {
  name: string;
  /** Required. Private: only the director sees it. A returning player is found by it. */
  phone: string;
  /** Optional, "" when not given. Private like the phone. */
  email: string;
  fargoRating: number | null;
  /** League skill level, 1 to 9. */
  skill: number | null;
  /** Fargo's player number, as typed. Kept on this registration only; the director sees it. */
  fargoId: string;
};

/** One player's sign-up for one event, as the director sees it. */
export type Registration = {
  id: string;
  playerId: string;
  name: string;
  /** The phone and email as typed for this event. */
  phone: string;
  email: string | null;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
  status: RegistrationStatus;
  /** When the player signed up, in milliseconds since 1970. */
  at: number;
  /**
   * When the player cancelled this sign-up themselves, in milliseconds since
   * 1970. Null when they did not (still on the list, or the director removed
   * them). Missing from a database without 0011_signup_codes.sql.
   */
  cancelledAt?: number | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Exactly what register_player accepts: digits, plain spaces and ( ) + . -
const PHONE_CHARS = /^[0-9 ()+.-]+$/;
const digitsIn = (s: string) => s.replace(/\D/g, "");

/**
 * The phone with plain spaces taken off both ends, as the database's btrim
 * does. Other whitespace, like a non-breaking space or a newline, is left in,
 * so the form refuses it just as the database would.
 */
export const trimPhone = (s: string) => s.replace(/^ +| +$/g, "");

/**
 * A plain email address. One with a control or hidden character (the same
 * list as a name's, below) is refused: Postgres cannot store a NUL at all, and
 * the director's list would show the others as nothing.
 */
export const isEmail = (s: string) => {
  const t = s.trim();
  return EMAIL.test(t) && t.length <= 120 && !hasHiddenCharacter(t);
};
export const isPhone = (s: string) => {
  const t = trimPhone(s);
  const n = digitsIn(t).length;
  return PHONE_CHARS.test(t) && t.length <= 30 && n >= 10 && n <= 15;
};

/**
 * One form of a phone number however it is typed, so "(416) 555-0102" and
 * "+1 416 555 0102" find the same player. A leading 1 on an 11-digit number is
 * the North American country code and is dropped. The database's
 * public.phone_key does the same.
 */
export const phoneKey = (phone: string): string => {
  const d = digitsIn(phone);
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
};

// Runs of spaces, tabs, line breaks and the Unicode spaces become one space.
// The same list as the team sign-up's cleanName (PR #80); unlike JavaScript's
// \s it leaves out the byte-order mark, which is refused below instead.
const SPACES = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

/**
 * A name as it is stored: Unicode NFC (so one name typed two ways is stored
 * one way), inner runs of space collapsed to one, trimmed.
 */
export const cleanName = (s: string) => s.normalize("NFC").replace(SPACES, " ").replace(/^ +| +$/g, "");

// Control characters, and the marks that reorder or hide text (bidi overrides
// and isolates, zero-width space, byte-order mark). Shown on a public page they
// can make one name look like another. The same list as the team sign-up's
// (team_name_hidden in PR #80). The zero-width joiner is not on it: emoji are
// built with it.
const isHidden = (c: number) =>
  c <= 0x1f ||
  (c >= 0x7f && c <= 0x9f) ||
  c === 0x061c ||
  c === 0x200b ||
  c === 0x200e ||
  c === 0x200f ||
  (c >= 0x202a && c <= 0x202e) ||
  (c >= 0x2066 && c <= 0x2069) ||
  c === 0xfeff;

// Half of a surrogate pair with no other half: not a character at all, and
// stored as U+FFFD (the replacement character) if it ever reached the database.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * True when text, exactly as given, holds a control character (C0, DEL, C1),
 * a mark that reorders or hides text, or a lone surrogate. For any free text
 * a sign-up stores; a name is checked once cleaned (hasHiddenCharacters).
 */
export function hasHiddenCharacter(t: string): boolean {
  if (LONE_SURROGATE.test(t)) return true;
  // Every character on the list is a single UTF-16 unit, so char codes are enough.
  for (let i = 0; i < t.length; i++) if (isHidden(t.charCodeAt(i))) return true;
  return false;
}

/** True when a name, once cleaned, holds a character the public page should never show. */
export const hasHiddenCharacters = (s: string): boolean => hasHiddenCharacter(cleanName(s));

/** What the form and the server say about a name with a hidden character: it most often comes from pasting. */
export const HIDDEN_CHARACTER_MESSAGE = "That name has a hidden character. Try typing it instead of pasting it.";

/**
 * Problems as one message, each a sentence: the server's 400 and the old
 * action join them this way. A problem that is already a sentence keeps its
 * own full stop, so the form (which shows the first problem as written) and
 * the server say a one-sentence problem the same way and a two-sentence one
 * with the same punctuation.
 */
export const problemsMessage = (problems: string[]) => problems.map((p) => (/[.!?]$/.test(p) ? p : `${p}.`)).join(" ");

/** The longest name, in characters (code points, as Postgres's length() counts them, so an emoji is one). */
export const MAX_NAME_LENGTH = 60;

/** Returns a list of problems in plain language. Empty means the sign-up is valid. */
export function checkSignup(input: SignupInput): string[] {
  const problems: string[] = [];
  const name = cleanName(input.name);
  if (!name) problems.push("Enter your name");
  else if ([...name].length > MAX_NAME_LENGTH) problems.push("That name is too long");
  else if (hasHiddenCharacters(name)) problems.push(HIDDEN_CHARACTER_MESSAGE);
  // A phone is digits, plain spaces and ( ) + . - only (isPhone), so no
  // control or hidden character gets through; an email is checked for them
  // (isEmail). Both in the form's own words.
  const phone = trimPhone(input.phone);
  if (!phone) problems.push("Enter your phone number so the host can reach you");
  else if (!isPhone(phone)) problems.push("That does not look like a phone number");
  const email = input.email.trim();
  if (email && !isEmail(email)) problems.push("That does not look like an email address");
  if (input.fargoRating != null && !(Number.isInteger(input.fargoRating) && input.fargoRating >= 100 && input.fargoRating <= 999)) {
    problems.push("A Fargo rating is a number from 100 to 999");
  }
  if (input.skill != null && !(Number.isInteger(input.skill) && input.skill >= 1 && input.skill <= 9)) {
    problems.push("A league skill level is a number from 1 to 9");
  }
  const fargoId = input.fargoId.trim();
  if (fargoId && !/^\d{1,12}$/.test(fargoId)) problems.push("A Fargo ID is made of digits only");
  return problems;
}

/**
 * What a sign-up stores, once checkSignup has passed: the name cleaned, the
 * phone trimmed of plain spaces (as register_player's btrim does) with its
 * key, and the optional fields trimmed, null when blank.
 */
export type CleanSignup = {
  name: string;
  phone: string;
  phoneKey: string;
  email: string | null;
  fargoRating: number | null;
  skill: number | null;
  fargoId: string | null;
};

export function cleanSignup(input: SignupInput): CleanSignup {
  const phone = trimPhone(input.phone);
  return {
    name: cleanName(input.name),
    phone,
    phoneKey: phoneKey(phone),
    email: input.email.trim() || null,
    fargoRating: input.fargoRating,
    skill: input.skill,
    fargoId: input.fargoId.trim() || null,
  };
}

/** The most sign-up rows one event takes, every status counted (register_player's limit). */
export const MAX_SIGNUP_ROWS = 400;

/** The largest sign-up the server reads, in bytes of request body. A full sign-up is well under 1,000. */
export const MAX_SIGNUP_BYTES = 4_096;

/** True when the event's public status says it is past setup: sign-ups are shut and the player list is locked. */
export const hasStarted = (status: unknown) => status !== "setup";

/** What the rule needs to know about an event, read with its sign-up settings locked. */
export type SignupState = {
  /** The event's sign-up settings, or null when it has never taken sign-ups (or does not exist). */
  settings: { open: boolean; cap: number | null } | null;
  /** The status in the event's public copy ("setup" until it starts). */
  status: unknown;
  /** Sign-ups for the event, every status counted. */
  rows: number;
  /** Confirmed sign-ups. */
  confirmed: number;
  /** This phone's sign-up for this event, if it has one. */
  existing: { status: RegistrationStatus } | null;
  /**
   * The names of the event's confirmed sign-ups, this phone's own left out.
   * Only names anyone can already read on the register page, so a refusal
   * for the same name tells nobody anything new. Not read by register_player.
   */
  confirmedNames?: string[];
};

/**
 * The refusals, in register_player's words. The server sends them as written
 * (refusalMessage) and the page shows them, so they match what players read
 * today word for word. One exception: a finished event (status "done") is
 * told it is over, in the join page's words (#197), where register_player
 * still says "already started" until a migration changes it.
 */
export const SIGNUP_REFUSALS = {
  "not-open": "sign-ups are not open for this event",
  closed: "sign-ups are closed",
  started: "this tournament has already started",
  finished: "this event is over",
  full: "this event has reached its sign-up limit",
} as const;

export type SignupRefusal = keyof typeof SIGNUP_REFUSALS;

/**
 * What to do with a sign-up:
 * - refused: nothing is written. Checked in register_player's order: no
 *   settings, closed, started (finished when the event is done), then the
 *   400-row limit.
 * - listed: the phone already has a sign-up for this event that is not
 *   withdrawn. Nothing is written, and the answer never says whether that
 *   sign-up has a spot: whoever typed the phone may not be its owner.
 * - same-name: another phone has a confirmed spot under a name that looks
 *   the same as `name` (names.ts). Nothing is written; the player is asked to
 *   add an initial or a nickname, so the board can tell the two apart (#166).
 * - join: write a sign-up with `status`. `returning` when this phone had
 *   withdrawn: its row is reused and goes to the back of the line.
 */
export type SignupDecision =
  | { kind: "refused"; refusal: SignupRefusal }
  | { kind: "listed" }
  | { kind: "same-name"; existing: string }
  | { kind: "join"; status: "confirmed" | "waitlisted"; returning: boolean };

export function decideSignup(state: SignupState, name = ""): SignupDecision {
  if (!state.settings) return { kind: "refused", refusal: "not-open" };
  if (!state.settings.open) return { kind: "refused", refusal: "closed" };
  if (state.status === "done") return { kind: "refused", refusal: "finished" };
  if (hasStarted(state.status)) return { kind: "refused", refusal: "started" };
  if (state.rows >= MAX_SIGNUP_ROWS) return { kind: "refused", refusal: "full" };
  if (state.existing && state.existing.status !== "withdrawn") return { kind: "listed" };
  const same = findSameName((state.confirmedNames ?? []).map((n) => ({ name: n })), name);
  if (same) return { kind: "same-name", existing: same.name };
  const { cap } = state.settings;
  const status = cap == null || state.confirmed < cap ? "confirmed" : "waitlisted";
  return { kind: "join", status, returning: state.existing !== null };
}

/** A refusal as the page shows it: register_player's words as a sentence, as @runout/api has always shown them. */
export const refusalMessage = (refusal: SignupRefusal) => {
  const s = SIGNUP_REFUSALS[refusal];
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;
};

/** What the sign-up page shows for a same-name decision. */
export const sameNameRefusal = (existing: string) => sameNameSignupMessage(existing);

/** Spots left for a cap, or null when there is no limit. */
export const spotsLeft = (cap: number | null, confirmed: number): number | null => (cap == null ? null : Math.max(0, cap - confirmed));

/** The confirmed registrations that are not in the tournament's player list yet. */
export const registrationsToAdd = (t: Pick<Tournament, "players">, registrations: Registration[]): Registration[] => {
  const added = new Set(t.players.flatMap((p) => (p.registrationId ? [p.registrationId] : [])));
  return registrations.filter((r) => r.status === "confirmed" && !added.has(r.id));
};

/**
 * Adds the given registrations to the player list, skipping any that are already
 * in it. Players are added unpaid: the director marks them paid at the door.
 * Someone with no Fargo rating starts on the default lives, for the director
 * to adjust after sizing them up. The phone and email stay in the database and
 * are never copied into the tournament.
 *
 * A sign-up whose name is already on the player list (or comes twice in the
 * batch) is refused like any add (SameNameError), unless `notes` gives it a
 * note by registration id. Nothing is added then, so check first with
 * sameNameSignups and add the others on their own.
 */
export function addRegistrations(t0: Tournament, registrations: Registration[], notes: Readonly<Record<string, string>> = {}): Tournament {
  // Sign-ups close at the start, as the director's Sign-ups tab shows. A player who
  // turns up after that is added by name as a late player (addPlayer), not from here.
  if (t0.status !== "setup") throw new Error("The player list is locked once the tournament starts");
  return registrationsToAdd(t0, registrations).reduce(
    (t, r) =>
      addPlayer(t, { name: r.name, note: notes[r.id], rating: r.fargoRating, lives: livesForRating(r.fargoRating), paid: false, registrationId: r.id }),
    t0,
  );
}

/**
 * A sign-up's private code: 32 lower-case hex characters, made by the
 * database when the sign-up is made. Whoever holds it can see and cancel that
 * one sign-up, so it travels only in a link's fragment (`#c=`), which browsers
 * never send to a server.
 */
export const isSignupCode = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{32}$/.test(s);

/** The code in a private sign-up link's fragment ("#c=<code>"), or null. */
export function signupCodeIn(hash: string): string | null {
  const code = new URLSearchParams(hash.replace(/^#/, "")).get("c");
  return isSignupCode(code) ? code : null;
}

/** The private link to one sign-up. */
export const signupLink = (origin: string, eventId: string, code: string) => `${origin}/join/${eventId}#c=${code}`;

/**
 * A player may cancel their own sign-up while it is on the list (confirmed or
 * waiting) and the tournament has not started. After the start only the
 * director changes the player list.
 */
export const canCancelSignup = (status: RegistrationStatus, started: boolean) => status !== "withdrawn" && !started;

/** Sign-ups the players cancelled themselves, most recent first. */
export const cancelledByPlayers = (registrations: Registration[]): Registration[] =>
  registrations
    .filter((r) => r.status === "withdrawn" && r.cancelledAt != null)
    .sort((a, b) => (b.cancelledAt ?? 0) - (a.cancelledAt ?? 0));

/**
 * Players in the list whose sign-up was cancelled by the player after the
 * director added them, by player id. The cancel never edits the event (the
 * director's device is the source of truth), so the director sees these
 * flagged and removes them with a tap.
 */
export function cancelledInList(t: Pick<Tournament, "players">, registrations: Registration[]): Map<string, Registration> {
  const cancelled = new Map(cancelledByPlayers(registrations).map((r) => [r.id, r]));
  const flagged = new Map<string, Registration>();
  for (const p of t.players) {
    const r = p.registrationId ? cancelled.get(p.registrationId) : undefined;
    if (r) flagged.set(p.id, r);
  }
  return flagged;
}

/**
 * The confirmed sign-ups not in the player list yet whose name is already on
 * it, or on an earlier sign-up in the same batch, in the order
 * addRegistrations would add them, each with the name it clashes with. The
 * Sign-ups tab adds the others and asks the director for a note for these.
 */
export function sameNameSignups(t: Pick<Tournament, "players">, registrations: Registration[]): { registration: Registration; existing: string }[] {
  const names: { name: string }[] = t.players.map((p) => ({ name: p.name }));
  const held: { registration: Registration; existing: string }[] = [];
  for (const r of registrationsToAdd(t, registrations)) {
    const same = findSameName(names, r.name);
    if (same) held.push({ registration: r, existing: same.name });
    else names.push({ name: tidyName(r.name) });
  }
  return held;
}

// ---------------------------------------------------------------------------
// The director's side (logic migration slice 4): opening and closing sign-ups,
// the cap, and confirm, waitlist or remove with promotion from the waiting
// list. set_signup, set_registration_status and promote_waitlist
// (0002_signups.sql) hold their own copy until slice 4's close-out revokes them.
// ---------------------------------------------------------------------------

export const REGISTRATION_STATUSES: readonly RegistrationStatus[] = ["confirmed", "waitlisted", "withdrawn"];

export const isRegistrationStatus = (s: unknown): s is RegistrationStatus => REGISTRATION_STATUSES.includes(s as RegistrationStatus);

/** The most spots a director may set (signup_settings.cap's check). No cap means no limit. */
export const MAX_CAP = 200;

/** True for a cap a director may set: null (no limit) or a whole number from 1 to MAX_CAP. */
export const isCap = (cap: unknown): cap is number | null => cap === null || (Number.isInteger(cap) && (cap as number) >= 1 && (cap as number) <= MAX_CAP);

/** What the settings route says about a cap it will not take, and about an open flag that is not true or false. */
export const CAP_MESSAGE = "Spots must be between 1 and 200, or no limit.";
export const OPEN_MESSAGE = "Say whether sign-ups are open.";
export const STATUS_MESSAGE = "A sign-up is confirmed, waitlisted or withdrawn.";
/** What a director is told about a sign-up id that is not one of this event's sign-ups. */
export const NO_SUCH_SIGNUP = "There is no such sign-up for this event.";

/** set_signup's refusal for a team event, in its words as a sentence. Team events take team requests, not sign-ups (slices 9 and 10). */
export const TEAM_SIGNUP_REFUSAL = "Sign-ups are for single-player events.";

/**
 * Null when a director may open, close or cap sign-ups for an event of this
 * kind (the `kind` in its public copy: absent for a lives tournament), or the
 * refusal. Only set_signup refused team events; the list and the status
 * changes never did, and do not now.
 */
export const settingsRefusal = (kind: unknown): string | null => (kind === "team" ? TEAM_SIGNUP_REFUSAL : null);

/** A waitlisted sign-up as promotion sees it: its id and when it joined the line, in microseconds since 1970 (the database's precision). */
export type InLine = { id: string; at: number };

/**
 * Who comes off the waiting list, as promote_waitlist decides: oldest first
 * (by when they joined the line, then by id, as the director's list orders
 * them), as many as there are free spots. No cap means every one. A cap at
 * or below the confirmed count frees nobody, and nobody is ever moved back
 * to the waiting list: lowering the cap only stops new people getting in.
 * Run after every settings change and every status change, under the event's
 * lock, so a spot is never given twice.
 */
export function toPromote(cap: number | null, confirmed: number, waiting: InLine[]): string[] {
  const free = cap == null ? waiting.length : cap - confirmed;
  if (free <= 0) return [];
  return [...waiting]
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, free)
    .map((w) => w.id);
}

// ---------------------------------------------------------------------------
// Check-in at the door (#252). "Here" means "in the player list": a confirmed
// sign-up is checked in when a player in the tournament carries its
// registrationId. Nothing new is stored and nothing reaches the database but
// the director's own saved copy, which already holds the player list.
// ---------------------------------------------------------------------------

// Letters that Unicode does not split into a base letter and an accent, folded by hand
// so "Bjørn" is found by "bjorn" and "Łukasz" by "lukasz".
const FOLD: Record<string, string> = { ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss", ı: "i" };

/** Text as search compares it: accents dropped, lower case, runs of space as one, trimmed. */
export const foldForSearch = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[øłđðþæœßı]/g, (c) => FOLD[c] ?? c)
    .replace(/\s+/g, " ")
    .trim();

/** True when the query is empty or is found anywhere in the name, ignoring case and accents. */
export const nameMatches = (name: string, query: string): boolean => {
  const q = foldForSearch(query);
  return q === "" || foldForSearch(name).includes(q);
};

/** One sign-up as the check-in list shows it. Only the name, rating and lives: no phone, email or Fargo ID. */
export type CheckInRow = {
  registrationId: string;
  name: string;
  fargoRating: number | null;
  /** The player's lives once here, or the lives the chart gives before. */
  lives: number;
  status: RegistrationStatus;
  /** In the player list. */
  here: boolean;
  /** The player made from this sign-up, once here. */
  playerId: string | null;
  paid: boolean;
};

const byName = (a: CheckInRow, b: CheckInRow) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || (a.registrationId < b.registrationId ? -1 : a.registrationId > b.registrationId ? 1 : 0);

/**
 * The check-in list: confirmed sign-ups sorted by name, and the waiting list in its line
 * order, each narrowed to names that match the query. Withdrawn sign-ups are never in it.
 */
export function checkInRows(
  t: Pick<Tournament, "players">,
  registrations: Registration[],
  query = "",
): { confirmed: CheckInRow[]; waiting: CheckInRow[] } {
  const row = (r: Registration): CheckInRow => {
    const player = t.players.find((p) => p.registrationId === r.id);
    return {
      registrationId: r.id,
      name: r.name,
      fargoRating: player ? player.rating : r.fargoRating,
      lives: player ? player.lives : livesForRating(r.fargoRating),
      status: r.status,
      here: Boolean(player),
      playerId: player?.id ?? null,
      paid: player?.paid ?? false,
    };
  };
  const matching = registrations.filter((r) => nameMatches(r.name, query));
  return {
    confirmed: matching.filter((r) => r.status === "confirmed").map(row).sort(byName),
    waiting: matching
      .filter((r) => r.status === "waitlisted")
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(row),
  };
}

/** How many confirmed sign-ups are here, of how many. */
export function checkInCount(t: Pick<Tournament, "players">, registrations: Registration[]): { here: number; of: number } {
  const of = registrations.filter((r) => r.status === "confirmed").length;
  return { here: of - registrationsToAdd(t, registrations).length, of };
}

/** The count as the check-in view says it: "6 of 14 here". */
export const hereLabel = ({ here, of }: { here: number; of: number }) => `${here} of ${of} here`;

/** What Start asks when confirmed sign-ups have not been checked in. */
export const startWithoutMessage = (notHere: number) => `${notHere} signed up but not checked in. Start without them?`;

/** What a director is told when they try to check in a sign-up that is not confirmed. */
export const NOT_CONFIRMED_MESSAGE = "Only confirmed sign-ups can be checked in. Confirm them on the Sign-ups tab first.";

/**
 * Checks a confirmed sign-up in: the same add as "Add to players", so the player keeps the
 * sign-up's id, rating and the lives the chart gives. Already here: nothing changes, so a
 * second tap never adds them twice.
 *
 * A sign-up whose name is already on the player list is refused (SameNameError) unless
 * `note` tells them apart, the same rule and the same note as the Sign-ups tab's
 * "Add to players". checkInNeedsNote says which rows need one before the tap.
 */
export function checkIn(t: Tournament, registration: Registration, note = ""): Tournament {
  if (registration.status !== "confirmed") throw new Error(NOT_CONFIRMED_MESSAGE);
  if (t.players.some((p) => p.registrationId === registration.id)) return t;
  return addRegistrations(t, [registration], { [registration.id]: note });
}

/**
 * The player on the list a sign-up's name clashes with, when checking it in needs a note
 * first, or undefined. Not for a sign-up already here, or once the list is locked.
 */
export function checkInNeedsNote(t: Pick<Tournament, "status" | "players">, registration: Pick<Registration, "id" | "name">): { name: string } | undefined {
  if (t.status !== "setup" || t.players.some((p) => p.registrationId === registration.id)) return undefined;
  return findSameName(t.players, registration.name);
}

/**
 * Takes a check-in back before the start: the player made from the sign-up leaves the
 * player list. Not here: nothing changes. After the start the list is locked, as for
 * removing any player.
 */
export function undoCheckIn(t0: Tournament, registrationId: string): Tournament {
  if (t0.status !== "setup") throw new Error("Check-in is closed once the tournament starts. Add anyone else as a late player.");
  if (!t0.players.some((p) => p.registrationId === registrationId)) return t0;
  return t0.players.filter((p) => p.registrationId === registrationId).reduce((t, p) => removePlayer(t, p.id), t0);
}

/** Two taps on the same row closer than this are one tap: the second neither undoes nor repeats the first. */
export const REPEAT_TAP_MS = 700;

/** True when a tap on a row comes too soon after the last one on it to be a second, separate tap. */
export const isRepeatTap = (lastAt: number | undefined, now: number): boolean => lastAt != null && now - lastAt >= 0 && now - lastAt < REPEAT_TAP_MS;
