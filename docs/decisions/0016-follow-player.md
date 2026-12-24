# 0016: Follow a player on the live view: what the card says, when it counts as a call, where it sits

- **id:** 0016
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

Issue #253 adds a "Follow a player" card to the public live view (journey J4 in the PM's Dec 16 plan). The issue gives the card's main lines and the acceptance criteria; a few smaller wording and behaviour choices came with building it.

## Decision

- **States and wording:** the issue's lines ("On table 3 vs Sam, now", "Up next vs Sam, 2nd in line", "Bye this round", "Waiting for the next draw", "Out, 7th of 18", "Winner"). Two more the issue didn't name: before the start, "Waiting for the round 1 draw" with starting lives ("3 lives"); a player the director has removed, "No longer in this event". The first match waiting reads "1st in line", for the same pattern every time. Lives read "2 lives left" or "1 life left", and nothing once out.
- **How it finished (added Dec 17, after the merge rehearsal):** the card reads the place from the standings, so it agrees with them however the event ended. A sole first place reads "Winner". After End early, everyone still in reads "Play stopped early, prize split". After a finish with a named result, the runner-up still in reads "Finished 2nd of N" and anyone else still in reads "Still in at the finish". A cancelled event reads "This event is cancelled" and never shows a table call. A test runs every ending over 25 events and checks that Winner only ever matches a sole first place.
- **Place when out:** the place the standings already give (latest out ranks highest), so the card and the standings never disagree.
- **Place in line:** the order `matchesWaiting` already uses, which is the order the engine calls matches to a free table.
- **What counts as a call:** the player goes onto a table in a match they weren't on that table for in the copy this page saw just before. The first copy after opening or reloading the page is never a call, and neither is picking a player who is already playing, so the title and buzz mean "this just happened".
- **What a call does:** the card gets the accent colours of the winner banner and its label changes to "You're up" (so colour isn't the only sign); the tab title becomes "Table 3: you're up" until that match leaves the table, then goes back; `navigator.vibrate(300)` once, only where the browser has it.
- **Where it sits:** in the page's normal flow, under the round heading and above the tables, not floating, so it can never cover the standings on a phone. It hides while a draw is being dealt on screen, so it doesn't give away the pairings before the deal; a call during the deal still changes the title.
- **Picker:** everyone entered, sorted by name, each row showing lives and the player's current line, so two people with the same name can be told apart; search ignores case and accents and matches any part of the name.
- **Focus:** picking a player moves keyboard focus to the card (it is not a tab stop otherwise); Stop following moves it to the "Follow a player" button; Cancel goes back to whichever of the two opened the picker. The picker rows draw their focus ring inside the row so the list's scroll edge can't cut it off.
- **Storage:** `localStorage` key `runout:follow:<event id>` holds the player's id, nothing else. Nothing is sent anywhere.

## Alternatives

- A sticky card pinned to the top while scrolling: on a 375 px phone it covers the tables and standings beneath it.
- Ringing a call on the first load when the player is already on a table: the tab title would say "you're up" on every reload during a long match.
- "Up next: 2nd in line for a table", the issue's wording, without the opponent. UI QA found that with two players of the same name the opponent is the one clue on the card for which one is followed, so the line names them, the same way "On table 3 vs Sam" does.

## Consequences

- The card's text is public wording on the live view, so the pull request carries `sunny-review`.
- The live view's restyle (design slice 4, #243) can move the card freely: it is one line in `live.tsx` and its styles are in `components/follow.css`.
- Push notifications on the phone app (v1 P8) are the native version and can reuse `followState` and `calledTo` from `packages/domain/src/follow.ts`.

## Links

- Issue #253; journeys plan J4
