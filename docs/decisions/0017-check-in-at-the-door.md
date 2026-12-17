# 0017: Check-in at the door: what "here" is, when Start asks, double taps, and building before #165

- **id:** 0017
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

Issue #252 (journey J3 in the PM's Dec 16 plan) adds a check-in view off the Sign-ups tab and a confirm on Start. The issue settles the main lines; a few smaller choices came with building it. The plan said #165 (counts of sign-ups not yet added, and header wording) should land first or together, and #165 is open with no pull request.

## Decision

- **"Here" is "in the player list".** A confirmed sign-up is checked in when a player carries its `registrationId`, as the issue says. Nothing new is stored: no device flag, no column, no migration. The director's saved copy already holds the player list, so check-ins save, sync and undo like any other change, offline included.
- **One copy of the sign-up list.** The list the Sign-ups tab reads is now held by the director page (`useRegistrations` in `lib/use-registrations.ts`, the hook #137 added; merge rehearsal note: #264 had its own `useSignupList`, folded into it), so the Sign-ups tab, check-in and Start see the same copy. It is still read every 6 seconds on the Sign-ups tab, as before, and now also once when the Players tab opens before the start. A failed read keeps the last list on screen (that is what makes check-in work offline), except "the sign-up script isn't on this database", which still shows over an earlier list. The list stays in memory only: phones and emails are never saved on the device.
- **The Players tab reads the list only once the event is in the database** (its first save has landed). Before that the read would be refused as a wrong key, and the tab stops asking for the rest of the visit after a wrong-key answer.
- **Start reads the list again before deciding** (someone may have signed up since the last read), waits at most 4 seconds for it, and otherwise goes by the last list read. With no list ever read (offline from the start, or no database) it starts as it always has. The confirm is an inline card in place of the Start button, with the issue's words: "5 signed up but not checked in. Start without them?", "Start", "Back to check-in". The count in it stays live, so checking someone in from another tab updates it.
- **Double taps.** Two taps on the same row less than 700 ms apart are one tap: the second neither undoes the check-in nor repeats it. A deliberate second tap after that undoes it, as the issue's step 6 asks. Checking in someone already here changes nothing, so a tap racing an "Add all" never adds a player twice.
- **Search** ignores case and accents and matches any part of the name, as the follow-a-player picker (#253) does, plus a few letters Unicode doesn't split (ø, ł, đ, æ, ß and the like).
- **What a row shows:** the name in full (wrapping, never cut), "Fargo 640" or "No rating", and lives (the player's own once here, the chart's before). No phone, email or Fargo ID. Here rows have a "Here" pill (colour is never the only sign) and the existing Paid/Not paid button.
- **Walk-ins:** "Add a walk-in" opens the Players tab with the name field focused; the check-in view stays open for when the director comes back. After the start the same button reads "Add a late player" and the rows are locked with a line saying check-in is closed.
- **Focus.** Opening check-in (from the Sign-ups button or "Back to check-in") puts keyboard focus on the "N of M here" count; "Back to sign-ups" returns it to the button that opened check-in. When the Start confirm opens, focus goes to "Back to check-in", the choice that loses nothing, so a second Enter can't start without the missing players. Escape closes the confirm, stays on the Players tab and puts focus back on Start.
- **Building before #165.** #252 doesn't need #165's code: its count ("6 of 14 here") and confirm come from the same `registrationsToAdd` that "Add all" already uses. Wording follows #165's direction (sign-ups are "signed up", the player list is "players"), and the header's "N signed up" line that #165 wants renamed is left as it is for #165. The Players tab gets no new hint line; that is #165's.

## Alternatives

- **A "checked in" flag separate from the player list** (on the device, or a column): two sources of truth for one fact, and a migration for the column. The issue says "here" means on the player list.
- **Polling the list on the Players tab too:** one more server read every 6 seconds per director phone during setup, for a warning that only matters at the moment of Start. One read on opening the tab plus one at Start does the job.
- **The browser's own confirm dialog for Start:** can't be styled, can't hold "Back to check-in", and Playwright has to dismiss it blind.
- **Ignoring a second tap until the save lands:** saves are local and instant; the risk is a fast double tap on a phone, which a short guard covers.

## Consequences

- Start can now take up to 4 seconds on a stalled connection ("Checking sign-ups" on the button). On a working connection it is one quick read.
- The Players tab makes one sign-up read when opened before the start. The sign-ups route already takes a read every 6 seconds from the Sign-ups tab, so this is well inside its limits.
- New wording on a director screen; no public text changes.
- If #165 renames "signed up" or "sign-ups", the strings to follow are `hereLabel` and `startWithoutMessage` in `packages/domain/src/signup.ts` and the labels in `components/checkin.tsx`.

## Links

- Issue #252; issue #165; journeys plan J3 (`/mnt/project-files/runout/journeys/PLAN.md`)
