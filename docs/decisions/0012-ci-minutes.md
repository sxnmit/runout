# 0012: Fit CI into the free plan's Actions minutes

- **id:** 0012
- **date:** 2026-12-15
- **role:** Sunny (steps 1 to 3); PM (medium assumption on the QA walk-through and Screenshots)
- **type:** process
- **size:** medium
- **status:** accepted; step 2 (heavy tests on the merge into `dev`) and the assumption on the QA walk-through and Screenshots superseded by [0013](0013-local-qa-gate.md) (Dec 16)

## Context

`sxnmit/runout` is a private repo on GitHub's free plan: 2,000 Actions minutes a month, each job rounded up to a whole minute. GitHub emailed Sunny on Dec 14 that his account had used 90% of December's minutes; Runout used about 1,705 of them on Dec 13 and 14 (LEAD.md, "CI minutes"). A push to a ready pull request cost about 8 billed minutes: CI's `check` about 7 (Playwright about 6 of those) and `races` about 1, before the QA walk-through and Screenshots.

The Coordinator proposed four steps on Dec 15. Sunny answered: "Have the lead do 1 to 3".

## Decision

Sunny's call:

1. **Skip pointless runs.** Drafts and Markdown-only changes skip CI (the pull request template still runs it); an older run is cancelled when a newer push lands on the same branch. Done in #237.
2. **Heavy tests run once.** On a pull request, `check` runs lint, type-check, unit, PGlite database and process-gate tests. The Playwright browser tests and the `races` load job run on the push to `dev` (and `main`) after a merge, or by hand with Run workflow on the branch for a risky change. A red `dev` run is fixed before anything else merges.
3. **Test before pushing.** Builders run `npx turbo run lint typecheck test`, the gate tests and, when they touched saves, sign-ups or venue sessions, the race files in their own workspace before every push. Sandboxes have no browser, so the browser tests stay in GitHub Actions.
4. **Paying** (GitHub Pro or a small capped budget) stays Sunny's, after exams, only if still short.

Assumed (medium, the PM's): the **QA walk-through and Screenshots keep running on pull requests** that change app code. UI QA signs off from the walk-through before merge, and Sunny asked for screenshots on UI changes. If minutes are still short they are the next thing to move. To check: compare minutes per merged change in January.

## Alternatives

- **Drop tests:** rejected, against Sunny's QA rule.
- **Move the QA walk-through after merge too:** saves about 1 to 2 minutes a pull request but leaves UI QA nothing to sign off from before merge.
- **Self-hosted runner or the team's machine:** on the Waiting on Sunny page as options; not chosen.

## Consequences

- A browser or race failure now shows up on `dev` after merge rather than on the pull request. The merger checks the `dev` run and fixes a red one first; `dev` is not production, and only Sunny merges into `main`.
- Backend QA cites a local race run or a manual CI run for changes that touch saves, sign-ups or venue sessions (qa-strategy.md).
- If branch protection with required checks arrives later, the skipped jobs need a stub or an in-job filter first (LEAD.md).

## Links

- #237, #238; AGENTS.md rule 4; docs/process/workflow.md; LEAD.md "CI minutes"
- Notion: Waiting on Sunny, "GitHub Actions minutes"; Agent decision log RUNDEC-73
