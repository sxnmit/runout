# QA strategy

Runout runs real tournaments with real money and real weekly players. QA's job is to find what a director or player will hit on the night before they do. That means testing the journey (every actor, every verb, every state), not only the lines that changed.

## The test pyramid

From many fast tests at the bottom to a few slow, human-eyed checks at the top. Each acceptance criterion in an issue maps to at least one layer.

| Layer | What it proves | Where | Runs |
|---|---|---|---|
| Domain unit tests | The rules: brackets, standings, team caps, sign-up checks, table time, tax | `packages/domain/tests/*.test.ts` (`node --test`) | CI `check`, every push |
| Database / integration | Migrations apply in order and re-run safely; RLS and grants; `security definer` functions; what anon can and can't reach | `packages/db/tests/*.test.ts` on PGlite (a real Postgres engine in-process) | CI `check` |
| API and contract | Typed actions in `packages/api` and the MCP server's tools: inputs validated, errors in plain language, shapes stable | `packages/api/tests`, `packages/mcp/tests` (against PGlite) | CI `check` |
| App unit tests | Client logic: local store, adopt, Sentry scrubbing | `apps/*/tests` | CI `check` |
| E2E (Playwright) | Each user journey through the real built app on the fake database: create, edit, cancel, undo, delete, errors, empty states, offline | `apps/events/e2e`, `apps/venue/e2e` | CI `check` |
| QA walk-through | The main journeys (director creates and runs an event, player sign-up through the shared link, live view, bar TV board) on a production build, at phone and desktop width: a full-page picture, an axe scan and the console errors of every step | `apps/events/e2e/qa.spec.ts`, the `QA walk-through` workflow (artifact `qa-walkthrough`, and `pr-<N>/qa/<sha7>/` on the `screenshots` branch) | Every pull request that changes app code |
| Screenshots | Every changed screen at phone and desktop, compared with `dev` | `screens.spec.ts`, the `Screenshots` job | Every UI pull request |
| Accessibility | Roles and labels (tests use `getByRole`), WCAG 2.1 A and AA rules axe can check (contrast, names, landmarks), keyboard reachability, focus, text at 200% zoom | Playwright locators, the walk-through's axe scan, and UI QA by hand | UI QA |
| Exploratory review | It works and feels right end to end, as each actor: looks, layout, wording, flow | The QA walk-through's pictures and report, plus specs or screens UI QA adds for what the walk-through doesn't reach | UI QA, every user-facing pull request |
| Concurrency and load | No double-booking, caps hold, no lost writes under parallel use | PGlite scripts or staging | Backend QA, every backend pull request |
| Error monitoring | No errors in the page or console during the walk-through; no new errors once merged | The walk-through report (page errors fail it); Sentry on the `runout-dev` deployment of `dev` | UI QA (report), Backend QA (Sentry) |

A test that asserts nothing a player, director or rule cares about doesn't count (AGENTS.md, "What counts as slop").

## UI QA: what a sign-off means

For every pull request labelled `needs-ui-qa`:

1. **Journey E2E.** The Playwright specs cover the issue's journey for each actor, including the unhappy paths: cancel, undo, delete, a second attempt, a closed or full event, a network error, an empty list. If a path has no spec, QA writes one or files a defect.
2. **The QA walk-through.** The `QA walk-through` workflow runs on the pull request's head commit: a production build on the fake database, every main journey at **390 wide (phone)** and **1440 wide (desktop)**, the board at TV size (1920) and desktop, with a **full-page** picture of every step. Read it from the `screenshots` branch, under `pr-<N>/qa/<first 7 of the head sha>/` (agents' sandboxes can't download artifacts): `gh api -H "Accept: application/vnd.github.raw" "repos/sxnmit/runout/contents/pr-<N>/qa/<sha7>/report.md?ref=screenshots"`, then each picture under `shots/` the same way (list them with `gh api "repos/sxnmit/runout/contents/pr-<N>/qa/<sha7>/shots?ref=screenshots"`). A person can open `index.html` from the run's `qa-walkthrough` artifact instead. Look at every picture of the journeys the change touches. Check the run is for the head SHA you are signing off. If the change adds a screen or a step the walk-through doesn't reach, add it to `apps/events/e2e/qa.spec.ts` (or ask the Engineer to) so the next run covers it; a journey that is not covered is not signed off as walked.
3. **Accessibility.** Read the report's axe findings (WCAG 2.1 A and AA). They don't fail the run; QA judges each one and files a defect for any that a change made or made worse (`severity:medium` for a real barrier). By hand, from the pictures and the specs: every control named for what it does, labels on inputs, colour not the only signal, text readable at 200% zoom.
4. **UX and aesthetic critique.** A short paragraph from the pictures: does it match Runout's look, is anything cramped, misaligned, truncated or ugly, is the wording plain, does every state tell the person what to do next, would a director at a busy venue understand it in five seconds. Aesthetic issues are findings too (usually `severity:low` or `medium`). Answer every question in the [design checklist](design-checklist.md) for each screen the change touches (Dec 15).
5. **Errors.** The report lists console errors per step and uncaught page errors (these fail the run). Errors from the stand-in database's address are counted apart and are not the app's.
6. **Sign off** with the head SHA, the run's link, the pictures that matter (in the comment or the description), the critique, and the defects filed.

