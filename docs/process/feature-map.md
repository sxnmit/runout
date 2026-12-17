# Feature map: every user journey

What a director, a player, a spectator and the bar's TV board can do in Runout today, step by step, with the screen each step happens on, what should happen, and how we know it works.

Sunny asked for this on Dec 17, after Lauren Tan's advice to verify against the running app, not against the code. The point: Sunny reviews evidence (screenshots and observed results on a preview), not diffs.

**Last checked:** 2026-12-17 against `dev` at `0f711f0`. The UI QA lead updates this page whenever a pull request adds, changes or removes a step, and the Reviewer asks for the update when a pull request changes a journey without touching this file.

## Where we stand (Dec 17)

- 17 journeys, 77 steps across director, player, spectator and TV board.
- 5 steps have no coverage on `dev` at all: same-name players, long names on draw cards and the match clock (all three are in open pull requests), sharing the register link, and the board's "now calling" banner.
- 53 steps have an automated test but no browser proof yet. 5 journeys have none at all: adding players (D2), ending an event (D8), two phones or offline (D10), team events (D11) and the live view's event states (S2).
- 5 player journeys aren't built yet (P4), and venue staff, the mobile app and director accounts aren't mapped yet.

## How to read the coverage column

| Mark | Meaning |
|---|---|
| **Test** | An automated test drives this step and checks the result. Named by file: `e2e/<file>` is a Playwright spec in `apps/events/e2e`; `unit/<file>` is a `node --test` file. |
| **Browser** | A person or agent drove this step on a `runout-dev` preview and posted screenshots and the observed result on the pull request named. "(open)" means that pull request isn't on `dev` yet, so the proof counts for `dev` only once it merges with no other change to that screen. |
| **Not yet** | Neither. Either nobody has checked it, or it can't be checked with the tools we have (the reason is given). |

Both marks can apply. A step with only **Test** is still worth a browser look before a release, because the tests use a fake database.

**Honest status of the automated tests (Dec 17):** the Playwright specs exist and passed when last run, but they don't run anywhere right now. GitHub Actions is out of minutes until Jan 1, and this team machine has no Chromium. The unit and race tests do run on every pull request through the local gate. Until Playwright runs again (Sunny's PC runner, or Jan 1), **Browser** proof is the only fresh evidence for screen behaviour.

Routes: `/` home, `/t/<id>` director (lives event), `/team/<id>` director (team event), `/join/<id>` player sign-up, `/me` My sign-ups, `/live/<id>` public live view, `/live/<id>/board` TV board.

## Director

### D1. Create a lives tournament

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Type a name, date, entry fee, tables; tap Create and add players | `/` | Lands on the setup screen of the new event; the event is listed under "On this device" on `/` | Test: e2e/qa.spec (director walk), e2e/lives.spec. Browser: #249 (open, Dec 17) |
| Type a bad entry fee ("3o") | `/` | Refused with a reason; no $0 event is made | Test: e2e/money.spec |
| Type 0 for a free event, a fraction for tables | `/` | 0 is accepted; tables must be a whole number | Test: e2e/money.spec |

### D2. Add players before the start

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Add a player with a Fargo rating | `/t/<id>` Players | Lives are set from the rating chart | Test: e2e/lives.spec |
| Add a player with no rating, set lives with + and - | `/t/<id>` Players | Counter never goes below 1 | Test: e2e/lives.spec |
| Add a name already on the list | `/t/<id>` Players | Refused unless a note tells the two apart | Not yet on `dev`: #278 (open) adds the rule and its tests; browser-checked on its preview Dec 16 |
| Remove a player before the start | `/t/<id>` Players | Gone from the list | Test: e2e/lives.spec |

