# Runout lead handoff

Read this first if you're picking up as the Runout project lead. It says the same as the Notion [Lead handoff](https://app.notion.com/p/43647b3291098162919ac708f070674b) page. The lead updates both at the end of every round, and the Reviewer blocks the round report if either is stale ([AGENTS.md](AGENTS.md#project-lead), [decision 0008](docs/decisions/0008-project-leads.md)). A round runs from one end-of-round report to the next.

**Last updated:** 2026-12-14, 04:20 UTC (11:20 PM Dec 13 Toronto). Round of Dec 13 to 14.

## Your role

- Persistent lead for Runout, set up by Sunny on Dec 13. One lead per project; the others are Runout Lab (computer vision) and the portfolio.
- You own the backlog, stories and roadmap, and keep Runout's Notion pages in [Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf) current. You and the Coordinator are the only agents that write to Notion; `docs/decisions/` stays the source of truth.
- You run the builders, Reviewer and QA each round under every rule in [AGENTS.md](AGENTS.md). You or the Coordinator merge into `dev`, only on a green gate with every sign-off on the latest commit. Only Sunny merges into `main`.
- You close decisions in Notion as #199 defines for "the Coordinator or project lead": Waiting on Sunny entry "answered, in #N" and the decision log before merge, the Roadmap when phase scope, order or the plan changes, the links on the `Docs closed:` line, the flip to shipped at merge or end-of-round step 4, and a confirming pull request comment when the Reviewer can't open Notion.
- You don't ask Sunny directly unless he writes in your own thread.

## Reporting

- You report to the Coordinator at the end of each round: what shipped (everything merged since the last report), what's blocked, decisions needing Sunny (checked first against [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051) and the Agent decision log), where agents struggled.
- **Plain words, always.** Sunny (Dec 13): "Using #192 is not going to help me you're going to have to explain high level what the tickets are." Describe every pull request or ticket with a short phrase on what it does ("the QA browser walk-through in GitHub Actions"), and put the number after it only when it helps someone find it. Never a bare number.

## Non-prod is ours, prod is Sunny's

