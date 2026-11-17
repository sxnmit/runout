# Runout roadmap

This file is the board. It is the single place that says what is being built, what is next, and what is waiting on a decision.

**Where this is going:** one app that runs a pool tournament end to end. Sign-up and payments before the day, draws, brackets and table calls on the day, live scores for players and screens, and cameras that keep score so the director doesn't have to.

**How we get there:** build only what the next real event needs, use it at that event, and let what went wrong decide what comes next.

## How to use this board

- Every item has an ID that never changes or gets reused. Use it in branch names and pull request titles, for example `RO-12: Toledo match scoring`.
- An item moves through: **Later → Next → In progress → Done**. **Blocked** means it cannot start until someone answers a question.
- **In progress holds at most two items.** Finish before starting.
- **Next is in priority order.** The top item is what gets picked up.
- An item is small enough to ship in one pull request. If it isn't, split it and give the pieces new IDs.
- "Done when" is the acceptance test. If it can't be checked, rewrite it before starting.
- Move the item in the same pull request that does the work, and add the pull request number.
- New ideas go at the bottom of **Later**. Reorder during planning, not mid-build.

## Milestones

| Milestone | Date | What must work |
|---|---|---|
| **M1** First lives night | Thu Nov 19, 2026 | Run a 9-ball lives tournament on 2 tables from a phone |
| **M2** Triple Threat Christmas Cup | Sat Dec 12, 2026 | 24 teams of 3, Toledo style, at a 20+ table hall |
| **M3** A second organizer | Not dated | Someone other than Sunny runs an event on Runout |

## In progress

| ID | Item | For | Done when |
|---|---|---|---|
| RO-9 | First real deploy: Supabase and Vercel | M1 | The app is installed on Sunny's phone, the header shows "Live", and a second device sees the live view update |

## Blocked

These cannot start until the question is answered. Answers go in the "Claude needs from you" section of Sunny's To Dos, or straight into this table.

| ID | Item | For | Waiting on |
|---|---|---|---|
| RO-12 | Toledo team match scoring | M2 | How the 8, 9 and 10-ball games map to the three players, the race length, and the tiebreak |
| RO-13 | Bracket for team events | M2 | Single or double elimination, or groups then a bracket |
| RO-14 | Match calling across many tables | M2 | How many tables JJQs provides and until when |

## Next

In priority order.

| ID | Item | For | Done when |
|---|---|---|---|
| RO-35 | Continuous random draw for lives tournaments | M1 | There are no rounds and no byes. Whenever a table is free and at least two living players are not playing, two of them are drawn at random and called to it. A table waits only when fewer than two players are free. Nobody is promised an equal number of games. The 300 simulated tournaments and the browser tests pass on the new rules |
| RO-38 | Lock the player list once the tournament starts | M1 | Players can be added and removed freely before Start. After the first draw there is no way to add one, and the late entry form is gone. Manual life changes still work |
| RO-36 | Keep the next-up list visible all night | M1 | From Start to the final, the Round screen and the live view always show who is on deck for the next free table. Today it empties once the queued matches of a round are called, which is a symptom of the round-based draw in RO-35 |
| RO-10 | Fixes from the dry run and the first night | M1 | Every friction note from Nov 19 is either fixed or filed here as its own item |
| RO-33 | Cleaner life adjust controls on the Players tab | M1 | Adding or removing a life is one tap on a compact stepper or icon buttons, each target is at least 44px, the meaning is obvious at a glance, and the browser tests still pass |
| RO-37 | One module per format | M2 | Lives and team events each live in their own folder with their own draw, scoring and elimination rules and their own tests. Neither imports from the other, and shared helpers sit in a common module. Must land before Toledo scoring (RO-12) is built |
| RO-40 | Separate test database with preview deployments | M2 | A second Supabase project is used by Vercel preview deployments and local development, and nothing but the production site writes to the live database |
| RO-11 | Rebuy as a first-class action | M2 | A director can record a rebuy in one tap, it adds a life and the entry fee, and payouts include it |
| RO-39 | Show players how the draw was made | M2 | The live view has a draw log: for each match, when the table came free, who was eligible, and who was drawn. Anyone can see that no pairing was chosen by hand |
| RO-15 | Team check-in on the day | M2 | Each team can be marked present, balances still owing are shown at check-in, and no-shows are listed |
| RO-34 | Responsive layout on phone, tablet and desktop | M2 | Every main screen (start, lives director, team director, live view, sign-up page) is checked at 390, 820 and 1280px wide with nothing cramped or stretched, browser tests run at all three sizes, and the app still installs to a phone home screen |
| RO-16 | Big-screen board for a hall | M2 | One page, readable from across a room, shows every table's current match and the next calls |
| RO-17 | Full rehearsal with 24 fake teams | M2 | A complete simulated Triple Threat runs start to finish in a browser test, with correct placings and prize payouts |
| RO-18 | Go or no-go for Dec 12 | M2 | By Dec 1, a written decision: Runout runs the whole day, or it handles registration and the board with a paper bracket behind it |

