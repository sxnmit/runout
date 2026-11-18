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
| **M4** Assistant beta | Not dated, after M2 | A director updates a live tournament by saying what happened, sees exactly what will change, and can take it back in one tap |

## In progress

| ID | Item | For | Done when |
|---|---|---|---|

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
| RO-16 | Big-screen board for a hall | M1 | One page, readable from across a room, shows every table's current match and the next calls |
| RO-10 | Fixes from the dry run and the first night | M1 | Every friction note from Nov 19 is either fixed or filed here as its own item |
| RO-33 | Cleaner life adjust controls on the Players tab | M1 | Adding or removing a life is one tap on a compact stepper or icon buttons, each target is at least 44px, the meaning is obvious at a glance, and the browser tests still pass |
| RO-37 | One module per format | M2 | Lives and team events each live in their own folder with their own draw, scoring and elimination rules and their own tests. Neither imports from the other, and shared helpers sit in a common module. Must land before Toledo scoring (RO-12) is built |
| RO-40 | Separate test database with preview deployments | M2 | A second Supabase project is used by Vercel preview deployments and local development, and nothing but the production site writes to the live database |
| RO-15 | Team check-in on the day | M2 | Each team can be marked present, balances still owing are shown at check-in, and no-shows are listed |
| RO-34 | Responsive layout on phone, tablet and desktop | M2 | Every main screen (start, lives director, team director, live view, sign-up page) is checked at 390, 820 and 1280px wide with nothing cramped or stretched, browser tests run at all three sizes, and the app still installs to a phone home screen |
| RO-17 | Full rehearsal with 24 fake teams | M2 | A complete simulated Triple Threat runs start to finish in a browser test, with correct placings and prize payouts |
| RO-18 | Go or no-go for Dec 12 | M2 | By Dec 1, a written decision: Runout runs the whole day, or it handles registration and the board with a paper bracket behind it |

## Planned: the assistant (M4)

A director says or types what happened, in plain language, and an AI assistant turns it into changes to the tournament. Shipped as an opt-in beta. In build order, none of it before Dec 12.

**How it stays safe:** the assistant never edits the tournament. It can only propose commands from the same fixed list the buttons use, and the rules engine checks each one. Nothing is applied until the director confirms a plain-language preview. Every change is logged with who made it. Undo lives where the change was made: one tap in the assistant window, with the activity log as the place to take back anything older.

RO-42 to RO-44 are worth building even if the assistant never ships. They give every event an audit trail, which matters whenever money is disputed.

| ID | Item | Done when |
|---|---|---|
| RO-42 | Command layer | Every change to an event is a named command with typed inputs (report a winner, mark paid, change lives, take a deposit, and so on). The buttons and the tests all go through one `apply(command)` path, for lives and team events alike |
| RO-43 | Activity log | Every applied command is recorded with who did it (director or assistant), when, and a one-line summary. A new Activity screen lists them, newest first. The log is private and syncs with the event |
| RO-44 | Undo from the log | Any recent entry can be reverted from the Activity screen, with a preview of what else would be undone with it. This is the place to take back older changes, not the main way to undo. It replaces today's 40-step undo stack, and survives switching devices |
| RO-45 | Assistant service | A server endpoint takes a request plus the current event and returns proposed commands. It checks the director key, limits requests per event, has a monthly spend cap and a kill switch, and never writes to the database itself |
| RO-46 | Assistant, typed | A director types a request, or dictates it with the phone keyboard, and sees the proposed changes in plain words with Confirm and Cancel. Confirmed changes apply as one batch marked "assistant". Each applied batch stays in the assistant window with its own Undo button, which takes the whole batch back in one tap with no extra step. An unclear request, such as two players called Sam, gets a question back, never a guess |
| RO-47 | Assistant record | For each request the app keeps what was asked, what was proposed, the model version, and whether it was confirmed, cancelled or undone. Each one has a thumbs up and down |
| RO-48 | Accuracy test set | At least 100 realistic requests, including noisy and ambiguous ones, each with the expected commands. The score is reported on every change to the assistant. Beta ships only at 95 percent correct-or-asks, with no request that proposes a change to the wrong player |
| RO-49 | Push to talk | Hold a button, speak, release. The transcript is shown and can be corrected before the assistant sees it. Works in an installed app on iPhone and Android |
| RO-50 | Beta launch | The assistant is off by default and turned on per event, carries a Beta label everywhere it appears, and explains that player names are sent to an AI provider. The app works exactly as before with it off or offline |
| RO-51 | Score every suggestion | Each suggestion is scored by what the director did with it: confirmed as proposed, corrected then confirmed, cancelled, or confirmed and undone within ten minutes. A private page shows the rate for each kind of command, per event and overall |
| RO-52 | Earned auto-apply | A director can let the assistant apply a kind of command without confirming, but only once that kind has earned it: at least 200 scored suggestions, 99 percent confirmed as proposed, and none undone in the last 100. It is opt-in per director and per kind, every auto-applied change shows an Undo toast and is marked in the log, and a kind drops back to confirm-first the moment it falls below the bar |

**The path to auto-apply:** suggestions come first so they can be measured. RO-48 measures the assistant before launch on a fixed test set. RO-51 measures it in real use. RO-52 turns that record into permission, one kind of command at a time, starting with the cheapest to get wrong (mark paid) and never reaching the ones that are costly to reverse on the night, such as starting a tournament or anything that eliminates a player. The numbers in RO-52 are a starting point to revisit once there is real data.

