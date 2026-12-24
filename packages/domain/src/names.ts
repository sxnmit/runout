// Telling player names apart (#166). Pure functions, no I/O. The draw, the
// live view and the bar's board show players by name alone, so two players
// whose names look the same cannot be told apart at the table, and a result
// can be reported against the wrong one. Every way a name joins an event (the
// director's add, a late add, adding sign-ups to the player list, the MCP
// add_player tool, the public sign-up, and the save route that stores the
// director's copy) asks the same question here. Decision record:
// docs/decisions/0023-same-name-players.md.

// Runs of spaces, tabs, line breaks and the Unicode spaces become one space.
// The same list as signup.ts's cleanName: what is stored keeps any other
// character as it was typed.
const SPACES = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

// What draws a gap when names are compared: every Unicode White_Space
// character (the list above, plus U+0085 and any the list leaves out), the
// Hangul fillers U+115F, U+1160, U+3164 and U+FFA0, and the Braille blank
// U+2800. These look like a space on the board, so in a name key they are a
// space, not dropped: "Ann" + U+2800 + "Lee" draws as "Ann Lee" and gets its
// key. Turned into a space before hidden characters are dropped below, since
// the fillers are also Default_Ignorable_Code_Points.
const BLANKS = /[\p{White_Space}\u115f\u1160\u2800\u3164\uffa0]+/gu;

// What shows as nothing, or changes nothing a reader sees: control characters
// (Cc: C0, DEL, C1), every Unicode Default_Ignorable_Code_Point (the soft
// hyphen, the joiners and other zero-width marks, bidi marks, overrides and
// isolates, the word joiner and invisible operators, every variation
// selector, the tag characters U+E0000 to U+E0FFF, the byte-order mark) and
// every format character (Cf: the U+FFF9 to U+FFFB interlinear marks, the
// shorthand format controls U+1BCA0 to U+1BCA3 and the like). Dropped from a
// name before it is compared, so a pasted hidden character never makes one
// name look like two. It holds every character the public form's own check
// refuses (signup.ts isHidden, #159), so a name that check lets through is
// still compared without its hidden characters. The blanks above (Hangul
// fillers, the Braille blank, U+0085) are read as a space before this runs;
// U+2800 stays on the list so nothing here depends on that order.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;

// What the public form refuses in a name (signup.ts isHidden and
// hasHiddenCharacter, #159): controls, bidi marks, embeddings, overrides and
// isolates, the zero-width space, the byte-order mark and a lone surrogate.
// A note holding one is refused too, since it can flip or hide the name the
// board shows.
const REFUSED_IN_NOTE =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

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
 * ligatures and the like count as the plain letter), blank-drawing characters
 * read as a space, hidden characters dropped, runs of space as one, trimmed,
 * look-alike letters from other alphabets read as the Latin letter, and case
 * folded (so "ß" and "SS" match).
 * Accents are kept: "José" and "Jose" are different names. Never stored.
 */
export function nameKey(name: string): string {
  // Blanks first, so a tab, a line break or a blank-drawing character between
  // two words still parts them, as it does on the board.
  const plain = name.normalize("NFKC").replace(BLANKS, " ").replace(INVISIBLE, "").replace(/ +/g, " ").replace(/^ | $/g, "");
  // Case first, then look-alikes: upper case turns a small Cyrillic or Greek
  // letter into its capital, so a Cyrillic "Vera" in small letters and the
  // same name capitalised reach the table the same way and get one key.
  const folded = plain
    .toUpperCase()
    .replace(CAPITALS, (c) => LOOK_ALIKE_CAPITALS[c] ?? c)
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

// A note as it goes into the name: tidied like a name, its own brackets taken off.
const noteText = (note: string): string => tidyName(note).replace(/^\((.*)\)$/, "$1").trim();

/** What the director is told when a note holds only hidden characters, or a mark that can flip or hide it. */
export const NOTE_HIDDEN_MESSAGE = "That note has a hidden character. Try typing it instead of pasting it.";

/**
 * Why a note can't be used, or null when it can (or is empty). A note made
 * only of hidden characters would show as "Alex Smith ()" while counting as
 * a note, and a bidi mark or override can flip the name on the board, so both
 * are refused, the second the way the public form refuses them in a name.
 */
export function noteProblem(note = ""): string | null {
  const t = noteText(note);
  if (t === "") return null;
  return nameKey(t) === "" || REFUSED_IN_NOTE.test(t) ? NOTE_HIDDEN_MESSAGE : null;
}

/**
 * A name with the director's note to tell two people apart, as the board
 * shows it: "Alex Smith (blue shirt)". The note is tidied like a name; an
 * empty note leaves the name as it is.
 */
export function withNote(name: string, note = ""): string {
  const n = tidyName(name);
  const extra = noteText(note);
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

/** True when `message` is the public sign-up's same-name refusal, so the form can show it by the Name field. */
export const isSameNameSignupMessage = (message: string): boolean =>
  message.startsWith("Someone named ") && message.endsWith(sameNameSignupMessage("").slice("Someone named ".length));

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
