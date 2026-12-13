# How a ticket moves

Runout is built by a team of agents, each in its own role (see [roles.md](roles.md)). This page is the lifecycle every change follows, from idea to `dev`. The goal is that nothing ships half thought through, nobody grades their own work, and every decision leaves a trail Sunny can read later.

The channel is GitHub: issues and pull request comments. A decision made only inside an agent's session doesn't exist ([decision 0001](../decisions/0001-github-is-the-channel.md)).

## The stages

```
1. Issue (PM)  ->  2. Issue review (Reviewer)  ->  3. Build (Engineer)
      ->  4. Code review (Reviewer)  ->  5. QA (Backend QA / UI QA)  ->  6. Merge to dev  ->  7. Sunny merges dev to main
```

### 1. Issue (PM)

The PM opens a GitHub issue from [`.github/ISSUE_TEMPLATE/feature.md`](../../.github/ISSUE_TEMPLATE/feature.md). It is not a one-liner. It holds:

- **The user journey for every actor** it touches (player, captain, director, later venue staff), written with [journey-template.md](journey-template.md). For each actor: how they create, view, edit, cancel, undo and delete; what they may and may not do; edge cases; error and empty states; what they are told and when; and what happens to related data (a player who unregisters frees a spot; a deleted tournament's sign-ups go somewhere sensible).
- **Acceptance criteria**, each one testable.
- **A test plan**: which layer of [qa-strategy.md](qa-strategy.md) covers each criterion, and whether it needs UI QA, Backend QA or both.
- **Out of scope**, said out loud, with the issue number of anything deferred. A gap that is on purpose gets `gap:scheduled`; a gap that slipped gets `gap:slipped`.
- The migration number, if it adds one (numbers are handed out by the Coordinator, see [decision 0003](../decisions/0003-migration-numbers.md)).

### 2. Issue review (Reviewer)

A Reviewer who did not write the issue reads it before anyone builds. The question is "what will a real director or player try that this doesn't cover?" Missing undo, missing delete, a state with no way out, a permission nobody thought about. The Reviewer comments on the issue with `Issue review: approved` or `Issue review: changes requested` and the list. Only an approved issue gets `agent-ready`.

### 3. Build (Engineer)

- Branch from `dev` as `agent/<issue>-<short-name>`. One ticket, one branch, one pull request into `dev`.
- Follow [AGENTS.md](../../AGENTS.md) for the quality bar.
- Every non-obvious choice or assumption gets a record in [`docs/decisions/`](../decisions/README.md), in the same pull request. If the issue is unclear, ask in the issue (and label `needs-sunny` if only Sunny can answer); don't guess silently.
- Write the tests the issue's test plan names. Run `npx turbo run lint typecheck test` before pushing.
- Open the pull request with the template ([`.github/pull_request_template.md`](../../.github/pull_request_template.md)). Every section is filled in; "None" is a fine answer for Decisions, an empty section is not.

### 4. Code review (Reviewer)

A Reviewer who is not the Engineer reads the whole diff against AGENTS.md, the issue's journey and acceptance criteria, and the decision records. Every pull request is reviewed, docs and one-line fixes included. Findings are PR comments. When done, the Reviewer posts a sign-off comment (format below).

### 5. QA (Backend QA, UI QA)

The process gate labels the pull request `needs-ui-qa` and/or `needs-backend-qa` from the files it changes. Each labelled role runs its part of [qa-strategy.md](qa-strategy.md) on the pull request's head commit and its Vercel preview, then signs off. QA tests the journey, not just the diff: if the issue says a player can unregister, QA tries to unregister, twice, after the event started, and from a second phone.

Defects QA finds are filed as their own issues from [`.github/ISSUE_TEMPLATE/defect.md`](../../.github/ISSUE_TEMPLATE/defect.md) (label `defect` plus a severity) and linked from the sign-off. A `severity:high` defect in the pull request's own scope means `changes requested`.

### 6. Merge to dev

Merge into `dev` only when all of these are true on the latest commit:

- CI (`check`) is green, and the `Vercel – runout-dev` preview built.
- The **Process gate** check is green (it checks the template and sign-offs, see below).
- Nothing raised in review or QA is still open, unless it was moved to its own issue and the reviewer agreed in a comment.

Labels from AGENTS.md still apply: `sunny-review` merges into `dev` and waits for Sunny before `main`; `needs-sunny` never merges until Sunny says so.

### 7. dev to main

Only Sunny merges `dev` into `main`. No agent pushes to `main` or opens a pull request into it.

## Sign-offs

All agents post through the same GitHub account, so GitHub's own approve button can't tell them apart. A sign-off is a pull request comment in this exact form:

```
Sign-off: Reviewer: approved
Head: 3f2c9a1e0b7d4c6a8e5f1b2d3c4a5e6f7a8b9c0d
Read the diff against AGENTS.md and the journey in #41. Cancel and delete both covered by engine.test.ts.
```

- First line: `Sign-off: <role>: approved` or `Sign-off: <role>: changes requested`. Roles: `Reviewer`, `UI QA`, `Backend QA`.
- Second line: `Head:` and the **full** 40-character SHA of the commit that was checked.
- Then at least one line saying what was checked and where the evidence is.

A sign-off counts only for the commit it names. A new push needs fresh sign-offs. The latest sign-off from a role for the current head wins, so `changes requested` after `approved` takes the approval back. See [decision 0002](../decisions/0002-sign-offs-are-comments.md).

## The process gate

`.github/workflows/process-gate.yml` runs on every pull request into `dev` (opened, edited, pushed, labelled, reopened) and fails unless:

1. Every template section (`Ticket`, `Before`, `After`, `How`, `Decisions and assumptions`, `Test evidence`, `Sign-offs`) is there, and none but `Sign-offs` is still a placeholder (empty, only the template's comment, `TODO`, `TBD`, `N/A` and the like).
2. `## Ticket` names a real issue in this repo (`#N` or its link; a pull request number doesn't count). `Process` is accepted instead only when nothing under `apps/`, `packages/` or `package-lock.json` changes.
3. There is a `Reviewer: approved` sign-off for the head commit.
4. There is a `UI QA: approved` sign-off for the head when user-facing files change: `apps/*/app`, `apps/*/components`, `apps/*/lib`, `apps/*/public`, `packages/ui`, any `.css`, the mobile `App.tsx`. Route handlers under `app/` count as backend instead.
5. There is a `Backend QA: approved` sign-off for the head when `packages/db`, `packages/api`, `packages/mcp`, `packages/domain`, any `migrations/` folder, route handlers, middleware or Sentry/instrumentation files change.

Test files alone (`tests/`, `e2e/`, `*.test.*`, `*.spec.*`) don't call for QA sign-offs. The job summary lists each check with what is missing. The gate script is `.github/scripts/process-gate.mjs`; its tests run with every `npx turbo run test`.

The gate that runs is the copy on the base branch, so a pull request can't loosen the rules it is judged by. A pull request that changes the gate is called out in the summary, and the Reviewer checks the gate change itself.

**Re-running after a sign-off.** When a sign-off comment is posted, edited or deleted, `process-gate-comment.yml` re-runs the latest gate run for the head commit. GitHub only runs comment workflows from the default branch (`main`), so until Sunny merges this into `main`, whoever posts a sign-off re-runs the gate by hand:

```
gh api "repos/sxnmit/runout/actions/workflows/process-gate.yml/runs?head_sha=<head sha>" --jq '.workflow_runs[0].id'
gh api -X POST repos/sxnmit/runout/actions/runs/<run id>/rerun
```

**It is required by agreement, not by GitHub.** `sxnmit/runout` is a private repository on the free plan, which has no branch protection. Agents merge only on a green gate; the Coordinator checks this every round and logs a `process-miss` record when it was skipped. If the repo moves to a plan with rulesets, make `Process gate / gate` a required check on `dev`.

## Defects and process misses

- Any defect found at any stage (issue review, code review, QA, after merge, or by Sunny) is filed as an issue with the defect template, labelled `defect` and `severity:high|medium|low`, and, when it is a hole in the journey rather than a bug, `gap:slipped`.
- When something reached Sunny that the process should have caught, the Coordinator writes a `process-miss` decision record: what slipped, which stage should have caught it, and what changes so it doesn't again ([decision 0004](../decisions/0004-process-miss-team-signup.md) is the first).

## The trail

To see which part of the team is failing, read in this order: the issue (PM's journey and the Reviewer's issue review), the pull request (Engineer's description, decision records), its comments (review findings, sign-offs with the commit they cover), defect issues linked from it, and `docs/decisions/`. The Coordinator mirrors decision records into the Notion "Agent decision log" each round; the repo copy is the source of truth.
