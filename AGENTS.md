# Working on Runout

Runout runs real pool tournaments with real money on the table. A bug on the night is public and expensive, so the bar is: small, tested, and boring to read.

## Asking Sunny to approve something

This applies to every role. Sunny's words (Dec 13): "When you are asking me for my approval to do something in Supabase, you have to tell me what you're doing and why you need me to approve. I don't want to scroll through everything we have to find out what Supabase change you're making."

Since Dec 13 only production needs his approval: non-prod environments (staging `runout_local`, the `runout-dev` Vercel project, Stripe test mode, `dev` and `agent/` branches (changes reach `dev` only through pull requests on a green gate, as before)) are ours without asking ([Non-prod environments](#non-prod-environments-are-ours), [decision 0009](docs/decisions/0009-non-prod-autonomy.md)). So before any step that still needs Sunny's approval (a change to the live Supabase project above all), say in the same message, in plain words:

- **Which project:** live (`runout`), and say so plainly.
- **What the change does:** the migration's name, and the tables, policies or functions it touches.
- **Why it's needed now:** the pull request or issue it is for.
- **Whether it can be undone,** and how.
- **What happens if he declines:** what waits, and what keeps going.

Never point him to an earlier comment or thread for any of these; the ask has to stand on its own.

## How work flows

1. **Tickets are GitHub issues** in this repo. Phases are milestones (`Phase 0 · Foundations`, `Phase 1 · Players and registration`). Labels: `agent-ready` means an agent can pick it up, `needs-sunny` means a human step is in it, `phase-N` says which phase. Take an `agent-ready` issue, and say in it that you have started. Work that has no issue gets one first.
2. **Branch** from `dev` as `agent/<issue-number>-<short-name>`, for example `agent/41-card-draw`. One ticket per branch, one branch per pull request.
3. **Open the pull request into `dev`**, with the issue number in the title and `Closes #N` in the description.
4. **The gate must be green: QA's local run and CI** (Dec 16, [decision 0013](docs/decisions/0013-local-qa-gate.md), replacing the Dec 15 split in [decision 0012](docs/decisions/0012-ci-minutes.md)). The full gate runs on our own machine, not in GitHub Actions: before signing off, UI QA and Backend QA each run `node .github/scripts/qa-local.mjs` on a clean checkout of the pull request's head. It installs nothing; it runs lint, type-check, unit and PGlite tests in every package, the gate's own tests, the race files on a throwaway local Postgres 16, then builds `apps/events` and `apps/venue` against the stand-in database, starts them and runs every Playwright spec (e2e, screens and the QA walk-through) headless, and, where staging answers, a read-only smoke check of a build pointed at staging's public URL and publishable key (`.env.qa-local`, git-ignored). The server path (`RUNOUT_DATABASE_URL`) stays off locally: the race files cover it on local Postgres and `runout-dev`'s preview of `dev` covers it on staging. The run writes `qa-local/<sha7>/summary.md` ending in a `Local run: <sha> <pass counts>` line, which goes unchanged into the QA sign-off; the Process gate refuses a QA approval without that line for the head, with no counts, from a dirty tree or with a failed step. UI QA adds `--publish --pr <N>` to put the pictures and the walk-through on the `screenshots` branch and in the description, and links them. **CI** is now light: on a pull request into `dev` (not a draft, not Markdown-only), `check` runs the gate's tests plus lint and type-check of only the packages the change touches (Turborepo `--affected` against `dev`); on a merge into `dev`, lint, type-check and unit tests of the affected packages; on `main` and with Run workflow, everything (all packages, Playwright, `races`). The QA walk-through and Screenshots workflows run only by hand (Run workflow with the pull request number), as a fallback when a machine can't run the browser steps. Before pushing, builders run `npx turbo run lint typecheck test` and `node --test .github/scripts/*.test.mjs` (or the whole local run) in their own workspace, plus the races files when they touch saves, sign-ups or venue sessions (set `RUNOUT_PG_BIN`, see README). A pull request that changes only Markdown files gets no CI run and needs only the green `Process gate`; a check shown as skipped (on a draft) never counts as green. Whoever merges checks the `dev` run for that merge; a red `dev` run is fixed before anything else merges into `dev`. UI QA reads the walk-through's screenshots and report and signs off on them plus its own judgment of looks, layout and flows; the screenshots can also go in the description for step 5. Since Dec 14 Vercel builds no previews of pull requests (Sunny: "I only use it to see what's on dev/main"): `runout-dev` builds only `dev`, as Sunny's preview of `dev` against the staging Supabase project, and the live `runout` project builds only `main`. So there is no `Vercel – runout-dev` status on a pull request and none is required; a `runout` status on an older commit shows as skipped or failed, ignore it. The live `runout` project's settings and env vars are Sunny's and never change; `runout-dev`'s are ours under [decision 0009](docs/decisions/0009-non-prod-autonomy.md), each change logged.
5. **Screenshots for UI changes.** Sunny asked on Dec 13 to see what you are building while you build it. Any pull request that changes what someone sees (a bug fix on a page, a new page, new wording, a new state such as an error or empty list) puts screenshots of the changed screens in its description, before and after where there was a before. Take them from the app running on test data: UI QA's local run with `--publish` (rule 4), the `Screenshots` workflow started by hand, or the Playwright fake database; never with real players' names or phone numbers. For the mobile app, a screenshot of the Expo web build is fine until a simulator is set up. This is so Sunny can follow along; it does not mean the pull request waits for him.
6. **A second agent reviews** the diff against this file, and QA signs off where the change calls for it (see "How the agent team works"). Merge into `dev` only when CI's `check` (unless the change is Markdown-only) and the `Process gate` check are green on the latest commit and nothing the review or QA raised is still open. If the pull request touches anything under "Sunny reviews before `main`", label it `sunny-review` and merge it into `dev` anyway; Sunny goes through those before `dev` goes to `main`. A pull request that touches anything under "Where to stop and ask Sunny", or has the `needs-sunny` label, never merges until Sunny says so in it.

   **Docs ship with the change.** A pull request that changes setup, structure, commands, env vars or architecture updates `README.md` or the relevant docs (this file, `docs/process/`, an app's `.env.example`) in the same pull request, and the Reviewer requests changes until it does. Added Dec 14 after the README fell behind the repo because no role owned docs (#186).

   **Decisions close in the same pull request.** `docs/decisions/` stays the source of truth and the Notion pages are a mirror that only the Coordinator or project lead writes ([decision 0001](docs/decisions/0001-github-is-the-channel.md); the project lead: [below](#project-lead)). Before a pull request merges:
   - **When it carries out one of Sunny's decisions,** the Coordinator or project lead marks the entry on the Notion [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051) page "answered, in #N" and adds or updates its entry in the Notion "Agent decision log".
   - **When it changes a phase's scope or order, or the decision changes the plan,** the Coordinator or project lead also updates the Notion [Roadmap](https://app.notion.com/p/43547b3291098175b123d57aa06e4ff1).
   - **The `Docs closed:` line** in its description says so. The Engineer fills it with the `docs/decisions/` record the pull request carries out; `N/A, no decision; changes phase X` when it carries out no decision but changes phase X's scope or order; or `N/A` when it carries out no decision and changes no phase. The Coordinator or project lead adds the Notion links to the same line before merge (for a phase change with no decision, the Roadmap link alone).

   At merge, or at the latest in step 5 of the [end-of-round checklist](docs/process/workflow.md#end-of-each-round), the Coordinator or project lead flips the Waiting on Sunny entry from "answered, in #N" to shipped. The Reviewer requests changes until the line is filled in and the links show the pages updated; a Reviewer that can't open Notion cites a pull request comment from the Coordinator or project lead confirming the pages. A decision made outside a pull request (in chat, on a call) is closed the same way by the Coordinator or project lead within the same round, before anyone asks Sunny about it again. **Before asking Sunny any decision, check the Waiting on Sunny page and the decision log first;** if it is answered there, act on the answer. Added Dec 14 after Sunny was asked twice about decisions already made and the Roadmap fell behind (#194, #195).
7. **Only Sunny merges `dev` into `main`.** `main` is production. Never push to `main`, open a pull request into `main`, or change what production runs.
8. **Read your role first.** Each role has a definition in `.claude/agents/` and lessons in `.claude/agent-memory/<role>/MEMORY.md`; read both before working in a role. Don't edit lessons during a ticket; end a sign-off with `Lesson (<role>): ...` and the weekly retro picks it up. (These files arrive with PR #142; until it is on `dev`, read [roles.md](docs/process/roles.md).)

## How the agent team works

The full process is in [`docs/process/`](docs/process/workflow.md). In short:

- **Separate roles, separate agents:** Project lead, PM, Engineer, Reviewer, Backend QA, UI QA, Coordinator ([roles](docs/process/roles.md); the lead is described under "Project lead" below). Nobody reviews or tests their own work.
- **Issues carry the whole journey.** The PM owns requirements and the test plan for every ticket: each issue has every actor's create, edit, cancel, undo and delete, permissions, error and empty states and related data ([template](docs/process/journey-template.md)), and a test plan, and a Reviewer approves the issue before anyone builds.
- **Sunny's comments on issues and pull requests are product input.** The PM folds them into the ticket; nobody waits for them.
- **Pull requests use the template** (`.github/pull_request_template.md`): Ticket, Before, After, How, Decisions and assumptions, Test evidence, Sign-offs, and the screenshot markers.
- **Sign-offs are PR comments** in this form, and count only for the commit they name:
  ```
  Sign-off: Reviewer: approved          (or: changes requested; roles: Reviewer, UI QA, Backend QA)
  Head: <full 40-character sha>
  <what was checked>
  Lesson (Reviewer): <optional, one sentence with the evidence>
  Role: Reviewer
  ```
  They count only from human accounts that are Sunny's or a collaborator's (owner, member, collaborator). Automated bot sign-offs (`claude[bot]` from PR #142's Reviewer and UI QA, `github-actions[bot]` from its Backend QA) are advisory and don't count yet; a session agent signs off. Bot trust will come with PR #142, and only together with a gate check that each bot sign-off's run link is a run of the workflow for its role, on the pull request's head commit, for that pull request. Even then a bot's sign-off won't count on a pull request the bot opened or one that changes what it loads (`.claude/`, `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.mcp.json`, `.github/workflows/`, `.github/actions/`).
- **The `Process gate` check** (`.github/workflows/process-gate.yml`, run from `dev` on `pull_request_target` so a pull request can't change the gate that judges it) fails unless the template is filled in, the ticket links an issue, and the Reviewer, plus UI QA and Backend QA as the path rules ask, approved the head commit. The path rules fail closed: any file not exempt (docs, `.github`, `*.md`, lint and type settings, tests) needs QA, and dependency manifests, the lockfile, `next.config`, middleware, `apps/*/lib` and server actions (`app/**/actions.ts`) need both. An edited sign-off doesn't count and blocks its role until a newer one. QA approvals also carry the local run's `Local run:` line for the head (rule 4). QA follows [qa-strategy.md](docs/process/qa-strategy.md): for UI, the QA walk-through's screenshots and report from the local run plus UI QA's own judgment of looks, layout and flows against the [design checklist](docs/process/design-checklist.md); for backend, load and race tests and a Sentry check. Done means [definition-of-done.md](docs/process/definition-of-done.md).
- **Defects that escape get the role that missed them.** A defect found after merge carries one `missed-by:<role>` label (`reviewer`, `ui-qa`, `backend-qa`, `pm`, `engineer`, `coordinator`) for the role that should have caught it ([workflow](docs/process/workflow.md#defects-and-process-misses)).
- **Decisions leave a record** in [`docs/decisions/`](docs/decisions/README.md): every non-obvious decision, assumption, question, verdict and process miss, each with a size. Nothing is decided only inside a session; GitHub issues and PR comments are the channel.
- **Small, medium, major.** Sunny's rule (Dec 13), in his words: "For smaller decisions you can follow that and document it, for medium decisions you can assume and inform me and continue, for major decisions that require urgent answers and not getting one might mean going down the wrong path and require a lot of rebuilding you can stop and ask me to answer." So: small, decide and document; medium, assume, document (`size: medium`) and keep building, and the Coordinator sends Sunny the batch each round; major, stop that piece only, record it (`size: major`), label `needs-sunny` and tell the Coordinator at once. Sunny corrected this the same day, in his words: "the questions like what pool formats does it support is actually a very big question that is a breaking change and you should stop to ask me. But even more important than this is your ability to be blocked from one front, but recognize other areas (UI audits, bug fixes, other big features and roadmap items that dont' conflict with the current issue) and still be autonomous." A question that shapes the data model or would be a breaking change (for example which pool formats to support) is **major**, even when it sounds like business logic: stop that piece and ask. Other business-logic questions are assume-and-document. Being blocked on one piece never stops the team: park only that piece and keep the rest of the board moving (UI audits, bug fixes, audit gaps, other roadmap features and infra that don't conflict with the open question). Nobody sits idle waiting on an answer. ([details](docs/process/workflow.md#decisions-small-medium-major)).
- **Sunny's rules:** agents merge into `dev` only on a green gate; only Sunny merges `dev` into `main`; Stripe stays in test mode; nothing texts, emails or charges a person; pull requests that change what someone sees carry screenshots; non-prod environments are ours without asking and production is his ([below](#non-prod-environments-are-ours)).

## Project lead

Sunny's setup (Dec 13): each project in his projects channel has one persistent project lead (Runout, Runout Lab for computer vision, the portfolio, and more as they start). This repo's lead is the Runout lead. Record: [decision 0008](docs/decisions/0008-project-leads.md).

- **What the lead owns:** this project's backlog, issues and stories, and its roadmap. It runs the builders (Engineers), Reviewer and QA agents for each round under every rule in this file: one agent per role per ticket, nobody signs their own work, only Sunny merges to `main`.
- **Notion:** the lead keeps its project's pages in [Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf) current (Lead handoff, Roadmap, Waiting on Sunny, Agent decision log). The Coordinator and the project lead are the only agents that write to Notion; `docs/decisions/` stays the source of truth and Notion mirrors it ([decision 0001](docs/decisions/0001-github-is-the-channel.md), [decision 0008](docs/decisions/0008-project-leads.md)).
- **Merging to `dev`:** the Coordinator or project lead merges, and only on a green gate (CI's `check` and `Process gate` green on the latest commit, the gate having read each QA sign-off's `Local run:` line for it; a Markdown-only change needs only `Process gate`; `races` is skipped on pull requests and `dev` by design and runs on `main`, and any other skipped check never counts as green) with every sign-off the pull request needs on that commit, then checks the `dev` run for the merge. Nobody else merges.
- **Closing decisions:** the lead does for its project what the "Decisions close in the same pull request" rule (How work flows, step 6) asks of the Coordinator or project lead: before merge, marks the Waiting on Sunny entry "answered, in #N" and the Agent decision log entry, updates the Roadmap when a phase's scope or order or the plan changes, and adds those links to the `Docs closed:` line; at merge or at the latest in step 4 of its own [end of round](docs/process/workflow.md#project-lead-end-of-round), flips the entry to shipped; when the Reviewer can't open Notion, confirms the pages in a pull request comment the Reviewer cites.
- **The Coordinator's other duties** in [roles.md](docs/process/roles.md) (staging migrations, the decision batches to Sunny, cross-project scheduling) stay with the Coordinator unless it hands one to the lead.
- **Plain words in every report.** Sunny (Dec 13): "Using #192 is not going to help me you're going to have to explain high level what the tickets are." Every report to the Coordinator or Sunny describes each pull request or ticket in plain words, a short phrase on what it does ("the QA browser walk-through in GitHub Actions"), with the number after it only when it helps someone find it. A bare number is never the description.
- **Who it answers to:** the Coordinator (the projects channel), at the end of every round. A round runs from one end-of-round report to the next. It never asks Sunny directly, unless Sunny writes in the lead's own thread; then it answers him there.
- **The round report** goes to the Coordinator and holds, in this order:
  1. **What shipped:** every pull request merged since the last report (into `dev`, and anything Sunny merged into `main`), each in plain words, with links.
  2. **What's blocked:** each blocked piece, on what, and what the team moved to meanwhile.
  3. **Decisions needing Sunny:** each one first checked against the Notion [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051) page and the Agent decision log. Anything already answered there is acted on, not asked again. Each one has its size (small, medium, major) and a record in `docs/decisions/`.
  4. **Where agents struggled:** findings that bounced more than once, sign-offs that disagreed, handoffs between roles that lost information, and anything the lead had to redo.
- **The handoff is kept current every round.** [`LEAD.md`](LEAD.md) at the repo root and the Notion [Lead handoff](https://app.notion.com/p/43647b3291098162919ac708f070674b) page under Runout HQ hold the same thing: current state, open pull requests, in-flight slices, open decisions, next steps. A fresh lead picks up from them alone. The lead updates both before it sends the round report; the `LEAD.md` update ships in a pull request into `dev` like any other change.
- **A stale handoff blocks the report.** Before the report goes to the Coordinator, the Reviewer checks that `LEAD.md` and the Lead handoff page both carry this round's date and match GitHub: every open pull request listed, every pull request merged this round moved to shipped, open decisions matching Waiting on Sunny. If either is stale, the Reviewer says so and the report doesn't go until it's fixed. A Reviewer that can't open Notion checks `LEAD.md` and cites a pull request comment in which the Coordinator or project lead confirms the Lead handoff page matches it.
- **Cross-project work goes through the Coordinator.** When another project's lead needs something from Runout (for example the Practice tab or the Phase 7 training schema for Runout Lab), the ask arrives through the Coordinator and the answer goes back the same way. Leads don't edit each other's handoff pages.

## Models

Which model writes what (Sunny's rule, Dec 14):

- **Small fixes, tests, test scaffolding and routine QA:** the smaller model (Sonnet) where the tool lets you pick. In a session where only Opus is available, use Opus.
- **Architecture, major decisions, and large features or services:** Opus.
- **Fable:** only when Sunny gives explicit permission for a specific piece of work. Never by default, and never on an agent's own judgment. So far the one exception is planning the Dec 14 business-logic migration (writing the plan only); building and reviewing it follow the rules above.
- **Every pull request description has a `Model:` line** naming the model that wrote the change, so the weekly retro can flag work done on the wrong model.

## Phases keep going on `dev`

Phases run one after another on `dev` without waiting for Sunny (his call, Dec 13). Several agents work at once, one ticket each. The real-event gate for each phase (its milestone's description and the plan) now applies only before Sunny merges `dev` into `main`.

To keep branches from colliding:

- Take only an issue nobody has claimed, and say in it that you have started.
- Schema migrations go in order. The issue names its migration number (`0003_...`); never pick a number yourself (if the issue names none, ask in it and label it `needs-sunny`), and rebase onto `dev` before merging if another migration landed first.
- If your change needs another ticket's work that is not on `dev` yet, wait for it rather than copying it.

## Non-prod environments are ours

Sunny (Dec 13), in his words: "I really don't care about you touching local anything, you can alter the db and change any configs or env variables in vercel or supabase or stripe and you can do everything you want in the sandbox/testing environments. The only thing you can't do is touch prod." Record: [decision 0009](docs/decisions/0009-non-prod-autonomy.md).

- **Ours, without asking:** anything local; the staging Supabase project (`runout_local`, id `wqctskqgnrhqljthjxus`): schema, migrations, roles and logins, settings, data (made-up only); the `runout-dev` Vercel project: settings and env vars; Stripe in test mode: test keys, products, webhooks and settings; `dev` and `agent/` branches (changes reach `dev` only through pull requests on a green gate, as before).
- **Still Sunny's:** the live Supabase project (`runout`, id `bjoxyyokiughtvhoiijn`), by any route; the live `runout` Vercel project; Stripe live mode and live keys; merging into `main`; anything that moves real money; contacting real people (texts, emails, calls). Also still his because they aren't environments: a new paid service or account, a paid plan upgrade (the Vercel daily build limit is a plan limit), and GitHub repository settings and secrets, until he says otherwise.
- **Never print secrets.** Keys, connection strings and passwords go straight into the place that uses them (an env var, a secret store); never into a chat, a comment, a log, a commit or a decision record. Reading an env var's name is fine; printing its value is not.
- **Log every non-prod change.** Each setting, env var, role, login or key created or changed gets an entry in the Notion Agent decision log (what, where, why, how to undo it), written by the Coordinator or project lead, and a line in the pull request or issue it serves. Applying a merged migration to staging is logged by its pull request comment (see Databases).
- **Not on Waiting on Sunny.** Non-prod setup steps are no longer put on the Notion Waiting on Sunny page; we do them and log them. Production steps still go there, with the approval note from "Asking Sunny to approve something".
- If you can't tell whether a project, key or URL is staging or live, treat it as live and ask.

## Where to stop and ask Sunny

Stop, leave the pull request or issue open with a short note of what you need, and label it `needs-sunny`, for any of these:

- Anything that reaches `main` or production. Sunny does that step, not you.
- The live Supabase project, by any route (see Databases).
- Anything that texts, emails or charges a real person. Stripe stays in test mode, with test keys only.
- A new paid service, a paid plan upgrade (for example lifting the Vercel free-plan daily build limit), a new third-party account, or a store account.
- GitHub repository settings and secrets: branch protection, the default branch, Actions secrets. Sunny adds and changes them ([decision 0009](docs/decisions/0009-non-prod-autonomy.md)).
- Changing a phase's order or what is in it. Work the tickets of the current milestones; don't pull in work from later phases early.
- A major decision: urgent, and a wrong guess means heavy rebuilding. Stop only that piece. A major decision includes any question that shapes the data model or would be a breaking change, such as which pool formats to support. Small and medium decisions are never a reason to stop. While a major question waits, keep every other piece moving.

## Sunny reviews before `main`

These merge into `dev` like any other work, with the `sunny-review` label, and Sunny goes through them before he merges `dev` into `main`:

- Changes to money logic: payouts, fees, refunds, Stripe.
- Database migrations that change or delete existing data.
- Text players will read in public: the live view, the board, sign-up pages.

Checklist when `dev` goes to `main`:

- **Vercel build guard.** `apps/events/vercel.json` deploys only `dev` and `main` (`git.deploymentEnabled`) and runs `apps/events/scripts/vercel-ignore.sh`, which overrides the live `runout` project's own Ignored Build Step once live builds from `apps/events`. The script builds `runout-dev` on `dev` only and live on `main` only, by reading `VERCEL_PROJECT_NAME` and `VERCEL_GIT_COMMIT_REF`. On live's first `main` deployment after the move, open the build log and check that the step printed `Vercel project: runout, branch: main.` and `Live project on main: building.` If it printed `Vercel project: not set`, the variable is not reaching the step: main still builds, but live would also build `dev` against live's environment, so fix that before anything else lands.
- **Live database changes Sunny runs by hand.** Agents can't reach the live database (see [Environments](#environments-as-of-dec-14)), so every migration on `dev` that live doesn't have is Sunny's to run on live by hand, in the same sitting as the merge into `main`. He first checks live's applied migration list and runs only what's missing, in number order. Today that is most likely `0002_signups` to `0006_venue_sessions` (live was set up from `main`'s single `0001_tournaments.sql`), with `0001` compared before anything is re-run, plus `0012_server_role` (on `dev` since #189 merged on Dec 14), `0013_api_limits` (on `dev` since #216 merged on Dec 14), `0014_server_signups` (on `dev` since #221) and `0016_server_signup_admin` (on `dev` since #225). The list, what each one adds and the steps are in [workflow.md](docs/process/workflow.md#live-database-changes-sunny-runs-by-hand). This step runs with the production cutover (#25).

## Databases

### Environments as of Dec 14

Sunny finished the audit setup on Dec 14. What exists now, by name only (never print a value):

- **GitHub repository secrets:** `STAGING_DATABASE_URL` (staging's session pooler, used by the `Staging migrations` apply job), `STAGING_READONLY_DATABASE_URL` (the read-only `runout_ci_reader` login, used by the dry run and the `Staging drift check`) and `VERCEL_AUTOMATION_BYPASS_SECRET`. Repository settings and secrets stay Sunny's.
- **`runout-dev` Vercel project** (Preview and Development): `SENTRY_AUTH_TOKEN`, `STRIPE_SECRET_KEY` (test mode) and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. Ours to change under [decision 0009](docs/decisions/0009-non-prod-autonomy.md), each change logged.
- **Branches:** `dev` is the repository's default branch. The live `runout` Vercel project tracks `main`.
- **Supabase connector:** reaches only staging (`runout_local`). Live is out of reach for agents by any route.
- **No live database login for agents.** There is no `LIVE_DATABASE_URL`, and Sunny doesn't have live's database password. Until he decides otherwise, every live database change is his to run by hand, listed in the [release checklist](docs/process/workflow.md#live-database-changes-sunny-runs-by-hand) for `dev` to `main`.
- **Staging migrations:** `0012_server_role` (the server's database role for logic migration slice 1, #189) was applied to staging on Dec 14 between 05:20 and 05:30 UTC through the Supabase connector. No confirmation tap was needed, because Sunny had widened the connector's permissions. Live doesn't have it yet. #189 merged into `dev` on Dec 14, so its file is on `dev` and the daily drift check no longer warns about it.

- **Never read from or write to the live Supabase project** (`runout`) by any route: SQL, the Supabase MCP, the CLI or a key in an env file. It holds real tournaments. If you cannot tell which project a URL or key points to, stop and ask.
- **Build your own local database** from `packages/db/supabase/migrations`. The PGlite tests in `packages/db/tests` do this for you; use the same approach for anything new.
- **Staging** (`runout_local` on Supabase) is shared and backs the `runout-dev` deployment of `dev`. Put only made-up data there. It is on the free plan and pauses after a quiet week, so a `runout-dev` deployment that cannot reach it may only need it woken.
- **A migration pull request is not finished when it merges.** Staging fell behind `dev` on Dec 13 because no step applied merged migrations to it (#149). Now the `Staging migrations` workflow applies them: when a migration merges into `dev`, GitHub Actions applies each migration staging (`runout_local`) hasn't recorded, in number order, one transaction each, and records it with the file's exact text. It refuses any URL that names live or doesn't name staging. Staging needs no approval since [decision 0009](docs/decisions/0009-non-prod-autonomy.md). So for any pull request that adds or changes a file in `packages/db/supabase/migrations`, right after it merges to `dev` the coordinator:
  1. Checks the `Staging migrations` run for the merge commit is green and lists the new migrations as applied; if it failed, fixes the cause (its summary says what) and re-runs it ([workflow](docs/process/workflow.md#6-merge-to-dev)).
  2. Runs the Supabase advisors (security and performance) on staging.
  3. Comments on the merged pull request with the list of migrations now on staging (link the run) and any advisor findings.
- **Order and clashes.** The workflow decides "applied" by name (the file name without `.sql`), and applies every unrecorded file in number order, even one numbered below the highest staging records. It stops, applying nothing, only on a real clash: an unrecorded file whose number staging already records under a different name (re-runs named `<file>_rerun_<n>`, like `0001_tournaments_rerun_156`, aside; a file whose only row is such a re-run counts as applied), two files with one number, a history row with no name, or an unrecorded file with a top-level `begin`, `commit`, `rollback`, `end` or `start transaction` (each file runs in one transaction with its history row; a function's or `do` block's `begin ... end` is fine). Changing a file staging already has doesn't re-apply it: a fix goes in a new numbered migration.
- **Applying ahead of a pull request is allowed on staging** (for example to test a slice on `runout-dev`, as `0012_server_role` was on Dec 14): apply the file exactly as it is in the pull request and record it under the file's name. The push job then skips it by name when the pull request merges. Say so in the pull request.
- **Drift check.** The `Staging drift check` workflow runs every day at 06:00 UTC (and by hand from Actions) and reads staging in a read-only session. It fails when a file on `dev` isn't recorded on staging, and warns when a recorded name has no file on `dev` (applied ahead of its pull request, or by hand) or when the newest stored statements for a file (its own row or a re-run of it) differ from the file on `dev`. A pull request that touches migrations gets the same report against its own files in its dry run, for information. Whoever sees a failure or an unexpected warning fixes it or files an issue ([workflow](docs/process/workflow.md#6-merge-to-dev)).
- **Until staging matches `dev`, the `runout-dev` deployment of `dev` can't show a change that needs the new schema.** Sign-offs on pull requests don't depend on it (UI QA works from the QA walk-through on the fake database, Backend QA from PGlite); a check that needs real Postgres on staging says so in the sign-off, naming the missing migration, and waits for staging.
- The apply job uses the `STAGING_DATABASE_URL` repository secret Sunny added on Dec 14 ([#150](https://github.com/sxnmit/runout/issues/150)); the dry run and the drift check use `STAGING_READONLY_DATABASE_URL` (Dec 15), the read-only `runout_ci_reader` login. The merge checklist in the pull request template still has the box for the coordinator's check.

## Error monitoring

Sentry is wired into `apps/events` and stays off until `NEXT_PUBLIC_SENTRY_DSN` is set. Nothing that names a player, a phone number or a director key may reach Sentry: keep `dataCollection` off and keep URL fragments stripped (`apps/events/sentry.shared.ts`).

## Before any change is done

`npm run check` must pass where a browser is available. It runs lint, type-check, unit tests and the browser tests through Turborepo. The browser tests need Playwright's Chromium (`npx playwright install chromium` in `apps/events`). `node .github/scripts/qa-local.mjs` runs all of that plus the gate's tests, the race files and the walk-through in one go (README, "Local QA"). Where a machine can't download Chromium, it runs the rest with `--skip events,venue` and the browser steps run in GitHub Actions by hand (the QA walk-through and Screenshots workflows with the pull request number), as rule 4 says.

If the change adds a screen or changes how one looks, add or update its entry in `apps/events/e2e/screens.spec.ts` or `apps/venue/e2e/screens.spec.ts` (see Screenshots in pull requests).

## Screenshots in pull requests

A pull request that changes what someone sees shows the changed screens in its description, before and after. CI makes the pictures, since agents' sandboxes have no browser:

- The `Screenshots` workflow (`.github/workflows/screenshots.yml`) runs on every pull request into `dev` that touches `apps/events`, `apps/venue`, `packages/domain` or `packages/ui`. It runs `apps/events/e2e/screens.spec.ts` on the fake database at a fixed time, at phone (390 wide) and desktop (1440 wide) size, and the board at TV size, then `apps/venue/e2e/screens.spec.ts` for the venue app's pages. A venue screen goes in that file's `SCREENS`, with a name starting `venue-`.
- It pushes the pictures to the orphan branch `screenshots` (`pr-<number>/<commit>/`) and writes them into the description between `<!-- screenshots:start -->` and `<!-- screenshots:end -->`. Screens that differ from `dev` show `dev`'s picture beside the new one; the rest sit in a collapsed list. When you edit the description, keep those two markers; the next push rewrites what is between them.
- **To add a screen**, add one entry to `SCREENS` in `apps/events/e2e/screens.spec.ts` or `apps/venue/e2e/screens.spec.ts`: a `name` (the file becomes `<name>.<device>.png`), a `title` for the table, `devices` if it is not phone and desktop, and `open`, which sets up made-up data with the helpers there (`d.director(event)`, `d.open()`, `d.openSignups(id, spots)`), goes to the page and waits for it to settle. Use made-up names, `555` phone numbers and `example.com` emails only.
- `npm run screens` in `apps/events` makes the same pictures locally in `apps/events/screenshots/` where Chromium is installed; in `apps/venue` it writes to `apps/venue/screenshots/`. The job never blocks merging.
- **The QA walk-through** (`.github/workflows/qa.yml`, `apps/events/e2e/qa.spec.ts`) is separate: it walks whole journeys rather than single screens and takes a full-page picture of every step, for UI QA. Its pictures and report are in the run's `qa-walkthrough` artifact and, for a pull request from this repository, on the `screenshots` branch under `pr-<number>/qa/<first 7 of the commit>/`. Agents' sandboxes can't download artifacts (their storage host is blocked), so read the branch through the API: `gh api "repos/sxnmit/runout/contents/pr-<N>/qa/<sha7>/shots?ref=screenshots"` lists the pictures, and `gh api -H "Accept: application/vnd.github.raw" "repos/sxnmit/runout/contents/pr-<N>/qa/<sha7>/report.md?ref=screenshots"` (or `.../shots/<file>.png`) fetches one. A new journey or step goes in `qa.spec.ts`, using the shared steps in `apps/events/e2e/flows.ts`. `npm run qa` then `npm run qa:report` in `apps/events` run it locally where Chromium is installed (into `apps/events/qa-report/`).

## Quality bar

The repo is an npm workspaces monorepo: shared packages (`packages/domain`, `db`, `api`, `mcp`, `ui`) and the apps that use them (`apps/events`, `apps/venue`, `apps/mobile`). Each piece of logic has one home.

- **Rules live in `packages/domain` as pure functions** (`engine.ts`, `teams.ts`, `board.ts`, `signup.ts` (input checks and `decideSignup`), `sync.ts`, `venue.ts`, `random.ts`, `save.ts`, `access.ts`, `load.ts`): no UI, storage or network. Every rule change comes with a unit test in `packages/domain/tests`. The apps call these rules; they don't keep their own copy.
- **New database actions go through `packages/api`.** Each action checks its input at run time, applies the rule from `packages/domain` and answers in plain words, with a test in `packages/api/tests`. The web apps and the MCP server (`packages/mcp`) call the same actions rather than reaching the database their own way. Since logic migration slices 1 and 2 (ADR 0006, #189 and #211), the director's save and load in `apps/events/lib/store.ts` go through `/api/v1`. The old direct Supabase calls for them (`save_tournament`, `load_event`, `load_private`, and the `select rev` and `select state` reads of the `tournaments` table) remain only as a fallback, for when the server's route is off (saves) or is off or gives no clear answer (loads), until each slice's close-out removes them. Since slice 3B (#220), the public sign-up page in `apps/events/lib/signup-api.ts` reads the summary and signs up through `/api/v1` too, falling back to `signup_info` and `register_player` only on `use-legacy`. The public view's reads in `watch` (the `tournaments` table and its realtime feed) still call Supabase directly until their own slice moves them. Don't rewrite these paths outside a slice, and don't add new direct calls beside them. `packages/mcp` only ever connects to staging or a local database, with a publishable key.
- **Runout's look lives in `packages/ui`** (theme, fonts, `Logo`, `ThemeToggle`). Both web apps import it instead of copying colours or components.
- **Every user-facing flow has a browser test** in `apps/events/e2e/` or `apps/venue/e2e/`. New screens add to them. Logic in `apps/mobile` has unit tests in `apps/mobile/tests` until the app has a simulator.
- **The director's device is the source of truth.** Screens open from local data first and never wait on the network.
- **Private data never reaches the public copy.** `toPublic` (in `packages/domain`) lists fields one by one on purpose. A new field is private until added there, and the tests check for leaks.
- **Money is integers, never floats.** The tournament JSON in `apps/events` stores whole dollars today. Every new table stores whole cents with a currency code (`2050` and `CAD` for $20.50); convert by multiplying by 100 once, when values move into a new table. That conversion is money logic, so it gets the `sunny-review` label like a payout or fee change.
- **Errors a director can cause are thrown with a plain-language message** and shown as a toast. Never fail silently.
- **Change `packages/db/supabase/migrations` only by adding statements that are safe to re-run.** `packages/db/tests/db.test.ts` runs the migrations on a real Postgres engine (PGlite, built by `packages/db/src/local.ts`), so a change to them comes with a test there.

## What counts as slop here

Remove it when you see it, in its own small pull request with no behaviour change. The [weekly cleanup job](docs/process/workflow.md#weekly-cleanup) works from this list ([decision 0010](docs/decisions/0010-weekly-cleanup.md)).

- Code nothing calls, exports nothing imports, and options nothing sets. Search every workspace before calling something unused: an export from a package can be used only by another app or by `packages/mcp`.
- The same logic written twice: a rule an app re-implements that `packages/domain` already has; a new database call that skips `packages/api` (not the old direct calls in `apps/events/lib/store.ts`: the fallback behind the director's save and load, which goes at each logic migration slice's close-out, and the public view's reads, which wait for their own slice; see the Quality bar); a colour, font or component copied instead of imported from `packages/ui`; director behaviour repeated instead of living in `apps/events/lib/use-event.ts` and `apps/events/components/shell.tsx` (the venue app's frame is `apps/venue/components/shell.tsx`).
- Comments that restate the code. Keep comments that explain why.
- Lint or type suppressions, `any`, and non-null assertions outside tests.
- Abstractions with one caller and no second one in sight.
- Tests that assert nothing a user or a rule cares about. Replace them with one that does; never just delete coverage of a real rule.

Do not "improve" working rules code for style alone, and never merge a cleanup that changes behaviour or weakens a test.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
