# Merge rehearsal, Dec 16 2026

GitHub Actions can't run, so nothing can merge into `dev` yet. This is a dry run of the merges for when the owner turns the required check off. It was done on the branch `agent/merge-rehearsal`, made from `origin/dev` at `eae1d55`. Nothing was merged into `dev` or `main`, no pull request branch was pushed to, and no setting was changed.

Each pull request's head was merged with `git merge --no-ff`, in the order below. When a merge had conflicts, the merge commit keeps the conflict markers and the next commit, "Resolve #N merge: ...", resolves them, so each resolution can be read on its own. A "Fix #A x #B" commit is a change that two pull requests need only once both are in (a semantic conflict: no git conflict, but a test or a rule breaks).

The heads merged are the heads on Dec 16 at about 20:00 UTC. If a head moves, the step for that pull request has to be done again.

## Sign-offs at the current heads

Checked with `dev`'s process gate (`evaluate` and `currentSignoffs` in `.github/scripts/process-gate.mjs`) against each pull request's comments and files.

Fully signed off: #248, #251, #249, #261, #262, #263, #264, #265, #266, #273.

Not fully signed off:

| PR | Head | Needs | Missing |
|---|---|---|---|
| #142 | `b503d77` | Reviewer | Reviewer approved only older commits |
| #131 | `5fad435` | Reviewer, UI QA, Backend QA | UI QA |
| #250 | `fe1e9cc` | Reviewer, UI QA, Backend QA | UI QA |
| #229 | `0a064a4` | Reviewer, UI QA, Backend QA | UI QA; Backend QA approved only `9af80f0` |
| #137 | `02e4ce4` | Reviewer, UI QA, Backend QA | UI QA; Backend QA approved only `188f015` |
| #178 | `1b79c98` | Reviewer, UI QA, Backend QA | UI QA |
| #270 | `9834788` | Reviewer, UI QA, Backend QA | UI QA (offline can't be shown in the cloud browser) |

Also open into `dev` and not in this rehearsal: #260 (no UI QA), #130, #80, #79, #76, and two pull requests opened during the rehearsal, #276 (match clock) and #277 (TV board "Now calling"), with no sign-offs yet.

**Under #251's own gate**, a QA approval also needs a `Local run: <head sha> <pass counts>` line. Of the QA approvals above, only #249's Backend QA has one. So #251 goes last: if it merged first, every later pull request's QA approval would be refused until QA signed off again with a local run.

## Merge order

1. Process and docs: #248 (LEAD.md hold lifted), #142 (agent roles and retro).
2. Migrations in number order: #131 (0010), then #250, which already contains #131. Then #229 (0017), then #137 (0011 and 0018). 0011 comes after 0017 in merge order, which `migrationOrder`'s `WAITING_FOR` in `packages/db/src/local.ts` allows (it was written for this gap).
3. Server and data: #249 (sign-up bursts), then #178 (money and number fields).
4. Features: #261, #262, #263, #264, #265, #266, #270, #273.
5. #251 last (see above).

Known conflict pairs, and where they landed: #265 and #270 meet at #270 (#270 second); #262, #264, #265 and #266 all change `director.tsx` and are resolved one after the other; #265 and #266 meet on the home page at #266; #261 and #137 meet in `join.tsx` at #261.

## Each merge

Commits are on `agent/merge-rehearsal`, oldest first. Lint and typecheck (`turbo run lint typecheck`, 16 tasks) passed after each merge once resolved, and after each fix. A merge commit that keeps conflict markers does not build on its own; it is there to be read beside its resolution.

### #248 (`e856ac9`), #142 (`b503d77`), #131 (`5fad435`), #250 (`fe1e9cc`)

Clean merges, no conflicts.

### #229 (`0a064a4`), slice 5, migration 0017