**When the run is missing or red.** If the head commit has no finished walk-through, the sign-off waits; QA says so in a comment (`UI QA: waiting for the QA walk-through of <sha>`). A red run is a finding unless the failure is plainly unrelated flakiness, which QA re-runs once and notes.

**After merge.** `runout-dev` builds `dev` against staging, so Sunny can see what is on `dev`. That deployment is not part of a pull request's sign-off; QA may look at it after merge, made-up data only.

## Backend QA: what a sign-off means

For every pull request labelled `needs-backend-qa`:

1. **Contract.** Every new or changed action in `packages/api` and every MCP tool has tests for valid input, each kind of invalid input, and the permission boundary (anon, a wrong director key, the right one).
2. **Database.** Migrations apply from scratch and re-run without error; the migration number is the one assigned ([decision 0003](../decisions/0003-migration-numbers.md)); RLS is on; anon and authenticated can't read private tables; `security definer` functions set `search_path`. Data a migration changes or deletes is called out for `sunny-review`.
3. **Concurrency and load.** Fire many calls at once and check the invariants hold. For example: 50 parallel `register_player` or `register_team` calls against PGlite for an event with 16 spots must leave exactly 16 confirmed and the rest waitlisted, no duplicates by phone, and the per-event row cap enforced. Two directors saving the same event at once must not lose a write. Record the numbers in the sign-off. Since Dec 15 the `races` job (real Postgres 16) doesn't run on pull requests ([decision 0012](../decisions/0012-ci-minutes.md)): for a change that touches saves, sign-ups or venue sessions, the sign-off cites either the builder's local run of the race files (output pasted in the pull request) or a CI run started with Run workflow on the branch.
4. **Staging, when it matters.** For changes that depend on real Postgres behaviour PGlite may not share (locks, timing), repeat the load test against staging (`runout_local`) with made-up data. Never the live `runout` project. If staging is behind `dev` (a merged migration the change needs isn't applied yet), staging can't back this sign-off: say so in it, naming the missing migration.
5. **Sentry.** There are no previews of pull requests, so after a backend change merges, check Sentry for the `runout-dev` deployment of `dev` (filtered by the environment `apps/events/sentry.shared.ts` sets from `VERCEL_ENV` on that deployment) for new errors and that nothing names a player, phone or director key. Before merge, the walk-through report's page and console errors stand in for it.
6. **Sign off** with the head SHA, what ran, the numbers, and the defects filed.

## Filing defects

Every defect is a GitHub issue from the defect template:

- Label `defect` and one severity:
  - `severity:high`: wrong results, lost or leaked data, money wrong, a player or director blocked with no way forward, a crash on a main flow.
  - `severity:medium`: a flow works but is confusing, a missing undo or cancel with a workaround, a broken secondary state, an accessibility failure.
  - `severity:low`: cosmetic, wording, minor layout.
- Add `gap:slipped` when it is a hole in the journey that should have been in the issue (for example "players can't unregister themselves").
- Link it from the sign-off or review comment, and from the pull request it was found in.
- A `severity:high` defect inside the pull request's scope blocks the sign-off. Others can be fixed in the same pull request or move to their own ticket by agreement in a comment.

## Known gaps in tooling

- The axe scan (`@axe-core/playwright`, since #191) reports but doesn't fail the run until there is an agreed baseline; keyboard reachability and focus are still checked through the specs and by hand.
- Sandboxed agents can't run Playwright browsers locally; E2E, screenshots and the QA walk-through run in GitHub Actions, and QA reads their artifacts.
- The walk-through covers lives events in `apps/events`. Team events and the venue app rely on their E2E specs and the `Screenshots` job until journeys for them are added to `qa.spec.ts`.
- Players can't cancel their own sign-up in the app yet; the walk-through covers the director removing one.
