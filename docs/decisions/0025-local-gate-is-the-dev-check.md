# 0025: The local gate is the official check for dev; Actions is for main only

- **id:** 0025
- **date:** 2026-12-17
- **role:** Coordinator (the call, on Sunny's question); Process agent (how)
- **type:** process
- **size:** medium
- **status:** accepted

## Context

Sunny, Dec 17: "If QA runs the same check on your machine why do we need QA to run in GitHub again?" The Actions minutes ran out on Dec 16, `dev` has no branch protection ([0024](0024-process-miss-dev-check-never-enforced.md)), and the Merger merged six pull requests into `dev` that night on a local run of the full gate.

## Decision

The Coordinator's call: for `dev`, it doesn't need to run in GitHub.

1. **`.github/scripts/local-gate.sh <PR number | sha>`** is the official check before a merge into `dev`. It makes a fresh detached worktree at that exact commit (never a tree in use), runs `npm ci` from the lockfile, then `turbo run build`, `turbo run lint typecheck test` (`--force`, `--concurrency=2`), the gate tests and the race files as that commit's `ci.yml` lists them, on a throwaway Postgres 16, under `flock /tmp/team/heavy.lock`. It runs with a scrubbed environment and a stand-in database address, so it needs no secrets. The log's first lines give the sha, the time, the tool versions and every command; it ends with a block to paste: `Sign-off: Local gate: passed|failed`, `Head: <sha>`, the counts and the log path.
2. **Before every merge into `dev`:** the block is on the pull request (a comment, and the description's new `## Local gate` section) for the current head. The Reviewer re-runs any gate whose log is missing or whose head doesn't match, and blocks the merge without one. The Process gate refuses a description whose block names another sha or says failed (`localGateProblem`, tested); into `main` it skips that check.
3. **GitHub Actions runs only for pull requests into `main`**, so the minutes left are Sunny's for his merges.
4. **Browser proof** is a required description section too: before and after screenshots and what was seen when the change was used, or "No UI change".

## Alternatives

- **PR #251's `qa-local.mjs`** (proposed decision 0013, still open): a wider runner that also builds the apps and runs Playwright and a staging smoke check. It needs Chromium, which this machine can't download, and it runs in the tree it's started from. The two fit together: this script is the merge gate; #251's Playwright steps can run where a browser exists.
- **Keep waiting for minutes on Jan 1:** stops all merges into `dev` for two weeks.

## Consequences

- No Playwright run before a merge into `dev` on this machine; browser proof comes from the `runout-dev` preview.
- A clean install per run takes a few minutes and some disk; the worktree is removed after the run (`--keep` keeps it).
- The CI workflow files still run on pull requests into `dev` when minutes exist; trimming them to `main` only is a workflow change for a follow-up pull request.

## Links

- `.github/scripts/local-gate.sh`; `.github/scripts/process-gate.mjs` (`localGateProblem`); `.github/pull_request_template.md`; LEAD.md "The local gate"
- [0012](0012-ci-minutes.md), [0024](0024-process-miss-dev-check-never-enforced.md); PR #251 (decision 0013 there)
