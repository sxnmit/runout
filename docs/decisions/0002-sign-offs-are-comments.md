# 0002: Sign-offs are role-tagged PR comments tied to the head SHA

- **id:** 0002
- **date:** 2026-12-13
- **role:** Coordinator
- **type:** process
- **size:** medium
- **status:** accepted

## Context

Sunny wants every merge reviewed, backend changes stress tested and UI changes walked through in a browser. All agents use the same GitHub account, so GitHub's review approvals can't tell a Reviewer from the Engineer, and an approval given before a later push would still look current.

## Decision

A sign-off is a pull request comment whose first line is `Sign-off: <Reviewer | UI QA | Backend QA>: <approved | changes requested>`, second line `Head: <full 40-character sha>`, then at least one line saying what was checked. It counts only for the commit it names; the latest sign-off from a role for the current head wins. The `Process gate` workflow (`.github/workflows/process-gate.yml`, script `.github/scripts/process-gate.mjs`) fails unless the Reviewer approved the head, plus UI QA when user-facing files changed and Backend QA when data, API, MCP or rules files changed. It also labels the pull request `needs-ui-qa` / `needs-backend-qa`. Only comments from the owner, members and collaborators count.

The gate workflow runs on `pull_request_target`, so GitHub takes both the workflow file and the checked-out script from the base branch (`dev`), never from the pull request. A pull request can't edit, weaken or remove the gate that judges it; a change to the gate takes effect only once it is on `dev`. This is safe because the job never checks out, installs or runs the pull request's code: it reads the description, changed files and comments through the API with a token that can only read contents and write pull request labels. The path rules fail closed: a file needs both QA roles unless a rule exempts it or names the one it needs.

A sign-off edited after it was posted doesn't count and blocks its role until a newer sign-off from that role (otherwise editing a "changes requested" would bring back the approval before it); a new verdict is a new comment. A sign-off comment re-runs the gate through `process-gate-comment.yml`, which GitHub runs from `main` only; until `dev` reaches `main`, the person signing off re-runs the gate by hand.

The pull request that adds the gate (#100) gets no gate run of its own, since `dev` has no gate yet; it is reviewed by hand.

## Alternatives

- GitHub review approvals: same account for everyone, and the repo can't require reviews without branch protection.
- A separate GitHub account or App per role: new accounts aren't allowed without Sunny, and it adds secrets to manage.
- A commit status posted by the comment workflow instead of a re-run: two signals for one thing; re-running keeps one check that turns green.
- `pull_request` with the base branch's script checked out (the first version of #100): GitHub takes a `pull_request` workflow's YAML from the pull request itself, so a pull request could edit the workflow to skip the script. The Reviewer caught this on #100.

## Consequences

Anyone with access can type a sign-off, so the gate proves the format and the commit, not who the agent was. A future change to the gate workflow must never check out the pull request's head: with `pull_request_target`'s write token that would let a pull request run its own code with write access. The role separation is enforced by the Coordinator starting separate agents and by the trail. The repo is private on the free plan, which has no branch protection, so the gate is required by agreement; the Coordinator logs a process-miss when it is skipped.

## Links

- docs/process/workflow.md#sign-offs, docs/process/workflow.md#the-process-gate
