# 0020: Two players with the same name need a note to tell them apart

- **id:** 0020
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** medium
- **status:** proposed

## Context

UI QA found that the same name could be added to a lives event two or three times (#166). The draw, the live view and the bar's board show players by name alone, so nobody could tell who was at which table, and a result could be reported against the wrong player. The issue asks that a near-duplicate (case, spaces) be caught, and that the board show something to tell two people apart if the director keeps both. It doesn't say exactly which names count as the same, or what happens on the public sign-up.

## Decision

- **What counts as the same name** (`packages/domain/src/names.ts`, `nameKey`): two names are the same once both are put in Unicode NFKC form, hidden characters are dropped (zero-width marks, bidi controls, control characters, variation selectors, the soft hyphen: the #159 list and a few more), runs of space become one space, the ends are trimmed, letters from Cyrillic and Greek that are drawn exactly like a Latin letter are read as that letter, and case is folded (so "ß" matches "SS"). Accents still count: "José" and "Jose" are different names. This form is only used to compare. What's stored is the name as typed, tidied (NFC, runs of space as one, trimmed).
- **The director's add, a late add, and MCP `add_player`:** a name that matches someone on the player list (eliminated players included, removed players not) is refused with "Alex Smith is already on the player list. If this is someone else, add a note to tell them apart." The Players tab says this under the Name field as the director types and shows a "Note to tell them apart" field. With a note, the player is stored and shown as "Alex Smith (blue shirt)". The same note twice is still the same name.
- **Adding sign-ups to the player list** (Sign-ups tab, MCP `add_registrations`): a sign-up whose name is already on the list, or on an earlier sign-up in the same batch, is never dropped quietly. "Add N to the player list" adds the others and says how many are held back; each held one gets the same note field on its row. The rule (`addRegistrations`) refuses the whole batch if one clashes and has no note, so no caller can lose a sign-up by accident.
- **The public sign-up** (server route): a name that matches a *confirmed* sign-up from another phone is refused, before anything is written, with "Someone named Ann Lee has already signed up. Add your last initial or a nickname so the host can tell you apart." The same phone is still answered "listed", as before. Waitlisted names are not compared, because they aren't on the public page and a refusal would tell a stranger that name is waiting.
- **The save route** (`refuseSameNames` in `packages/domain/src/save.ts`): under the event's lock the server reads the stored copy's players (id and name only) and refuses, as 400 invalid on `event.players`, a copy where two players' names match and at least one of them is new or renamed since the stored copy. Names that were already shared in the stored copy are left alone, so an event saved before this rule (like staging's `ek8tfa3k`) can still be saved and run on the night.
- **Team events:** `validateTeam` already refused a team name or a player listed twice; it now compares with the same `nameKey`. The save route leaves team events to it.

## Alternatives

- **Ask "Add another?" and keep two identical names.** The issue's first suggestion. Rejected: the board would still show two identical names, which is the actual problem.
- **Add a number suffix automatically ("Alex Smith 2").** Rejected: a number tells nobody at the table who is who. A note the director picks (last initial, nickname, shirt) does.
- **A separate note field on the player, shown beside the name.** Rejected for now: every screen that shows a name (draw, live view, board, standings, the mobile scaffold) would need to learn it. Putting the note in the name works everywhere today with no data change. If a later screen needs the bare name, the note is always the last bracketed part.
- **Refuse any save that holds two same names.** Rejected: an event already stored that way could never be saved again, which on the night would stop the director recording results.
- **A full Unicode confusables table (UTS #39).** Not without a new package. The short Cyrillic and Greek table covers what a keyboard layout or a paste most often brings in. Other look-alikes (for example Cherokee or mathematical letters NFKC doesn't fold) are not caught.
- **A database constraint.** No migration (the rule lives in the repo, per [0006](0006-logic-in-repo.md)); the old `save_tournament` and `register_player` functions don't check names. They're what runs until the server route has its login on each environment, so until then the app's own checks are the only guard.

## Consequences

- No migration, no new package. The save reads a little more under the lock (each stored player's id and name).
- A player stored as "Alex Smith (blue shirt)" is one name everywhere: the director can't take the note off later without removing and re-adding the player (before the start).
- The old path (`save_tournament`, `register_player`) doesn't check names, so a device on an old app version, or the old sign-up function, can still store a same name; the next add on a new app version, and the Sign-ups tab, still catch it.
- Watch: if directors find the sign-up refusal unfriendly (for example a family where two people share a name and sign up from one phone, which is answered "listed"), revisit.

## Links

- Issue #166 (UI QA audit, Dec 13)
- #159 (hidden characters in names)
- [0006](0006-logic-in-repo.md) (business logic in the repo)
