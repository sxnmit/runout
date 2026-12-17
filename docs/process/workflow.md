# How a ticket moves

Runout is built by a team of agents, each in its own role (see [roles.md](roles.md)), run round by round by the project lead (see [Project lead: end of round](#project-lead-end-of-round)). This page is the lifecycle every change follows, from idea to `dev`. The goal is that nothing ships half thought through, nobody grades their own work, and every decision leaves a trail Sunny can read later.

The channel is GitHub: issues and pull request comments. A decision made only inside an agent's session doesn't exist ([decision 0001](../decisions/0001-github-is-the-channel.md)).

## The stages

```
1. Issue (PM)  ->  2. Issue review (Reviewer)  ->  3. Build (Engineer)
      ->  4. Code review (Reviewer)  ->  5. QA (Backend QA / UI QA)  ->  6. Merge to dev  ->  7. Sunny merges dev to main
```

### 1. Issue (PM)

The PM owns the requirements and the test plan for every ticket (Sunny agreed to this on Dec 13): Sunny gives the larger vision and the major features, and the PM turns each one into a ticket with the full user journey around it, not just the piece he named. The PM opens a GitHub issue from [`.github/ISSUE_TEMPLATE/feature.md`](../../.github/ISSUE_TEMPLATE/feature.md). It is not a one-liner. It holds:

- **The user journey for every actor** it touches (player, captain, director, later venue staff), written with [journey-template.md](journey-template.md). For each actor: how they create, view, edit, cancel, undo and delete; what they may and may not do; edge cases; error and empty states; what they are told and when; and what happens to related data (a player who unregisters frees a spot; a deleted tournament's sign-ups go somewhere sensible).
- **Acceptance criteria**, each one testable.
- **A test plan**: which layer of [qa-strategy.md](qa-strategy.md) covers each criterion, and whether it needs UI QA, Backend QA or both.
- **Out of scope**, said out loud, with the issue number of anything deferred. A gap that is on purpose gets `gap:scheduled`; a gap that slipped gets `gap:slipped`.
- The migration number, if it adds one (numbers are handed out by the Coordinator, see [decision 0003](../decisions/0003-migration-numbers.md)).
- **Assumptions**: business-logic questions the PM answered by assumption (see [Decisions](#decisions-small-medium-major)), each with its size.

### 2. Issue review (Reviewer)

A Reviewer who did not write the issue reads it before anyone builds. The question is "what will a real director or player try that this doesn't cover?" Missing undo, missing delete, a state with no way out, a permission nobody thought about. The Reviewer comments on the issue with `Issue review: approved` or `Issue review: changes requested` and the list. Only an approved issue gets `agent-ready`.

### 3. Build (Engineer)

- Branch from `dev` as `agent/<issue>-<short-name>`. One ticket, one branch, one pull request into `dev`.
- Follow [AGENTS.md](../../AGENTS.md) for the quality bar.
- Every non-obvious choice or assumption gets a record in [`docs/decisions/`](../decisions/README.md), in the same pull request, with its size. If the issue is unclear, follow [Decisions](#decisions-small-medium-major): decide or assume, write it down, and keep building. Stop only for a major decision. Never guess silently.
- Write the tests the issue's test plan names. Before every push, run `npx turbo run lint typecheck test` and `node --test .github/scripts/*.test.mjs` in your own workspace, and the race files (README) when you touched saves, sign-ups or venue sessions. For a risky change, run the whole local gate yourself before marking ready: `node .github/scripts/qa-local.mjs` (it also builds the apps and runs the Playwright specs and the walk-through where the machine has Chromium). QA runs it on your head before signing off ([decision 0013](../decisions/0013-local-qa-gate.md)), and CI on a pull request into `dev` runs only lint and type-check of the packages you touched (every package's lint, types and unit tests when you change shared config such as `package.json`, the lockfile, a `tsconfig` or ESLint config, or anything under `.github/workflows` or `.github/scripts`), so the local checks are what catch a broken test.
- **Actions minutes are limited** (2,000 a month on Sunny's plan; see LEAD.md, "CI minutes"). Open the pull request as a **draft** and mark it ready only once the local checks pass and the description is filled in. CI and the process gate skip drafts and run when it's marked ready and on every push after that. The QA walk-through and Screenshots workflows no longer run on their own: QA's local run does their work, and they run only when someone starts them by hand ([decision 0013](../decisions/0013-local-qa-gate.md)). Push fixes for one review round together, never one at a time, and don't re-run a job to try again; find the cause first. Changes that touch only Markdown skip CI (the pull request template still runs it, since the gate's tests read it).
- Open the pull request with the template ([`.github/pull_request_template.md`](../../.github/pull_request_template.md)). Every section is filled in. "None" is accepted only under Decisions and assumptions; anywhere else it fails the gate.

### 4. Code review (Reviewer)

A Reviewer who is not the Engineer reads the whole diff against AGENTS.md, the issue's journey and acceptance criteria, and the decision records. Every pull request is reviewed, docs and one-line fixes included. Findings are PR comments. When done, the Reviewer posts a sign-off comment (format below).

**Docs ship with the change.** If the pull request changes setup, structure, commands, env vars or architecture, the Reviewer checks that `README.md` or the relevant docs (AGENTS.md, `docs/process/`, an app's `.env.example`) are updated in the same pull request, and requests changes if not. The template's checklist line asks the Engineer to confirm it or write N/A (#186).

**Decisions close with the change.** If the pull request carries out one of Sunny's decisions, the Reviewer checks its `Docs closed:` line: the Engineer names the `docs/decisions/` record it carries out, and before merge the Coordinator or project lead adds links to the Notion Waiting on Sunny entry marked "answered, in #N" and the Agent decision log entry. If the pull request changes a phase's scope or order, or the decision changes the plan, the line also links the Roadmap update. Only the Coordinator or project lead writes to Notion; `docs/decisions/` stays the source of truth ([decision 0001](../decisions/0001-github-is-the-channel.md)). The Reviewer opens each link and requests changes if the line is missing, empty, or the pages don't show the update; a Reviewer without Notion access cites a pull request comment from the Coordinator or project lead confirming the pages. `N/A` is accepted only when the pull request carries out no decision and changes no phase; one that changes a phase's scope or order without carrying out a decision says `N/A, no decision; changes phase X` and links the Roadmap update. At merge, or at the latest in [end-of-round](#end-of-each-round) step 5, the Coordinator or project lead flips the entry to shipped ([AGENTS.md](../../AGENTS.md#how-work-flows), #194, #195).

### 5. QA (Backend QA, UI QA)

The process gate labels the pull request `needs-ui-qa` and/or `needs-backend-qa` from the files it changes. Each labelled role runs its part of [qa-strategy.md](qa-strategy.md) on the pull request's head commit, then signs off. Each QA role first runs the full gate on that commit on our own machine, `node .github/scripts/qa-local.mjs` (`--publish --pr <N>` for UI QA, which puts the pictures and walk-through on the `screenshots` branch and in the description), and copies the summary's `Local run:` line into its sign-off; the Process gate refuses a QA approval without that line for the head ([decision 0013](../decisions/0013-local-qa-gate.md)). UI QA works from that run's walk-through (its screenshots and report, in `qa-local/<sha7>/qa/` or under `pr-<N>/qa/<sha7>/` on the `screenshots` branch) plus its own judgment of looks, layout and flows, answering every question in the [design checklist](design-checklist.md) for the screens the change touches; there are no Vercel previews of pull requests since Dec 14. QA tests the journey, not just the diff: if the issue says a player can unregister, QA tries to unregister, twice, after the event started, and from a second phone.

Defects QA finds are filed as their own issues from [`.github/ISSUE_TEMPLATE/defect.md`](../../.github/ISSUE_TEMPLATE/defect.md) (label `defect` plus a severity) and linked from the sign-off. A `severity:high` defect in the pull request's own scope means `changes requested`.

### 6. Merge to dev

The Coordinator or project lead merges, nobody else. Merge into `dev` only when all of these are true on the latest commit:

- CI's `check` is green on the latest commit. On a pull request into `dev` it is only lint and type-check of the affected packages (every package's lint, types and unit tests when shared config changed, `.github/scripts/ci-scope.mjs`); the full gate (unit, gate and race tests, Playwright specs, screens, walk-through) is QA's local run, which each QA sign-off records in its `Local run:` line for this head (AGENTS.md rule 4, [decision 0013](../decisions/0013-local-qa-gate.md)). After merging, check the `dev` run for the merge (lint, types and unit tests of the affected packages, or of every package when shared config changed) and fix a red one before the next merge. If a `dev` run was cancelled by a later merge, that merge's run covers it; if the newest one was cancelled, start one with Run workflow on `dev` (that runs everything, so prefer waiting for the next merge unless the change was risky). Then, for a change people see, refresh `dev`'s pictures from a clean checkout of `dev`: `node .github/scripts/qa-local.mjs --only events,venue --publish-dev`, so the next pull request compares with the right screens. The `Vercel – runout-dev` status is no longer required: `runout-dev` builds only `dev`.
- The **Process gate** check is green (it checks the template and sign-offs, see below).
- A pull request that changes only Markdown files gets no CI run and needs only the green `Process gate`; a check shown as skipped (on a draft) never counts as green.
- On a `needs-ui-qa` pull request, the UI QA sign-off for the head answers every question in the [design checklist](design-checklist.md); if it doesn't, the merger asks UI QA for a new sign-off instead of merging (Dec 15).
- Nothing raised in review or QA is still open, unless it was moved to its own issue and the reviewer agreed in a comment.

Labels from AGENTS.md still apply: `sunny-review` merges into `dev` and waits for Sunny before `main`; `needs-sunny` never merges until Sunny says so.

**A migration isn't done at merge.** Staging fell behind `dev` on Dec 13 because nothing applied merged migrations to it (#149). Now the `Staging migrations` workflow (`.github/workflows/staging-migrations.yml`) applies them when a migration merges into `dev`: GitHub Actions applies each migration staging hasn't recorded (`runout_local` only, never live), in number order, one transaction each, and records it with the file's exact text. That is the normal route, rather than the Supabase connector; staging needs no approval note since [decision 0009](../decisions/0009-non-prod-autonomy.md). A pull request that touches migrations gets a dry run that lists what its merge would apply, followed by the drift report below run against its own files (information only, it never fails the job), so a pull request that edits an already applied file sees the warning in its own checks. When a pull request adds or changes a file in `packages/db/supabase/migrations`, right after it merges to `dev` the Coordinator:

1. Checks that the `Staging migrations` run for the merge commit is green and its summary lists the new migrations as applied. If it failed, its summary says which migration failed (rolled back, nothing after it applied) or why it stopped before applying anything (a clash, two files with one number, a history row with no name, or a file with its own transaction statements; see below); fix that in a new pull request or by hand on staging, then re-run it.
2. Runs the Supabase advisors on staging.
3. Comments on the merged pull request with the migrations now on staging (link the run) and any advisor findings.

**Order.** The workflow decides "applied" by name (the file name without `.sql`), not by number or version. It applies every file staging hasn't recorded, in number order, even when staging already records a higher number: staging may run a migration ahead of its pull request (`0012_server_role` went on Dec 14 while `0007` to `0011` were still in open pull requests), so a lower number arriving later is normal. It stops before applying anything only on a real clash: an unrecorded file whose number staging already records under a different name (a migration renamed after it was applied, or one applied by hand under the same number). Recorded names of the form `<file>_rerun_<n>`, like `0001_tournaments_rerun_156` beside `0001_tournaments`, are known re-runs, not clashes, and a file whose only recorded row is such a re-run counts as applied. Any other recorded name at the same number is a clash, even one that starts with the file's name (`0007_save_matches_wip` beside a new `0007_save`). Two files with one number, a history row with no name, or an unrecorded file with a top-level `begin`, `commit`, `rollback`, `end` or `start transaction` also stop it: each file runs in one transaction together with its history row, so a file must not end or open transactions itself (a function's or `do` block's `begin ... end` is fine). Changing a file that staging already has doesn't re-apply it: a fix goes in a new numbered migration.

**Applying ahead of a pull request** is allowed on staging (staging is ours under decision 0009), for example to try a slice on `runout-dev` before it merges. Apply the file exactly as it is in the pull request, through the Supabase connector or psql, and record it in `supabase_migrations.schema_migrations` under the file's name; say so in the pull request. When it merges, the push job sees the name and skips it.

**Drift check.** `.github/workflows/staging-drift.yml` runs every day at 06:00 UTC on `dev` (and by hand: Actions > Staging drift check > Run workflow). It reads staging's history in a read-only session and transaction, with the same guard as the apply job, and reports in its summary:

- **Failure:** a file on `dev` that staging hasn't recorded. The apply job should have run; check its last run on `dev` and re-run it. The drift check runs apart from the apply job (its own concurrency group, so it can never push a queued apply out of the queue), so if it read staging while an apply was part way through it can fail once on files that apply then finished; re-run it, and treat a failure that repeats as real.
- **Warning:** a recorded name with no file on `dev`: applied ahead of its pull request (expected until that pull request merges) or applied by hand.
- **Warning:** a file on `dev` whose newest recorded row (its own name or a re-run of it, such as `0001_tournaments_rerun_156`) stores statements that differ from the file. Older rows that differ, with a newer row after them, are listed as superseded, not warned about (staging's first `0001` and `0002` rows predate #176 and were re-run after it). It compares the md5 of the raw text first (rows the apply job wrote match byte for byte), and where that differs (older rows came from the Supabase connector) compares the text with comments, semicolons and whitespace outside quoted strings ignored. The summary says which comparison it used for each row. A difference usually means an applied file was edited: decide in that pull request's review whether the change needs a new migration instead.

The Coordinator reads the latest drift check each round (end-of-round step 3) and fixes a failure, or files an issue for an unexpected warning.

Until staging matches `dev`, the `runout-dev` deployment of `dev` can't show a change that needs the new schema. Sign-offs don't depend on it (the walk-through runs on the fake database, Backend QA on PGlite); a check that needs staging says so in the sign-off, naming the missing migration, and waits. The pull request template's merge checklist has a box for this step ("Migration applied to staging after merge (coordinator), or no migration"). The apply job uses the `STAGING_DATABASE_URL` repository secret Sunny added on Dec 14 (#150); the dry run and the drift check use `STAGING_READONLY_DATABASE_URL` (Dec 15), the read-only `runout_ci_reader` login. Without its secret, the apply or drift job fails with "STAGING_DATABASE_URL is empty or not set" (the variable's name inside the job) and the dry run lists files only.

### 7. dev to main

Only Sunny merges `dev` into `main`. No agent pushes to `main` or opens a pull request into it. The checklist for that merge is in AGENTS.md ("Sunny reviews before `main`"). It includes running the live database changes below in the same sitting, so they go with the production cutover (#25) and every later merge of `dev` into `main`.

#### Live database changes Sunny runs by hand

Agents can't reach the live Supabase project: the Supabase connector reaches only staging since Dec 14, there is no `LIVE_DATABASE_URL`, and Sunny doesn't have live's database password (AGENTS.md, "Environments as of Dec 14"). Until he decides otherwise, every change to the live database is his to run by hand. Agents can't see what live has, so this list is what `dev` has that live most likely doesn't.

Steps, in the same sitting as the merge of `dev` into `main`:

1. **Check what live has.** In the Supabase dashboard for the live `runout` project, open Database > Migrations, or run `select name from supabase_migrations.schema_migrations order by name;` in its SQL editor. A database set up by pasting files into the SQL editor may have no rows there; then check for the tables and functions each file below adds.
2. **Compare `0001` first.** Live was set up from `main`'s `supabase/migrations/0001_tournaments.sql` plus the fix for #156 (a save with a null director key), so it may differ from `dev`'s `packages/db/supabase/migrations/0001_tournaments.sql`. Compare the two before re-running `dev`'s `0001`; every file is written to be safe to re-run, but check first.
3. **Run only what's missing, in number order,** from `packages/db/supabase/migrations` on `dev`, then the merge goes ahead. The project lead moves each one to done in `LEAD.md` once Sunny confirms.

On `dev` that live doesn't have (as of Dec 14):

| Migration | What it adds |
|---|---|
| `0002_signups` | Player sign-up: players, registrations and sign-up settings tables, reached only through functions (public sign-up, the director's list with phones) |
| `0003_save_rows` | Each save of an event also writes a player and registration row for every player in it, through a trigger |
| `0004_matches_games` | Matches and games (racks) tables, with public views that show names only |
| `0005_venue` | The venue schema: venues, staff, invites, tables and rates, each behind row level security |
| `0006_venue_sessions` | Table sessions and bar tabs for venues |
| `0012_server_role` | The server's database role for logic migration slice 1 (no login until Sunny gives it one on live) |
| `0013_api_limits` | The request limits' counter table for logic migration slice 3A, readable and writable only by the server's role |
| `0014_server_signups` | Grants and policies so the server's role can sign players up (logic migration slice 3B). No new table, nothing changes for the public roles; safe to run again |
| `0016_server_signup_admin` | Grants and policies so the server's role can open and close sign-ups and set the cap (logic migration slice 4). No new table, nothing changes for the public roles; safe to run again. Run after `0014` |
| `0017_server_venue_access` | Approved functions for venue access (logic migration slice 5, box 8): venues, staff and invites only through 13 `security definer` functions that check the caller's venue role, executable by the server's role only; the server's role gets no table in `venue`. No new table, no new login, nothing changes for the public roles; safe to run again. Run after `0005`, `0006` and `0012` |

Joining later:

- `0007` to `0011` come from open pull requests: #79 (`0007`, write match and game rows on each save), #76 (`0008`, tournaments read-only for the public), #80 (`0009`, team sign-up), #131 (`0010`, event lifecycle; it also changes `0001`) and #137 (`0011`, sign-up cancel codes). Each joins as it merges into `dev`.

The project lead keeps this list current in `LEAD.md` ("Live database changes Sunny runs by hand") every round, and adds each migration as it merges into `dev`.

## End of each round

The Coordinator closes every round with these steps, in order, before starting the next round or sending Sunny the round's medium batch:

1. Check every project lead's updated `LEAD.md`, Lead handoff page and round report: each lead has updated both with this round's date, passed the Reviewer's handoff check and sent its report ([Project lead: end of round](#project-lead-end-of-round), [decision 0008](../decisions/0008-project-leads.md)). The steps below start from those reports.
2. Check that no pull request merged this round without its sign-offs; a miss becomes a `process-miss` record.
3. Confirm every migration merged this round is on staging (its `Staging migrations` run is green, and the latest `Staging drift check` shows no failure and no unexpected warning) and advisors were run ([Merge to dev](#6-merge-to-dev)).
4. Mirror new records from `docs/decisions/` into the Notion "Agent decision log".
5. The Coordinator or project lead syncs the Notion Waiting on Sunny page, the Agent decision log and the Roadmap with what merged and what was decided this round, including decisions made in chat or on a call: flip each entry still marked "answered, in #N" whose pull request merged to shipped, mark the Waiting entry and decision log for every decision carried out, and update the Roadmap where a phase's scope or order changed or a decision changed the plan. A merged pull request whose `Docs closed:` line was `N/A` but did carry out a decision is closed here and logged as a `process-miss`.
6. Send Sunny the batch of new `size: medium` records, leaving out anything the Waiting on Sunny page or the decision log already shows as answered.

Added Dec 14 after Sunny was asked about a decision already shipped (#194) and the Roadmap missed the logic migration and the day's merges (#195).

## Decisions: small, medium, major

Sunny's rule (Dec 13), in his words: "For smaller decisions you can follow that and document it, for medium decisions you can assume and inform me and continue, for major decisions that require urgent answers and not getting one might mean going down the wrong path and require a lot of rebuilding you can stop and ask me to answer."

| Size | What it is | What the agent does |
|---|---|---|
| small | Reversible, local, a reviewer could reasonably go either way (a name, a default, a layout, an error's wording) | Decides, writes it down (decision record or the PR's Decisions section), keeps building |
| medium | Changes what a user or director sees or can do, or a business rule, but can be changed later without heavy rebuilding | Assumes, writes a record with `size: medium`, keeps building. The Coordinator collects every new medium record each round and sends them to Sunny in one batch |
| major | Urgent, and a wrong guess sends the work down the wrong path and means a lot of rebuilding (a data model others will build on, money, something that reaches production or real people) | Stops that piece only, writes a `question` record with `size: major`, labels the issue `needs-sunny`, and tells the Coordinator at once. Other pieces keep going |

Sunny corrected this the same day, in his words: "the questions like what pool formats does it support is actually a very big question that is a breaking change and you should stop to ask me. But even more important than this is your ability to be blocked from one front, but recognize other areas (UI audits, bug fixes, other big features and roadmap items that dont' conflict with the current issue) and still be autonomous."

So: business-logic questions are assume-and-document, **except** ones that shape the data model or would be a breaking change, such as "What type of pool formats do we need to support?". Those are major: stop that piece, label the issue `needs-sunny`, send the question to the Coordinator at once, and move to unblocked work.

**Never idle.** A major question parks only the piece it touches. The rest of the board keeps moving: UI audits, bug fixes, audit gaps, other roadmap features and infra that don't conflict with the open question. When unsure between medium and major, ask one question: would a wrong guess mean heavy rebuilding? If not, it is medium: assume, write it down and keep building.

When Sunny answers, the record's status becomes `answered` and, if the answer differs from the assumption, a new record supersedes it and the PM updates the issue. Once carried out, the answer is also closed on the Notion Waiting on Sunny page ("answered, in #N", then shipped at merge) and in the Agent decision log, and the Roadmap is updated if it changes a phase's scope or order or the plan. The Coordinator or project lead makes those Notion edits: before the pull request that carries it out merges (listed on its `Docs closed:` line), or in the same round if no pull request does. Nobody asks Sunny a question without checking those two pages first.

## Sunny's input on GitHub

Sunny may comment on issues and pull requests, and sometimes shapes the roadmap there. His comments (account `sxnmit`) are product input, not a stage in the process and not a sign-off. The PM folds each one into the ticket: updates the journey, acceptance criteria or test plan, notes the change in the issue, and writes a decision record if it changes scope. If his comment lands on a pull request already in build, the PM updates the issue and the Engineer and Reviewer work from the updated issue. Agents don't wait for his comments; he reads the trail when he wants to.

## Sign-offs

All agents post through the same GitHub account, so GitHub's own approve button can't tell them apart. A sign-off is a pull request comment in this exact form:

```
Sign-off: Reviewer: approved
Head: 3f2c9a1e0b7d4c6a8e5f1b2d3c4a5e6f7a8b9c0d
Read the diff against AGENTS.md and the journey in #41. Cancel and delete both covered by engine.test.ts.
```

- First line: `Sign-off: <role>: approved` or `Sign-off: <role>: changes requested`. Roles: `Reviewer`, `UI QA`, `Backend QA`. Engineer, PM and Coordinator never sign off.
- Second line: `Head:` and the **full** 40-character SHA of the commit that was checked.
- Then at least one line saying what was checked and where the evidence is.
<<<<<<< HEAD
- Then, optionally, one `Lesson (<role>): ...` line: something the next ticket in this role should know, with the evidence. The weekly retro collects these; nobody edits `.claude/agent-memory/` during a ticket. When a run has extra agents of one role, the lead also merges that run's shared lessons into the role's file at the end of the run (LEAD.md, Usage playbook).
=======
- On a **UI QA or Backend QA approval**, a `Local run: <head sha> <pass counts>` line, copied unchanged from the summary of `node .github/scripts/qa-local.mjs` run on the head; UI QA adds `Screenshots: <link>` for a change people see. The gate refuses an approval without that line, or whose sha isn't the head, with no counts, from a dirty tree, or with a `FAILED` step ([decision 0013](../decisions/0013-local-qa-gate.md), [roles.md](roles.md#sign-off-format)).
- Then, optionally, one `Lesson (<role>): ...` line: something the next ticket in this role should know, with the evidence. The weekly retro collects these; nobody edits `.claude/agent-memory/` during a ticket.
>>>>>>> f57779f5c9f7da13a6da4e1137625256f5b26c63
- Last, for session agents, `Role: <role>`, the same role as the first line. The automated roles end with their run link instead.

So a session sign-off with a lesson ends:

```
Lesson (Reviewer): check that toPublic lists every new field; #41 nearly leaked phones.
Role: Reviewer
```

The gate also accepts `Role:` before `Lesson`, so a slip doesn't block, but write it in the order above. Neither line counts as "what was checked". A `Role:` line naming a different role from the first line makes the sign-off malformed, so an Engineer can't sign its own pull request by typing another role's first line.

A sign-off counts only for the commit it names. A new push needs fresh sign-offs, and an edited sign-off doesn't count (post a new one). The latest sign-off from a role for the current head wins, so `changes requested` after `approved` takes the approval back. See [decision 0002](../decisions/0002-sign-offs-are-comments.md).

### Automated sign-offs (advisory for now)

PR #142 adds automated roles that run in GitHub Actions through `anthropics/claude-code-action`. The Reviewer (`.github/workflows/agent-review.yml`) and UI QA (`agent-ui-qa.yml`) post as the Claude GitHub App's bot, `claude[bot]`. Backend QA (a job in `agent-review.yml` that runs the pull request's code, so it gets no App token) posts with the job's own token, as `github-actions[bot]`.

**None of their sign-offs count yet.** The gate counts sign-offs only from human accounts that are the owner, a member or a collaborator (Sunny's account, which the session agents post through). Any comment from a bot (`user.type` is `Bot`, or the login has the `[bot]` suffix GitHub reserves for apps) is ignored whatever access GitHub says it has, and the summary names each one it set aside. An automated sign-off is advice: a session agent of the same role reads it and posts the sign-off that counts.

Why not yet: a bot sign-off today isn't tied to the role or the pull request it claims. One `claude[bot]` run could post Reviewer, UI QA and Backend QA sign-offs, and a run started for one pull request (with instructions that pull request changed) can comment on another. Any workflow, including one a pull request edits, can post as `github-actions[bot]`, so that bot is never trusted.

**When bot trust comes back** it lands with PR #142 (not before), and only together with a gate check that, for each bot sign-off:

- its `run:` link names a run of the workflow for its role (`agent-review.yml` for Reviewer, `agent-ui-qa.yml` for UI QA; no bot Backend QA while that job posts as `github-actions[bot]`),
- that run's commit is the pull request's head, and it ran for that pull request,
- and any API error refuses the sign-off.

Even then a bot's sign-off won't count on a pull request the bot opened, or on one that changes what it loads or runs from: `.claude/`, `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.mcp.json`, `.github/workflows/`, `.github/actions/`. That trust also leans on an outside control: Anthropic's token exchange only gives a workflow a `claude[bot]` token when the workflow file matches the default branch ("workflow validation" in claude-code-action's `src/github/token.ts`), which is also why #142's bots skip until their workflows are on the default branch (`main` until Dec 14, `dev` since).

See [decision 0002](../decisions/0002-sign-offs-are-comments.md).

## The process gate

`.github/workflows/process-gate.yml` runs on every pull request into `dev` that isn't a draft (opened, edited, pushed, labelled, reopened, marked ready) and fails unless:

1. Every template section (`Ticket`, `Before`, `After`, `How`, `Decisions and assumptions`, `Test evidence`, `Sign-offs`) is there as a `##` heading (case and a trailing colon don't matter, so `## before:` counts), and none but `Sign-offs` is still a placeholder (empty, only the template's comment, `TODO`, `TBD`, `N/A` and the like). `None` is accepted only under `Decisions and assumptions`.
2. `## Ticket` names a real issue in this repo (`#N` or its link; a pull request number doesn't count). `Process` is accepted instead only when every file is one that needs no QA (see below) and nothing under `apps/` or `packages/` changes.
3. There is a `Reviewer: approved` sign-off for the head commit.
4. UI QA and Backend QA sign-offs for the head commit, as the path rules ask, each approval with a `Local run:` line for that head (decision 0013).

**Path rules fail closed.** A changed file needs both UI QA and Backend QA unless a rule says otherwise. In order:

| Rule | Files | Needs |
|---|---|---|
| Test only | `tests/`, `test/`, `e2e/`, `__tests__/` at a package root (`apps/<app>/e2e/...`, `packages/<pkg>/tests/...`), `playwright.config.*` at a package root, any `*.test.*` or `*.spec.*` | Reviewer only |
| No behaviour | `docs/`, `.github/`, any `*.md`, `.gitignore`, `.gitattributes`, `.env.example`, `eslint.config.*`, `tsconfig*.json`, `apps/*/scripts/vercel-ignore.sh` (Vercel's Ignored Build Step) | Reviewer only |
| Shared | any `package.json`, `package-lock.json`, `turbo.json`, `apps/*/next.config.*`, `apps/*/vercel.json`, `apps/*/middleware.*` or `proxy.*`, `apps/*/lib/` (the director's store and cloud saves, the sign-up calls), server actions (`apps/*/app/**/actions.ts`), `apps/mobile/app.json` | UI QA and Backend QA |
| User-facing | `apps/*/app/` (not route handlers), `apps/*/components/`, `apps/*/public/`, `apps/mobile/App.tsx` and `index.ts`, `packages/ui/`, any `.css` | UI QA |
| Backend | `packages/db`, `packages/api`, `packages/mcp`, `packages/domain`, any `migrations/` folder, route handlers (`route.ts`, `app/api/`), `instrumentation*`, `sentry.*` | Backend QA |
| Anything else | a file no rule names, for example a new `packages/<name>/` | UI QA and Backend QA, and the summary names the file so someone adds a rule |

A test classifies every tracked file in the repo and fails if any falls through to "anything else", so a new folder gets a rule in the same pull request that adds it. The job summary lists each check with what is missing. GitHub lists at most 3000 files for a pull request; when the pull request changes more than it listed, the gate fails ("Changed files listed") rather than classify a partial list, so split it. The gate script is `.github/scripts/process-gate.mjs`; its tests run in CI's `check` job and locally with `node --test .github/scripts/*.test.mjs` (they are not part of `npx turbo run test`).

**The gate can't be changed by the pull request it judges.** The workflow runs on `pull_request_target`, so GitHub takes the workflow file and the checked-out script from `dev`, not from the pull request. A pull request that edits the gate is judged by the old gate; its change takes effect only once it is on `dev`. The job never checks out or runs the pull request's code (it reads the description, files and comments through the API), which is what makes `pull_request_target` safe here; never add a checkout of the pull request's head to it. The summary calls out a pull request that changes the gate, and the Reviewer checks that change on its own merits.

**Bootstrapping.** The pull request that adds the gate (#100) has no gate run of its own, because `dev` has no gate yet. It is reviewed by hand; the gate first runs, from `dev`, on the next pull request after it merges.

**Re-running after a sign-off.** When a sign-off comment is posted, edited or deleted, `process-gate-comment.yml` re-runs the latest gate run for the pull request. Its trigger ignores case and is loose on purpose; the script re-runs only if the comment parses as a sign-off. GitHub only runs comment workflows from the default branch. That was `main` until Dec 14, when Sunny made `dev` the default branch, so the copy of `process-gate-comment.yml` on `dev` now does the re-run. If the gate hasn't re-run a few minutes after a sign-off, whoever posted it re-runs the gate by hand (put the pull request's number in place of `<PR>`):

```
gh api "repos/sxnmit/runout/actions/workflows/process-gate.yml/runs?event=pull_request_target&per_page=100" \
  --jq '[.workflow_runs[] | select(any(.pull_requests[]; .number == <PR>))][0].id'
gh api -X POST repos/sxnmit/runout/actions/runs/<run id>/rerun
```

**Edited sign-offs don't count.** A sign-off whose comment was edited after it was posted is named in the summary and blocks its role until that role posts a newer, unedited sign-off: an edit never brings back an earlier approval. To change a verdict or the commit it covers, post a new sign-off.

**It is required by agreement, not by GitHub.** `sxnmit/runout` is a private repository on the free plan, which has no branch protection. Agents merge only on a green gate; the Coordinator checks this every round and logs a `process-miss` record when it was skipped. If the repo moves to a plan with rulesets, make `Process gate / gate` a required check on `dev`.

**What the gate proves.** Session agents all post as one GitHub account, so for them the gate proves a sign-off's format and the commit it covers, not which agent wrote it. Role separation is enforced by the Coordinator starting a separate agent per role and by the trail. Bot sign-offs don't count (see [Automated sign-offs](#automated-sign-offs-advisory-for-now)). The gate reads comments as they are now: GitHub's API doesn't show deleted comments, so deleting a newer `changes requested` brings back the approval before it on the same head. Edits are caught; deletes can't be. That adds no new hole, since anyone who can post through the shared account can already type an approval.

**Not checked yet:** the issue review (stage 2). The gate only checks that the Ticket names an existing issue, not that it has `Issue review: approved` or `agent-ready`. Follow-up: #109.

## Project lead: end of round

Each project has one persistent project lead (Sunny, Dec 13; [roles](roles.md#project-lead), [decision 0008](../decisions/0008-project-leads.md)). A round runs from one end-of-round report to the next. The Runout lead closes every round with these steps, in order:

1. Check the round's work against GitHub: what merged since the last report (into `dev`, and anything Sunny merged into `main`), what is still open and at which stage, what is blocked and on what.
2. **Update `LEAD.md` and the Lead handoff page.** Both carry the round's date and the same content: current state, open pull requests, in-flight slices, open decisions, next steps. `LEAD.md` goes into `dev` in a pull request (docs only, so Reviewer sign-off only); the Notion page is updated directly.
3. Check every decision it wants to raise against the Notion Waiting on Sunny page and the Agent decision log. Act on anything already answered there; give the rest a size and a record in `docs/decisions/`.
4. **Close this round's decisions in Notion** (the duty [decision 0007](../decisions/0007-process-miss-decisions-not-closed.md) gives the Coordinator or project lead): flip each Waiting on Sunny entry still marked "answered, in #N" whose pull request merged to shipped; mark the Waiting on Sunny entry and the Agent decision log for every decision carried out this round, including ones made in chat or on a call; update the Roadmap where a phase's scope or order or the plan changed; log each non-prod change made this round ([decision 0009](../decisions/0009-non-prod-autonomy.md)); and check every pull request merged this round has its Notion links on its `Docs closed:` line.
5. **Reviewer handoff check.** A Reviewer who isn't the lead compares `LEAD.md` and the Lead handoff page with GitHub and Waiting on Sunny. If either is stale (wrong date, an open pull request missing, a merged one not moved to shipped, open decisions that don't match), the report waits until the lead fixes it. A Reviewer without Notion access checks `LEAD.md` and cites a pull request comment in which the Coordinator or project lead confirms the Lead handoff page matches it.
6. Send the Coordinator the round report: what shipped, what's blocked, decisions needing Sunny, where agents struggled ([AGENTS.md](../../AGENTS.md#project-lead)). Each pull request and ticket is described in plain words, a short phrase on what it does, with the number after it only when useful (Sunny, Dec 13).

The Coordinator's own end-of-round steps (decision log sync, the medium batch to Sunny, staging migrations) start from the leads' reports: step 1 of the Coordinator's [End of each round](#end-of-each-round) checks that every project lead has updated `LEAD.md` and the Lead handoff page, passed the Reviewer's handoff check, and sent its report. The lead never sends Sunny anything directly unless he writes in the lead's own thread.

## When the build queue is empty

Sunny (Dec 14, [decision 0011](../decisions/0011-empty-queue-work.md)): every decision waiting on him lives on the Notion Waiting on Sunny page, and he works through it in one weekly sitting or on a call with the Coordinator; only urgent (major) decisions interrupt him. When nothing is buildable (the queue is empty, or everything left waits on his decisions), the project lead doesn't idle: within the pace rules it walks every user journey on `dev` and writes findings, with a screenshot and a severity, on the Notion page "Runout improvement findings", and keeps the Notion page "Fresh ideas", where each new idea gets an answer box for Sunny (accept into the roadmap, build a proof of concept, reject). The Coordinator brings the best ideas to him in a weekly or monthly sit-down. Details, links and limits: [LEAD.md](../../LEAD.md#when-the-build-queue-is-empty).

## Weekly cleanup

Sunny handed his weekly "remove slop code" routine to the team on Dec 14 ([decision 0010](../decisions/0010-weekly-cleanup.md)). His old routine targeted `main` and is paused; this one goes into `dev` through the normal gates.

- **When:** once a week, Wednesday at about 03:00 UTC, right after the weekly usage reset. The Coordinator sets the weekly trigger; the project lead lists the job under recurring work in `LEAD.md`.
- **Skipped** that week if usage is past the pace limits (no new work once a 5-hour window is 70% used or the week is 80% used). The lead says so in its round report.
- **Who:** one Sonnet builder (AGENTS.md, "Models").
- **What counts:** AGENTS.md's [What counts as slop here](../../AGENTS.md#what-counts-as-slop-here), held to its [Quality bar](../../AGENTS.md#quality-bar). Nothing else.
- **Output:** an issue "Weekly cleanup YYYY-MM-DD" (the ticket the process gate needs) and one pull request into `dev` from the branch `agent/cleanup-YYYY-MM-DD` that closes it, with what was removed, why each counts as slop, and what was left for next time. A week with nothing worth removing opens no pull request; the issue says what was checked and is closed.
- **Limits:** no behaviour change; about 200 changed lines at most; never weaken or delete a real test; no lint or type suppressions; no migrations; no package bumps. It leaves alone files an open pull request into `dev` changes, and the director's save and load in `apps/events/lib/store.ts`, which the logic migration slices move (AGENTS.md, "Quality bar"). Anything touching public text, money logic or a migration goes to its own issue instead.
- **Gates:** the normal Reviewer and QA sign-offs on the head commit (the path rules decide which QA), then the Coordinator or project lead merges it into `dev` on a green gate.

## Defects and process misses

- Any defect found at any stage (issue review, code review, QA, after merge, or by Sunny) is filed as an issue with the defect template, labelled `defect` and `severity:high|medium|low`, and, when it is a hole in the journey rather than a bug, `gap:slipped`.
- **Label the role that missed it.** When a defect is found after its pull request merged (on `dev`, on `main`, by Sunny or by a later ticket), add one `missed-by:<role>` label for the role that should have caught it: `missed-by:reviewer`, `missed-by:ui-qa`, `missed-by:backend-qa`, `missed-by:pm` (the journey or test plan left it out), `missed-by:engineer` (built wrong and untested), `missed-by:coordinator` (a stage was skipped or a ticket merged on a red gate). If two roles should have caught it, add both. The defect template asks for it, and the weekly retro counts the labels per role, so this is how the trail shows which part of the team is failing. Defects caught before merge get no `missed-by` label.
- When something reached Sunny that the process should have caught, the Coordinator writes a `process-miss` decision record: what slipped, which stage should have caught it, and what changes so it doesn't again ([decision 0004](../decisions/0004-process-miss-team-signup.md) is the first).

## The trail

To see which part of the team is failing, read in this order: the issue (PM's journey and the Reviewer's issue review), the pull request (Engineer's description, decision records), its comments (review findings, sign-offs with the commit they cover), defect issues linked from it, and `docs/decisions/`. The Coordinator mirrors decision records into the Notion "Agent decision log" each round; the repo copy is the source of truth.
