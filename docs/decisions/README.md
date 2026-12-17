# Decision records

Every non-obvious decision, assumption, open question, verdict, defect that changes direction, and process miss gets a short record here, in the pull request where it happens. Together with issues and pull request comments, this is the trail Sunny reads to see which part of the agent team is working and which isn't ([docs/process/workflow.md](../process/workflow.md#the-trail)).

The Coordinator mirrors new records into the Notion "Agent decision log" (https://app.notion.com/p/43547b329109814b908ec4a4007d1cef) each round. The files here are the source of truth; only the Coordinator or project lead writes to Notion, including closing decisions on the Waiting on Sunny page ([0007](0007-process-miss-decisions-not-closed.md)).

## When to write one

- **decision**: a choice a reviewer might question (data model, rule interpretation, trade-off, library, naming that matters).
- **assumption**: something you took as true without confirming (how directors run a night, what a field means). Say how to check it.
- **question**: something only Sunny or the PM can answer. Write down the assumption you are building on meanwhile; only a major question stops work. Also ask it in the issue, and label it `needs-sunny` if it is his and major.
- **defect**: a defect that changed the plan or the design (ordinary defects are just issues).
- **verdict**: a reviewer or QA call that sets a precedent ("we accept X for now because Y").
- **process-miss**: something reached Sunny that a stage should have caught. Says which stage and what changes.
- **process**: how the team works.

## Size

Every record has a size, from Sunny's rule (Dec 13): "For smaller decisions you can follow that and document it, for medium decisions you can assume and inform me and continue, for major decisions that require urgent answers and not getting one might mean going down the wrong path and require a lot of rebuilding you can stop and ask me to answer."

- **small**: decided and documented; work goes on.
- **medium**: assumed and documented; work goes on. The Coordinator sends every new medium record to Sunny in one batch each round.
- **major**: urgent, and a wrong guess means heavy rebuilding. That piece of work stops; the record is a `question`, the issue gets `needs-sunny`, and the Coordinator asks Sunny at once.

Business-logic questions are medium at most, unless they shape the data model or would be a breaking change (for example which pool formats to support): those are major.  See [workflow.md](../process/workflow.md#decisions-small-medium-major).

## Format

File name: `NNNN-short-name.md`, numbered in order. Take the next number after the highest on `dev` and on every open pull request's branch, so two open pull requests never share one (0013 to 0023 are taken by open pull requests as of Dec 17). Copy [0000-template.md](0000-template.md). Never renumber; if a record is replaced, add a new one and set the old one's status to `superseded by NNNN`.

| Field | What goes in it |
|---|---|
| id | `NNNN`, same as the file name |
| date | `YYYY-MM-DD` |
| role | PM, Engineer, Reviewer, Backend QA, UI QA, Coordinator, or Sunny |
| type | decision, assumption, question, defect, verdict, process-miss, process |
| size | small, medium or major (required) |
| status | proposed (its pull request hasn't merged, or it waits on Sunny), accepted, superseded by NNNN, answered |
| context | what prompted it, in two or three sentences |
| decision | what was decided (or assumed, asked, found) |
| alternatives | what else was considered and why not |
| consequences | what this makes easier or harder, and what to watch |
| links | issues, pull requests, comments, other records |

Keep each record short enough to read in a minute.

## Index

| id | type | size | status | title |
|---|---|---|---|---|
| [0001](0001-github-is-the-channel.md) | process | medium | accepted | GitHub issues and PR comments are the agent communication channel |
| [0002](0002-sign-offs-are-comments.md) | process | medium | accepted | Sign-offs are role-tagged PR comments tied to the head SHA |
| [0003](0003-migration-numbers.md) | decision | small | accepted | Migration numbers 0006 to 0009, Phase 3 from 0010 |
| [0004](0004-process-miss-team-signup.md) | process-miss | medium | accepted | Team events showed "Sign-up open" with no way to sign up |
| [0005](0005-team-signup-design.md) | decision | medium | proposed | Team sign-up requests live in their own table |
| [0006](0006-logic-in-repo.md) | decision | major | accepted (slice 1 notes proposed) | Business logic moves out of the database into the repo |
| [0007](0007-process-miss-decisions-not-closed.md) | process-miss | medium | accepted | Decisions weren't closed after they shipped, so Sunny was asked again |
| [0008](0008-project-leads.md) | process | medium | accepted | One persistent project lead per project |
| [0009](0009-non-prod-autonomy.md) | decision | medium | accepted | Non-prod environments are ours; production stays Sunny's |
| [0010](0010-weekly-cleanup.md) | process | medium | accepted | A weekly cleanup pull request into `dev` |
| [0011](0011-empty-queue-work.md) | process | medium | accepted | Weekly review sitting, and what the team does when the build queue is empty |
| [0012](0012-ci-minutes.md) | process | medium | accepted | Fit CI into the free plan's Actions minutes |
| [0024](0024-process-miss-dev-check-never-enforced.md) | process-miss | medium | accepted | The "required check" on dev was never enforced |
| [0025](0025-local-gate-is-the-dev-check.md) | process | medium | accepted | The local gate is the official check for dev; Actions is for main only |
| [0026](0026-usage-stop-90-dec-17.md) | decision | small | accepted | The 5-hour usage stop is 90% for Dec 17 only |
| [0027](0027-single-dark-theme.md) | decision | medium | accepted | The UI uses a single dark theme |
| [0028](0028-mockups-assumed-approved.md) | decision | small | accepted | The mockups are assumed approved |
| [0029](0029-corrections-become-checks.md) | process | medium | accepted | Corrections become checks (Lauren Tan's advice) |
| [0030](0030-same-names-director-path.md) | decision | small | proposed | Same names at the door and in quick-add |
| [0031](0031-merger-comment-and-fix-commits.md) | process | small | accepted | What the Merger's comment says, and Fix commits on dev |
| [0032](0032-findings-become-eslint-rules.md) | decision | small | proposed | Recurring review findings become ESLint rules |
| [0033](0033-run-rules-build-nonstop.md) | process | medium | accepted | Run rules: build nonstop, spend usage on building, the orchestration experiment |
