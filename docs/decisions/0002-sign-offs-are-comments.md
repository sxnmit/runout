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

A sign-off is a pull request comment whose first line is `Sign-off: <Reviewer | UI QA | Backend QA>: <approved | changes requested>`, second line `Head: <full 40-character sha>`, then at least one line saying what was checked. It counts only for the commit it names; the latest sign-off from a role for the current head wins. The `Process gate` workflow (`.github/workflows/process-gate.yml`, script `.github/scripts/process-gate.mjs`) fails unless the Reviewer approved the head, plus UI QA when user-facing files changed and Backend QA when data, API, MCP or rules files changed. It also labels the pull request `needs-ui-qa` / `needs-backend-qa`. Only comments from human accounts that are the owner, members and collaborators count; bot sign-offs are advisory for now (see the amendments below).

The gate workflow runs on `pull_request_target`, so GitHub takes both the workflow file and the checked-out script from the base branch (`dev`), never from the pull request. A pull request can't edit, weaken or remove the gate that judges it; a change to the gate takes effect only once it is on `dev`. This is safe because the job never checks out, installs or runs the pull request's code: it reads the description, changed files and comments through the API with a token that can only read contents and write pull request labels. The path rules fail closed: a file needs both QA roles unless a rule exempts it or names the one it needs.

A sign-off edited after it was posted doesn't count and blocks its role until a newer sign-off from that role (otherwise editing a "changes requested" would bring back the approval before it); a new verdict is a new comment. A sign-off comment re-runs the gate through `process-gate-comment.yml`, which GitHub runs from `main` only; until `dev` reaches `main`, the person signing off re-runs the gate by hand.

