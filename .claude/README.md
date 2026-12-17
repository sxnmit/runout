# Agent roles

Each file in `agents/` defines one role on the Runout agent team: what it owns, what it signs, what it never does. The process itself lives in `docs/process/` (workflow, roles, QA strategy); these files are the short version each agent loads when it takes a role, plus a pointer to that role's lessons.

| Role | Definition | Lessons |
|---|---|---|
| PM | [pm.md](agents/pm.md) | [agent-memory/pm/MEMORY.md](agent-memory/pm/MEMORY.md) |
| Engineer | [engineer.md](agents/engineer.md) | [agent-memory/engineer/MEMORY.md](agent-memory/engineer/MEMORY.md) |
| Reviewer | [reviewer.md](agents/reviewer.md) | [agent-memory/reviewer/MEMORY.md](agent-memory/reviewer/MEMORY.md) |
| Backend QA | [backend-qa.md](agents/backend-qa.md) | [agent-memory/backend-qa/MEMORY.md](agent-memory/backend-qa/MEMORY.md) |
| UI QA | [ui-qa.md](agents/ui-qa.md) | [agent-memory/ui-qa/MEMORY.md](agent-memory/ui-qa/MEMORY.md) |
| Designer | none yet | [agent-memory/designer/MEMORY.md](agent-memory/designer/MEMORY.md) |

## How an agent uses its role

- **In a Claude Code session**, a role can run as a subagent (`/agents`, or "use the reviewer agent"). Its `memory: project` setting loads the first 200 lines of its lessons file into its prompt automatically.
- **In any other session** (a fresh agent handed a ticket), the first step is to read the role file and its lessons file before touching the ticket.
- **In GitHub Actions**, the Reviewer, Backend QA and UI QA run on every pull request into `dev` (`.github/workflows/agent-review.yml`, `agent-ui-qa.yml`). The Reviewer and UI QA post as `claude[bot]` and Backend QA as `github-actions[bot]`, so their comments are told apart from the session agents, which all post through one account. The process gate counts no bot sign-off (decision 0002), so theirs are advisory: a session agent still signs off for each role.
- **The bots are off until Sunny turns them on.** Every job in `agent-review.yml`, `agent-ui-qa.yml` and `agent-retro.yml` starts only when the repository variable `AGENT_BOTS` is `on` (Settings > Secrets and variables > Actions > Variables). The check is in each job's own `if`, so while it is unset no runner starts and no Actions minutes are spent. Setting it is Sunny's step, along with the `CLAUDE_CODE_OAUTH_TOKEN` secret (and `VERCEL_AUTOMATION_BYPASS_SECRET` for UI QA); agents never set variables or secrets. To turn them off again, delete the variable or set it to anything else.
- A change to an `agent-*.yml` workflow only takes effect once it is on the branch the event runs from (the pull request's branch for the Reviewer and Backend QA, the deployed commit for UI QA, `main` for the weekly retro). A green `reviewer` check with no comment means the bot didn't run a review, not that it approved.

## Lessons

A role's lessons file is its memory across tickets: short, dated rules learned from real misses, each with where it came from. It is the reason a fresh session in a role doesn't repeat last week's mistake.

- **During a ticket, nobody edits a lessons file.** When an agent learns something the next ticket in its role should know, it ends its sign-off or comment with a line starting `Lesson (<role>):`, in one sentence, with the evidence.
- **Once a week**, the retro (`.github/workflows/agent-retro.yml`) counts each role's sign-offs, changes requested and escaped defects, collects the `Lesson` lines and escaped defects, and opens one pull request that adds, sharpens or retires lessons. The Coordinator approves that pull request and sends Sunny a short list of what changed.
- Each file stays under 150 lines so it always loads whole. A lesson that hasn't mattered in a month is retired by the retro.
- **At the end of a run.** Extra agents of a role write new lessons to a shared scratch file during a run, and the lead (or the lead Reviewer or lead QA) merges them into the role's lessons file at the end of the run. The merge keeps each lesson to one or two lines, drops duplicates, and empties the scratch file so nothing is merged twice.
- A pull request other than the retro's or that end-of-run merge that changes `.claude/agent-memory/` is a review finding.
