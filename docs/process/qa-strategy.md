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
| Screenshots | Every changed screen at phone and desktop, compared with `dev` | `screens.spec.ts`, the `Screenshots` job | Every UI pull request |
| Accessibility | Roles and labels (tests use `getByRole`), keyboard reachability, focus, contrast, text at 200% zoom | Playwright locators plus the UI QA walk-through | UI QA |
| Exploratory walk-through | It works and feels right on a real deployment, end to end, as each actor | The pull request's `runout-dev` Vercel preview against staging | UI QA, every user-facing pull request |
| Concurrency and load | No double-booking, caps hold, no lost writes under parallel use | PGlite scripts or staging | Backend QA, every backend pull request |
| Error monitoring | No new errors after the walk-through | Sentry on the preview | Backend QA and UI QA |

A test that asserts nothing a player, director or rule cares about doesn't count (AGENTS.md, "What counts as slop").

## UI QA: what a sign-off means

For every pull request labelled `needs-ui-qa`:

1. **Journey E2E.** The Playwright specs cover the issue's journey for each actor, including the unhappy paths: cancel, undo, delete, a second attempt, a closed or full event, a network error, an empty list. If a path has no spec, QA writes one or files a defect.
2. **Walk-through on the deployed preview.** Open the pull request's `runout-dev` Vercel preview (made-up data only, never real names or phones). Walk every actor's journey at **390 wide (phone)** and **1440 wide (desktop)**, and the board at TV size if it changed. Take **full-page** screenshots of every state visited, not just the top of the screen.
3. **Accessibility basics.** Every control reachable and usable by keyboard, visible focus, labels on inputs, buttons named for what they do, text readable at 200% zoom, colour not the only signal.
4. **UX and aesthetic critique.** A short paragraph: does it match Runout's look, is anything cramped, misaligned, truncated or ugly, is the wording plain, does every state tell the person what to do next, would a director at a busy venue understand it in five seconds. Aesthetic issues are findings too (usually `severity:low` or `medium`).
5. **Sentry.** After the walk-through, check Sentry for new errors from the preview. Filter by `environment:preview` (what `apps/events/sentry.shared.ts` sets from `VERCEL_ENV` on a preview), so errors from production or local runs don't hide or pose as the preview's.
6. **Sign off** with the head SHA, the screenshots (or links to them), the critique, and the defects filed.

**When there is no preview.** The Vercel Hobby plan has a daily deploy cap. If the head commit has no preview yet, the walk-through waits for one; it is not skipped and the sign-off is not given. QA says so in a comment (`UI QA: waiting for a preview of <sha>`) so the trail shows the wait.

**Saving previews.** The cap is shared by every pull request, and the `runout-dev` project builds a preview for every push, including pull requests that change only `docs/` or `.github/`. Skipping those would save deploys, but it can't be done safely in the repo today: the setting that does it (an `ignoreCommand` in `vercel.json`, or the project's Ignored Build Step) has to live in the Vercel project's root directory, the live `runout` project builds from the same repository, and a wrong command there could skip a production build. So it stays a Vercel project setting on `runout-dev` only, for Sunny to set if the cap keeps biting (for example an Ignored Build Step that exits 0 when a commit changes nothing outside `docs/`, `.github/` and `*.md`). Until then, the Coordinator avoids pushing docs-only commits in bursts.

## Backend QA: what a sign-off means

For every pull request labelled `needs-backend-qa`:

1. **Contract.** Every new or changed action in `packages/api` and every MCP tool has tests for valid input, each kind of invalid input, and the permission boundary (anon, a wrong director key, the right one).
2. **Database.** Migrations apply from scratch and re-run without error; the migration number is the one assigned ([decision 0003](../decisions/0003-migration-numbers.md)); RLS is on; anon and authenticated can't read private tables; `security definer` functions set `search_path`. Data a migration changes or deletes is called out for `sunny-review`.
3. **Concurrency and load.** Fire many calls at once and check the invariants hold. For example: 50 parallel `register_player` or `register_team` calls against PGlite for an event with 16 spots must leave exactly 16 confirmed and the rest waitlisted, no duplicates by phone, and the per-event row cap enforced. Two directors saving the same event at once must not lose a write. Record the numbers in the sign-off.
4. **Staging, when it matters.** For changes that depend on real Postgres behaviour PGlite may not share (locks, timing), repeat the load test against staging (`runout_local`) with made-up data. Never the live `runout` project. If staging is behind `dev` (a merged migration the change needs isn't applied yet), the preview and staging can't back this sign-off: say so in it, naming the missing migration.
5. **Sentry.** After testing the preview, check Sentry, filtered by `environment:preview`, for new errors and that nothing names a player, phone or director key.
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

- Automated accessibility scanning (for example `@axe-core/playwright`) isn't installed yet. Until a ticket adds it by name, accessibility is checked by role-based locators and by hand in the walk-through.
- Sandboxed agents can't run Playwright browsers locally; E2E and screenshots run in GitHub CI, and the walk-through runs on the deployed preview.
