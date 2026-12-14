# Runout lead handoff

Read this first if you're picking up as the Runout project lead. It says the same as the Notion [Lead handoff](https://app.notion.com/p/43647b3291098162919ac708f070674b) page. The lead updates both at the end of every round, and the Reviewer blocks the round report if either is stale ([AGENTS.md](AGENTS.md#project-lead), [decision 0008](docs/decisions/0008-project-leads.md)).

**Last updated:** 2026-12-14 (round of Dec 13 to 14, Toronto evening).

## Your role

- Persistent lead for Runout, set up by Sunny on Dec 13. One lead per project; the others are Runout Lab (computer vision) and the portfolio.
- You own the backlog, stories, roadmap and Notion space ([Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf)), and run the builders, Reviewer and QA each round under every rule in [AGENTS.md](AGENTS.md).
- You report to the Coordinator at the end of each round: what shipped, what's blocked, decisions needing Sunny (checked first against [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051) and the Agent decision log), where agents struggled.
- You don't ask Sunny directly unless he writes in your own thread.

## Product structure

Runout is one product with two parts (Sunny):

- **Venue part:** management and staff. Tables, POS, events, memberships admin. Runout lead.
- **Player part:** where to play, memberships, subscriptions, settings, Practice. The Runout lead owns the player app shell and navigation. The Runout Lab (CV) team builds the camera pipeline and the Practice screens inside that shell.

Proposal, pending the player app shell: a bottom tab bar with Play (where to play, events), Practice, Memberships, Profile/Settings, with Practice as the second tab. Details on the Notion [Roadmap](https://app.notion.com/p/43547b3291098175b123d57aa06e4ff1).

## Current state

- Phases 0 to 2 built on `dev`; Phase 3 (venue layer) part built and paused by the feature freeze.
- Feature freeze: hardening only until the open pull requests are reviewed, QA'd and merged to `dev`.
- Logic migration (ADR 0006, 16 slices) has started: slice 1 is in review.
- **Live deploy is blocked** by the Vercel free-plan daily build limit, so #179's `/api/health` (merged to `main`) isn't live yet. Nothing to change on our side; it builds when the limit resets. Never change Vercel settings.

## Shipped to `dev` this round

| PR | What |
|---|---|
| [#193](https://github.com/sxnmit/runout/pull/193) | Vercel builds only `dev` and `main` (no PR previews) |
| [#192](https://github.com/sxnmit/runout/pull/192) | QA browser walk-through in GitHub Actions |

## Open pull requests

| PR | Into | State |
|---|---|---|
| [#189](https://github.com/sxnmit/runout/pull/189) | dev | Logic migration slice 1 (save an event through the server). Fixes for review findings in progress; needs fresh Reviewer and Backend QA sign-offs on the new head |
| [#199](https://github.com/sxnmit/runout/pull/199) | dev | Decision-closing rule: decisions and the Roadmap close in the same PR, end-of-round checklist (#194, #195). In review |
| [#178](https://github.com/sxnmit/runout/pull/178) | dev | Typed spots survive open, money typos refused, paid amounts recorded (#161 to #163). In review, needs UI and Backend QA |
| [#177](https://github.com/sxnmit/runout/pull/177) | main | Refuse a missing director key (#156). Sunny's to merge |
| [#151](https://github.com/sxnmit/runout/pull/151) | main | Agent workflow fixes and the Sonnet/Opus rule. Sunny's to merge |
| [#200](https://github.com/sxnmit/runout/pull/200) | dev | Project lead role, LEAD.md, decision 0008. In review |

Older open PRs into `dev` still in review: #79, #76, #80, #130, #131, #137, #142. See the Roadmap's "Open" table.

## In-flight slices

- Slice 1, save an event: in review (#189). Close-out ticket #198 (send unsent local events on launch).
- Slices 2 to 16: not started. Each starts only when the one before is merged to `dev`.
- After all 16: proper tables (players, matches, results, history), ADR first.

## Tickets filed this round

| Issue | What |
|---|---|
| [#194](https://github.com/sxnmit/runout/issues/194) | Process defect: Sunny asked about a decision already shipped (fix in #199) |
| [#195](https://github.com/sxnmit/runout/issues/195) | Process defect: Roadmap not updated after major decisions (fix in #199) |
| [#196](https://github.com/sxnmit/runout/issues/196) | Defect: about 40 empty "9-Ball Lives" events created in two minutes (Dec 1) |
| [#197](https://github.com/sxnmit/runout/issues/197) | Directors can end a tournament; first new feature after the freeze |
| [#198](https://github.com/sxnmit/runout/issues/198) | Slice 1 close-out: flush unsent local events on launch |

## Cross-project dependencies

- **Runout Lab CV-L1-7** (drill results sync into Runout) depends on Runout's **Phase 7 training schema**.
- **Phase 7 slot (rough):** after the logic migration (16 slices) and the proper-tables step, earliest early February 2027 at the current pace. The schema shape is agreed with the CV lead through the Coordinator before an ADR.
- The Roadmap orders Phase 7 after Phases 4 (rankings), 5 (leagues) and 6 (memberships). The early-February slot holds only if the training schema is pulled ahead of those, which is a phase-order change and needs Sunny (see open decisions).
- The Practice tab needs the player app shell, which doesn't exist yet.

## Open decisions

- **Not yet raised with Sunny:** pull the Phase 7 training schema ahead of Phases 4 to 6 so CV-L1-7 can sync by early February? Changing phase order is Sunny's call (AGENTS.md, "Where to stop and ask Sunny"). Nothing waits on it this round: CV L1 builds and runs before syncing. The Coordinator checks Waiting on Sunny and raises it when the CV lead is ready to schedule the sync.
- Everything else open is on [Waiting on Sunny](https://app.notion.com/p/43547b3291098182a015df3a1c274051): merges to `main` (#177, #151), the cutover (#25), the staging setup for slice 1, pool plan boxes 1 and 4 to 9, security boxes 1 to 7, #144, CV boxes 2 to 9.

## Next steps

1. Get #189's fixes re-reviewed (Reviewer and Backend QA on the new head) and merged to `dev`; then slice 2.
2. Get #199 and #200 reviewed and merged; then add the lead's step to #199's end-of-round checklist if it isn't there.
3. Move #178 through UI and Backend QA.
4. When the freeze lifts and slice 1 is on `dev`: start #197 (end a tournament) on the server path.
5. Ticket the player app shell (bottom tabs) once the shell's phase is close; confirm the Practice tab placement with the CV lead through the Coordinator.
6. Check the live deploy once the Vercel limit resets and confirm `/api/health` answers.
