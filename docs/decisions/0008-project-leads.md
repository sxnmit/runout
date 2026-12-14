# 0008: One persistent project lead per project

- **id:** 0008
- **date:** 2026-12-13
- **role:** Sunny
- **type:** process
- **size:** medium
- **status:** proposed

Numbering: 0006 is ADR 0006 (logic in the repo) in #189 and 0007 is the decisions-not-closed process miss in #199. Neither is on `dev` yet, so this record takes 0008 and the index gains rows for them when they merge.

## Context

Sunny's projects channel runs several projects at once: Runout, the computer vision project (Runout Lab), the portfolio, and maybe more. Until Dec 13 one Coordinator ran every project's rounds, so project state lived in that one session and handoffs between sessions lost it. On Dec 13 Sunny set up one persistent lead per project.

## Decision

Decided by Sunny (Dec 13). Each project has one persistent project lead.

- The lead owns its project's backlog, stories, roadmap and Notion space, and runs the builder, Reviewer and QA agents under all existing rules.
- At the end of each round it reports to the Coordinator: what shipped, what's blocked, decisions needing Sunny (each checked first against the Notion Waiting on Sunny page and the Agent decision log), and where agents struggled.
- It doesn't ask Sunny directly unless he writes in the lead's own thread.
- It keeps `LEAD.md` in its repo and a "Lead handoff" page in Notion (current state, open pull requests, in-flight slices, open decisions, next steps), updated every round.
- The Reviewer blocks the end-of-round report if either is stale.

Assumed (medium) while writing this into the process docs:

- The Coordinator keeps the duties roles.md gives it (staging migrations, the decision batches to Sunny, cross-project scheduling) unless it hands one to a lead. If Sunny wants the lead to merge and apply staging migrations for its project, roles.md moves those lines to the lead.
- "Stale" means the handoff doesn't carry this round's date, misses an open pull request, still lists a merged one as open, or lists open decisions that don't match Waiting on Sunny.
- Asks between projects (Runout Lab's Practice tab, the Phase 7 training schema) go lead to Coordinator to lead; leads don't edit each other's handoff pages.

## Alternatives

- **One Coordinator for every project** (how it ran until Dec 13): one session holds every project's state, and a restart loses it.
- **A fresh lead per round:** the same loss every round. Sunny prefers persistent roles so lessons carry over.
- **Handoff only in Notion:** a builder working in the repo can't see it without Notion access, and the Reviewer can't check it in the same diff. Keeping both, with the same content, covers both readers.

## Consequences

- Each round ends with one more docs pull request (the `LEAD.md` update) and a Reviewer check before the report goes out.
- Sunny gets one report per project through the Coordinator instead of messages from every lead.
- Watch for `LEAD.md` and the Notion page drifting apart. The Reviewer's handoff check is the guard; a miss there is a `missed-by:reviewer` defect.

## Links

- AGENTS.md "Project lead", docs/process/roles.md "Project lead", docs/process/workflow.md "Project lead: end of round"
- LEAD.md; Notion: Lead handoff (under Runout HQ), Agent decision log entry "Project leads per project"
- #199 (0007, end-of-round checklist), #189 (0006)
