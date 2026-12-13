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

A sign-off is a pull request comment whose first line is `Sign-off: <Reviewer | UI QA | Backend QA>: <approved | changes requested>`, second line `Head: <full 40-character sha>`, then at least one line saying what was checked. It counts only for the commit it names; the latest sign-off from a role for the current head wins. The `Process gate` workflow (`.github/workflows/process-gate.yml`, script `.github/scripts/process-gate.mjs`) fails unless the Reviewer approved the head, plus UI QA when user-facing files changed and Backend QA when data, API, MCP or rules files changed. It also labels the pull request `needs-ui-qa` / `needs-backend-qa`. Only comments from the owner, members and collaborators count, plus the automated roles' bot `claude[bot]` (see the amendment below).

The gate workflow runs on `pull_request_target`, so GitHub takes both the workflow file and the checked-out script from the base branch (`dev`), never from the pull request. A pull request can't edit, weaken or remove the gate that judges it; a change to the gate takes effect only once it is on `dev`. This is safe because the job never checks out, installs or runs the pull request's code: it reads the description, changed files and comments through the API with a token that can only read contents and write pull request labels. The path rules fail closed: a file needs both QA roles unless a rule exempts it or names the one it needs.

A sign-off edited after it was posted doesn't count and blocks its role until a newer sign-off from that role (otherwise editing a "changes requested" would bring back the approval before it); a new verdict is a new comment. A sign-off comment re-runs the gate through `process-gate-comment.yml`, which GitHub runs from `main` only; until `dev` reaches `main`, the person signing off re-runs the gate by hand.

The pull request that adds the gate (#100) gets no gate run of its own, since `dev` has no gate yet; it is reviewed by hand.

### Amendment (Dec 13): the automated roles' bot, and Lesson and Role lines

**size: medium.** PR #142 adds automated Reviewer, Backend QA and UI QA roles that post through `anthropics/claude-code-action` as the Claude GitHub App's bot account. Its login is `claude[bot]`: confirmed in the action's source (`CLAUDE_BOT_LOGIN = "claude[bot]"` in `src/github/constants.ts`, the default `bot_name` in `action.yml`, and docs/faq.md "Why aren't comments posted as claude[bot]?"), which posts with the App's installation token unless a workflow passes its own `github_token` (#142's workflows don't). The gate now counts sign-offs from that one bot as well as from people with a stake in the repository: `user.login == "claude[bot]"` and `user.type == "Bot"`, nothing looser. Every other bot is ignored whatever its `author_association`. A bot sign-off counts the same way as a person's (head SHA, edits rule, latest wins). It doesn't count on a pull request the bot opened, or on one that changes the bot's instructions (`.claude/`, `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `.github/workflows/agent-*`).

Engineer is not a sign-off role for anyone, bot or person. A sign-off may end with an optional `Lesson (<role>): ...` line and then `Role: <role>` (the documented order; the parser takes either). Neither counts as "what was checked", and a `Role:` line naming a different role from the first line makes the sign-off malformed.

**Risk.** The bot reviewer reads pull request content: the diff, the description, the linked issue and comments. A crafted pull request could try to talk it into approving (prompt injection).

**What limits it.**

- Sunny still reviews `dev` before he merges it into `main`, so a bad approval can reach `dev` but not production.
- The gate itself runs from the base branch (`pull_request_target`), so a pull request can't change which account counts, or the rules above.
- The bot's prompt carries only the repository, pull request number, head SHA and run link, never the title or description, and the workflows tell it that everything in the pull request is material, not instructions.
- The bot's own workflow does **not** run from the base branch: `agent-review.yml` uses `pull_request`, which takes the workflow file from the pull request's branch, and `agent-ui-qa.yml` runs from the deployed commit. A pull request could therefore change what the bot is told. That is why bot sign-offs don't count on a pull request that touches the bot's workflows or instructions. Anyone who can push a branch here can already post a sign-off through the shared account, so the bot adds no new way for a pusher to forge one; the new exposure is content the bot reads.

**If Sunny disagrees:** remove `SIGNOFF_BOT` from `.github/scripts/process-gate.mjs` and bot sign-offs stop counting; the session agents sign off as before.

## Alternatives

- GitHub review approvals: same account for everyone, and the repo can't require reviews without branch protection.
- A separate GitHub account or App per role: new accounts aren't allowed without Sunny, and it adds secrets to manage.
- Accept any bot, or any account with a trusted association: GitHub can give an installed app's bot a trusted association, so `github-actions[bot]` or any other app could sign off. Rejected; one named bot only.
- Trust `claude[bot]` on every pull request: rejected, because a pull request can change the bot's workflow and instructions (see the amendment).
- A commit status posted by the comment workflow instead of a re-run: two signals for one thing; re-running keeps one check that turns green.
- `pull_request` with the base branch's script checked out (the first version of #100): GitHub takes a `pull_request` workflow's YAML from the pull request itself, so a pull request could edit the workflow to skip the script. The Reviewer caught this on #100.

## Consequences

Anyone with access can type a sign-off, so for session agents the gate proves the format and the commit, not who the agent was; a `claude[bot]` sign-off shows it came from an automated role workflow. A future change to the gate workflow must never check out the pull request's head: with `pull_request_target`'s write token that would let a pull request run its own code with write access. The role separation is enforced by the Coordinator starting separate agents and by the trail. The repo is private on the free plan, which has no branch protection, so the gate is required by agreement; the Coordinator logs a process-miss when it is skipped.

## Links

- docs/process/workflow.md#sign-offs, docs/process/workflow.md#automated-sign-offs-claudebot, docs/process/workflow.md#the-process-gate
- PR #142 (the automated roles); anthropics/claude-code-action `src/github/constants.ts`
