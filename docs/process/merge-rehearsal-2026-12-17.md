# Merge rehearsal 2, Dec 17 2026

A second dry run of the merges into `dev`, rebuilt from the pull requests' current heads, for when the owner turns off `dev`'s required check. It replaces the Dec 16 rehearsal (`docs/process/merge-rehearsal-2026-12-16.md` on `agent/merge-rehearsal`, head `8efa6fa`), which used older heads and did not have #276, #277 and #278.

Branch: `agent/merge-rehearsal-2`, made from `origin/dev` at `eae1d55`. Nothing was merged into `dev` or `main`, no pull request branch was pushed to, and no setting was changed.

How it is built, same as the first rehearsal:

- Each head is merged with `git merge --no-ff`, in the order below. When a merge has conflicts, the merge commit keeps the conflict markers and the next commit, "Resolve #N merge: ...", resolves them, so each resolution can be read on its own. A merge commit with markers does not build on its own.
- A "Fix #A x #B" commit is a change two pull requests need only once both are in (no git conflict, but a test or a rule breaks).
- Each head was read with `gh api repos/sxnmit/runout/pulls/<N>` at the moment it was merged.

## How the old resolutions were reused

For each conflicted file, the conflicted text (with the marker labels taken out) was compared with the same file in the old rehearsal's merge commit.

- Same text: the old resolution was taken as is.
- Different text (a head had moved, or a pull request was new): `git merge-file <old resolution> <old merge> <new merge>` carries the old resolution onto the new text, and what was left was resolved by hand, the same way as before.

Old Fix commits were cherry-picked where they still applied. All of them did.

To check one step yourself, for example #261: `git diff 7388d14 9a4a1cb -- apps/events/components/join.tsx` shows how this resolution differs from the old one. Here that is #137's new `noCodeHint` line.

## Order and heads used

| # | PR | What it does | Head used | Same head as Dec 16? |
|---|---|---|---|---|
| 1 | #248 | LEAD.md: build hold lifted | `e856ac9` | yes |
| 2 | #142 | Agent role files, automated Reviewer and QA, weekly retro | `85ec806` | no (`b503d77`) |
| 3 | #131 | Cancel, reopen, end early, delete an event (migration 0010) | `2fa07a0` | no (`5fad435`, focus changes) |
| 4 | #250 | Directors finish a tournament with the real result | `e2e0c2e` | no (`fe1e9cc`) |
| 5 | #229 | Venue access through the server (migration 0017) | `0a064a4` | yes |
| 6 | #137 | A player cancels their own sign-up with a private link (migrations 0011, 0018) | `1982b58` | no (`02e4ce4`) |
| 7 | #249 | Sign-up bursts: the event's lock held for one round trip | `315650d` | yes |
| 8 | #178 | Spots, money and number fields hardened | `7847acf` | no (`1b79c98`, `directorPot`) |
| 9 | #261 | My sign-ups page | `f9bc9bc` | yes |
| 10 | #262 | Results export | `b4cf237` | yes |
| 11 | #263 | Follow a player on the live view | `99694f7` | yes |
| 12 | #264 | Check-in at the door | `b8cbedb` | yes |
| 13 | #265 | Refused saves, unsent events sent at launch | `780be4c` | yes |
| 14 | #266 | Run it again next week | `8976c0a` | yes |
| 15 | #270 | Keep an offline edit after a lost save reply | `9834788` | yes |
| 16 | #273 | Draw cards: long names wrap | `8594d1a` | yes |
| 17 | #276 | Match clock: how long each match has been on its table | `d37fad0` | new |
| 18 | #277 | TV board "Now calling" banner | `74a4e92` | new |
| 19 | #278 | Two players with the same name need a note | `b13e9e2` | new |
| 20 | #251 | Local QA gate; CI on `dev` only lints and type-checks | `f57779f` | yes |

**#137 moved while this ran.** The first pass used `3a82641`. The head moved to `1982b58`, so everything from #137 onward was redone on `1982b58`. The redo matched the first pass except for #137's own change (checked with a tree diff). `1982b58` was still #137's head when this branch was pushed.