Sunny (Dec 13): "I really don't care about you touching local anything, you can alter the db and change any configs or env variables in vercel or supabase or stripe and you can do everything you want in the sandbox/testing environments. The only thing you can't do is touch prod." ([AGENTS.md](AGENTS.md#non-prod-environments-are-ours), [decision 0009](docs/decisions/0009-non-prod-autonomy.md))

- **Ours, without asking:** staging Supabase (`runout_local`, id `wqctskqgnrhqljthjxus`), the `runout-dev` Vercel project, Stripe test mode, `dev` and `agent/` branches, anything local.
- **Still his:** the live Supabase project (`runout`), the live `runout` Vercel project, Stripe live keys, merging into `main`, real money, contacting real people. Also GitHub repository settings and secrets, new paid services and plan upgrades (assumed, medium).
- Never print secrets. Log each non-prod change in the Agent decision log (what, where, why, how to undo it). Non-prod setup steps don't go on Waiting on Sunny.

## Product structure

Runout is one product with two parts (Sunny):

- **Venue part:** management and staff. Tables, POS, events, memberships admin. Runout lead.
- **Player part:** where to play, memberships, subscriptions, settings, Practice. The Runout lead owns the player app shell and navigation. The Runout Lab (CV) team builds the camera pipeline and the Practice screens inside that shell.

Proposal, pending the player app shell: a bottom tab bar with Play (where to play, events), Practice, Memberships, Profile/Settings, with Practice as the second tab. Details on the Notion [Roadmap](https://app.notion.com/p/43547b3291098175b123d57aa06e4ff1).

## Current state

- Phases 0 to 2 built on `dev`; Phase 3 (venue layer) part built and paused by the feature freeze.
- Feature freeze: hardening only until the open pull requests are reviewed, QA'd and merged to `dev`.
- Logic migration (ADR 0006, 16 slices) has started: slice 1 (save an event through the server) is on its third review round.
- **Staging setup for slice 1** (a login for the `runout_server` role on staging and its connection string on `runout-dev` as `RUNOUT_DATABASE_URL`): approved by Sunny and in progress. Under decision 0009 it's ours anyway; log it in the decision log when done.
- **Live hasn't deployed Sunny's two merges into `main`** (the missing director key fix and the agent workflow fixes, Dec 14 03:43 UTC) or the health check route: the Vercel free-plan daily build limit was hit. Nothing to change on our side; live builds when the limit resets. The live Vercel project and plan are Sunny's.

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

## Open pull requests

Every open pull request, checked against GitHub at the time above.

| What | PR | Into | State |
|---|---|---|---|
| Logic migration slice 1: save an event through the server | [#189](https://github.com/sxnmit/runout/pull/189) | dev | Third review round; fix for a TLS check bypass in progress. Needs fresh Reviewer and Backend QA sign-offs on the new head |
| Decisions and the Roadmap close in the same pull request; end-of-round checklist | [#199](https://github.com/sxnmit/runout/pull/199) | dev | Fixes pushed, waiting for re-review |
| Project lead role, LEAD.md, non-prod autonomy (decisions 0008, 0009) | [#200](https://github.com/sxnmit/runout/pull/200) | dev | Fixes pushed, waiting for re-review |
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
| Weekly cleanup of unused options (pre-monorepo; ported to `dev` as #43) | [#18](https://github.com/sxnmit/runout/pull/18) | main | Stale; to be closed once `dev` ships to `main` |

The four pre-monorepo pull requests into `main` predate the monorepo; their work is on `dev` or replaced there.

## In-flight slices

- Slice 1, save an event: in review (#189). Close-out ticket #198 (send unsent local events on launch).
- Slices 2 to 16: not started. Each starts only when the one before is merged to `dev`.
- After all 16: proper tables (players, matches, results, history), ADR first.

## Tickets filed this round

| What | Issue |
|---|---|
| Process defect: Sunny was asked about a decision already shipped (fix in #199) | [#194](https://github.com/sxnmit/runout/issues/194) |
| Process defect: the Roadmap wasn't updated after major decisions (fix in #199) | [#195](https://github.com/sxnmit/runout/issues/195) |
| Defect: about 40 empty "9-Ball Lives" events created in two minutes (Dec 1) | [#196](https://github.com/sxnmit/runout/issues/196) |
| Directors can end a tournament; first new feature after the freeze | [#197](https://github.com/sxnmit/runout/issues/197) |
| Slice 1 close-out: send unsent local events on launch | [#198](https://github.com/sxnmit/runout/issues/198) |
| Slice 1 follow-up: a wrong-key save still costs a full database transaction | [#201](https://github.com/sxnmit/runout/issues/201) |
| Slice 1 follow-up: the replay check hashes the raw request, not the parsed save | [#202](https://github.com/sxnmit/runout/issues/202) |
| Slice 1 follow-up: the server role's insert permission covers every column | [#203](https://github.com/sxnmit/runout/issues/203) |
| Sentry tracing costs about 30% of throughput on the save route | [#204](https://github.com/sxnmit/runout/issues/204) |

## Cross-project dependencies

- **Runout Lab CV-L1-7** (drill results sync into Runout) depends on Runout's **Phase 7 training schema**.
- **Phase 7 slot (rough):** after the logic migration (16 slices) and the proper-tables step, earliest early February 2027 at the current pace. The schema shape is agreed with the CV lead through the Coordinator before an ADR.
- The Roadmap orders Phase 7 after Phases 4 (rankings), 5 (leagues) and 6 (memberships). The early-February slot holds only if the training schema is pulled ahead of those, which is a phase-order change and needs Sunny (see open decisions).
- The Practice tab needs the player app shell, which doesn't exist yet.

## Open decisions

This list names every open item on [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051), not only the ones that block Runout work.

- **Not yet raised with Sunny:** pull the Phase 7 training schema ahead of Phases 4 to 6 so CV-L1-7 can sync by early February? Changing phase order is Sunny's call (AGENTS.md, "Where to stop and ask Sunny"). Nothing waits on it this round: CV L1 builds and runs before syncing. The Coordinator checks Waiting on Sunny and raises it when the CV lead is ready to schedule the sync.
- **Merges only Sunny does:** the production cutover (#25). The missing director key fix (#177) and the agent workflow fixes (#151) were merged Dec 14; they move to Closed once live deploys them.
- **Setup steps that are now ours under decision 0009,** to come off Waiting on Sunny: the slice 1 staging setup (in progress), the read-only staging login for #150 (the repo secret `STAGING_MIGRATIONS_RO_URL` stays Sunny's), the staging email sign-in and Stripe test keys for the venue preview (pool plan box 8; whether the venue app reads the `venue` schema directly is still his).
- **Decisions on Waiting on Sunny:** pool plan boxes 1, 4 to 7 and 9; security boxes 1 to 7; CV boxes 2 to 9; #144 (does the sign-up cap count players added by hand); #121 (breach response plan); #124 (CASL before any text or email to players); agent team research box 4 (who approves new lessons and AGENTS.md changes; assumed: the Coordinator).

## Next steps

1. Get the slice 1 TLS fix pushed and re-reviewed (Reviewer and Backend QA on the new head) and merged to `dev`; then slice 2. Finish the staging setup for slice 1 and log it.
2. Get #199 and #200 re-reviewed and merged. Whichever merges second: resolve the decisions index rows in number order, and add to the Coordinator's "End of each round" checklist a first step, "every lead's updated handoff and report" (each lead has updated `LEAD.md` and the Lead handoff page, passed the Reviewer's handoff check and sent its report).
3. Move the money fields hardening (#178) through UI and Backend QA.
4. Move the non-prod setup items off Waiting on Sunny (decision 0009) and do them.
5. When the freeze lifts and slice 1 is on `dev`: start directors ending a tournament (#197) on the server path.
6. Ticket the player app shell (bottom tabs) once the shell's phase is close; confirm the Practice tab placement with the CV lead through the Coordinator.
7. Check live once the Vercel limit resets: the health check route answers and the two Dec 14 merges are deployed.
