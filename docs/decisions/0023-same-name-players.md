# 0023: Two players with the same name need a note to tell them apart

- **id:** 0023
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** medium
- **status:** proposed

## Context

UI QA found that the same name could be added to a lives event two or three times (#166). The draw, the live view and the bar's board show players by name alone, so nobody could tell who was at which table, and a result could be reported against the wrong player. The issue asks that a near-duplicate (case, spaces) be caught, and that the board show something to tell two people apart if the director keeps both. It doesn't say exactly which names count as the same, or what happens on the public sign-up.

## Decision

- **What counts as the same name** (`packages/domain/src/names.ts`, `nameKey`): two names are the same once both are put in Unicode NFKC form, characters that draw a blank gap are read as a space (every Unicode `White_Space` character, the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0, and the Braille blank U+2800, so "Ann" + U+2800 + "Lee" is "Ann Lee"), hidden characters are dropped (every Unicode `Default_Ignorable_Code_Point`, every format character `Cf` and control character `Cc`; that covers zero-width marks, bidi controls, every variation selector, tag characters, the U+FFF9 to U+FFFB interlinear marks and everything the public form's own #159 check refuses), runs of space become one space, the ends are trimmed, case is folded (so "ß" matches "SS", and a Cyrillic or Greek name matches itself in any case), and letters from Cyrillic and Greek that are drawn exactly like a Latin letter are read as that letter. Case is folded first, so a small Cyrillic letter reaches the look-alike table as its capital. Accents still count: "José" and "Jose" are different names. This form is only used to compare. What's stored is the name as typed, tidied (NFC, runs of space as one, trimmed).
- **The director's add, a late add, and MCP `add_player`:** a name that matches someone on the player list (eliminated players included, removed players not) is refused with "Alex Smith is already on the player list. If this is someone else, add a note to tell them apart." The Players tab says this under the Name field as the director types and shows a "Note to tell them apart" field. With a note, the player is stored and shown as "Alex Smith (blue shirt)". The same note twice is still the same name. A note made only of hidden characters (it would show as "Alex Smith ()") or holding a mark the public form refuses in a name (bidi marks, overrides, isolates, controls, the zero-width space; they can flip or hide the name on the board) is refused with "That note has a hidden character. Try typing it instead of pasting it."
- **Adding sign-ups to the player list** (Sign-ups tab, MCP `add_registrations`): a sign-up whose name is already on the list, or on an earlier sign-up in the same batch, is never dropped quietly. "Add N to the player list" adds the others and says how many are held back; each held one gets the same note field on its row. The rule (`addRegistrations`) refuses the whole batch if one clashes and has no note, so no caller can lose a sign-up by accident.
- **The public sign-up** (server route): a name that matches a *confirmed* sign-up from another phone is refused, before anything is written, with "Someone named Ann Lee has already signed up. Add your last initial or a nickname so the host can tell you apart." The same phone is still answered "listed", as before. Waitlisted names are not compared, because they aren't on the public page and a refusal would tell a stranger that name is waiting.
- **The save route** (`refuseSameNames` in `packages/domain/src/save.ts`): under the event's lock the server reads the stored copy's status and players (id and name only) and refuses, as 400 invalid on `event.players`, a copy where two players' names match and at least one of them is new or renamed since the stored copy. Names that were already shared in the stored copy are left alone, so an event saved before this rule (like staging's `ek8tfa3k`) can still be saved and run on the night. Whether it applies is judged by the stored copy's status, never the sent one's: a save that makes the event, or whose stored copy has any status other than "running" or "done" (setup, or anything else a hand-made save left), is checked whatever status it sends. So a refused setup copy can't get in by being started in the same save, and a made-up status ("Setup", "paused", none) can't skip the check. Only a save whose stored copy has started (running or finished) is saved with a same name rather than refused (see Consequences).
- **Team events:** `validateTeam` already refused a team name or a player listed twice; it now compares with the same `nameKey`. The save route leaves team events to it.

## Alternatives

- **Ask "Add another?" and keep two identical names.** The issue's first suggestion. Rejected: the board would still show two identical names, which is the actual problem.
- **Add a number suffix automatically ("Alex Smith 2").** Rejected: a number tells nobody at the table who is who. A note the director picks (last initial, nickname, shirt) does.
- **A separate note field on the player, shown beside the name.** Rejected for now: every screen that shows a name (draw, live view, board, standings, the mobile scaffold) would need to learn it. Putting the note in the name works everywhere today with no data change. If a later screen needs the bare name, the note is always the last bracketed part.
- **Refuse any save that holds two same names.** Rejected: an event already stored that way could never be saved again, which on the night would stop the director recording results.
- **A full Unicode confusables table (UTS #39).** Not without a new package. The short Cyrillic and Greek table covers what a keyboard layout or a paste most often brings in. Other look-alikes (for example Cherokee or mathematical letters NFKC doesn't fold) are not caught.
- **A database constraint.** No migration (the rule lives in the repo, per [0006](0006-logic-in-repo.md)); the old `save_tournament` and `register_player` functions don't check names. They're what runs until the server route has its login on each environment, so until then the app's own checks are the only guard.

## Consequences

- No migration, no new package. The save reads a little more under the lock (the stored copy's status and each stored player's id and name).
- A player stored as "Alex Smith (blue shirt)" is one name everywhere: the director can't take the note off later without removing and re-adding the player (before the start).
- The old path (`save_tournament`, `register_player`) doesn't check names, so a device on an old app version, or the old sign-up function, can still store a same name; the next add on a new app version, and the Sign-ups tab, still catch it.
- **A started event is not refused for a same name.** A tab still running an older app can add a late player whose name is already on the list. Once the event has started a player can't be removed, so refusing that copy would refuse every later save from that tab too (each copy still holds the player), results included, and the director would be stuck until a reload threw those results away. A board with two same names is the smaller harm. Nothing can rename a player: before the start the director can remove one and add them back with a note, but once the event has started the pair stays on the board until the event ends. So once the stored copy has started, the server saves what is sent as it is; the new app's own `addPlayer` still refuses the clash, and once stored the pair is left alone like any name already shared. Chosen in the fix round after review (Reviewer, PR #278).
- **The check follows the stored copy, so one old-app path can still stick.** A tab on an older app that adds a same name and starts the event while offline sends both in one save. The stored copy is still in setup, so that save is refused, and the tab can't remove a player from its started copy; it saves again only after a reload throws that copy away. This needs an older app and no connection from the add to the start; the new app refuses the add itself. Chosen in the second fix round (Backend QA, PR #278), to close the way round the check.
- Watch: if directors find the sign-up refusal unfriendly (for example a family where two people share a name and sign up from one phone, which is answered "listed"), revisit.

## Links

- Issue #166 (UI QA audit, Dec 13)
- #159 (hidden characters in names)
- [0006](0006-logic-in-repo.md) (business logic in the repo)
