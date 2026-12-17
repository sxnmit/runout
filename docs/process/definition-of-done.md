# Definition of done

A ticket is done when every box applies or has a written reason why not. "It works on the happy path" is not done.

## The issue

- [ ] The journey covers every actor the feature touches (player, captain, director, venue staff), each with create, view, edit, cancel, undo and delete where they make sense, permissions, edge cases, error and empty states, notifications, and what happens to related data.
- [ ] Acceptance criteria are testable and each has a test or QA step in the test plan.
- [ ] Anything left out is listed under Out of scope with its follow-up issue (`gap:scheduled`).
- [ ] Business-logic questions are answered by assumption with a size (data-model-shaping or breaking ones went to Sunny as major), and Sunny's comments on the issue are folded in.
- [ ] A Reviewer approved the issue before build.

## The code

- [ ] Meets the quality bar in [AGENTS.md](../../AGENTS.md): rules in `packages/domain` with unit tests, money in integer cents with a currency, private fields kept out of the public copy, plain-language errors shown as toasts, migrations safe to re-run.
- [ ] Every acceptance criterion is implemented, including the unhappy paths.
- [ ] Non-obvious choices and assumptions have records in `docs/decisions/`, each with its size; medium ones reached the Coordinator's batch for Sunny, and no major one is still open.
- [ ] No slop: nothing unused, nothing duplicated, no suppressions, no `any`.

## The tests

- [ ] Unit tests for every rule change; PGlite tests for every database change; contract tests for every API action or MCP tool.
- [ ] A Playwright spec for every user-facing flow, happy and unhappy paths.
- [ ] Changed screens added to `screens.spec.ts`, so the pull request shows them before and after.
- [ ] `npx turbo run lint typecheck test` passes locally; CI's `check` is green, each QA sign-off carries a passing `Local run:` line for the head (browser, walk-through and races tests, [decision 0013](../decisions/0013-local-qa-gate.md)), and after merge the `dev` run is green (a Markdown-only change gets no CI run; a skipped check on a draft never counts as green).

## The pull request

- [ ] Every template section filled in; `## Ticket` links the issue.
- [ ] Screenshots of changed screens in the description (UI QA's local run with `--publish --pr <N>` fills them; its walk-through folder on the `screenshots` branch has the rest).
- [ ] `Sign-off: Reviewer: approved` for the head commit.
- [ ] `Sign-off: UI QA: approved` for the head, if `needs-ui-qa`, with its `Local run:` line and screenshots link, from the local run's walk-through screenshots and report for that head plus UI QA's own review, answering every question in the [design checklist](design-checklist.md).
- [ ] `Sign-off: Backend QA: approved` for the head, if `needs-backend-qa`, with its `Local run:` line, concurrency and load numbers and a Sentry check.
- [ ] Every finding resolved or moved to its own issue by agreement.
- [ ] The Process gate is green.
- [ ] `sunny-review` added if it touches money, a migration that changes existing data, or public text players read.
- [ ] `Docs closed:` names the `docs/decisions/` record (Engineer) and links the Waiting on Sunny entry marked "answered, in #N" and the Agent decision log entry (Coordinator or project lead) if it carries out one of Sunny's decisions, plus the Roadmap update if it changes a phase's scope or order or the decision changes the plan; otherwise `N/A`.

## After merge to dev

- [ ] The issue is closed by the pull request.
- [ ] Staging has any new migration applied by the `Staging migrations` workflow right after merge (checked by the Coordinator), advisors run, with a comment on the pull request ([workflow](workflow.md#6-merge-to-dev)).
- [ ] The Coordinator mirrored new decision records to Notion.
- [ ] The Waiting on Sunny entry is flipped from "answered, in #N" to shipped by the Coordinator or project lead, at merge or at the latest in end-of-round step 5.
- [ ] The round's end-of-round checklist ran, including syncing the Notion Waiting on Sunny page, the Agent decision log and the Roadmap with what merged and what was decided ([workflow](workflow.md#end-of-each-round)).