Why this order: process first; migrations in number order (#131's 0010, #229's 0017, then #137's 0011 and 0018; `WAITING_FOR` in `packages/db/src/local.ts` lets 0011 run after 0017); then server and data (#249, #178); then features; #251 last, because its gate refuses any QA approval without a `Local run:` line, and almost none of the earlier approvals have one.

## Each step

Commits on `agent/merge-rehearsal-2`, oldest first. "Old" is the matching commit on `agent/merge-rehearsal`.

### #248, #142, #131, #250

Clean merges: `4e950ff`, `0a9727c`, `0bd0da4`, `8cfb51c`.

### #229: `f6a2147`, resolved in `c9497ed`

Same conflicts as before; old resolution `734fbd3` taken as is (both race files in `ci.yml`, both sections in ADR 0006).

### #137: `38d98e4`, resolved in `161d451`

17 files, mostly the old resolution (`2340540`). New in this head:

- `packages/db/src/local.ts`: #137's version.
- `packages/db/src/store.ts`: #229's venue section, then `signupWriter(sql, id, codes)`.
- `join.tsx`: old resolution plus #137's new `noCodeHint` import and line, and the `fetchStanding` import.
- `ui.tsx`: #250's duplicate `formatWhen` dropped, #137's kept (as before).
- Fix `36afe26` (old `53dee96`): `lifecycle.test.ts` expects reopen's sign-up to answer a 32-hex private code. Test only.
- Fix `cfc25d6` (old `5951ddf`): 0017's test lists every public `server_` function, now with 0018's `server_signup_code`. Test only. In the first rehearsal this was found at the end; here it sits right after #137.

### #249: `63f4b9b`, resolved in `bfd791e`

Old resolution `7dfbee6` (the batched sign-up writes carry #131's event-row lock and #137's private code), plus #137's new head:

- `READ_SIGNUP_LIST` reads `withdrawn_by` and `withdrawn_at` through `to_jsonb(e)`, so it still works before 0018 runs.
- The `HAS_CODE` comment says why it is a check and not a savepoint: postgres.js fails the whole transaction on any failed statement.
- `SignupWriter.codesReady()` is new: #137's head asks it, and it answers `withCode`, which was read with the lock, so it costs no round trip.
- Fix `5f5fd75` (old `85d8fae`): `lifecycle-races.test.ts` takes the code out before comparing. Test only.

### #178: `302c9bc`, resolved in `0544d32`

Old `598f9f8`, plus #178's new head: `director.tsx` imports `directorPot` and passes `pot={directorPot(t)}` to `RoundHead`. `e2e/signup.spec.ts`: #137's no-codes test, then #178's tests.

### #261: `fde1494`, resolved in `7388d14`

Old `9a4a1cb`, plus `page.tsx` importing `FLASH, showQuestion` (#131's new head), and #137's `noCodeHint` line above the "See all my sign-ups" link in `join.tsx`.

- Fix `436fb37` (old `66ecd3d`): a deleted event reads as missing on My sign-ups. **Changes behaviour.**

### #262 to #273

All conflicts matched the old rehearsal once the new heads' own changes were carried (the moves were `directorPot`, #131's focus changes in `page.tsx` and `team-director.tsx`, and how git lays out the `screens.spec.ts` hunks). Resolutions:

- #262 `54bc51a`, #263 `8e74aab`, #264 `f90e4f3`, #265 `3b15f72`, #266 `1a87d59`, #270 `15a82bf`, #273 `2854dd6`. What each one does is in the commit message and in the Dec 16 doc.
- Fix `ddcc895` (old `3c9b4a1`, #265 x #131): the launch flush names the deleted answer. A comment and a test, no behaviour change.
- `c7df5e4` (old `3af8fb3`): #266's decision 0015 renumbered to 0020, and #265's 0018 gets its README row.
- Fix `f2c41b3` (old `690fdeb`, #270 x #265): the launch flush sends through `sendNext`, so a lost reply during the flush is recorded and sent again first. **Changes behaviour.**

### #276: `91b64a5`, resolved in `5246545` (new)

- Union of imports in `director.tsx` and `ui.tsx`. `packages/domain/package.json` exports `my-signups`, `repeat` and `match-clock`. Decisions README adds 0021. `screens.spec.ts` keeps #265's screens and adds #276's long-match screen after them.
- `apps/events/lib/use-event.ts`: **new code.** #276 notes when the database last answered (`noteHeard`). #276 put that in the old save loop, which #265 and #270 replaced. Here it goes into the new one: the time is taken before `sendNext`, and noted on `saved` (not on `again`); and before the revision check, noted unless the answer was `unsupported`, after #131's deleted branch.
- `useWatchTables` lands in `DirectorFor`; `LongMatchSetting` in `PayoutsTab`.

### #277: `064ce86`, resolved in `89af345` (new)

- `board.tsx`: #131's cancelled board (`CalledOff`) stays, and `BoardBody` takes #277's `called` tables.
- `screens.spec.ts`: every helper, then #277's `boardCalling`.
- `c8f8b99`: decision 0020 renumbered to 0022 (file, heading, README row).

### #278: `234bec4`, resolved in `8e3d90d` (new)

- `engine.ts` `addPlayer`: #131's `refuseIfCancelled` first, then #278's same-name check.
- `signup.ts`, `teams.ts`, `events.ts`: union of imports; `package.json` exports `./names`; README row 0023.
- `packages/db/src/store.ts`: #278's locked read of player names runs inside `limited(raw)`; #249's batched sign-up read is kept and also answers `confirmedNames` (empty when there are no settings). **New code.**
- `packages/api/src/server/signup.ts`: the same-name refusal comes after the "already listed" answer and before the join.
- `director.tsx`, `signups.tsx`: same-name note fields next to #137/#264's lists.
- `join.tsx`: #278's same-name refusal is checked before #250's `fetchStanding` (which would otherwise replace it with the finished notice), and `notMe` clears the name problem. **New code, changes what a player sees.**
- Fix `fb56b08` (#278 x #263, #266, #277): three domain tests added one name twice through `addPlayer`, which #278 now refuses. Each adds a second name and renames it, standing for a list saved before the rule. Test only.

### #251: `3b6e329`, resolved in `42540e5`

Old `b6582ce`, plus the 0021, 0022 and 0023 rows in the decisions README.

- Fix `67d2002` (old `a23ad00`, #251 x #142, #131, #137, #229, #249): the weekly retro counts QA approvals that have no `Local run:` line again (it had dropped all of them), and `qa-local.mjs` runs CI's eight race files, with a test that keeps them equal. **Changes behaviour** (gate tooling, not the app).
- `1b8240c` (old `1218222`): README row for #270's decision 0019, and the README's migration list.

## Which commits change behaviour

App behaviour that no pull request has on its own:

- `bfd791e` (#249 resolve): sign-up writes with #131's lock and #137's code in one batch, and `codesReady()`.
- `f90e4f3` (#264 resolve): one shared sign-up list with read modes.
- `3b15f72`, `15a82bf` (#265, #270 resolves): the save loop with #131's deleted handling.
- `5246545` (#276 resolve): where `noteHeard` is called.
- `8e3d90d` (#278 resolve): names in the sign-up batch, the order of checks in `join.tsx`.
- Fix `436fb37`: deleted reads as missing on My sign-ups.
- Fix `f2c41b3`: the launch flush goes through `sendNext`.

Tooling: Fix `67d2002` (retro counts, local race list).

Tests or docs only: `36afe26`, `cfc25d6`, `5f5fd75`, `ddcc895`, `fb56b08`, `c7df5e4`, `c8f8b99`, `1b8240c`.

Each of the behaviour changes above needs a Reviewer, and Backend or UI QA, before the real merge.

## Renumbering

Decision records:

| Number | PR | Change |
|---|---|---|
| 0013 | #251 | kept |
| 0014 | #260 (not in this rehearsal) | left free for #260 |
| 0015 | #262 | kept |
| 0016 | #263 | kept |
| 0017 | #264 | kept |
| 0018 | #265 | kept; README row added |
| 0019 | #270 | kept; README row added |
| 0020 | #266 | was 0015 |
| 0021 | #276 | kept |
| 0022 | #277 | was 0020 |
| 0023 | #278 | kept |

Checked at the end: no two files share a number, every file has one README row, and no code comment points at an old number.

Migrations: no renumbering. 0010 (#131), 0017 (#229), 0011 and 0018 (#137); #249 and #276 to #278 add none. No two share a number.

## Test results

After each step, that step's packages: lint, type-check and tests (`turbo run lint typecheck test --filter=<packages> --concurrency=2 --force`, under the heavy-run lock). Unit counts, pass and skipped (skipped are the race files, which need Postgres):

| After | Counts |
|---|---|
| #250 | domain 153, db 144 + 8 skipped, events 43, api 155 + 28 skipped |
| #229 | domain 164, db 147 + 8, venue 2, api 174 + 32 |
| #137 | events 46, db 169 + 8, api 191 + 34, mcp 8, domain 168 |
| #249 | db 173 + 8, api 191 + 38; race files signup, burst, lifecycle, signup-admin, signup-codes-postgres: 25/25 |
| #178 | api 191 + 38, domain 182, events 61 |
| #261 | domain 195, events 73 |
| #262 to #273 | first pass (#137 at `3a82641`): events 83, 88, 88, 109, 116, 129, 136; domain 208 after #263, 231 after #266. The redo matched by tree diff and is covered by the final run |
| #276 | domain 248, events 144 |
| #277 | domain 260, events 144 |
| #278 | domain 293 of 296 (3 failed, fixed in `fb56b08`), then 296/296; api 203 + 40, db 173 + 8, events 144, mcp 8 |

Every step that was tested had no failures and clean lint and types, apart from the #278 row above.

At the end, on `1b8240c`:

- `turbo run lint typecheck test --concurrency=2 --force --continue`: 23 of 23 tasks. domain 296/296, events 144/144, api 203 pass + 40 skipped, db 173 pass + 8 skipped, mcp 8/8, mobile 10/10, venue 2/2.
- Gate tests (`node --test .github/scripts/*.test.mjs`): 92/92.
- The eight race files on a throwaway Postgres 16 (`RUNOUT_PG_BIN=/usr/lib/postgresql/16/bin`, `--test-concurrency=1`): 54/54.
- Not run: Playwright (no Chromium on this machine), and `qa-local.mjs`'s build and staging steps.

## Two known bugs, both from #131's End early

**1. The follow card says Winner after End early (#263).** `followState` in `packages/domain/src/follow.ts` answers `winner` for every player still in once the event is done. After End early, all of them split the prize, and none won. After a finish with a named winner (#250), players still in who did not win also see Winner.

Fix plan: read the place from `standings(t)`, which already knows both cases. Place 1 and `t.ended` not set: Winner. `t.ended` set: a new kind, for example "Split the prize, play stopped early". Any other place: "2nd of N" like the out state. No place (still in, not named): "Still in at the finish". Add tests for End early and for a finish with a runner-up. The wording is small: decide it and log it. Also return a cancelled state when the event is cancelled, so it stops showing table calls.

**2. The copied summary says "1st" for one player of a split (#262).** `summaryText` in `apps/events/components/results-export.ts` takes the first row with place 1. After End early every player still in has place 1, so it names one of them as 1st.

Fix plan: when `t.ended` is set, list everyone with place 1: "Play stopped early, prize split between A, B and C". Keep "1st, 2nd" for a finish. Say "cancelled" for a cancelled event instead of "under way" or "not started yet". Add tests for both.

Both fixes are small and belong in follow-up pull requests after these merge, not in a resolution here.

## Risks and notes

- **New heads mean new sign-offs.** Every resolution above changes the merged result. If each pull request's branch is updated instead, each gets a new head and needs every role again. If the owner merges this branch's commits into `dev`, the resolutions are reviewed here. That choice is the owner's.
- **New code that no pull request carries:** see "Which commits change behaviour". The #278 store and `join.tsx` changes and the #276 `noteHeard` placement are new in this rehearsal.
- **#278 against #264 and #266:** check-in at the door and Run again's quick-add can now hit #278's same-name refusal. Neither screen shows the note field, so the director gets the refusal with no way to add a note there.
- **#278 costs one round trip:** every locked save now reads the player names after taking the lock (#278's own design, not from the merge). It sits inside the event lock, so it adds to how long the lock is held.
- **#277 and #263 on a cancelled event:** the TV board's "Now calling" and the follow card's table calls are not hidden on a cancelled event.
- **#270 x #265 flush (`f2c41b3`):** the Reviewer noted that `sendNext` ignores what `keep` returns; still true here.
- **#137's pull request title** still says migration 0015; its files are 0011 and 0018.
- **No browser tests ran.** UI resolutions in `join.tsx`, `director.tsx`, `signups.tsx`, `board.tsx` and the home page are type-checked and unit-tested only.
- **Still open from the first rehearsal:** a cancelled event reads as running on My sign-ups; an event deleted elsewhere stays "Not sent" until opened; `afterSaved` in `sync-event.ts` has no caller; AGENTS.md rule 8 still says "until #142 is on dev".
- **Not in this rehearsal:** #260, #130, #80, #79, #76.

## Doing the real merge

Follow the order above. For each pull request, read its head again; if it moved, redo from there. `git merge --no-ff` the head, resolve as its Resolve commit here does, run that step's packages' lint, type-check and tests, and add its Fix commits. Then run the full gate and the race files once at the end. To compare: `git diff agent/merge-rehearsal-2 <your result>` should show only changes that came after this rehearsal.