**Decided later, from beta feedback:** letting the assistant answer questions ("who still owes?") as well as make changes.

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
| RO-53 | A player cuts the deck | Someone other than the director taps to cut before the deal, adding randomness the director does not control. Needs a decision on who taps and on which device |
| RO-54 | Verify a draw | The app publishes a fingerprint of the seed before play and the seed itself afterwards, so anyone can check that no draw was changed |
| RO-58 | A stale director device overwrites newer work | Data loss, confirmed in a browser test. Director screens fetch the cloud copy once, on load, and never again. Phone adds a team, laptop (opened earlier with the director link) takes a payment, and the database keeps only the laptop's copy, so the team is gone from the phone on reload. Wider than RO-24: it needs no simultaneous edits. Fix by following remote changes while the screen is open, and by having the server refuse a write that was based on an older version. Pairs with RO-64 |
| RO-59 | Lives events publish paid flags and the house cut | Privacy, confirmed on current main. `toPublic` for lives removes only the seed, so each player's `paid` flag and the `houseFee` (your cut) are in the world-readable row. It also breaks the rule in AGENTS.md that `toPublic` lists fields one by one: it lists what to remove, so any field added to a tournament is public by default. Make it a field-by-field list, drop the `void seed` workaround, and add a leak test for paid and the cut like the team one |
| RO-60 | Service worker waits forever on a stalled connection | Found by reading `public/sw.js`, not reproduced. Pages are network first with no timeout, so on wifi that stalls instead of failing, a reload hangs rather than opening the cached copy. The offline test only covers a fully dead connection. Race the fetch against a short timeout, and add a browser test with a request that never answers |
| RO-61 | Back up the director link and the event | Everything, including the director key, lives in localStorage. Clearing site data, a new phone, or (believed, not verified) iOS clearing storage for idle Safari tabs that were never installed loses the private ledger: payments, contacts, notes. Since RO-41 this includes lives events, because the public copy no longer holds the seed, so a lives event cannot be carried on without the key. Prompt to save the director link when an event is created, and add an export |
| RO-62 | Failed local saves are silent | `write()` in `lib/store.ts` swallows storage errors while the screen looks saved. With no database connected, a reload then loses changes. Breaks the "never fail silently" rule. Show a toast when a save fails, and revisit the 40 step undo history if it is what fills storage |
| RO-63 | Test the database script and sync against real Postgres | The browser tests use an in-memory stand-in that re-implements the SQL, and the realtime connection is never exercised. README and AGENTS.md say the migration is tested against Postgres, but nothing in the repo or CI does that. Add that test, and cover save, wrong key, stale write and private read. The real Supabase project now exists (RO-9), so a check against it can come first |
| RO-64 | A rejected save is reported as saved | `save_tournament` quietly returns when the incoming `updatedAt` is older than the stored one, so the header says "Live" while nothing was stored. "Newest" is decided by each phone's own clock, so a clock set wrong drops edits with no warning. Return a result the app can show, then pull the cloud copy. Pairs with RO-58 |
| RO-65 | Lowering the team fee hides refunds owed | If the team fee drops below what a team already paid, "owes" goes negative and is dropped from the Money tab, so a refund owed is not shown anywhere. Block the change or show who is owed money back |
| RO-66 | Adding a team with a deposit fails when the field is full | The toast says new teams join the waiting list, but choosing a deposit or full payment throws "All spots are taken" and nothing is saved. Only "Nothing" works. Let the team in as waiting and record the payment, or say plainly why not |
| RO-67 | Draw reveal depends on two devices agreeing on the time | The live view plays a draw as new only if it is under 2 minutes old, comparing the director's clock to the viewer's. A viewer with a clock a few minutes off sees every draw as old, or an old one as new. Use when the viewer received it, not when the director made it |
| RO-68 | Cut polling and plan for Supabase free tier limits | Every viewer pulls the full state every 5 seconds even when realtime is working, and the state grows with every round's draw history. Likely the first thing to hit free tier bandwidth at a big event. Also, believed but not verified, free projects pause after a week idle, which takes the live view dark. Junk events (RO-32) and preview deployments writing to the live database (RO-40) are already on the board |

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
| RO-9 | First real deploy: Supabase and Vercel | Nov 16, no pull request |
| RO-38 | Player list locks once the tournament starts | #5 |
| RO-39 | Live draw: viewers watch each round being dealt out, with a history and replay for anyone who missed it | #5 |
| RO-36 | The round stays readable all night: up next, played this round, and a note when everyone has been called | #5 |
| RO-41 | The draw as a deck of cards: names face up, turned over, shuffled and dealt into slots. One screen any format can use. Draws are fixed by a private seed, so they cannot be re-rolled | #7 |

## Dropped

Decided against. Kept here so the idea and the reason are not lost.

| ID | Item | Why |
|---|---|---|
| RO-35 | Continuous random draw for lives tournaments | Built in #4, then dropped on Nov 16 before merging. The intended format is round by round: shuffle everyone, play the round out, shuffle again. The confusion that led to this is what RO-36 and RO-39 fix |
| RO-11 | Rebuy as a first-class action | A rebuy has no place in a lives tournament, so there is nothing to build. Dropped on Nov 17. Manual life changes stay for corrections and withdrawals |

## Standing work

Not items, just how the repo is kept healthy.

- **Weekly cleanup:** a scheduled run each Monday opens a small pull request removing slop, as defined in `AGENTS.md`. It never merges itself.
- **CI:** every pull request runs lint, types, unit tests and browser tests. Nothing merges red.
