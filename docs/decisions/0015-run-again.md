# 0015: What "Run again" copies, and what it leaves behind

- **id:** 0015
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** medium
- **status:** proposed

## Context

Issue #256 (journey J7) lets a director make next week's lives event from last week's with one tap, and offers last week's players to add in one tap. The issue lists what to copy and what not to. A few edges weren't spelled out: sign-up spots, the paid flag, team events, and where the link between the two events is kept.

## Decision

- **Copied, as stored:** name, tables, entry fee, house cut, 1st-place split and the deposit note. The values go into `createTournament` unchanged, so the payout maths is the same. Date is old date plus 7 days, or today if that's later (or today if the old event has no date).
- **New:** id, seed and director key, like any new event. No players, matches, draws, results, sign-ups or paid amounts. Sign-ups start closed.
- **Spots are not copied (medium).** The spot limit lives in the database's sign-up settings, not in the event the phone keeps. Copying it would need the old event's key and a connection, and the new event has to exist in the database first, which breaks "works offline". The director sets spots when opening sign-ups, as today.
- **Lives (as the issue says):** every player added from the list gets lives from the current chart for their current rating (`livesForRating`), the same as adding them by hand. An unrated player gets the chart's 3. Last week's lives, including any hand changes, aren't carried over. Carrying them forward would be a game rule change, so it is Sunny's call, not part of this PR.
- **Paid (small):** players added from the list start as not paid. Last week's payment isn't this week's.
- **Lives tournaments only (small):** team events have their own setup and no Run again.
- **Duplicate names (small):** a name counts as taken when it matches after trimming, collapsing spaces and ignoring case, the rule #166 suggests. The list and "Add all" skip taken names. #166's own fix in `addPlayer` is separate.
- **Where the link lives (small):** the phone stores `runout:again:<new id>` = old id in its own storage. Nothing about the old event goes into the new event or to the database. The list reads the old event from this phone each time, so it disappears if that event is gone from the phone.

## Alternatives

- Copy spots by asking the server for last week's settings: needs a connection and the old key, and a second save after the new event reaches the database. Left for later if directors ask.
- Give players last week's starting lives (an earlier version of this PR did that for unrated players): it keeps a beginner's extra lives, but it changes how lives are given, which #256 doesn't ask for. If wanted, it goes to Sunny as its own decision.
- Store the list inside the new event: it would be published with the director's private copy and carry last week's names along forever.

## Consequences

- The director sets spots again on the new event's Sign-ups tab.
- If the PM or Sunny wants spots copied, it is a small follow-up in `apps/events/lib/repeat.ts` that runs once the new event has saved.

## Links

- Issue #256, journeys plan J7
- #166 (duplicate names), #85 (edit name and date after creation)
