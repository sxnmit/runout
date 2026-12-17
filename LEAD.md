# Runout lead handoff

Read this first if you're picking up as the Runout project lead. It says the same as the Notion [Lead handoff](https://app.notion.com/p/43647b3291098162919ac708f070674b) page. The lead updates both at the end of every round, and the Reviewer blocks the round report if either is stale ([AGENTS.md](AGENTS.md#project-lead), [decision 0008](docs/decisions/0008-project-leads.md)). A round runs from one end-of-round report to the next.

**Last updated:** 2026-12-16, 04:45 UTC (11:45 PM Dec 15 Toronto). Build hold lifted and every line that still described it brought up to date, the pace rule corrected, the production cutover checklist written, new Standing guidance and Usage playbook sections. The Merged since the last report and Tickets filed tables are still the Dec 13 to 14 round's.

## Run rules: build nonstop, spend usage on building (Sunny, Dec 17)

From Sunny's Dec 17 directive ("You are building all your timelines off of human project timelines... Keep doing until your limit is reached, then start again and again until it's built"; "track everything and figure out what is the best on quality and speed"). Recorded in [decision 0033](docs/decisions/0033-run-rules-build-nonstop.md). These come before everything below.

- **Never idle.** While usage is under the stop, the team is never idle. When a crew finishes or is blocked, start the next area at once. When the scope runs dry, do journey walk-throughs and research.
- **Resume on time.** At a usage stop, read the exact reset time and resume at that minute. The hourly routine is only a backup.
- **Build first.** Building takes the most usage, QA second. Cut everything else.
- **Token loop.** Each wave, take the token split by role, change the one biggest waste, measure, and keep the change or roll it back. Log each change in one line in the wave report.
- **Cheap wins.** Grep first and read only the lines needed. Gate output as a summary plus failures only. Short briefs that point here instead of repeating it. Compact each role's notes every wave. Close idle agents. Narrow tests while building, the full gate once per pull request.
- **Orchestration experiment.** Three ways of running a crew, tracked side by side (`/tmp/team/build-scope.md`): Team A, one builder owns an area end to end in one long session, with review and browser QA once at the end. Team B, a planner writes a tight spec and small tickets, many builders take one ticket each, with review per pull request. Team C, a tester writes tests and journey checks first and runs them beside the builder the whole way, with review at the end. Every crew reports its area, pull requests opened, journeys built, first-try gate pass per pull request, wall time and anything blocked, so the lead can say which is best on quality and speed.
- **Daily ideas.** A standing research agent sends at most one batch of idea questions a day.
- **No Supabase connector writes.** Never call a Supabase connector tool that writes or can prompt (apply_migration, execute_sql writes, branch or project actions, edge function deploys or secrets). Staging database changes go only through the repo's migration scripts or psql/CLI against `runout_local`, with credentials already in the environment. The connector is for reads only. If credentials are missing, write one line to `/tmp/team/inbox/blockers.md` and keep building.
- **One plain line per merge.** After each merge into `dev`, the lead posts one plain line in the lead thread: what changed for users, with the `dev` sha.
- **One small fresh agent per task.** Each agent does one task, then stops. It reads only the files it needs and doesn't loop or wait around.

### Context fix (Sunny's top priority, 08:03 UTC Dec 17)

Overrides anything below.

1. One small fresh agent per task, closed when done. No agent carries more than one area.
2. A brief holds only: the task in one line, the file paths, the PR or ticket numbers. No history, no recap.
3. Test and gate output goes between agents as a failure summary only (which check, file, line, one-line cause). Never paste whole logs.
4. Report back in under 100 words.
5. Lead checks the 5-hour reading before each launch and every 15 minutes while crews run. At 80% launch nothing new; at the stop, crews finish their current push and stop.
6. Measure: merge-queue tokens per merge, and builder tokens per merged journey, before vs after. Log each merge in merge-log.md as "<UTC> | <what changed for users> | <dev sha> | <agent tokens>".

## Your role