**Open on RO-35 and RO-36:** to show who is on deck, the next pair has to be drawn before the table frees, from the players who are not playing at that moment. The alternative is to draw only when a table frees, which means there is nothing to show in advance. The board assumes the first. Say so if you want the second.

**Risk on RO-35:** it replaces the core rules two days before M1. It ships for Nov 19 only if the simulations and browser tests pass and a full dry run on a phone has been done by Wednesday night. Otherwise Thursday runs on the current round-based draw and RO-35 lands right after.

## Later

Not ordered. Each one becomes several items when it moves up.

| ID | Item | Why it matters |
|---|---|---|
| RO-19 | Player self sign-up | Captains register and pick a team name themselves, so the director stops typing rosters |
| RO-20 | Online deposits and entry fees | Money arrives before the day and is matched to the team automatically |
| RO-21 | Text message table calls | "You're up on table 4" without anyone shouting. The first real reason to consider a native app |
| RO-22 | Results history and player profiles | Players have a reason to come back between events |
| RO-23 | Accounts and multiple organizers | Needed before anyone but Sunny runs an event. Replaces the director link |
| RO-24 | Two directors editing at once | Today the newest change wins, which can drop an edit made in the same few seconds |
| RO-25 | Other formats: single and double elimination for singles, round robin | Covers most weekly bar tournaments |
| RO-26 | Fargo and league rating lookup | Lives and skill caps fill in from a name, not from memory |
| RO-27 | Calcutta and side pots | Common at bigger events. Needs a legal check with the venue first |
| RO-28 | Camera: table in use and match finished | The first computer vision step. Feeds automatic table calls and match-length data |
| RO-29 | Camera: ball counting and score | Scores without a scorekeeper |
| RO-30 | Streaming with score overlays | Likely the most sellable thing the cameras produce |
| RO-31 | App Store and Play Store apps | When notifications, tap to pay, or another organizer makes it worth the cost |
| RO-32 | Database abuse protection | Anyone can currently create junk events by calling the database directly |

## Done

| ID | Item | Shipped in |
|---|---|---|
| RO-1 | Lives tournament rules: lives from rating, random draw, fair byes, table assignment | `344ff1a` |
| RO-2 | Director screens for a lives night: players, rounds, tap-to-confirm results, undo | `344ff1a` |
| RO-3 | Payouts for lives tournaments: pot, organizer cut, 1st and 2nd split, who still owes | `344ff1a` |
| RO-4 | Public live view for phones and a bar TV | `344ff1a` |
| RO-5 | Paper theme, light and dark, with installable app setup | `344ff1a` |
| RO-6 | Team registration: rosters, skill level cap, deposits, waiting list, budget view, public sign-up page | `3a85705` |
| RO-7 | Private data kept out of the public copy and behind the director link | `3a85705` |
| RO-8 | QA hardening: browser tests, CI, offline reload, sync ordering and retry | #1 |

## Standing work

Not items, just how the repo is kept healthy.

- **Weekly cleanup:** a scheduled run each Monday opens a small pull request removing slop, as defined in `AGENTS.md`. It never merges itself.
- **CI:** every pull request runs lint, types, unit tests and browser tests. Nothing merges red.
