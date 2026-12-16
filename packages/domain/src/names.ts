// Telling player names apart (#166). Pure functions, no I/O. The draw, the
// live view and the bar's board show players by name alone, so two players
// whose names look the same cannot be told apart at the table, and a result
// can be reported against the wrong one. Every way a name joins an event (the
// director's add, a late add, adding sign-ups to the player list, the MCP
// add_player tool, the public sign-up, and the save route that stores the
// director's copy) asks the same question here. Decision record:
// docs/decisions/0020-same-name-players.md.

// Runs of spaces, tabs, line breaks and the Unicode spaces become one space.
// The same list as signup.ts's cleanName.
const SPACES = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

// What shows as nothing, or changes nothing a reader sees: control characters
// (C0, DEL, C1), the soft hyphen, the joiners and other zero-width marks,
// bidi marks, overrides and isolates, the word joiner and invisible operators,
// Hangul fillers, variation selectors and the byte-order mark. Dropped from a
// name before it is compared, so a pasted hidden character never makes one
// name look like two (#159).
const INVISIBLE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;

// Capital letters from other alphabets that are drawn exactly like a Latin
// capital (Cyrillic and Greek), and small letters drawn exactly like a Latin
// small letter. Not every look-alike in Unicode: the ones a keyboard in
// another layout, or a paste from a chat, most often brings into a Latin name.
// Applied only to compare names, never to what is stored or shown. Written as
// escapes, since in this file the letters themselves would look Latin.
const LOOK_ALIKE_CAPITALS: Record<string, string> = {
  "\u0410": "A", "\u0412": "B", "\u0415": "E", "\u041a": "K", "\u041c": "M", "\u041d": "H", "\u041e": "O", "\u0420": "P", "\u0421": "C", "\u0422": "T", "\u0425": "X", "\u0405": "S", "\u0406": "I", "\u0408": "J", "\u04ae": "Y",
  "\u0391": "A", "\u0392": "B", "\u0395": "E", "\u0396": "Z", "\u0397": "H", "\u0399": "I", "\u039a": "K", "\u039c": "M", "\u039d": "N", "\u039f": "O", "\u03a1": "P", "\u03a4": "T", "\u03a5": "Y", "\u03a7": "X",
};
const LOOK_ALIKE_SMALL: Record<string, string> = {
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c", "\u0443": "y", "\u0445": "x", "\u0455": "s", "\u0456": "i", "\u0458": "j", "\u04bb": "h", "\u0501": "d", "\u051b": "q", "\u051d": "w", "\u03bf": "o",
};
const CAPITALS = new RegExp(`[${Object.keys(LOOK_ALIKE_CAPITALS).join("")}]`, "g");
const SMALL = new RegExp(`[${Object.keys(LOOK_ALIKE_SMALL).join("")}]`, "g");

/** A name as typed, tidied: Unicode NFC, runs of space as one, trimmed. What is stored. */
export const tidyName = (s: string): string => s.normalize("NFC").replace(SPACES, " ").replace(/^ +| +$/g, "");

/**
 * The form two names are compared in: Unicode NFKC (so full-width letters,
 * ligatures and the like count as the plain letter), hidden characters
 * dropped, runs of space as one, trimmed, look-alike letters from other
 * alphabets read as the Latin letter, and case folded (so "ß" and "SS" match).
 * Accents are kept: "José" and "Jose" are different names. Never stored.
 */
export function nameKey(name: string): string {
  // Spaces first, so a tab or line break between two words still parts them.
  const plain = name.normalize("NFKC").replace(SPACES, " ").replace(INVISIBLE, "").replace(/ +/g, " ").replace(/^ | $/g, "");
  const folded = plain
    .replace(CAPITALS, (c) => LOOK_ALIKE_CAPITALS[c] ?? c)
    .toUpperCase()
    .toLowerCase()
    .replace(SMALL, (c) => LOOK_ALIKE_SMALL[c] ?? c);
  return folded.normalize("NFKC");
}

/** True when two names would look the same on the board. */
export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);

/** The first of `people` whose name looks the same as `name`, if any. Entries with no name are skipped. */
export function findSameName<P extends { name: unknown }>(people: readonly P[], name: string): P | undefined {
  const key = nameKey(name);
  if (key === "") return undefined;
  return people.find((p) => typeof p.name === "string" && nameKey(p.name) === key);
}

/**
 * A name with the director's note to tell two people apart, as the board
 * shows it: "Alex Smith (blue shirt)". The note is tidied like a name; an
 * empty note leaves the name as it is.
 */
export function withNote(name: string, note = ""): string {
  const n = tidyName(name);
  const extra = tidyName(note).replace(/^\((.*)\)$/, "$1").trim();
  return extra ? `${n} (${extra})` : n;
}

/** What the director is told when the name they typed is already on the player list. */
export const sameNameMessage = (existing: string, withANote = false): string =>
  withANote
    ? `${existing} is already on the player list. Try a different note.`
    : `${existing} is already on the player list. If this is someone else, add a note to tell them apart.`;

/** What a player is told on the public sign-up when someone with the same name has a spot. */
export const sameNameSignupMessage = (existing: string): string =>
  `Someone named ${existing} has already signed up. Add your last initial or a nickname so the host can tell you apart.`;

/** Thrown by the rules that add a player when the name is already on the player list. */
export class SameNameError extends Error {
  /** The name already on the list, as it is shown. */
  readonly existing: string;
  constructor(existing: string, withANote = false) {
    super(sameNameMessage(existing, withANote));
    this.name = "SameNameError";
    this.existing = existing;
  }
}

/**
 * Names that more than one player shares, where at least one of those players
 * is new or renamed since `before` (the player list as it was stored). Names
 * that were already shared in `before` are left alone, so an event saved
 * before this rule existed can still be saved and run. Each shared name is
 * given once, as the first of its players shows it.
 */
export function newSameNames(before: readonly { id: unknown; name: unknown }[] | null, after: readonly { id: unknown; name: unknown }[]): string[] {
  const was = new Map<unknown, string>();
  for (const p of before ?? []) if (typeof p.name === "string") was.set(p.id, nameKey(p.name));
  const groups = new Map<string, { shown: string; changed: boolean; count: number }>();
  for (const p of after) {
    if (typeof p.name !== "string") continue;
    const key = nameKey(p.name);
    if (key === "") continue;
    const g = groups.get(key) ?? { shown: p.name, changed: false, count: 0 };
    g.count += 1;
    if (was.get(p.id) !== key) g.changed = true;
    groups.set(key, g);
  }
  return [...groups.values()].filter((g) => g.count > 1 && g.changed).map((g) => g.shown);
}