- `.github/workflows/ci.yml`, races line: both files, so it runs `lifecycle-races` (#131) and `venue-races` (#229).
- `docs/decisions/0006-logic-in-repo.md`: #131's "Deleted and cancelled events" section, then slice 5's section.

### #137 (`02e4ce4`), self-cancel, migrations 0011 and 0018

14 files. Mostly a union of #131/#250 and #137.

- `ci.yml` and `README.md` race lists: the union (db races, signup-codes-postgres, api races, signup-races, signup-admin-races, lifecycle-races, venue-races). The README sentence was reworded to name each.
- `LEAD.md`: #248's version, with #137's "0018_server_signup_codes (PR #137)" added to the Slice 3B line.
- ADR 0006: both sections; the Links line lists 0018 after 0017.
- `apps/events/components/signups.tsx`: #131's `const cancelled = t.cancelled != null` is renamed `eventCancelled` (also in "Closed: the event is cancelled"), because #137 uses `cancelled` for the players who cancelled (`cancelledByPlayers`).
- `apps/events/lib/signup-api.ts`, `apps/events/e2e/screens.spec.ts`, `packages/mcp/src/tools.ts`: union of imports.
- `apps/events/e2e/fake-db.ts`: #131's `Row` type; #131's `delete_event` block before #137's sign-up block.
- `apps/events/components/join.tsx`: union of imports; `SignUp` takes `device` (#137) and `onFinished` (#250), and keeps #137's `onChange`.
- `apps/events/components/director.tsx`: both sets of imports and hooks; `const tab = shownTab` with #131's `reopen` and `askFor`; #137's `PlayersTab` (`cancelled`) and `SignupsTab` (`signups`) and #131's `PayoutsTab` with `EventActions`.
- `packages/db/tests/db.test.ts`: `cancel_signup` first in the function list. `server-role.test.ts`: `[...VENUE_FUNCTIONS, "public.server_signup_code"].sort()`.
- `packages/mcp/tests/server.test.ts`: both tests, 18 tools, destructive tools `["cancel_signup", "end_event_early", "delete_event"]`.
- `apps/events/components/ui.tsx` (not a git conflict): #250 and #137 both added `formatWhen`. #137's is kept (it shows only the time when the date is today).
- Fix `53dee96`: `packages/api/tests/lifecycle.test.ts` expects reopen's sign-up to answer `confirmed` with a 32-hex private code (#137 adds the code).

### #249 (`315650d`), sign-up bursts

The hard one. #249 sends each sign-up write as one batch, so the event's lock is held for one round trip. #131 added a lock on the event row, and #137 a private code issued in the same transaction. Both have to fit in #249's batches.

- `packages/db/src/store.ts`:
  - `ADD_REGISTRATION` is #249's, with `returning id`.
  - `SignupWriter.add` and `rejoin` answer the private code (`Promise<string | null>`). The separate `issueCode` step is gone.
  - New statements `ISSUE_NEW_CODE` (the code for the registration just added, found by event and phone key) and `HAS_CODE` (`to_regprocedure('public.server_signup_code(uuid)') is not null`). This check replaces #137's savepoint, which a batch can't hold.
  - `signupWriter(sql, id, withCode)`: the add batch is `[ADD_PLAYER, ADD_REGISTRATION, ISSUE_NEW_CODE if withCode, commit]`; the rejoin batch is `[REJOIN, ISSUE_CODE if withCode, commit]`.
  - `signupAdminWriter`: `LOCK_EVENT_FOR_SIGNUP` right after `LOCK_SIGNUP_SETTINGS` in both `setStatus` and `putSettings`, the lock order #131 set (settings row, then the event row `for share`, then registrations).
  - `withSignupLocked`: `[LOCK_SIGNUP_SETTINGS, LOCK_EVENT_FOR_SIGNUP, READ_SIGNUP, HAS_CODE]`.
  - The unused `UNDEFINED_FUNCTION` is removed.
- `packages/api/src/server/signup-admin.ts`: #249's `setStatus` and finish body inside #131's try/catch for "this event was cancelled".
- `packages/api/src/server/signup.ts`: `decision.returning && row.existing ? write.rejoin(...) : write.add(...)` answers the code.
- `packages/db/tests/server-store.test.ts`: new round-trip labels ("event row", "has code", "code") and expected trips.
- `packages/api/tests/signup-burst-races.test.ts`: expects a 32-hex code instead of undefined.
- `ci.yml`, `README.md`: `signup-burst-races` added to the race list. `LEAD.md`: #248's. ADR 0006: #222's section from #249, plus one bullet on why the has-code check replaced the savepoint.
- Fix `85d8fae`: `lifecycle-races.test.ts` (lrace001) takes the code out before comparing, and checks it is 32 hex.

This resolution is new code that no pull request carries. It needs a Reviewer and Backend QA before the real merge.

### #178 (`1b79c98`), money and number fields

- `signups.tsx`: #178's settings sender is wired into #137's shared list. An effect calls `sender.loaded` whenever the list changes, and `reload` awaits `refresh()` and calls `sender.loaded` with what came back. `configure` and `toggle` are #178's, with `reload` and `refuse()`.
- `apps/events/lib/use-registrations.ts`: `refresh` answers what it loaded (`Promise<SignupAdmin | null>`).
- `screens.spec.ts`: both hunks; #178's `finishedEvent` is renamed `playedOutEvent`, since #250 has a `finishedEvent` of its own.
- `director.tsx` imports `MAX_ENTRY`. `packages/domain/package.json` exports both `./lifecycle` and `./money`. `engine.ts` imports: both.

### #261 (`f9bc9bc`), My sign-ups

- `page.tsx`, `live.tsx`, `signup-api.ts`, `screens.spec.ts`: union of imports. `live.tsx` header: #131's status dot and #261's `MySignupsLink`. `screens.spec.ts` returns `db` (#261) and `deleted` (#131).
- `join.tsx`: #137's held sign-up flow stays. #261's line to `/me` is written on every sign-up (`addToMySignups`, a module function, because the React compiler lint refuses `Date.now()` inside the component). "See all my sign-ups" is a link in both status banners, the new reply and the held sign-up, since with #137 most sign-ups show the held one.
- Fix `66ecd3d`: since #131, `readPublicEvent` answers `deleted` for a deleted event, not `not-found`. #261's `fetchEventStatus` maps both to `missing`.

### #262 (`b4cf237`), results export

- `director.tsx`: ours's tabs, then #262's `ResultsPanel` line after them.

### #263 (`99694f7`), follow a player

- `screens.spec.ts`: `matchesWaiting` added to ours's imports; #263's two screens after #131/#250's.
- `docs/decisions/README.md`: both rows.

### #264 (`b8cbedb`), check-in

- One shared sign-up list. #264 had its own hook, `useSignupList` in `signups.tsx`, for the same job as #137's `useRegistrations`. It is folded into `useRegistrations`, which now takes a read mode (`"poll"`, `"once"`, `"off"`) instead of a boolean. `director.tsx` polls on the Sign-ups tab, and on the Players tab while anyone came from a sign-up (#137's cancelled flags); reads once on the Players tab before the start when the event is in the database (#264's Start check); otherwise off.
- `PlayersTab` takes #137's `cancelled` and #264's `registrations`, `loadSignups`, `goCheckIn`, `focusAdd`, `onFocused`. `SignupsTab` keeps the `signups` prop name and #178's sender, and takes #264's check-in props.
- Start (with #264's "not checked in" confirm) and the check-in button are hidden on a cancelled event, like #131's add form.
- ADR 0017 names the shared hook.

### #265 (`780be4c`), refused saves and the launch flush

- `apps/events/lib/use-event.ts`: #265's version (options from `kinds.ts`, steps from `sync-event.ts`, the event's save lock, the refusal notice), with #131's deleted handling put back: the `gone` flag, `deletedElsewhere` on a `deleted` save and on revision `none` plus `isDeleted`, the `deleted` status, `removeHere` and `deleteEverywhere`.
- `store.ts`: `PushOutcome` has both #131's `deleted` and #265's `refused` with `code`.
- `director.tsx`, `team-director.tsx`: `useSavedEvent(id, LIVES)` and `(id, TEAM)`, taking `notice`, `removeHere` and `deleteEverywhere`.
- Home page: #131's Remove rows, with #265's flush note and "Not sent" tag.
- README `apps/events` row: #265's.
- Fix `3c9b4a1`: the launch flush already leaves anything but saved, error and off as it is, so a deleted event stays unsent. The comment says so and a test covers it.

### #266 (`8976c0a`), run again

- `director.tsx`: #266's `DirectorFor` wrapper (keyed by event) around ours's body. `PayoutsTab` takes both `actions` (#131) and `say` (#266); "Run again" comes before the "This event" actions. `LastTime` is hidden on a cancelled event.
- Home rows: #131's Remove and #266's Run again (lives events only).
- `packages/domain/package.json`: exports `./my-signups` and `./repeat`. README domain row: `repeat.ts` added.
- Commit `3af8fb3`: decision renumbered 0015 to 0020 (file, heading, id, README row), and #265's 0018 gets its README row.

### #270 (`9834788`), lost save reply

- `use-event.ts`: the #265/#131 reconcile, sending through #270's `sendNext`, with an exhaustive switch: saved and again go on, stale takes the database's copy, `deleted` lets go of the event (#131), `refused` sets #265's notice from `refusalNote(code, message)`, offline stops.
- `lost-reply.ts`: maps `deleted` in both `sendNext` and `sendEarlier` (clears `unanswered`, answers `deleted`), and `refused` carries `code`. Its test mirrors `pushCloud` (deleted, refused with code). The old "unknown outcome" test used `deleted`, which is now mapped, so it uses a made-up status; a new test covers `deleted`.
- `store.ts`: #131's `removeLocal`, and `export type PushOutcome`.
- Fix `690fdeb`: #265's launch flush (`flush.ts` `sendOne`) now sends through `sendNext` too. A lost reply in the flush is recorded, and the next launch sends the lost save again before the change made after it. Stale, refused and deleted leave the copy as it is. When the earlier save is what went through, the change after it goes next (four rounds at most); any other change still unsent is left to its director screen, as before. New test in `flush.test.ts`.

### #273 (`8594d1a`), draw card names

- `apps/events/e2e/lives.spec.ts`: #266's test, then #273's.

### #251 (`f57779f`), local QA gate

- `LEAD.md`: #251's two Dec 16 bullets, then #248's "Before each new piece of work" bullet in place of the old "Before building resumes".
- README race sentence: #251's wording, with the full race list.
- `docs/decisions/README.md`: #251's 0012 and 0013 rows, and every later row.
- `docs/process/workflow.md`: #251's Local run line, and #142's lessons line.
- Fix `a23ad00`:
  - `retro-stats.mjs` (#142) counts sign-offs with `parseSignoff`. Since #251, a QA approval without a Local run line parses as an error, so every QA approval before decision 0013 dropped out of the weekly retro (its test failed). `parseSignoff(text, { localRun: false })` reads it without that rule; the gate still asks for the line.
  - `qa-local.mjs` ran the four race files `dev` had when #251 was written. It now runs the eight CI runs, and a test keeps `RACE_FILES` equal to `ci.yml`'s races line.
- Commit `1218222`: README row for decision 0019 (#270), and the README's migration list (0001 to 0006, 0010 to 0014 and 0016 to 0018).
- Fix `5951ddf` (#137 x #229, found by the full run at the end): 0017's test checked that the venue functions are the only public `server_` functions. #137's 0018 adds `server_signup_code`, so the list names it too, under the same security definer and `search_path` checks. In the real merge this belongs right after #137 (or after #229, whichever is second).

## Renumbering

Decision records, in merge order:

| Number | PR | Change |
|---|---|---|
| 0013 | #251 | kept |
| 0014 | #260 (not merged) | kept free for #260 |
| 0015 | #262 | kept (merges before #266) |
| 0016 | #263 | kept |
| 0017 | #264 | kept |
| 0018 | #265 | kept; README row added |
| 0019 | #270 | kept; README row added |
| 0020 | #266 | was 0015 |
| 0021, 0022 | #276, #277 | both now say 0020; each needs the next free number when it merges |

Migrations: no renumbering. 0010 (#131), 0017 (#229), 0011 and 0018 (#137). 0011 lands after 0017; `WAITING_FOR` in `packages/db/src/local.ts` covers that, and the database tests pass.

## Test results

On the branch head, on the agents' machine (Postgres 16, no Chromium):

- `turbo run lint typecheck test --concurrency=2 --force --continue`: 23 of 23 tasks passed. Unit tests: domain 231/231, events 125/125, api 188 pass and 38 skipped (the race files, which need Postgres), db 172 pass and 8 skipped (the same), mcp 8/8, mobile 10/10, venue 2/2. The first full run failed one db test, 0017's list of server functions, which led to fix `5951ddf`; the run above is after it.
- Gate tests (`node --test .github/scripts/*.test.mjs`): 92/92.
- Race files on a throwaway Postgres 16 (`RUNOUT_PG_BIN=/usr/lib/postgresql/16/bin`, the eight files in `qa-local.mjs`'s `RACE_FILES`, `--test-concurrency=1`): 52/52.
- Not run: the Playwright specs (no Chromium on this machine) and `qa-local.mjs`'s build and staging steps.
- Known flakes (from the team notes) did not show up in these runs: the "555" request id in contact-leak checks, "0199" in `updatedAt`, and out-of-memory kills of PGlite tests under load.

## Risks and notes

- **New heads mean new sign-offs.** Every resolution above changes the merged result. If the real merge is done by updating each pull request's branch, each one gets a new head and the gate needs every role again on that head. If the owner merges this branch's commits into `dev` directly, the resolutions are reviewed here instead. That choice is the owner's. "Require branches to be up to date" in branch protection would force the first way.
- **Code no pull request carries:** the #249 store redesign (has-code check, batched code, lock order), the shared sign-up hook for #264, the `use-event.ts` merge for #265 and #270, and the flush through `sendNext`. These need a Reviewer and Backend QA before the real merge.
- **No browser tests ran.** The machine has no Chromium, so the Playwright specs (e2e, screens, QA walk-through) are type-checked only. The UI resolutions in `join.tsx`, `director.tsx`, `signups.tsx` and the home page are unchecked in a browser.
- **Found while merging, not fixed** (each needs its owner, and some need wording):
  - #263 x #250: after End early, the follow card says Winner for every player still in; after a finish with a named winner, it says Winner for players still in who did not win. A cancelled event still shows table calls and the tab-title call.
  - #262 x #250: the copied summary of an event ended early says "1st" for one of the players who split the prize. A cancelled event's summary reads as running or not started.
  - #261 x #131: a cancelled event reads as running on My sign-ups (there is no cancelled status in `PublicStatus`).
  - #265 x #131: an event deleted on another device stays "Not sent" on the home page, and counts in the unsent note, until its director screen is opened.
  - `afterSaved` in `sync-event.ts` has no caller now (`sendNext` does that step). It can go.
  - `store.ts`: `removeLocal`'s doc comment sits above `stillPlayingKey` (from #131 and #250 together).
  - `AGENTS.md` rule 8 still says "until #142 is on dev".
  - MCP marks `cancel_signup` as destructive.
- **#251 last.** See "Sign-offs at the current heads".
- **#276 and #277**, opened during the rehearsal, also change `director.tsx`, `screens.spec.ts` and the board, and both use decision 0020.
- **CI cost once Actions is back.** Each push to `dev` starts CI; with 17 merges in a row, cancel-in-progress keeps only the last run going.

## Doing the real merge

Follow the order above. For each pull request, `git merge --no-ff` its head, resolve as written for it, run `turbo run lint typecheck`, and add its Fix commit where there is one. Then run the full gate once at the end. Or compare: `git diff agent/merge-rehearsal <your result>` should show only changes that came after this rehearsal.
