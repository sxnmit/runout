# 0010: A weekly cleanup pull request into `dev`

- **id:** 0010
- **date:** 2026-12-14
- **role:** Sunny
- **type:** process
- **size:** medium
- **status:** accepted

## Context

Sunny ran a weekly routine of his own that removed slop code, modelled on Anthropic running a weekly agent to do the same. It targeted `main` (pre-monorepo pull request #18 is one of its runs) and is now paused. On Dec 14 he handed it to the team, in his words: "Runout weekly clean up is a task that you can take over and design how you want to. I stole it from Anthropic, they run a weekly AI agent to get rid of slop code so I'd like to carry that on I think it'd be helpful but you can decide where it fits into everything".

## Decision

Sunny's call: the weekly cleanup carries on, owned by the team. The team's design:

- **When:** once a week, Wednesday at about 03:00 UTC, right after the weekly usage reset.
- **Who:** one Sonnet builder (AGENTS.md, "Models").
- **What:** removes what AGENTS.md's "What counts as slop here" lists, held to its "Quality bar". Nothing else.
- **Output:** one issue for the week ("Weekly cleanup YYYY-MM-DD", so the pull request has a ticket for the process gate) and one pull request into `dev` from the branch `agent/cleanup-YYYY-MM-DD` (under `agent/`, the branches that are ours under [decision 0009](0009-non-prod-autonomy.md)) that closes it. Never into `main`.
- **Limits:** no behaviour change; about 200 changed lines at most; never weaken or delete a real test; no lint or type suppressions; no migrations; no package bumps.
- **Gates:** the normal ones. Reviewer, plus UI QA and Backend QA as the process gate's path rules ask, on the head commit; then the Coordinator or project lead merges it into `dev` on a green gate.
- **Skipped** that week if usage is past the pace limits the lead runs under (LEAD.md, "Pace this week": no new work once a 5-hour window is 70% used or the week 80% used).
- **The trigger:** the Coordinator sets the weekly trigger that starts the builder. The project lead lists the job under recurring work in `LEAD.md` and reports each week's pull request (or the skip, or "nothing found") in its round report.

Assumed (small) while designing it:

- The builder leaves alone any file an open pull request into `dev` changes, so the cleanup never makes a conflict for work in flight. Stale pull requests into `main` don't count.
- The director's save and load in `apps/events/lib/store.ts` (`save_tournament`, the reads of the `tournaments` table, `load_event`, `load_private`) is out of scope: it still calls Supabase directly on purpose, and the logic migration slices (ADR 0006, slice 1 in #189) move it (AGENTS.md, "Quality bar").
- A week with nothing worth removing opens no pull request; the issue says what was checked and is closed.
- Anything that would touch public text, money logic or a migration is out of scope for the cleanup and goes to its own issue instead.

## Alternatives

- **Keep Sunny's routine on `main`:** skips every gate and goes straight to production, against "only Sunny merges into `main`".
- **Cleanup inside each feature pull request:** mixes behaviour changes with no-behaviour changes and makes review harder.
- **No size cap:** a large cleanup is hard to review for "no behaviour change" and conflicts with work in flight.

## Consequences

- One small extra pull request a week for the Reviewer and QA; the cap keeps it to one sitting.
- The slop list in AGENTS.md becomes a live spec: when the cleanup keeps finding the same thing, the weekly retro may add a rule or a lint check instead.
- Watch for a cleanup that quietly changes behaviour. A defect traced to one gets `missed-by:reviewer` (and the QA role that signed it).

## Links

- AGENTS.md "Quality bar", "What counts as slop here"; [workflow.md "Weekly cleanup"](../process/workflow.md#weekly-cleanup)
- LEAD.md "Recurring work"; Notion: Agent decision log entry "Weekly cleanup job"
- Pull request #18 (a run of the old routine, into `main`, stale); #200
