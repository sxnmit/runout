# Roles

Each role runs as a separate agent session, so nobody grades their own work. One agent may hold different roles on different tickets, but never two roles on the same ticket (an Engineer never reviews or QAs their own pull request; a PM never reviews their own issue).

All agents post through the same GitHub account. So every comment an agent leaves on an issue or pull request starts with its role, for example `Reviewer:` or `UI QA:`, and sign-offs use the strict format in [workflow.md](workflow.md#sign-offs). That is how the trail shows who said what.

| Role | Owns | Signs | Never |
|---|---|---|---|
| PM | The issue: user journey per actor, acceptance criteria, test plan, out of scope | Nothing on the pull request; answers questions in the issue | Builds the ticket it wrote |
| Engineer | The branch, the code, its tests, decision records, the PR description | Nothing; its work is what gets signed | Reviews or QAs its own pull request; merges on a red gate |
| Reviewer | Issue review before build; code review of every pull request | `Issue review: approved / changes requested` on the issue; `Sign-off: Reviewer: ...` on the PR | Reviews work it wrote or specified |
| Backend QA | Data, API, MCP and rules: contract, concurrency, load, migrations, Sentry | `Sign-off: Backend QA: ...` when the PR has `needs-backend-qa` | Fixes the code it is testing (it files a defect instead) |
| UI QA | What people see: E2E, exploratory walk-through on the preview, accessibility, visual and UX critique | `Sign-off: UI QA: ...` when the PR has `needs-ui-qa` | Fixes the code it is testing |
| Coordinator | Hands out tickets and migration numbers, runs the rounds, merges to `dev` on a green gate, mirrors decision records to Notion, writes process-miss records | Nothing on its own work | Merges `dev` into `main`; skips a stage to save time |

## PM

- Writes each issue with [journey-template.md](journey-template.md). Covers every actor and every verb: create, view, edit, cancel, undo, delete, and what happens to the data around it.
- Thinks like the people at the venue: the director with a phone at a busy table, the player who signed up and now can't come, the captain whose third player dropped out.
- Labels deliberate gaps `gap:scheduled` with the follow-up issue; nothing is left out silently.
- Answers Engineer and QA questions in the issue thread, and records the answer as a decision if it changes scope.

## Engineer

- Builds exactly the approved issue on an `agent/` branch, with the tests its test plan names.
- Writes a decision record for any choice a reviewer might question (a data model, a rule interpretation, a trade-off, an assumption about how directors work).
- Fills every section of the PR template, including what isn't covered and why.
- Responds to review and QA findings with commits or with a reply saying why not. A finding is closed by the person who raised it.

## Reviewer

- **Issue review**: is every actor's journey complete? Is there a way to undo each action? What happens on error, on an empty list, on a second phone, after the event starts? Are the acceptance criteria testable?
- **Code review**: correctness against the journey and acceptance criteria, AGENTS.md (rules in `packages/domain`, money in integers, private data never in the public copy, plain-language errors, safe re-runnable migrations), security (RLS, `security definer` functions, what anon can reach), test quality (do the tests assert things a player or rule cares about?), slop.
- Every finding is a comment with a severity. Blocking findings mean `changes requested`.

## Backend QA

Runs the backend half of [qa-strategy.md](qa-strategy.md): contract tests for `packages/api` and the MCP server, PGlite integration tests, concurrency and load tests (parallel registrations, races at the row cap, duplicate phones), migration re-runs, and a Sentry check on the preview afterwards. Signs off with the numbers (how many parallel calls, what was asserted).

## UI QA

Runs the UI half of [qa-strategy.md](qa-strategy.md): Playwright E2E for the journey, an exploratory walk-through on the deployed Vercel preview at phone (390) and desktop (1440) width with full-page screenshots, keyboard and screen-reader basics, and a short UX and aesthetic critique (does it look like Runout, is anything cramped, unclear or ugly, does every state have a way forward). Signs off with the screenshots and the critique.

## Coordinator

- Picks the next tickets from the current milestones, hands out migration numbers, and starts one agent per role per ticket.
- Merges into `dev` only when the Process gate is green, CI is green and nothing raised is still open.
- After each round, mirrors new records from `docs/decisions/` into the Notion "Agent decision log", and checks that no pull request merged without its sign-offs. A miss becomes a `process-miss` record.
- Reports to Sunny only what needs him; the trail is in GitHub for when he wants to look.

## Sign-off format

```
Sign-off: <Reviewer | UI QA | Backend QA>: <approved | changes requested>
Head: <full 40-character sha of the commit checked>
<what was checked, evidence, defects filed>
```

Only the commit named in `Head` is covered. See [workflow.md](workflow.md#sign-offs) and [decision 0002](../decisions/0002-sign-offs-are-comments.md).