### D3. Open sign-ups and share the link

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Tap "Sign-ups are closed. Tap to open" | `/t/<id>` Sign-ups | Button turns to "Sign-ups are open"; the join page accepts sign-ups | Test: e2e/signup.spec. Browser: #249 (open, Dec 17) |
| Set Spots, then leave the field | `/t/<id>` Sign-ups | Cap saved; join page shows "N of N spots left" | Test: e2e/signup.spec (typed spots survive the open tap). Browser: #249 (open, Dec 17) |
| Type a bad Spots value | `/t/<id>` Sign-ups | Field says why and keeps focus; sign-ups don't open | Test: e2e/signup.spec |
| Tap Share the register link | `/t/<id>` Sign-ups | Share sheet or copy | Not yet (this browser can't read the clipboard or share sheet) |
| Turn on "deposit holds a spot" | `/t/<id>` Payouts | Stored only; players never see it | Test: e2e/signup.spec |

### D4. Manage sign-ups

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| See confirmed and waiting players with phone | `/t/<id>` Sign-ups | Lists match the join page | Test: e2e/signup.spec. Browser: #249 (open, Dec 17) |
| Remove a confirmed player | `/t/<id>` Sign-ups | Oldest waiting player is confirmed in the same step; a Removed list appears | Test: e2e/signup.spec. Browser: #249 (open, Dec 17) |
| Restore a removed player | `/t/<id>` Sign-ups | Back on the waiting list in their first place, or confirmed if a spot is free | Test: e2e/signup.spec. Browser: #249 (open, Dec 17) |
| Confirm a waiting player by hand | `/t/<id>` Sign-ups | Moves to Confirmed even over the cap | Test: e2e/signup.spec. Not yet: browser |
| Add confirmed players to the game | `/t/<id>` Sign-ups | They appear on Players | Test: e2e/signup.spec |
| Open the tab on a device that isn't the director | `/t/<id>` Sign-ups | "This device is not the director of this event." and polling stops | Test: e2e/signup.spec |
| See who cancelled themselves | `/t/<id>` Players | Flagged; only the director takes them off | Test: e2e/self-cancel.spec |

### D5. Start the event and run the draw

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Tap Start with N players | `/t/<id>` | Draw plays (check, shuffle, deal), then Round 1 tables and any bye | Test: e2e/lives.spec. Browser: #273 (open, Dec 16) |
| Look up a past draw, Watch it again | `/t/<id>` Round | Replays the draw; Skip ends it | Test: e2e/lives.spec. Browser: #273 (open, Dec 16) |
| Long names on draw cards | `/t/<id>`, `/live/<id>` | Wrap to two lines, never cut at both ends | Not yet on `dev`: #273 (open) fixes it, with tests; browser-checked on its preview Dec 16 |

### D6. Enter results and fix mistakes

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Tap a winner | `/t/<id>` Round | Nothing changes until Confirm; Cancel backs out | Test: e2e/lives.spec |
| Confirm the winner | `/t/<id>` Round | One life lost; next matches drawn when the round ends | Test: e2e/lives.spec. Browser: #276 (open, Dec 16) |
| Undo | `/t/<id>` | Round back exactly as it was, whichever device made the change | Test: e2e/lives.spec, e2e/cloud.spec |
| Match clock on a long match | `/t/<id>` Round | Table shows how long it has run; kept on reload | Not yet on `dev`: #276 (open) adds it, with tests; browser-checked on its preview Dec 16 |
| Add a late player after the start | `/t/<id>` Players | Joins the next round | Test: e2e/lives.spec |

### D7. Money and payouts

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Mark players paid, change the entry fee | `/t/<id>` Payouts | Collected amounts kept; header pot matches Payouts | Test: e2e/money.spec, unit/pot. Browser: #178 (Dec 17) |
| Set the house cut and the split | `/t/<id>` Payouts | Prize pool and places add up | Test: e2e/lives.spec, e2e/money.spec. Browser: #178 (Dec 17) |
| Type a bad dollar amount | `/t/<id>` Payouts | Refused; saved amount stays | Test: e2e/money.spec |
| Open a finished event's money | `/t/<id>` Payouts | Locked | Test: e2e/money.spec. Browser: #178 (Dec 17) |

### D8. End the event

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Finish mid-round with a winner and runner-up | `/t/<id>` event actions | Every public page shows the result; Undo takes it back | Test: e2e/finish.spec |
| Stop early and split among players still in | `/t/<id>` event actions | Split shown everywhere; Undo takes it back | Test: e2e/lifecycle.spec |
| After 12 quiet hours, answer "did it finish?" | `/t/<id>` | Still playing hides the prompt; live view stops saying Live | Test: e2e/finish.spec |
| Finish made offline | `/t/<id>` | Kept on the phone, sent when back online | Test: e2e/finish.spec. Not yet: browser (no offline mode here) |

### D9. Cancel, reopen, delete, forget

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Cancel the event | `/t/<id>` event actions | Every public page says cancelled; sign-ups close | Test: e2e/lifecycle.spec |
| Reopen it | `/t/<id>` | Back as it was | Test: e2e/lifecycle.spec |
| Delete (type the name) | `/t/<id>` event actions | Every page taken down; a device that missed it can't bring it back | Test: e2e/lifecycle.spec. Not yet: browser (staging lacks migration 0010, so a preview toasts "Deleting isn't set up") |
| Remove the event from this phone | `/` | Stays online; the director link brings it back | Test: e2e/lifecycle.spec |
| Remove an event that exists only on this phone | `/` | Warned first; deleting needs a connection | Test: e2e/lifecycle.spec |
| Focus after a confirm card | `/t/<id>`, `/` | Focus moves to the state banner or heading, not lost | Test: unit/focus-change. Browser: #131, #250 (Dec 17) |

### D10. Run the event from two phones, or offline

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Open the director link on a second phone | `/t/<id>` | Picks up the event; both see each other's changes | Test: e2e/cloud.spec. Not yet: browser (one tab; the link only goes to the clipboard) |
| Two phones change at once | `/t/<id>` | Both changes kept, or the stale phone is told and nothing is overwritten | Test: e2e/cloud.spec. Not yet: browser |
| Lose the connection mid-event, reload | `/t/<id>` | Saved copy opens; changes sent when back | Test: e2e/offline.spec, e2e/cloud.spec. Not yet: browser |

### D11. Team event

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Create a team event | `/` (Team event) | Lands on `/team/<id>` | Test: e2e/teams.spec. Not yet: browser |
| Add teams and rosters; over the skill cap is refused; one player can't be on two teams | `/team/<id>` | Refused with the reason, nothing saved | Test: e2e/teams.spec. Not yet: browser |
| Track deposits and team fees | `/team/<id>` | Teams split into secured and waiting on a deposit | Test: e2e/teams.spec. Not yet: browser |
| Cancel and reopen | `/team/<id>` | Public page says so | Test: e2e/lifecycle.spec |

## Player

### P1. Sign up from the shared link

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Open the link, type name and phone, tap Sign up | `/join/<id>` | "You're in", entry fee shown; name on the public list, phone hidden | Test: e2e/signup.spec, e2e/qa.spec (player walk). Browser: #249 (open, Dec 17) |
| Event is full | `/join/<id>` | Form reads "Join the waiting list"; answer "You're on the waiting list" | Test: e2e/signup.spec. Browser: #249 (open, Dec 17) |
| Leave a field wrong | `/join/<id>` | Says what is wrong; sends nothing | Test: e2e/signup.spec |
| Name with hidden characters | `/join/<id>` | Refused with a plain message | Test: e2e/screens (join-hidden-character). Not yet: browser (#278, open, widens the rule) |
| Sign-ups closed, not set up, server down, too many tries | `/join/<id>` | Plain message for each | Test: e2e/signup.spec, e2e/screens |
| Come back on the same phone | `/join/<id>` | Details prefilled; "Not <name>? Clear these details" | Test: e2e/signup.spec, e2e/self-cancel.spec. Browser: #249 (open, Dec 17) |

### P2. Cancel a sign-up

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Cancel from the phone used to sign up | `/join/<id>` | Spot freed; next in line confirmed | Test: e2e/self-cancel.spec. Browser: #137 (Dec 17) |
| Cancel from another phone with the private link | `/join/<id>#c=...` | Works; the link leaves the address bar | Test: e2e/self-cancel.spec. Browser: #137 (Dec 17) |
| Wrong or old link | `/join/<id>#c=...` | Nothing changes; plain words say so | Test: e2e/self-cancel.spec |
| Try after the start | `/join/<id>` | Can't cancel; told to ask the host | Test: e2e/self-cancel.spec |
| Sign up again after cancelling | `/join/<id>` | Back of the line; old link stops working | Test: e2e/self-cancel.spec |
| Shared phone: the next person signs up or forgets the held sign-up | `/join/<id>` | First sign-up one tap away; forgetting sticks after reload | Test: e2e/self-cancel.spec. Browser: #137 (Dec 17) |

### P3. See my events

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Open My sign-ups | `/me` | Every event signed up for on this phone, with its state and links | Test: e2e/my-signups.spec. Browser: #261 (Dec 16) |
| Nothing signed up | `/me` | Says how to sign up | Test: e2e/my-signups.spec |
| Finished or deleted event | `/me` | Said plainly; deleted one offers removal | Test: e2e/my-signups.spec. Browser: #261 (Dec 16) |
| Remove an event from this phone | `/me` | Asks first; the sign-up isn't cancelled | Test: e2e/my-signups.spec |
| Offline | `/me` | Last state seen and when it was checked | Test: e2e/my-signups.spec. Not yet: browser |

### P4. Not built yet (no coverage possible)

Pay the entry online; a team captain registering a team; a player profile with history and ratings; finding events and places to play; texts or emails when promoted off the waiting list. Each is on the Roadmap; each gets rows here when its pull request lands.

## Spectator (public live view)

### S1. Follow the event

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Open the live link | `/live/<id>` | Round, tables, standings; no director buttons | Test: e2e/lives.spec, e2e/qa.spec (viewer walk). Browser: #273 (open, Dec 16) |
| The director enters a result | `/live/<id>` | View updates without a reload | Test: e2e/cloud.spec. Not yet: browser (needs two tabs) |
| Watch a draw again | `/live/<id>` | "How each round was drawn", Watch it again | Test: e2e/lives.spec. Browser: #273 (open, Dec 16) |
| Open a wrong link | `/live/<bad>` | Fails politely | Test: e2e/lives.spec |

### S2. Event states

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Cancelled, ended early, finished, left running, deleted | `/live/<id>` | Each says so plainly | Test: e2e/finish.spec, e2e/lifecycle.spec, e2e/screens |
| Team event | `/live/<id>` | Teams listed; never contacts, captains or payments | Test: e2e/teams.spec |

## TV board

### T1. Show the hall on a TV

| Step | Screen | Expected | Coverage |
|---|---|---|---|
| Open the board | `/live/<id>/board` | Every table and the next calls, nothing to tap | Test: e2e/board.spec, e2e/qa.spec (TV walk) |
| 24 tables | `/live/<id>/board` | Fit one screen; long names stay inside tiles | Test: e2e/board.spec |
| A new draw | `/live/<id>/board` | Dealt on the board before the tables appear | Test: e2e/board.spec. Browser: #273 (open, Dec 16) |
| Board follows the director | `/live/<id>/board` | Updates without a reload | Test: e2e/board.spec. Not yet: browser (needs two tabs) |
| Before the start, after the finish, no tables, cancelled, ended early | `/live/<id>/board` | Honest message for each | Test: e2e/board.spec, e2e/screens |
| "Now calling" when a table is free | `/live/<id>/board` | Banner names the match | Not yet (#277 not merged; needs a two-tab run) |

## Not covered by this map yet

- **Venue staff and owner** (slice 5, #229 merged): the venue app isn't deployed to `runout-dev` and staging lacks migration 0017, so nothing can be walked yet.
- **Mobile app** (`apps/mobile`): scaffold only.
- **Director accounts and sign-in**: not built.

## Browser proof protocol

Every pull request that changes a screen, or a server route a screen calls, carries browser proof. The aim is that Sunny can look at the pull request and see the app doing the thing, without reading code.

1. **Deploy the exact head.** Make `preview/qa-<PR>` from the PR head plus the preview-only `vercel-ignore.sh` commit (the last commit on `origin/preview/qa-273`), and deploy it to `runout-dev` (never the live project) under `flock /tmp/team/preview.lock`. Check the deployment is READY and that `git diff --name-only <head> <preview sha>` lists only `apps/events/scripts/vercel-ignore.sh`.
2. **Check staging can serve it.** If the PR adds or reads a migration, compare Supabase `list_migrations` on `runout_local` with the PR. If one is missing, say which flows can't be walked.
3. **Walk the journeys the PR touches**, using the rows above, at 1440 x 900 and at 500 x 844 (the browser's narrowest). Use made-up names and 555 phone numbers. Make few events (the server allows about 10 new events an hour for this browser).
4. **Screenshots to attach:**
   - **Before:** the same step on a preview without the change (another recent `preview/qa-*` deployment, or the CI screenshot set), when the screen should look different or the PR claims it doesn't change.
   - **After:** every step whose expected result the PR changes, plus the end state of the journey.
   - Save with the screenshot tool's save option; list each file path with the step it shows.
5. **Write the observed result**, step by step: what you did, what the screen showed, and whether it matched the Expected column. Add server evidence when a route is involved (Vercel runtime logs for the deployment: routes hit, status codes, any error lines).
6. **Say what couldn't be checked and why** (two tabs, offline, clipboard, missing migration). Those rows stay "Not yet" here.
7. **Update this file**: move the rows you proved to "Browser: #<PR> (date)", add rows for new steps, and post the UI QA sign-off with the evidence.

---
_Generated by [Claude Code](https://claude.ai/code)_
