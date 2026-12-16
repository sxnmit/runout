# 0013: QA runs the full gate on our own machine

- **id:** 0013
- **date:** 2026-12-16
- **role:** Sunny (the idea); Engineer (how)
- **type:** process
- **size:** medium
- **status:** proposed

## Context

After [decision 0012](0012-ci-minutes.md), GitHub Actions minutes were still the bottleneck: about 150 to 200 left for December across Sunny's private repos, at roughly 11 billed minutes a merge on Dec 15 (LEAD.md, "CI minutes"). GitHub rounds every job up to a whole minute, so many short jobs cost as much as a few long ones.

Sunny, Dec 15, 11:17 PM Toronto: "The same way we have a builder can't we have a QA agent that builds the app locally on it's own computer and then browser tests without using GitHub actions?"

## Decision

**The full gate moves to our own machine; its meaning stays.** Nothing merges into `dev` without a recorded QA pass on the head commit.

1. **Local QA runner.** `node .github/scripts/qa-local.mjs` installs nothing and runs, in order: the gate's own tests; lint, type-check, unit and PGlite tests in every package; the four race files on a throwaway local Postgres 16; `next build` of `apps/events` and `apps/venue` against the stand-in database, then every Playwright project (e2e, screens and the QA walk-through) headless against the started apps, and the walk-through report; and a read-only staging smoke check (a build pointed at staging's public URL and publishable key from the git-ignored `.env.qa-local`, checking `/api/health` and the home page). It writes `qa-local/<sha7>/summary.md` and `results.json`, the logs, the pictures and the walk-through. `--publish --pr <N>` puts them on the `screenshots` branch (the folders the workflows used) and the screenshots block in the description; `--publish-dev` refreshes `dev/` after a merge.
2. **Sign-off line.** UI QA and Backend QA approvals carry the summary's last line, `Local run: <head sha> <pass counts>`; UI QA adds `Screenshots: <link>` for a change people see. The Process gate refuses a QA approval without the line, or whose sha isn't the head, with no counts, from a tree with uncommitted changes, or with a failed step (`localRunProblem` in `.github/scripts/process-gate.mjs`, tested).
3. **Light CI.** Pull request into `dev`: the gate's tests plus lint and type-check of the affected packages (`turbo run lint typecheck --affected` against `dev`). Push to `dev`: lint, type-check and unit tests of the affected packages. On both, when the change touches shared config (the root `package.json`, `package-lock.json`, `turbo.json`, any `tsconfig*.json`, an ESLint config, `.github/workflows/**`, `.github/scripts/**`, `.nvmrc` or `.node-version`), CI runs lint, type-check and unit tests in every package instead (`.github/scripts/ci-scope.mjs`, tested): Turborepo's `--affected` selects no package for `.github/**` or the root `package.json` and only the directly named packages for a lockfile bump (only `turbo.json` selects everything; Reviewer's dry runs on #251). Pull request into `main`, push to `main` and Run workflow: everything (all packages, Playwright, `races`), so `main` is checked in full before Sunny merges, not only after. The QA walk-through and Screenshots workflows run only by hand (Run workflow with the pull request number), as a fallback. Drafts and Markdown-only changes still run nothing; cancel-in-progress stays. The Process gate itself is unchanged apart from the line in step 2.

Small choices made and documented here (an Engineer's, under the sizing rules):

- **The specs keep the stand-in database**, not staging. CI always ran them that way, the fake database answers every request (`apps/events/e2e/fake-db.ts`), and pointing them at staging would make test runs write to staging and stop meaning what a CI pass meant. Staging gets its own read-only smoke step instead.
- **The server path stays off locally** (`RUNOUT_DATABASE_URL` is removed from the run's environment). The race files cover it on local Postgres, and `runout-dev`'s preview of `dev` covers it on staging after merge.
- **No `npm run qa:local` alias.** A script in the root `package.json` would make this a dependency-manifest change that needs both QA roles and an issue; the script runs as `node .github/scripts/qa-local.mjs`. Add the alias with the next change that touches `package.json` anyway.
- **Shared config forces a full CI run, decided by CI, not by turbo.** `ci-scope.mjs` diffs the base (the pull request's base branch, or the commit before a push) with `git diff --name-only` and fails safe: a missing base (a new branch's first push) or a diff git can't make also means every package. Markdown never forces it. A package's own `package.json` doesn't either (turbo selects that package and its dependents; a dependency change also changes the lockfile, which does).
- **One run per machine at a time** (a lock file in the temp folder): the apps' Playwright servers use fixed ports 3210 and 3220.

## Minutes per merge, before and after

Estimated from the workflows and their measured job times on Dec 14 to 16 (GitHub rounds each job up to a minute). "App-code merge" is a ready pull request that changes UI and backend code, merged after one push, with three sign-offs.

| Where | Before (Dec 15 rules) | After |
|---|---|---|
| CI `check` on the pull request | 2 (lint, types, unit in every package) | 1 to 2 (lint and types, affected packages; about 2 when shared config changed: lint, types, unit in every package) |
| QA walk-through on the pull request | 6 (walk-through 5, publish 1) | 0 (local) |
| Screenshots on the pull request | 3 | 0 (local) |
| Process gate and its sign-off re-runs | about 7 | about 7 (unchanged) |
| CI on the merge into `dev` | 8 (`check` with Playwright 6, `races` 2) | 2 (affected lint, types, unit; every package's when shared config changed, still about 2) |
| Screenshots on the merge into `dev` | 3 | 0 (`--publish-dev` locally) |
| **Total, app-code merge** | **about 29** | **about 11** |
| Each extra review-round push | about 12 | about 3 |
| Docs or `.github`-only merge | about 3 to 7 (gate; CI only if non-Markdown) | the same, plus CI about 4 when it changes a workflow, a CI script or other shared config (every package's lint, types and unit, about 2 on the pull request and 2 on the merge); about 1 otherwise |
| Each merge of `dev` into `main` (Sunny's, rare) | about 10 (`check` 2 on the pull request; `check` with Playwright 6 and `races` 2 after merge) | about 16 (the full 8 on the pull request and again after merge) |

About 150 minutes covered about 5 app-code merges before and covers about 13 after. The Process gate is now the largest part (one billed minute per run, and every sign-off comment starts two runs); it is the next lever if minutes are still short.

## Alternatives

- **A self-hosted GitHub runner on our machine:** keeps the checks as GitHub statuses, but needs a long-lived runner registration token and a machine that stays up, and runs untrusted pull request code on it with repository access. Not chosen for now; the recorded line gives the same proof without a token.
- **Run the walk-through and screenshots after merge only:** leaves UI QA nothing to sign off from before merge (rejected in 0012).
- **Pay for minutes:** Sunny's call, after exams.

## Consequences

- **The proof moves from a GitHub status to a recorded line.** The gate checks the line's form and sha, not that the run really happened; a QA agent could type it. The trust is the same as the sign-off itself (only collaborators' accounts count, edited sign-offs don't), and the published summary under `pr-<N>/local/<sha7>/` lets anyone check it.
- **Chromium on the agents' machine (blocker, Dec 16).** The cloud machine the agents run on blocks Playwright's browser download (its download host points at a closed address), and has no browser preinstalled. Until that is allowed, the local run's browser steps can't run there: QA runs `--skip events,venue` and starts the QA walk-through and Screenshots workflows by hand for UI changes, which puts back about 9 minutes per UI merge (about 20 instead of 11). Allowing Playwright's download (or a preinstalled Chromium) is an environment setting only Sunny can change.
- **Staging from the machine.** The same machine can't reach the staging Supabase host either, so the staging smoke step skips itself there and says so in the summary.
- **A broken test now shows up in QA's run, not on the pull request's CI.** Builders should run the local checks before marking ready; QA's run catches the rest before merge. `main` still runs everything.
- **Branch protection:** if required checks arrive later, CI's affected-only job can show green with zero tasks for a change outside the packages that isn't shared config (say `.gitignore` or an issue template); that is intended. A change to a workflow or CI script runs every package's checks.
- **Existing approvals:** once this reaches `dev`, a QA approval posted before it without a `Local run:` line stops counting on pull requests still open; QA posts a new sign-off with the line.

## Links

- Sunny's question, Dec 15 11:17 PM Toronto (the Runout lead's thread)
- [decision 0012](0012-ci-minutes.md); AGENTS.md rule 4; docs/process/workflow.md; docs/process/qa-strategy.md; docs/process/roles.md; LEAD.md "CI minutes"
- `.github/scripts/qa-local.mjs`, `.github/scripts/process-gate.mjs` (`localRunProblem`), `.github/workflows/ci.yml`, `qa.yml`, `screenshots.yml`