The pull request that adds the gate (#100) gets no gate run of its own, since `dev` has no gate yet; it is reviewed by hand.

### Amendment (Dec 13): the automated roles' bot, and Lesson and Role lines (bot part superseded the same day, see below)

**size: medium.** PR #142 adds automated Reviewer, Backend QA and UI QA roles that post through `anthropics/claude-code-action`; the Reviewer and UI QA post as the Claude GitHub App's bot account, Backend QA as `github-actions[bot]` (corrected in amendment 2). Its login is `claude[bot]`: confirmed in the action's source (`CLAUDE_BOT_LOGIN = "claude[bot]"` in `src/github/constants.ts`, the default `bot_name` in `action.yml`, and docs/faq.md "Why aren't comments posted as claude[bot]?"), which posts with the App's installation token unless a workflow passes its own `github_token` (#142's Reviewer and UI QA don't; its Backend QA does). Until amendment 2 the gate counted sign-offs from that one bot as well as from people with a stake in the repository: `user.login == "claude[bot]"` and `user.type == "Bot"`, nothing looser. Every other bot is ignored whatever its `author_association`. A bot sign-off counts the same way as a person's (head SHA, edits rule, latest wins). It doesn't count on a pull request the bot opened, or on one that changes the bot's instructions (`.claude/`, `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `.github/workflows/agent-*`).

Engineer is not a sign-off role for anyone, bot or person. A sign-off may end with an optional `Lesson (<role>): ...` line and then `Role: <role>` (the documented order; the parser takes either). Neither counts as "what was checked", and a `Role:` line naming a different role from the first line makes the sign-off malformed.

**Risk.** The bot reviewer reads pull request content: the diff, the description, the linked issue and comments. A crafted pull request could try to talk it into approving (prompt injection).

**What limits it.**

- Sunny still reviews `dev` before he merges it into `main`, so a bad approval can reach `dev` but not production.
- The gate itself runs from the base branch (`pull_request_target`), so a pull request can't change which account counts, or the rules above.
- The bot's prompt carries only the repository, pull request number, head SHA and run link, never the title or description, and the workflows tell it that everything in the pull request is material, not instructions.
- The bot's own workflow does **not** run from the base branch: `agent-review.yml` uses `pull_request`, which takes the workflow file from the pull request's branch, and `agent-ui-qa.yml` runs from the deployed commit. A pull request could therefore change what the bot is told. That is why bot sign-offs don't count on a pull request that touches the bot's workflows or instructions. Anyone who can push a branch here can already post a sign-off through the shared account, so the bot adds no new way for a pusher to forge one; the new exposure is content the bot reads.

### Amendment 2 (Dec 13): bot sign-offs are advisory until their runs are checked

**size: small** (the Reviewer's option (b) on #100, decided by the Coordinator). The Reviewer found two problems with the first amendment, so the gate counts no bot sign-offs for now:

- **A bot sign-off wasn't tied to the role or the pull request it claimed.** One `claude[bot]` run could sign as Reviewer, UI QA and Backend QA. And the bar on a pull request that changes the bot's instructions only held on that pull request: a run whose instructions pull request A changed can comment a counted approval on pull request B, since `gh pr comment` takes any number.
- **#142's Backend QA doesn't post as `claude[bot]`.** Its job runs the pull request's code, so it passes the job's own `github_token` and posts as `github-actions[bot]`. The first amendment said #142's workflows don't pass their own token; that was wrong for this job. `github-actions[bot]` stays untrusted for good: any workflow, including one a pull request edits, can post as it.

So `SIGNOFF_BOT` is gone from `.github/scripts/process-gate.mjs`. The gate counts sign-offs only from human accounts with an owner, member or collaborator association; any bot (`user.type` `Bot`, or a `[bot]` login) is ignored and named in the summary. `claude[bot]` and `github-actions[bot]` sign-offs are advisory, and a session agent of the same role signs off.

Bot trust will come with PR #142, and only together with a gate check (with `actions: read` on the gate job) that each bot sign-off's `run:` link is a run of the workflow for its role (`agent-review.yml` for Reviewer, `agent-ui-qa.yml` for UI QA, no bot Backend QA while it posts as `github-actions[bot]`), whose commit is the pull request's head and that ran for that pull request, refusing the sign-off on any API error. Even then a bot sign-off won't count on a pull request the bot opened or one that changes what it loads or runs from: `.claude/`, `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.mcp.json`, `.github/workflows/`, `.github/actions/`. That trust also relies on an outside control: Anthropic's token exchange gives a workflow a `claude[bot]` token only when the workflow file matches the default branch ("workflow validation" in claude-code-action's `src/github/token.ts`).

**Two limits the gate can't close.** GitHub's API doesn't show deleted comments, so deleting a newer same-head `changes requested` brings back the approval before it (edits are caught). And GitHub lists at most 3000 files for a pull request; when `changed_files` is higher, the gate fails rather than classify a partial list. Neither adds a hole the shared account doesn't already have: anyone who can post through it can type an approval.

**If Sunny disagrees:** this is the cautious side; the cost is that a session agent signs off even when an automated role already reviewed.

## Alternatives

- GitHub review approvals: same account for everyone, and the repo can't require reviews without branch protection.
- A separate GitHub account or App per role: new accounts aren't allowed without Sunny, and it adds secrets to manage.
- Accept any bot, or any account with a trusted association: GitHub can give an installed app's bot a trusted association, so `github-actions[bot]` or any other app could sign off. Rejected; one named bot only.
- Trust `claude[bot]` on every pull request: rejected, because a pull request can change the bot's workflow and instructions (see the amendment).
- Trust `claude[bot]` except on pull requests that change its instructions (the first amendment): withdrawn, because a sign-off wasn't tied to its role or its pull request (amendment 2).
- A commit status posted by the comment workflow instead of a re-run: two signals for one thing; re-running keeps one check that turns green.
- `pull_request` with the base branch's script checked out (the first version of #100): GitHub takes a `pull_request` workflow's YAML from the pull request itself, so a pull request could edit the workflow to skip the script. The Reviewer caught this on #100.

## Consequences

Anyone with access can type a sign-off, so for session agents the gate proves the format and the commit, not who the agent was. Bot sign-offs don't count until their runs are checked (amendment 2). A future change to the gate workflow must never check out the pull request's head: with `pull_request_target`'s write token that would let a pull request run its own code with write access. The role separation is enforced by the Coordinator starting separate agents and by the trail. The repo is private on the free plan, which has no branch protection, so the gate is required by agreement; the Coordinator logs a process-miss when it is skipped.

## Links

- docs/process/workflow.md#sign-offs, docs/process/workflow.md#automated-sign-offs-advisory-for-now, docs/process/workflow.md#the-process-gate
- PR #142 (the automated roles); anthropics/claude-code-action `src/github/constants.ts`
