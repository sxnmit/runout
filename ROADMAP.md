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
| RO-10 | Fixes from the dry run and the first night | M1 | Every friction note from Nov 19 is either fixed or filed here as its own item |
| RO-33 | Cleaner life adjust controls on the Players tab | M1 | Adding or removing a life is one tap on a compact stepper or icon buttons, each target is at least 44px, the meaning is obvious at a glance, and the browser tests still pass |
| RO-37 | One module per format | M2 | Lives and team events each live in their own folder with their own draw, scoring and elimination rules and their own tests. Neither imports from the other, and shared helpers sit in a common module. Must land before Toledo scoring (RO-12) is built |
| RO-40 | Separate test database with preview deployments | M2 | A second Supabase project is used by Vercel preview deployments and local development, and nothing but the production site writes to the live database |
| RO-11 | Rebuy as a first-class action | M2 | A director can record a rebuy in one tap, it adds a life and the entry fee, and payouts include it |
| RO-15 | Team check-in on the day | M2 | Each team can be marked present, balances still owing are shown at check-in, and no-shows are listed |
| RO-34 | Responsive layout on phone, tablet and desktop | M2 | Every main screen (start, lives director, team director, live view, sign-up page) is checked at 390, 820 and 1280px wide with nothing cramped or stretched, browser tests run at all three sizes, and the app still installs to a phone home screen |
| RO-16 | Big-screen board for a hall | M2 | One page, readable from across a room, shows every table's current match and the next calls |
| RO-17 | Full rehearsal with 24 fake teams | M2 | A complete simulated Triple Threat runs start to finish in a browser test, with correct placings and prize payouts |
| RO-18 | Go or no-go for Dec 12 | M2 | By Dec 1, a written decision: Runout runs the whole day, or it handles registration and the board with a paper bracket behind it |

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
| RO-41 | A stale director device overwrites newer work | Data loss, confirmed in a browser test. Director screens fetch the cloud copy once, on load, and never again. Phone adds a team, laptop (opened earlier with the director link) takes a payment, and the database keeps only the laptop's copy, so the team is gone from the phone on reload. Wider than RO-24: it needs no simultaneous edits. Fix by following remote changes while the screen is open, and by having the server refuse a write that was based on an older version |
| RO-42 | Lives events publish paid flags and the house cut | Privacy, confirmed. The lives director publishes the whole state (`publish = (t) => t`, with a comment saying nothing is private), so each player's `paid` flag and `houseFee` sit in the world-readable row. Breaks the "private data never reaches the public copy" rule. Needs a field-by-field `toPublic` for lives and a leak test like the team one |
| RO-43 | Service worker waits forever on a stalled connection | Found by reading `public/sw.js`, not reproduced. Pages are network first with no timeout, so on wifi that stalls instead of failing, a reload hangs rather than opening the cached copy. The offline test only covers a fully dead connection. Race the fetch against a short timeout, and add a browser test with a request that never answers |
| RO-44 | Back up the director link and the event | Everything, including the director key, lives in localStorage. Clearing site data, a new phone, or (believed, not verified) iOS clearing storage for idle Safari tabs that were never installed loses the private ledger: payments, contacts, notes. The public copy survives but cannot be read back as private without the key. Prompt to save the director link when an event is created, and add an export |
| RO-45 | Failed local saves are silent | `write()` in `lib/store.ts` swallows storage errors while the screen looks saved. With no database connected, a reload then loses changes. Breaks the "never fail silently" rule. Show a toast when a save fails, and revisit the 40 step undo history if it is what fills storage |
| RO-46 | Test the database script and sync against real Postgres | The browser tests use an in-memory stand-in that re-implements the SQL, and the realtime connection is never exercised. README and AGENTS.md say the migration is tested against Postgres, but nothing in the repo or CI does that. Add that test, and cover save, wrong key, stale write and private read. Do the real Supabase dry run (RO-9) first |
| RO-47 | A rejected save is reported as saved | `save_tournament` quietly returns when the incoming `updatedAt` is older than the stored one, so the header says "Live" while nothing was stored. "Newest" is decided by each phone's own clock, so a clock set wrong drops edits with no warning. Return a result the app can show, then pull the cloud copy. Pairs with RO-41 |
| RO-48 | Undo can re-deal a round's draw | Undoing the result that triggered a new round, then tapping again, gives a different shuffle. Viewers who already watched that round do not see the new draw replayed. With money on the table this invites a dispute. Either record a seed per round so the redo repeats the same draw, or block or warn on undo after a draw |
| RO-49 | Lowering the team fee hides refunds owed | If the team fee drops below what a team already paid, "owes" goes negative and is dropped from the Money tab, so a refund owed is not shown anywhere. Block the change or show who is owed money back |
| RO-50 | Adding a team with a deposit fails when the field is full | The toast says new teams join the waiting list, but choosing a deposit or full payment throws "All spots are taken" and nothing is saved. Only "Nothing" works. Let the team in as waiting and record the payment, or say plainly why not |
| RO-51 | Draw reveal depends on two devices agreeing on the time | The live view plays a draw as new only if it is under 2 minutes old, comparing the director's clock to the viewer's. A viewer with a clock a few minutes off sees every draw as old, or an old one as new. Use when the viewer received it, not when the director made it |
| RO-52 | Cut polling and plan for Supabase free tier limits | Every viewer pulls the full state every 5 seconds even when realtime is working, and the state grows with every round's draw history. Likely the first thing to hit free tier bandwidth at a big event. Also, believed but not verified, free projects pause after a week idle, which takes the live view dark. Junk events (RO-32) and preview deployments writing to the live database (RO-40) are already on the board |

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
| RO-38 | Player list locks once the tournament starts | #5 |
| RO-39 | Live draw: viewers watch each round being dealt out, with a history and replay for anyone who missed it | #5 |
| RO-36 | The round stays readable all night: up next, played this round, and a note when everyone has been called | #5 |

## Dropped

Decided against. Kept here so the idea and the reason are not lost.

| ID | Item | Why |
|---|---|---|
| RO-35 | Continuous random draw for lives tournaments | Built in #4, then dropped on Nov 16 before merging. The intended format is round by round: shuffle everyone, play the round out, shuffle again. The confusion that led to this is what RO-36 and RO-39 fix |

## Standing work

Not items, just how the repo is kept healthy.

- **Weekly cleanup:** a scheduled run each Monday opens a small pull request removing slop, as defined in `AGENTS.md`. It never merges itself.
- **CI:** every pull request runs lint, types, unit tests and browser tests. Nothing merges red.
