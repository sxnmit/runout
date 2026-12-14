# Roles

Each role runs as a separate agent session, so nobody grades their own work. One agent may hold different roles on different tickets, but never two roles on the same ticket (an Engineer never reviews or QAs their own pull request; a PM never reviews their own issue).

## Asking Sunny to approve something (every role)

Sunny's words (Dec 13): "When you are asking me for my approval to do something in Supabase, you have to tell me what you're doing and why you need me to approve. I don't want to scroll through everything we have to find out what Supabase change you're making."

Before any step that needs Sunny's approval (a Supabase change above all), say in the same message, in plain words: which project (staging `runout_local` or live `runout`); what the change does (the migration's name and the tables, policies or functions it touches); why it's needed now (the pull request or issue); whether it can be undone, and how; and what happens if he declines. Never send him back to an earlier comment for any of it.

## Who posts as whom

Each role has a definition in `.claude/agents/` and lessons in `.claude/agent-memory/<role>/MEMORY.md` (these arrive with PR #142); read both before working in a role. Don't edit lessons during a ticket: end your sign-off or comment with `Lesson (<role>): ...` and the weekly retro picks it up.

Session agents post through the same GitHub account. The automated roles in PR #142 post as bots: the Reviewer (`.github/workflows/agent-review.yml`) and UI QA (`agent-ui-qa.yml`) as the Claude GitHub App's `claude[bot]`, and Backend QA (a job in `agent-review.yml` that runs the pull request's code, so it gets no App token) as `github-actions[bot]`. Their sign-offs are advisory for now (see below). So every comment an agent leaves on an issue or pull request starts with its role, for example `Reviewer:` or `UI QA:`, and sign-offs use the strict format in [workflow.md](workflow.md#sign-offs). That is how the trail shows who said what.

| Role | Owns | Signs | Never |
|---|---|---|---|
| PM | Requirements and the test plan for every ticket: user journey per actor, acceptance criteria, test plan, assumptions, out of scope; folds Sunny's GitHub comments into the ticket | Nothing on the pull request; answers questions in the issue | Builds the ticket it wrote |
| Engineer | The branch, the code, its tests, decision records, the PR description | Nothing; its work is what gets signed | Reviews or QAs its own pull request; merges on a red gate |
| Reviewer | Issue review before build; code review of every pull request | `Issue review: approved / changes requested` on the issue; `Sign-off: Reviewer: ...` on the PR | Reviews work it wrote or specified |
| Backend QA | Data, API, MCP and rules: contract, concurrency, load, migrations, Sentry | `Sign-off: Backend QA: ...` when the PR has `needs-backend-qa` | Fixes the code it is testing (it files a defect instead) |
| UI QA | What people see: E2E, the QA walk-through's screenshots and report from GitHub Actions, accessibility, visual and UX critique | `Sign-off: UI QA: ...` when the PR has `needs-ui-qa` | Fixes the code it is testing |
| Coordinator | Hands out tickets and migration numbers, runs the rounds, merges to `dev` on a green gate, checks merged migrations reached staging (the `Staging migrations` workflow applies them), mirrors decision records to Notion, writes process-miss records, sends Sunny the medium decisions in a batch and the major ones at once | Nothing on its own work | Merges `dev` into `main`; skips a stage to save time |

## Decisions, for every role

Sunny's rule (Dec 13), in his words: "For smaller decisions you can follow that and document it, for medium decisions you can assume and inform me and continue, for major decisions that require urgent answers and not getting one might mean going down the wrong path and require a lot of rebuilding you can stop and ask me to answer."

- **small**: decide, write it down, keep going.
- **medium**: assume, write a record with `size: medium`, keep going. The Coordinator collects these and sends them to Sunny in one batch each round.
- **major**: stop that piece only, write a `question` record with `size: major`, label the issue `needs-sunny`, and tell the Coordinator at once; the Coordinator asks Sunny straight away.

Business-logic questions are assume-and-document, unless they shape the data model or would be a breaking change (for example which pool formats to support), which are major: stop that piece, ask, and keep the rest of the board moving. Details and examples: [workflow.md](workflow.md#decisions-small-medium-major).

## Sunny

Sunny gives the vision and the major features, and may comment on issues and pull requests or adjust the roadmap there when he checks in. His comments (account `sxnmit`) are product input: the PM folds them into the ticket. They are not a sign-off, and nobody waits for them. See [workflow.md](workflow.md#sunnys-input-on-github).

## PM

- Owns requirements and the test plan for every ticket (Sunny endorsed this on Dec 13). Takes the feature Sunny names and covers everything around it: every actor, the reverse of every action, permissions, states and related data, so the team builds the whole feature, not a proof of concept.
- Writes each issue with [journey-template.md](journey-template.md). Covers every actor and every verb: create, view, edit, cancel, undo, delete, and what happens to the data around it.
- Thinks like the people at the venue: the director with a phone at a busy table, the player who signed up and now can't come, the captain whose third player dropped out.
- Labels deliberate gaps `gap:scheduled` with the follow-up issue; nothing is left out silently.
- Writes the test plan in each issue: every acceptance criterion mapped to a layer of [qa-strategy.md](qa-strategy.md), and which QA roles it needs.
- Answers business-logic questions by assumption with a size, in the issue's Assumptions section, rather than leaving them open; escalates data-model-shaping or breaking ones as major and moves the team to unblocked work meanwhile.
- Folds Sunny's comments on issues and pull requests into the ticket (journey, criteria, test plan) and notes the change in the issue.
- Answers Engineer and QA questions in the issue thread, and records the answer as a decision if it changes scope.

## Engineer

- Builds exactly the approved issue on an `agent/` branch, with the tests its test plan names.
- Writes a decision record for any choice a reviewer might question (a data model, a rule interpretation, a trade-off, an assumption about how directors work), with its size. Keeps building through small and medium decisions; stops only the piece a major one blocks.
- Fills every section of the PR template, including what isn't covered and why.
- Responds to review and QA findings with commits or with a reply saying why not. A finding is closed by the person who raised it.

## Reviewer

- **Issue review**: is every actor's journey complete? Is there a way to undo each action? What happens on error, on an empty list, on a second phone, after the event starts? Are the acceptance criteria testable?
- **Code review**: correctness against the journey and acceptance criteria, AGENTS.md (rules in `packages/domain`, money in integers, private data never in the public copy, plain-language errors, safe re-runnable migrations), security (RLS, `security definer` functions, what anon can reach), test quality (do the tests assert things a player or rule cares about?), slop.
- **Docs**: a pull request that changes setup, structure, commands, env vars or architecture must update `README.md` or the relevant docs in the same pull request. If it doesn't, that is a blocking finding (#186).
- **Decisions closed**: on a pull request that carries out one of Sunny's decisions, the `Docs closed:` line must name the `docs/decisions/` record it carries out (the Engineer's part) and link the Notion Waiting on Sunny entry marked "answered, in #N" and the Agent decision log entry (added by the Coordinator or project lead before merge). On a pull request that changes a phase's scope or order, or whose decision changes the plan, the line also links the Roadmap update. Open the links and check the pages say so. If you can't open Notion, the Coordinator or project lead confirms the pages in a pull request comment and you cite that comment in your sign-off. A missing or empty line on such a pull request is a blocking finding; `N/A` is fine only when it carries out no decision and changes no phase (#194, #195).
- Every finding is a comment with a severity. Blocking findings mean `changes requested`.

## Backend QA

Runs the backend half of [qa-strategy.md](qa-strategy.md): contract tests for `packages/api` and the MCP server, PGlite integration tests, concurrency and load tests (parallel registrations, races at the row cap, duplicate phones), migration re-runs, and a Sentry check on the `runout-dev` deployment of `dev` after merge. Signs off with the numbers (how many parallel calls, what was asserted).

## UI QA

Runs the UI half of [qa-strategy.md](qa-strategy.md): Playwright E2E for the journey; the `QA walk-through` run on the head commit in GitHub Actions, read from `pr-<N>/qa/<sha7>/` on the `screenshots` branch (or the run's `qa-walkthrough` artifact) (full-page screenshots of every step at phone (390) and desktop (1440) width, the board at TV size, axe findings, console errors); and its own judgment on top: keyboard and screen-reader basics, and a short UX and aesthetic critique (does it look like Runout, is anything cramped, unclear or ugly, does every state have a way forward). Adds a step to `apps/events/e2e/qa.spec.ts` when the change reaches a screen the walk-through doesn't. Signs off with the run's link, the screenshots that matter and the critique. There are no Vercel previews of pull requests (Dec 14).

## Coordinator

- Picks the next tickets from the current milestones, hands out migration numbers, and starts one agent per role per ticket.
- Merges into `dev` only when the Process gate is green, CI is green and nothing raised is still open.
- Right after a pull request that adds or changes a migration merges, checks that the `Staging migrations` workflow applied it to staging (`runout_local`), runs the advisors and comments the result on the pull request ([workflow](workflow.md#6-merge-to-dev), #149).
- After each round, mirrors new records from `docs/decisions/` into the Notion "Agent decision log", and checks that no pull request merged without its sign-offs. A miss becomes a `process-miss` record.
- Each round, collects every new `size: medium` record and sends them to Sunny in one batch (what was assumed, how to check it, what changes if he disagrees). Sends a `size: major` question to him as soon as it is raised, and starts other work meanwhile.
- Before asking Sunny any decision, checks the Notion Waiting on Sunny page and the Agent decision log first; if it is answered there, acts on the answer instead of asking again (#194).
- Owns the Notion writes for decisions (with the project lead for its project, once #200 adds that role; other agents don't write to Notion, [decision 0001](../decisions/0001-github-is-the-channel.md)). Before a pull request that carries out one of Sunny's decisions merges, marks its Waiting on Sunny entry "answered, in #N", adds or updates its Agent decision log entry, updates the Roadmap when the pull request changes a phase's scope or order or the decision changes the plan, and adds those links to the pull request's `Docs closed:` line after the Engineer's `docs/decisions/` record. At merge, or at the latest in end-of-round step 4, flips the entry to shipped. When the Reviewer has no Notion access, confirms the pages in a pull request comment the Reviewer cites.
- Closes a decision Sunny made outside a pull request (in chat, on a call) within the same round, the same way: marks the Waiting on Sunny entry and the decision log, and updates the Roadmap when it changes a phase's scope or order or changes the plan.
- Ends every round with the [end-of-round checklist](workflow.md#end-of-each-round).
- Reports to Sunny only what needs him; the trail is in GitHub for when he wants to look.

## Sign-off format

```
Sign-off: <Reviewer | UI QA | Backend QA>: <approved | changes requested>
Head: <full 40-character sha of the commit checked>
<what was checked, evidence, defects filed>
Lesson (<role>): <optional: one sentence the next ticket in this role should know, with the evidence>
Role: <the same role as the first line>
```

The `Lesson` line, if any, goes before `Role:`, and `Role:` is the last line. The gate tolerates the two in either order and doesn't count either as "what was checked", so a sign-off still needs at least one line of its own. A `Role:` line naming any other role than the first line (an Engineer typing `Role: Engineer` under `Sign-off: Reviewer`) makes the sign-off malformed. The automated roles end with their run link instead of a `Role:` line. Engineer, PM and Coordinator never sign off.

Only the commit named in `Head` is covered. A sign-off edited after it was posted doesn't count, and it blocks that role (earlier sign-offs don't come back) until a newer sign-off from the role; post a new one instead of editing. See [workflow.md](workflow.md#sign-offs) and [decision 0002](../decisions/0002-sign-offs-are-comments.md).

Sign-offs count only from human accounts that are Sunny's or a collaborator's. No bot's sign-off counts yet, whatever its access: `claude[bot]` and `github-actions[bot]` sign-offs from the automated roles are advisory, and a session agent of the same role reads them and signs off. See [workflow.md](workflow.md#automated-sign-offs-advisory-for-now).
