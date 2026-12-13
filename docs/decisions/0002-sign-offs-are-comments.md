# 0002: Sign-offs are role-tagged PR comments tied to the head SHA

- **id:** 0002
- **date:** 2026-12-13
- **role:** Coordinator
- **type:** process
- **status:** accepted

## Context

Sunny wants every merge reviewed, backend changes stress tested and UI changes walked through in a browser. All agents use the same GitHub account, so GitHub's review approvals can't tell a Reviewer from the Engineer, and an approval given before a later push would still look current.

## Decision

A sign-off is a pull request comment whose first line is `Sign-off: <Reviewer | UI QA | Backend QA>: <approved | changes requested>`, second line `Head: <full 40-character sha>`, then at least one line saying what was checked. It counts only for the commit it names; the latest sign-off from a role for the current head wins. The `Process gate` workflow (`.github/workflows/process-gate.yml`, script `.github/scripts/process-gate.mjs`) fails unless the Reviewer approved the head, plus UI QA when user-facing files changed and Backend QA when data, API, MCP or rules files changed. It also labels the pull request `needs-ui-qa` / `needs-backend-qa`. Only comments from the owner, members and collaborators count.

The gate runs the copy of its script on the base branch, so a pull request can't loosen the rules it is judged by. A sign-off comment re-runs the gate through `process-gate-comment.yml`, which GitHub runs from `main` only; until `dev` reaches `main`, the person signing off re-runs the gate by hand.

## Alternatives

- GitHub review approvals: same account for everyone, and the repo can't require reviews without branch protection.
- A separate GitHub account or App per role: new accounts aren't allowed without Sunny, and it adds secrets to manage.
- A commit status posted by the comment workflow instead of a re-run: two signals for one thing; re-running keeps one check that turns green.

## Consequences

Anyone with access can type a sign-off, so the gate proves the format and the commit, not who the agent was. The role separation is enforced by the Coordinator starting separate agents and by the trail. The repo is private on the free plan, which has no branch protection, so the gate is required by agreement; the Coordinator logs a process-miss when it is skipped.

## Links

- docs/process/workflow.md#sign-offs, docs/process/workflow.md#the-process-gate
