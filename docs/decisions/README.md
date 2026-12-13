# Decision records

Every non-obvious decision, assumption, open question, verdict, defect that changes direction, and process miss gets a short record here, in the pull request where it happens. Together with issues and pull request comments, this is the trail Sunny reads to see which part of the agent team is working and which isn't ([docs/process/workflow.md](../process/workflow.md#the-trail)).

The Coordinator mirrors new records into the Notion "Agent decision log" (https://app.notion.com/p/43547b329109814b908ec4a4007d1cef) each round. The files here are the source of truth; agents don't write to Notion themselves.

## When to write one

- **decision**: a choice a reviewer might question (data model, rule interpretation, trade-off, library, naming that matters).
- **assumption**: something you took as true without confirming (how directors run a night, what a field means). Say how to check it.
- **question**: something only Sunny or the PM can answer. Also ask it in the issue, label `needs-sunny` if it is his.
- **defect**: a defect that changed the plan or the design (ordinary defects are just issues).
- **verdict**: a reviewer or QA call that sets a precedent ("we accept X for now because Y").
- **process-miss**: something reached Sunny that a stage should have caught. Says which stage and what changes.
- **process**: how the team works.

## Format

File name: `NNNN-short-name.md`, numbered in order. Copy [0000-template.md](0000-template.md). Never renumber; if a record is replaced, add a new one and set the old one's status to `superseded by NNNN`.

| Field | What goes in it |
|---|---|
| id | `NNNN`, same as the file name |
| date | `YYYY-MM-DD` |
| role | PM, Engineer, Reviewer, Backend QA, UI QA, Coordinator, or Sunny |
| type | decision, assumption, question, defect, verdict, process-miss, process |
| status | proposed, accepted, superseded by NNNN, answered |
| context | what prompted it, in two or three sentences |
| decision | what was decided (or assumed, asked, found) |
| alternatives | what else was considered and why not |
| consequences | what this makes easier or harder, and what to watch |
| links | issues, pull requests, comments, other records |

Keep each record short enough to read in a minute.

## Index

| id | type | title |
|---|---|---|
| [0001](0001-github-is-the-channel.md) | process | GitHub issues and PR comments are the agent communication channel |
| [0002](0002-sign-offs-are-comments.md) | process | Sign-offs are role-tagged PR comments tied to the head SHA |
| [0003](0003-migration-numbers.md) | decision | Migration numbers 0006 to 0009, Phase 3 from 0010 |
| [0004](0004-process-miss-team-signup.md) | process-miss | Team events showed "Sign-up open" with no way to sign up |
| [0005](0005-team-signup-design.md) | decision | Team sign-up requests live in their own table |