- Persistent lead for Runout, set up by Sunny on Dec 13. One lead per project; the others are Runout Lab (computer vision) and the portfolio.
- You own the backlog, stories and roadmap, and keep Runout's Notion pages in [Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf) current. You and the Coordinator are the only agents that write to Notion; `docs/decisions/` stays the source of truth.
- You run the builders, Reviewer and QA each round under every rule in [AGENTS.md](AGENTS.md). You or the Coordinator merge into `dev`, only on a green gate with every sign-off on the latest commit. Only Sunny merges into `main`.
- You close decisions in Notion as [decision 0007](docs/decisions/0007-process-miss-decisions-not-closed.md) asks of the Coordinator or project lead: Waiting on Sunny entry "answered, in #N" and the decision log before merge, the Roadmap when phase scope, order or the plan changes, the links on the `Docs closed:` line, the flip to shipped at merge or at the latest in step 4 of your own [end of round](docs/process/workflow.md#project-lead-end-of-round), and a confirming pull request comment when the Reviewer can't open Notion.
- You don't ask Sunny directly unless he writes in your own thread.

## Reporting

- You report to the Coordinator at the end of each round: what shipped (everything merged since the last report), what's blocked, decisions needing Sunny (checked first against [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051) and the Agent decision log), where agents struggled.
- **Plain words, always.** Sunny (Dec 13): "Using #192 is not going to help me you're going to have to explain high level what the tickets are." Describe every pull request or ticket with a short phrase on what it does ("the QA browser walk-through in GitHub Actions"), and put the number after it only when it helps someone find it. Never a bare number.

## The local gate (since Dec 17)

The local gate on our own machine is **the** check for `dev`. GitHub Actions runs only for pull requests into `main` ([decision 0025](docs/decisions/0025-local-gate-is-the-dev-check.md)).

- **Why:** `sxnmit/runout` is a private repo on GitHub's free plan, which has no branch protection. The "required check" on `dev` was never enforced by GitHub ([decision 0024](docs/decisions/0024-process-miss-dev-check-never-enforced.md)), and the Actions minutes ran out on Dec 16. What minutes come back on Jan 1 are kept for Sunny's merges into `main`. Sunny asked (Dec 17): "If QA runs the same check on your machine why do we need QA to run in GitHub again?" The Coordinator's call: it doesn't, for `dev`.
- **How to run it:** `.github/scripts/local-gate.sh <PR number>` (or a sha). It makes a fresh detached worktree at the exact head, runs `npm ci` from the lockfile, then `turbo run build`, `turbo run lint typecheck test` (`--force`, `--concurrency=2`), the gate tests and the race files as that commit's `ci.yml` lists them, under `flock /tmp/team/heavy.lock`. It needs no secrets (scrubbed environment) and writes its log to `/tmp/team/gate-logs/`. The log's first lines give the sha, the time, the node, npm, git and Postgres versions and every command. `--post` puts the block on the pull request, and refuses if the head moved during the run.
- **Before every merge into `dev`:** a clean checkout at the pull request's head, the gate's block (with its `Head:` sha) on the pull request as a comment and in the description's `## Local gate` section, and the log on this machine. The Process gate refuses a description whose block names another sha or says failed (`localGateProblem`, tested).
- **Process gate before the merge:** GitHub Actions has no minutes for `dev`, so nothing runs the Process gate there. Right before merging, the Merger runs `node .github/scripts/process-gate.mjs local <PR number>` from an up-to-date `dev` checkout. It reads the pull request through `gh api`, runs the same checks as the Actions job (sections, local gate block on the head, issue, sign-offs on the head) and writes nothing. The Merger refuses any merge where it doesn't end with "passed".
- **The Reviewer re-runs** any gate whose log is missing or whose `Head:` isn't the pull request's head, and **blocks the merge without one**. A new push needs a new gate run.
- **The Merger's comment** after a merge ([decision 0031](docs/decisions/0031-merger-comment-and-fix-commits.md)): the local gate block for the commit it gated, then `Merged as: <merge commit>` and, when Fix commits follow, `Dev head after fixes: <sha>`, then `Role: Merger` and the footer. A Fix commit pushed to `dev` that changes behaviour names the rehearsal commit it matches and that commit's Reviewer sign-off.
- **Browser proof:** every pull request that changes what people see or use carries before and after screenshots and what was seen when it was used, in its `## Browser proof` section; otherwise "No UI change". There is no Chromium on this machine, so the proof comes from the `runout-dev` preview (under `flock /tmp/team/preview.lock`).

## How the team learns (Dec 17, Sunny: apply Lauren Tan's advice)

Recorded in [decision 0029](docs/decisions/0029-corrections-become-checks.md).

- **Corrections become checks.** Each Reviewer finding says whether it can become a check: a lint rule, a type rule or a test. If it can, the builder adds that check in the same pull request. LEAD.md and the role files keep only judgment calls that no check can catch. New checks live in the ESLint configs and are listed in `docs/process/checks-from-lessons.md` ([decision 0032](docs/decisions/0032-findings-become-eslint-rules.md)).
- **Architecture is enforced mechanically.** Boundaries (which package may import which, what runs only on the server) are lint or type rules, not prose.
- **Feature map with browser proof.** Each user journey on the Roadmap names the pull requests that built it and the browser proof that it works end to end.
- **A fuzz run after merges.** After each wave of merges into `dev`, one run of the race and fuzz tests on the merged `dev` head.
- **Fix-or-revert count.** Each wave report gives how many pull requests merged in earlier waves later needed a fix or a revert. If that count rises, shrink the swarm next wave.
- **Core tournament flows before visual polish.** The single dark theme ([decision 0027](docs/decisions/0027-single-dark-theme.md)) is built in small slices behind core fixes, from the mockups, which are assumed approved ([decision 0028](docs/decisions/0028-mockups-assumed-approved.md)).
- **Fixed steps each wave** (from the team's inbox, Dec 17):
  - The Notion Roadmap journey view is updated before the wave report; the Reviewer checks its date.
  - No pull request sits open over 48 hours without a status line in `/tmp/team/pr-tracker.md` and on the Notion Roadmap; the Reviewer checks this before sign-off.

## Non-prod is ours, prod is Sunny's

Sunny (Dec 13): "I really don't care about you touching local anything, you can alter the db and change any configs or env variables in vercel or supabase or stripe and you can do everything you want in the sandbox/testing environments. The only thing you can't do is touch prod." ([AGENTS.md](AGENTS.md#non-prod-environments-are-ours), [decision 0009](docs/decisions/0009-non-prod-autonomy.md))

- **Ours, without asking:** staging Supabase (`runout_local`, id `wqctskqgnrhqljthjxus`), the `runout-dev` Vercel project, Stripe test mode, `dev` and `agent/` branches (changes reach `dev` only through pull requests on a green gate, as before), anything local.
- **Still his:** the live Supabase project (`runout`), the live `runout` Vercel project, Stripe live keys, merging into `main`, real money, contacting real people. Also GitHub repository settings and secrets, new paid services and paid plan upgrades (assumed, medium).
- Never print secrets. Log each non-prod change in the Agent decision log (what, where, why, how to undo it). Non-prod setup steps don't go on Waiting on Sunny. The one exception was the server route's login and its `RUNOUT_LIMITS_SECRET` (Waiting on Sunny item 2), which Sunny set himself on Dec 15 and 16; see Build hold.

## Standing guidance

Sunny's standing instructions for the whole team. They hold every round.

- **Question anything.** Sunny (Dec 15, 11:19 PM Toronto): "nothing is set in stone you are allowed to question everything if you think there's a better way to achieve the goal of getting Runout to be an amazing all in one app." How: say what you'd change, why, and what it costs. Then size it the way Sunny does: small, do it and document it; medium, assume, inform and keep going; major, or anything that touches production, money, accounts or security, bring it to the Coordinator.
- **Own the pain points.** Sunny (Dec 15, 11:31 PM): "Take ownership of the pain points you see, at any point your goal is to build higher quality software as fast as possinle whatevers blocking you from that you have the whole internet to figure out how others bave solved those problems". When something blocks quality or speed, research how other teams solved it, apply the best fit, and log it in the Agent decision log and on the Notion [Blockers we fixed](https://app.notion.com/p/43847b329109815e85f8e4390f494ad8) page.
- **Free first.** Whenever a limit is hit (CI minutes, deploy limits, usage, a paid tier), the first question is: can this work run somewhere we already have for free? Our own machine, a preview deployed by hand, a local test. Only once that is ruled out do we trim scope or price a paid option. Added because Sunny caught that we missed running QA locally.
- **Retro after each milestone:** what slowed us, what we got wrong, and the one change we're making. Logged under Retros on [Blockers we fixed](https://app.notion.com/p/43847b329109815e85f8e4390f494ad8) and in the lead's milestone report.

## Build hold (lifted Dec 16)

The hold from the Dec 14 call (Sunny: "I'd rather wait for me to set the password") is lifted. Sunny set the staging server login, `RUNOUT_LIMITS_SECRET` and the read-only check login on Dec 15 and 16. The dry run and drift check moved to the read-only login (#247), and a real save went through the server route on a `runout-dev` preview (Dec 16, 03:57 UTC). The team lifted the hold on the Coordinator's word on Dec 16, 04:09 UTC.

- **Still to do from the hold's list, now as normal work:** slice 1's UI QA and load test on a `runout-dev` preview, the #217 header checks, and the #222 latency measurement and fix. All of them gate turning the new backend on in production (Step B of the cutover checklist below).
- **He sets secret values himself and never sends them to the team.** Don't generate them: a safety check refused making the `runout_server` password on the team's machine, and the limits secret and the read-only password are the same kind of step. The same holds for live.

## CI minutes (until Jan 1, 2027)

GitHub emailed Sunny on Dec 14 (4:47 PM Toronto) that his account had used 90% of its 2,000 included Actions minutes for December; the count resets Jan 1. The repo is private, so every run counts, and GitHub rounds each job up to a whole minute.

- **Where December went (this repo, Dec 1 to Dec 15 00:30 UTC, about 1,705 minutes):** CI about 1,180 (900 on pull request pushes, 280 on pushes to `dev` after merges), screenshots about 225, process gate about 165 (one minute per run, however short), QA walk-through about 105, staging migrations 20, agent review 9. Nearly all of it on Dec 13 and 14.
- **Left:** about 150 to 200 minutes for the rest of December, across all of Sunny's private repos. A full CI run on a pull request was about 8 billed minutes (`check` about 7, of which Playwright about 6, plus `races` about 1); after Dec 15 it is about 1 to 2.
- **What changed (no checks removed):** pull requests are opened as drafts; CI, QA, screenshots and the gate skip drafts and run in full once marked ready and on every push after that. Markdown-only changes skip CI (the pull request template still runs it) and need only the green Process gate; a check shown as skipped on a draft never counts as green. The staging migrations dry run still runs on drafts that touch migrations (small). Builders run lint, type-check, unit, gate and (where relevant) race tests locally before marking ready (sandboxes have no browser), push one review round's fixes together, and never re-run a job without a cause.
- **Dec 15 (Sunny approved steps 1 to 3):** cancel-in-progress was already on for CI, QA, screenshots and the gate. Pull requests now run only the fast part of `check` (about 1 to 2 minutes instead of about 8); Playwright and `races` run on the merge into `dev`. Builders test locally before every push (AGENTS.md rule 4). The QA walk-through and Screenshots still run on pull requests that change app code, because UI QA signs off from them and Sunny wants screenshots on UI changes. Paying for minutes stays his, after exams.
- **Before building resumes:** check minutes left against the plan. When they run out, Actions stops on private repos. Since Dec 17 that no longer stops merges into `dev`: the local gate is the check there (see "The local gate"). Paying for more minutes is his call.
- **Dec 17:** Actions runs only for pull requests into `main`. Re-enabling CI or a required check on `dev` is no longer a step for Sunny.
- **If branch protection comes later:** a CI run skipped by the Markdown filter would leave a required check pending, so swap the filter for a stub job or an in-job file check first. If a ready pull request shows no CI run for its head (a draft push and the ready mark seconds apart can cancel it), push again.

## Pace this week (Dec 14 to Dec 20)

Sunny is studying for exams and chose a steady pace for this week.

- **Builders: as many as help, inside the usage limits** (Sunny, Dec 15, 11:09 PM Toronto: "I am happy to do more than one builder use as many as you please, you can even use lower-end models and use 100s of them if you want but you just have to stay within the limits"). The earlier one-builder rule was a misreading. Haiku for mechanical work; Sonnet for small fixes, tests, test scaffolding and routine QA; Opus for architecture, major decisions, and large features or services; Fable only when Sunny gives explicit permission for a specific piece of work (AGENTS.md, "Models").
- **GitHub Actions minutes no longer cap `dev` work** (since Dec 17): the local gate on our machine is the check for `dev`, and Actions runs only for pull requests into `main` (see The local gate). Keep about 3 runs of minutes back for the production cutover.
- **Usage limits.** Start no new piece of work once the current 5-hour usage window is 70% used or the week is 80% used. For Dec 17 only, Sunny raised the 5-hour stop to 90% ("actuall just go to 90%"; [decision 0026](docs/decisions/0026-usage-stop-90-dec-17.md)); it goes back to 70% after that day. Check usage before each new piece.
- **No messages to Sunny.** Medium questions: assume, document, continue. Major or breaking questions go on [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051) for after exams, and the team builds around them.
- **Merges into `main` wait** until after exams. Merges into `dev` carry on as usual, on a green gate.
- **Restart check.** If the lead goes quiet, a check wakes it every 3 hours. This file has to be enough to pick up from cold: read it top to bottom, then check GitHub against it.
- **Daily report** from the lead to the Coordinator, in plain words: what moved, what's blocked, usage left.
- **First priority once `/api/health` is live** (Sunny's Vercel redeploy, expected Monday Dec 14 evening Toronto): the Coordinator repoints the Sentry uptime monitor at it, so the live Supabase project doesn't pause from inactivity, and confirms the monitor sees it answer. The lead checks that this happened and says so in its next report.

## Usage playbook

Sunny (Dec 15, 11:30 PM Toronto) asked us to scale every role, not just builders, and to "do research on how we can maximize our token usage". How we do it:

- **Scale every role.** Run as many agents of every role as help (builders, Reviewers, QA, designer, security reviewer, pool rules checker, docs), inside the 70% 5-hour and 80% weekly stops (see Pace).
- **Shared lessons.** Lessons stay where AGENTS.md rule 8 puts them: `.claude/agent-memory/<role>/MEMORY.md`, read before working in a role, and nobody edits them in the repo during a ticket. When a run has extra agents of one role, each reads that file first and writes new lessons to one shared scratch file for the role during the run (outside the repo). At the end of the run the lead, or the lead Reviewer or lead QA, merges them into the role's `MEMORY.md`, drops duplicates, keeps it under 3 KB and commits it. `Lesson (<role>):` lines in sign-offs still go to the weekly retro as before.
- **Cheapest model that does the job well:** Haiku for mechanical work; Sonnet for small fixes, tests, test scaffolding and routine QA; Opus for architecture, major decisions, and large features or services; Fable only when Sunny gives explicit permission for a specific piece of work (AGENTS.md, "Models").
- **Dec 16: Sonnet and Haiku aren't offered in the lead's session, so subagents run on Opus; the cheap-model rule applies where they are offered.**
- **Small, focused contexts:** a short spec and only the files needed. Shared notes so agents don't re-read the same code.
- **Machines before models:** tests, type checks and linters catch what they can before any model reads code.
- **Review the diff, not whole files.** No re-review of code that hasn't changed since the last sign-off.
- **The lead checks real spend against this** in each report.

## Recurring work

- **Weekly cleanup** ([decision 0010](docs/decisions/0010-weekly-cleanup.md), [workflow](docs/process/workflow.md#weekly-cleanup)): every Wednesday at about 03:00 UTC, right after the weekly usage reset, one Sonnet builder opens an issue and one pull request into `dev` from `agent/cleanup-YYYY-MM-DD` that removes slop as AGENTS.md defines it. No behaviour change, about 200 changed lines at most, no weakened or deleted real tests, no lint or type suppressions, no migrations, no package bumps. Normal Reviewer and QA gates, then merged into `dev`. Skipped that week if usage is past the pace limits above. The Coordinator sets the weekly trigger; Sunny's old routine (into `main`) is paused. First run: Wednesday Dec 16.
- **Daily report** to the Coordinator this week (see Pace).
- **End-of-round report** to the Coordinator, after updating this file and the Notion page ([workflow](docs/process/workflow.md#project-lead-end-of-round)).

## Weekly review sitting

Sunny (Dec 14): "ideally we keep all decisions waiting for me somewhere in Notion for me to do myself or I'll call you and we can discuss them together" ([decision 0011](docs/decisions/0011-empty-queue-work.md)).

- **Every decision waiting on Sunny lives on [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051)**, in its answer box. Nowhere else: not in a chat, a report or a pull request alone.
- **He works through it in one weekly sitting**, by himself or by calling the Coordinator to go through it together. Keep the page current before each week so the sitting starts from the truth.
- **Only urgent decisions interrupt him:** the major ones (urgent, and a wrong guess means heavy rebuilding), which the Coordinator asks at once. This week's pace still holds: nothing goes to him before exams end (see Pace).

## When the build queue is empty

If nothing is buildable (the queue is empty, or everything left waits on Sunny's decisions), don't idle. Within the pace rules above (as many agents as help, the cheapest model that does the job well, no new work past the usage limits), do two things ([decision 0011](docs/decisions/0011-empty-queue-work.md), [workflow](docs/process/workflow.md#when-the-build-queue-is-empty)):

1. **Walk every user journey** on `dev` (the `runout-dev` site against staging, or the QA walk-through's screenshots; never live): the director, the player, venue staff and the public viewer, at phone and desktop width. Write each finding as a row on [Runout improvement findings](https://app.notion.com/p/43647b32910981b99b85f90ba3202faa) with a screenshot (test data only) and a severity: blocker, high, medium or low. Bugs become GitHub issues through the defect flow ([workflow](docs/process/workflow.md#defects-and-process-misses)), and the row gets the link.
2. **Keep [Fresh ideas](https://app.notion.com/p/43647b32910981359979c26c7487e29c):** bold new ideas never discussed, from using the app and from research on other pool apps, other builders and other software products. Each idea gets an answer box (accept into the roadmap, build a proof of concept, reject) in the same format as the Waiting on Sunny answer boxes: a highlighted box with the choices to tick and space for his own response below. The Coordinator brings the best ones to Sunny in a weekly or monthly sit-down. Nothing is built from an idea until he ticks accept or proof of concept.

Research reads public pages only: no sign-ups, trials or paid accounts on other products. Agents never contact Vish, venues, players or anyone outside the team.

## Environments (Sunny's audit setup, done Dec 14)

- **GitHub repository secrets:** `STAGING_DATABASE_URL` (staging's session pooler, the apply job), `STAGING_READONLY_DATABASE_URL` (the read-only `runout_ci_reader` login, the dry run and drift check, added Dec 15) and `VERCEL_AUTOMATION_BYPASS_SECRET` exist. Repository settings and secrets stay Sunny's.
- **`runout-dev` Vercel project** (Preview and Development): `SENTRY_AUTH_TOKEN`, `STRIPE_SECRET_KEY` (test mode) and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` are set.
- **`dev` is now the repository's default branch.** The live Vercel project tracks `main`.
- **The Supabase connector reaches only staging** (`runout_local`). Live is out of reach for agents.
- **No live database password.** There is no `LIVE_DATABASE_URL`; Sunny doesn't have live's password. Until he decides, every live database change is his, listed below and in the [release checklist](docs/process/workflow.md#live-database-changes-sunny-runs-by-hand).
- Recorded in [AGENTS.md](AGENTS.md#environments-as-of-dec-14).

## Live database changes Sunny runs by hand

Every migration on `dev` that live doesn't have. Agents can't see live, so this is what live most likely lacks: it was set up from `main`'s single `supabase/migrations/0001_tournaments.sql` plus the fix for #156. Sunny runs these in the same sitting as the merge of `dev` into `main`, starting with the production cutover (#25). First he checks live's applied migration list (Supabase dashboard, Database > Migrations, or `select name from supabase_migrations.schema_migrations`), compares live's `0001` with `dev`'s before re-running it, then runs only what's missing, in number order. Steps in the [release checklist](docs/process/workflow.md#live-database-changes-sunny-runs-by-hand).

| Migration | What it adds | On `dev` | Live |
|---|---|---|---|
| `0001_tournaments` | Tournaments and director keys (live has `main`'s version plus the #156 fix) | Yes | Compare first |
| `0002_signups` | Player sign-up: players, registrations and sign-up settings, reached through functions | Yes | Most likely missing |
| `0003_save_rows` | Each save also writes a player and registration row per player, through a trigger | Yes | Most likely missing |
| `0004_matches_games` | Matches and games (racks) tables, public views with names only | Yes | Most likely missing |
| `0005_venue` | Venue schema: venues, staff, invites, tables and rates, behind row level security | Yes | Most likely missing |
| `0006_venue_sessions` | Table sessions and bar tabs for venues | Yes | Most likely missing |
| `0010_event_lifecycle` | Deleting an event (a tombstone and `delete_event`), no sign-ups for a cancelled event, and one lock order for a sign-up coming back (redefines `register_player` and `set_registration_status`). Needs `0002` to `0004` first. It also changes `0001` (`save_tournament`), which the staging job does not re-apply: staging needs a manual `0001_tournaments_rerun_<n>` | Not yet (PR #131) | Missing |
| `0012_server_role` | The server's database role for logic migration slice 1 | Yes (merged with #189, Dec 14). Also on staging, applied Dec 14 between 05:20 and 05:30 UTC | Missing |
| `0013_api_limits` | The request limits table for logic migration slice 3A, readable and writable only by the server's role | Yes (merged with #216, Dec 14). Also on staging, applied after the merge | Missing |
| `0014_server_signups` | Grants and policies so the server's role can sign players up (slice 3B): read and add players and registrations, change only what a sign-up writes, lock the event's sign-up settings row. No new table | Yes (merged with #221, Dec 14). Also on staging, applied at the merge (Dec 14, 16:27 UTC run) | Missing |
| `0016_server_signup_admin` | Grants and policies so the server's role can open and close sign-ups and set the cap (slice 4): add and write the event's sign-up settings row (`open`, `cap`). No new table. Run after `0014` | Yes (merged with #225, Dec 14). Also on staging, applied at the merge (Dec 14, 18:07 UTC run) | Missing |
| `0017_server_venue_access` | Approved functions for venue access (slice 5, box 8): 13 `security definer` functions in `public` that make a venue, change its settings, add, change and remove staff, and add, use and cancel invites, each checking the caller's venue role, executable by the server's role only. The server's role gets no table in `venue`. No new table, nothing changes for the public roles; safe to run again. Run after `0005`, `0006` and `0012` | Not yet (slice 5 pull request for #228) | Missing |

`0007` to `0011` and `0017` come from open pull requests (match and game rows #79 `0007`, #76 `0008`, #80 `0009`, #131 `0010`, #137 `0011`, and slice 5's #229 `0017`) and join this table as each merges into `dev`. `0015` is unused (#137 was renumbered from it). `0007` to `0011` are numbered below `0012` to `0016`, which are already on staging; the staging apply job (#208) allows that and applies them in number order.

## Product structure

Runout is one product with two parts (Sunny):

- **Venue part:** management and staff. Tables, POS, events, memberships admin. Runout lead.
- **Player part:** where to play, memberships, subscriptions, settings, Practice. The Runout lead owns the player app shell and navigation. The Runout Lab (CV) team builds the camera pipeline and the Practice screens inside that shell.

Proposal, pending the player app shell: a bottom tab bar with Play (where to play, events), Practice, Memberships, Profile/Settings, with Practice as the second tab. Details on the Notion [Roadmap](https://app.notion.com/p/43547b3291098175b123d57aa06e4ff1).

## Current state

- Phases 0 to 2 built on `dev`; Phase 3 (venue layer) part built and paused by the feature freeze.
- Feature freeze: hardening only until the open pull requests are reviewed, QA'd and merged to `dev`.
- Logic migration (ADR 0006, 16 slices): slice 1 (save an event through the server) is merged into `dev` (#189, Dec 14). The server route has its staging login on `runout-dev` since Dec 16 (below); live still saves the old way. Slice 2 (load the director's copy and the revision through the server) is merged into `dev` (#212, Dec 14); no migration, and it falls back to the old reads while the route is off. Slice 3 was split in two. Slice 3A (request limits) is merged into `dev` (#216, Dec 14, issue #215), with migration `0013_api_limits` applied on staging: saves 120 a minute per event, new events 10 an hour and 30 a day per caller, and a wrong director key 10 a minute, then 429 for 5 minutes (the right key still works). Slice 3B (the public sign-up through the server, replacing `register_player` and `signup_info`) is merged into `dev` (#221, Dec 14, issue #220), with migration `0014_server_signups` applied on staging; the page still uses the old functions while the server path is off. Slice 4 (sign-up admin for directors, replacing `set_signup`, `load_registrations`, `set_registration_status`, `promote_waitlist` and `require_director`) is merged into `dev` (#225, Dec 14, issue #224), with migration `0016_server_signup_admin` applied on staging; the Sign-ups tab still uses the old functions while the server path is off. Slice 5 (venue access, #229) is rebased onto `dev`, passes local checks and waits for review.
- **Staging setup for the server path (done Dec 16):** migrations `0012_server_role`, `0013_api_limits`, `0014_server_signups` and `0016_server_signup_admin` are on staging. Sunny gave the server role a login on staging and set `RUNOUT_DATABASE_URL` and `RUNOUT_LIMITS_SECRET` on `runout-dev` himself, as he chose on the Dec 14 call, so the server routes and the request limits now run on `runout-dev` previews. A save went through the server route on a `runout-dev` preview on Dec 16 at 03:57 UTC. That closes Waiting on Sunny item 2. Live is unaffected and still saves the old way. Next on a preview: slice 1's UI QA and load test (see Next steps).
- **Server path on `runout-dev` previews since Dec 16, about 03:53 UTC:** that is when Sunny last saved `RUNOUT_DATABASE_URL` on `runout-dev` (Preview target only; `RUNOUT_LIMITS_SECRET` is on Preview and Production). Every `runout-dev` preview now saves, signs up and runs sign-up admin through the server routes against staging, with the request limits on. Where this file says "while the server path is off", that now means live (and `runout-dev` builds outside Preview), not previews.
- **Design previews:** `runout-dev` builds branches named `preview/<name>` when someone deploys them by hand, so Sunny can judge UI work on a preview before it goes near `dev`. Live and unknown projects still skip them, and git pushes to other branches still don't deploy. The change is on branch `preview/ui-makeover` (commit `21bddd4`, `apps/events/scripts/vercel-ignore.sh` and its test) and reaches `dev` with the makeover pull request.
- **Live hasn't deployed Sunny's two merges into `main`** (the missing director key fix and the agent workflow fixes, Dec 14 03:43 UTC) or the health check route, because the Vercel free-plan daily build limit was hit. Sunny redeploys; expected Monday Dec 14 evening Toronto.
- **Build hold lifted Dec 16** (see Build hold). Slice 5 (#229) is rebased onto `dev`, passes local checks and waits for review. The fix for #222 item 1 (sign-up bursts) is in draft #249.
- **Production cutover checklist** (Sunny's steps, in two stages, with a backup and an undo for each): Notion [Production cutover checklist (dev to main)](https://app.notion.com/p/43847b32910981a1999ecc8ab932cd5b), linked from Waiting on Sunny. Step A (the new app on live, saving the old way) waits on a walk-through of `dev` with the server path off and a summary of the 14 merged `sunny-review` changes. Step B (the server path on in production) waits on slice 1's UI QA and load test, #222, #206 and #217. The lead marks the page ready.
- **Read-only staging login for the checks:** `runout_ci_reader` on staging has a login (Sunny, Dec 15), and the dry run and drift jobs use it through `STAGING_READONLY_DATABASE_URL` (#247, Dec 16).
- Steady pace this week (see Pace this week).
- **Added to the Roadmap Dec 14 (Sunny's answers):** a pilot venue (Vish at Shy Lounge, with a feedback channel the Runout team watches) once the venue side is pilot-ready; setting it up and contacting Vish are Sunny's. Product usage tracking on live (PostHog free tier or similar) after the production cutover (#25), with its privacy work; the account is Sunny's to create.

## Sunny's call answers, Dec 14 (5:00 to 5:30 PM Toronto)

All recorded in Notion (answer boxes, Waiting on Sunny, the Agent decision log, the Roadmap) and on GitHub. The hold is lifted, so these are now built as normal work, in the order under Next steps.

- **Venue shared wifi:** an invisible bot check plus limits tied to the event and the director account, not the internet address. A director adding players by hand is never limited by address. Tickets #230 (loosen per-address limits, add per-event limits), #231 (Cloudflare Turnstile, test keys until Sunny opens the free account after exams), #232 (per director account once accounts exist). This also settles pool plan box 5 (junk sign-ups).
- **Retention:** players' phones and emails are cleared after 1 year of inactivity; each sign-up or event played resets the clock (#94). Sunny is the privacy contact, through a Runout email he sets up later. Privacy and legal items are grouped under "Before the Shy Lounge pilot" on Waiting on Sunny.
- **Paid tools:** keep the AGENTS.md rules for `main`, no GitHub Pro, repo stays private. Sunny: "I don't really want to pay for more things until we actually have to." Revisit when the pilot starts.
- **Late players in lives events (box 4):** default lives no more than the fewest anyone has left; the director can set any player's lives; no sitting out twice in a row; no late adds once the final starts; the director can remove a mistaken add (#233).
- **Sign-up cap (#144):** counts the total field, players added by hand included. A hand add is never refused; the app offers to raise the cap.
- **Venue data (box 8):** only through approved functions in `public`, never the `venue` schema directly (#48, #58, #59). Each venue function needs a regression test that an unlinked event runs end to end.
- **Runout stands on its own, three products:** tournaments, venue and player are each adopted alone. A venue need not be on the venue app; a player account is never required; an entry links to an account only by the person's choice, never by phone match alone (#234).
- **Sign-up wording (box 6):** no privacy line in the flow; fine print under Register links to full terms and conditions, on both the tournament and Runout player sign-ups (#120). The rest is fine for now.
- **Venue billing (box 7):** the four defaults, each changeable per venue, and fully configurable charging per rate: a billing block (1, 15, 30 or 60 minutes, or custom) charged in full when it starts, an optional minimum, and a peak price. Default 60-minute blocks with no minimum (#54).
- **Chalk (box 9):** start fresh, no import (#61). Whether venues pay a subscription waits for the pilot.
- **Computer vision pilot:** overhead table tracking is built first for the Shy Lounge pilot. Its results need, in order: the match and game rows writer (#79), slice 12, slice 13, then a camera results route the director confirms (#235). Slices 12 and 13 move ahead of venue slices 6 and 7 (medium, assumed). Camera results live in their own table, hold no player id, and are deleted with the event or 1 year after it; a per-event break rule drives the "who broke" pre-fill.

## Merged since the last report

| What | PR | Into |
|---|---|---|
| The process gate knows Vercel deploy files | [#183](https://github.com/sxnmit/runout/pull/183) | dev |
| AGENTS.md says which model writes what (Sonnet or Opus) | [#185](https://github.com/sxnmit/runout/pull/185) | dev |
| README rewritten; pull requests must update docs | [#187](https://github.com/sxnmit/runout/pull/187) | dev |
| Health check route for the uptime monitor | [#180](https://github.com/sxnmit/runout/pull/180) | dev |
| Health check route for the uptime monitor (live copy; not deployed yet) | [#179](https://github.com/sxnmit/runout/pull/179) | main |
| Vercel builds only `dev` and `main`, no pull request previews | [#193](https://github.com/sxnmit/runout/pull/193) | dev |
| QA browser walk-through in GitHub Actions | [#192](https://github.com/sxnmit/runout/pull/192) | dev |
| Refuse a save with a missing director key (merged by Sunny; not deployed yet) | [#177](https://github.com/sxnmit/runout/pull/177) | main |
| Agent workflow review fixes and the Sonnet/Opus rule (merged by Sunny; not deployed yet) | [#151](https://github.com/sxnmit/runout/pull/151) | main |
| Decisions and the Roadmap close in the same pull request; Coordinator end-of-round checklist | [#199](https://github.com/sxnmit/runout/pull/199) | dev |
| Project lead role, LEAD.md, non-prod autonomy, weekly cleanup (decisions 0008 to 0011) | [#200](https://github.com/sxnmit/runout/pull/200) | dev |
| Staging migrations apply from GitHub Actions on merge to `dev`, out-of-order numbers allowed, drift check | [#208](https://github.com/sxnmit/runout/pull/208) | dev |
| Logic migration slice 1: save an event through the server (migration `0012_server_role`) | [#189](https://github.com/sxnmit/runout/pull/189) | dev |
| Lead handoff brought up to date after #200, cutover issue names the live database step | [#210](https://github.com/sxnmit/runout/pull/210) | dev |
| Logic migration slice 2: load the director's copy and the revision through the server | [#212](https://github.com/sxnmit/runout/pull/212) | dev |
| Lead handoff: slice 2 merged, slice 3 next | [#214](https://github.com/sxnmit/runout/pull/214) | dev |
| Logic migration slice 3A: request limits for new events, saves, loads and the revision check (migration `0013_api_limits`) | [#216](https://github.com/sxnmit/runout/pull/216) | dev |
| Burst test fix: the wrong-key counter may land anywhere from 10 to 50 by design | [#218](https://github.com/sxnmit/runout/pull/218) | dev |
| Lead handoff: slice 3A merged, slice 3B next | [#219](https://github.com/sxnmit/runout/pull/219) | dev |
| Logic migration slice 3B: the public sign-up through the server (migration `0014_server_signups`) | [#221](https://github.com/sxnmit/runout/pull/221) | dev |
| Lead handoff: slice 3B merged, slice 4 next | [#223](https://github.com/sxnmit/runout/pull/223) | dev |
| Logic migration slice 4: sign-up admin for directors through the server (migration `0016_server_signup_admin`) | [#225](https://github.com/sxnmit/runout/pull/225) | dev |
| Lead handoff: slice 4 merged, slice 5 next | [#227](https://github.com/sxnmit/runout/pull/227) | dev |

## Open pull requests

Every open pull request, checked against GitHub at the time above.

| What | PR | Into | State |
|---|---|---|---|
| Logic migration slice 5: venue access through the server (migration `0017`) | [#229](https://github.com/sxnmit/runout/pull/229) | dev | Rebased onto `dev` Dec 16, passes local checks; draft, awaiting review |
| Sign-up bursts: hold the event's lock for one round trip instead of about 7 (#222 item 1) | [#249](https://github.com/sxnmit/runout/pull/249) | dev | Draft, awaiting review |
| Lead handoff: build hold lifted, pace rule corrected, Standing guidance and Usage playbook | [#248](https://github.com/sxnmit/runout/pull/248) | dev | Draft, changes requested and fixed |
| Typed spots survive open, money typos refused, paid amounts recorded | [#178](https://github.com/sxnmit/runout/pull/178) | dev | In review, needs UI and Backend QA |
| Agent role files with lessons, automated Reviewer and QA, weekly retro | [#142](https://github.com/sxnmit/runout/pull/142) | dev | In review |
| A player cancels their own sign-up with a private link | [#137](https://github.com/sxnmit/runout/pull/137) | dev | In review |
| Cancel, reopen, end early and delete events | [#131](https://github.com/sxnmit/runout/pull/131) | dev | In review |
| Live view shows the real sign-up state and links to the form | [#130](https://github.com/sxnmit/runout/pull/130) | dev | In review |
| Team sign-up from the shared link | [#80](https://github.com/sxnmit/runout/pull/80) | dev | In review |
| Save match and game rows on each save | [#79](https://github.com/sxnmit/runout/pull/79) | dev | In review |
| Tournaments table read-only for the public | [#76](https://github.com/sxnmit/runout/pull/76) | dev | In review |
| Separate test database for previews and local work (pre-monorepo) | [#12](https://github.com/sxnmit/runout/pull/12) | main | Stale; to be closed once `dev` ships to `main` |
| Add a late player after the start (pre-monorepo; ported to `dev` as #44) | [#15](https://github.com/sxnmit/runout/pull/15) | main | Stale; to be closed once `dev` ships to `main` |
| Player sign-up page, player and entry tables (pre-monorepo) | [#17](https://github.com/sxnmit/runout/pull/17) | main | Stale; to be closed once `dev` ships to `main` |
| Weekly cleanup of unused options (pre-monorepo; a run of Sunny's old cleanup routine; ported to `dev` as #43) | [#18](https://github.com/sxnmit/runout/pull/18) | main | Stale; to be closed once `dev` ships to `main` |

The four pre-monorepo pull requests into `main` predate the monorepo; their work is on `dev` or replaced there.

## In-flight slices

- Slice 1, save an event: merged into `dev` (#189). It's on for `runout-dev` previews since Sunny set the server login (a save went through on Dec 16 at 03:57 UTC); UI QA and the load test there are next. Close-out ticket #198 (send unsent local events on launch); follow-ups #201 to #204, #206, #207.
- Slice 2, load an event: merged into `dev` (#212, Dec 14). The wrong-key limit moved to slice 3 (Agent decision log, Dec 14); follow-up #213 (bound the revision check's database reads, finish the server-path browser walks).
- Slice 3 was split in two (Agent decision log and [ADR 0006](docs/decisions/0006-logic-in-repo.md#slice-3a-notes-request-limits-215)):
  - Slice 3A, request limits: merged into `dev` (#216, Dec 14, issue #215); migration `0013_api_limits` applied on staging. Saves 120 a minute per event; new events 10 an hour and 30 a day per caller; a wrong director key 10 a minute, then 429 for 5 minutes. The revision check is bounded by a short memo in each server instance instead (#213). `RUNOUT_LIMITS_SECRET` and the server role's staging login are both set on `runout-dev` (Dec 16), so the limits run on previews; live is unaffected. Follow-ups #217.
  - Slice 3B, the public sign-up through the server (replacing `register_player` and `signup_info`): merged into `dev` (#221, Dec 14, issue #220); migration `0014_server_signups` applied on staging. Two routes: one reads the sign-up summary, one signs a player up. Sign-up limits: 5 per event per caller in 10 minutes, and 30 an hour per caller across events. While the server path is off the page falls back to the old functions, and nothing is revoked from the public roles yet. A sign-up through the route gets its private cancel code through migration `0018_server_signup_codes` (PR #137). Follow-ups #222: item 1 must be done before the path is switched on (sign-up bursts hit the 2-second lock timeout once the database is 10 ms or more away); its fix, holding the event's lock for one round trip instead of about 7, is in draft #249; the rest are the limit counters' lock order, a longer hidden-character list, the director save route's bad-character check, the limit message wording and a log line.
- Slice 4, sign-up admin for directors: merged into `dev` (#225, Dec 14, issue #224); migration `0016_server_signup_admin` applied on staging. Three routes: the director's list with contacts, open or close sign-ups and set the cap, and confirm, waitlist or remove a player (removing promotes the oldest waiting player). Same director-key check and wrong-key limit as earlier slices; a wrong device sees "This device is not the director of this event." and stops polling. New: a Removed list with a Restore button (`sunny-review`). Follow-ups #226 (waitlist quirk on both paths, over-the-cap warning, keyboard and screen-reader work, removed-row look, Enter to save spots, refresh-failure hint, header count, tests for the settings writes). #222 item 1 now also covers the director routes: at 10 ms of database distance, only 0 to 1 of 10 director changes succeed during a sign-up burst.
- Slice 5, venue access (staff, roles, venues, invites): built (#229, issue #228, migration `0017`), rebased onto `dev` on Dec 16 and passes local checks; awaiting Reviewer, Backend QA and UI QA. Venue access goes only through approved functions in `public` (box 8).
- **Order after slice 5 (Dec 14, medium, assumed):** the match and game rows writer (#79), slice 12, slice 13, then the camera results route (#235), then slices 6 and 7. 12 and 13 depend only on slice 1 and #79. See the Logic migration plan callout and the Agent decision log.
- Slices 6 to 16: not started. Each starts only when the one before it in the order above is merged to `dev` (so 12 and 13 come before 6 and 7).
- After all 16: proper tables (players, matches, results, history), ADR first.

## Tickets filed this round

| What | Issue |
|---|---|
| Process defect: Sunny was asked about a decision already shipped (fixed in #199) | [#194](https://github.com/sxnmit/runout/issues/194) |
| Process defect: the Roadmap wasn't updated after major decisions (fixed in #199) | [#195](https://github.com/sxnmit/runout/issues/195) |
| Defect: about 40 empty "9-Ball Lives" events created in two minutes (Dec 1) | [#196](https://github.com/sxnmit/runout/issues/196) |
| Directors can end a tournament; first new feature after the freeze | [#197](https://github.com/sxnmit/runout/issues/197) |
| Slice 1 close-out: send unsent local events on launch | [#198](https://github.com/sxnmit/runout/issues/198) |
| Slice 1 follow-up: a wrong-key save still costs a full database transaction | [#201](https://github.com/sxnmit/runout/issues/201) |
| Slice 1 follow-up: the replay check hashes the raw request, not the parsed save | [#202](https://github.com/sxnmit/runout/issues/202) |
| Slice 1 follow-up: the server role's insert permission covers every column | [#203](https://github.com/sxnmit/runout/issues/203) |
| Sentry tracing costs about 30% of throughput on the save route | [#204](https://github.com/sxnmit/runout/issues/204) |
| The public copy shows whether a player has paid (found in the security box 1 check) | [#205](https://github.com/sxnmit/runout/issues/205) |
| Saving through the server: a refused save keeps saying "Saved offline" and re-sends every 5 seconds | [#206](https://github.com/sxnmit/runout/issues/206) |
| Server database connection: the connection string accepts unknown options, including `database=` | [#207](https://github.com/sxnmit/runout/issues/207) |
| Slice 2 follow-up: bound the revision check's database reads, finish the server-path browser walks | [#213](https://github.com/sxnmit/runout/issues/213) |
| Logic migration slice 3A: request limits (done with #216) | [#215](https://github.com/sxnmit/runout/issues/215) |
| Slice 3A follow-ups: block-row retry wording, `runout-dev` header and caching checks (the test bound, item 2, was done in #218) | [#217](https://github.com/sxnmit/runout/issues/217) |
| Logic migration slice 3B: the public sign-up through the server (done with #221) | [#220](https://github.com/sxnmit/runout/issues/220) |
| Slice 3B follow-ups: sign-up burst timing (must do before switch-on; fix on `agent/signup-burst-222`), limit lock order, hidden characters, save route check, limit message wording, a log line | [#222](https://github.com/sxnmit/runout/issues/222) |
| Logic migration slice 4: sign-up admin for directors (done with #225) | [#224](https://github.com/sxnmit/runout/issues/224) |
| Slice 4 follow-ups: waitlist quirk, over-the-cap warning, keyboard and screen reader, removed-row look, Enter to save spots, refresh-failure hint, header count, settings-write tests | [#226](https://github.com/sxnmit/runout/issues/226) |
| Logic migration slice 5: venue access through the server | [#228](https://github.com/sxnmit/runout/issues/228) |
| Venue wifi, part 1: loosen per-address limits, add per-event limits | [#230](https://github.com/sxnmit/runout/issues/230) |
| Venue wifi, part 2: invisible bot check on public sign-up and new events | [#231](https://github.com/sxnmit/runout/issues/231) |
| Venue wifi, part 3: count new events per director account | [#232](https://github.com/sxnmit/runout/issues/232) |
| Late players in lives events: fewest lives left, director sets any player's lives | [#233](https://github.com/sxnmit/runout/issues/233) |
| Register with a Runout player account in one tap, or without one | [#234](https://github.com/sxnmit/runout/issues/234) |
| Accept overhead camera results for a match, with the director confirming them | [#235](https://github.com/sxnmit/runout/issues/235) |

## Cross-project dependencies

- **Runout Lab CV-L1-7** (drill results sync into Runout) depends on Runout's **Phase 7 training schema**.
- **Phase 7 slot (rough):** after the logic migration (16 slices) and the proper-tables step, earliest early February 2027 at the current pace. The schema shape is agreed with the CV lead through the Coordinator before an ADR.
- The Roadmap orders Phase 7 after Phases 4 (rankings), 5 (leagues) and 6 (memberships). The early-February slot holds only if the training schema is pulled ahead of those, which is a phase-order change and needs Sunny (see open decisions).
- The Practice tab needs the player app shell, which doesn't exist yet.
- **Runout Lab CV-L2-7** (overhead table tracking results for the Shy Lounge pilot) depends on the match and game rows writer (#79), slices 12 and 13, and the camera results route (#235). Result format agreed with the CV lead Dec 14: one message per rack, no names, faces or video, winner as "breaker or opponent", rack result only stored in Runout.

## Open decisions

This list names every open item on [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051), not only the ones that block Runout work. Nothing new goes to Sunny this week (see Pace); major questions are added to that page for after exams.

- **Not yet raised with Sunny:** pull the Phase 7 training schema ahead of Phases 4 to 6 so CV-L1-7 can sync by early February? Changing phase order is Sunny's call (AGENTS.md, "Where to stop and ask Sunny"). Nothing waits on it: CV L1 builds and runs before syncing. The Coordinator raises it when the CV lead is ready to schedule the sync, after exams.
- **Merges only Sunny does:** the production cutover (#25), together with the live database changes listed above, in the same sitting.
- **Setup and approvals (done Dec 16, see Build hold):** Sunny set the server route's staging login, `RUNOUT_DATABASE_URL` and `RUNOUT_LIMITS_SECRET` on `runout-dev` himself, as he chose on the Dec 14 call, so Waiting on Sunny item 2 is done. Older wording, kept for history: the server route's database login on staging and `runout-dev`, and `RUNOUT_LIMITS_SECRET` on `runout-dev` (Waiting on Sunny item 2, three options for the login). Security box 1 (the read-only check of live's public copies) is done and closed; the setup items (slice 1 staging setup, #150's staging login, the venue preview setup from pool plan box 8) are closed as ours under decision 0009, except the server route's login: non-prod setup never goes on Waiting on Sunny, but that one step is there because a safety check refused it and only Sunny can allow it; Sunny's audit setup steps are done (Closed row added Dec 14).
- **Decisions on Waiting on Sunny (after the Dec 14 call):** pool plan boxes 1 and 4 to 9 are answered (venue subscription waits for the pilot); security boxes 2 and 3 answered, 4 to 7 grouped under "Before the Shy Lounge pilot"; CV boxes 3 to 9 open (the CV lead's); #144 answered; #121 and #124 on the pilot list; agent team research box 4 (who approves new lessons and AGENTS.md changes; assumed: the Coordinator). Answered on the call, kept for history: the shared venue wifi question from slice 3A, which since slice 3B also covers sign-ups (everyone on one venue's wifi counts as one caller, so new events made there may hit the 10 an hour limit, and players signing up there may hit 5 per event in 10 minutes or 30 an hour; options: (a) fall back to the old path for now, (b) raise the limits, (c) count per signed-in director once accounts exist, (d) accept the risk). Nobody is affected while the server path is off.
- **For Sunny's review before `main`** (not decisions): the `sunny-review` pull requests listed on Waiting on Sunny, section 4.

## Next steps

The build hold is lifted. Builders run in parallel on branches, each piece checked against the usage limits first; merges follow this order, because Actions minutes are the cap.

1. **When `/api/health` is live** (expected Monday evening): check that the Coordinator repointed the Sentry uptime monitor and confirmed it works.
2. **Slice 1 on a `runout-dev` preview:** the server login is set (Dec 16) and #247 already moved the dry run and drift jobs to the read-only login. Next: UI QA and the load test of slice 1 on a `runout-dev` preview, and the `runout-dev` header and caching checks from the slice 3A follow-ups (#217).
3. **#222 item 1 before the server path is switched on:** the fix (the event's lock held for one round trip instead of about 7, with a race test that adds latency) is in draft #249 and needs Reviewer and Backend QA. Before the switch-on, measure the real round trip from Vercel to the staging pooler and check that the pooler accepts statements sent together, on a `runout-dev` preview. The fix also covers the director's sign-up routes, which failed first during a burst.
4. **Slice 5** (#229): rebased onto `dev` and passes local checks; Reviewer, Backend QA and UI QA next; walking it on a preview waits on the staging sign-in for made-up staff, and the sign-off says so. Then the match and game rows writer (#79), slices 12 and 13, and the camera results route (#235), then slices 6 and 7. The call-answer tickets (#230, #233, #144, #94) and the slice 3A, 3B and 4 follow-ups (#217, #222, #226) go in as small pieces between slices.
5. Move the money fields hardening (#178) through UI and Backend QA.
6. When the freeze lifts: start directors ending a tournament (#197) on the server path.
7. Ticket the player app shell (bottom tabs) once the shell's phase is close; confirm the Practice tab placement with the CV lead through the Coordinator.
8. Wednesday Dec 16, about 03:00 UTC: first weekly cleanup run, if the Coordinator has set the trigger and usage allows.
9. **Cutover issue #25** now names the live database step (added Dec 14). Keep its list in step with "Live database changes Sunny runs by hand" as migrations merge into `dev`.
