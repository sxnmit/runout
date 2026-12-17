# 0030: Same names at the door and in quick-add

- **id:** 0030
- **date:** 2026-12-17
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

#278's save rule, under the event lock, refuses two players with the same name before the start unless a note tells them apart. Check-in at the door (#264) and quick-add of last time's players (#266) can both add a name that's already listed, and no single pull request has the names rule, check-in and quick-add together.

## Decision

- No "add anyway" without a note. At the door, the director's way past is the same "Note to tell them apart" field as on the Sign-ups tab, now also on check-in rows.
- Quick-add uses the one rule in `names.ts` and skips a name already listed. A different person with that name is added on the Players tab with a note.
- Built on the follow-up branch `agent/same-name-director-path`, based on `agent/merge-rehearsal-2`.
- Wording logged with it: the follow card after End early says "Play stopped early, prize split", "Finished 2nd of N", "Still in at the finish" or cancelled (0016 on its branch); the summary after End early says "play stopped early, prize split between A, B and C" or "cancelled" (0015 on its branch).

## Alternatives

- **An "add anyway" button:** the save rule would refuse it anyway, and two identical names confuse the board.

## Consequences

- One rule for same names everywhere a director adds a player.

## Links

- #278, #264, #266; branch `agent/same-name-director-path`
