# 0007: Process miss: decisions weren't closed after they shipped, so Sunny was asked again

- **id:** 0007
- **date:** 2026-12-14
- **role:** Engineer (for the Coordinator, who owns process-miss records)
- **type:** process-miss
- **size:** medium
- **status:** accepted

## Context

On Dec 14 Sunny was asked whether to adopt the agent team setup (role files, the Reviewer and QA GitHub Actions, the weekly retro), though it had merged to `main` in #145 and the agents were live (#194). The same day the Notion Roadmap was found missing the logic migration (the 16-slice plan, ADR 0006, slice 1 in #189), his Dec 14 answers and the day's merges (#195). His words: "we have to take ownership of that and fix it in a way that it's not just me telling you to fix it and hoping you fix it, but adding like a concrete step to make sure that you are consistently updating documentation."

## Decision

What slipped: nothing in the process said who closes a decision once it ships, or that the Roadmap changes when a phase does. The Coordinator mirrored records to the Agent decision log but never marked anything answered on the open-decisions list, and nobody checked that list before asking Sunny.

Which stage should have caught it: the merge of #145 (the pull request that carried out the decision) and the end of that round (the Coordinator's sync).

What changes:

- The Notion Waiting on Sunny page is the single source of truth for open decisions.
- A pull request that carries out one of Sunny's decisions, or changes a phase's scope or order, closes it in the same pull request: the Waiting on Sunny entry marked answered and shipped with the link, the Agent decision log entry, and the Roadmap. Its `Docs closed:` line lists the links. The Reviewer blocks it otherwise.
- A decision made outside a pull request is closed by the Coordinator in the same round.
- Before asking Sunny any decision, check the Waiting on Sunny page and the decision log.
- The round ends with a written checklist whose sync step updates the Roadmap and the Waiting on Sunny page.

## Alternatives

- **A Process gate check that fails without a `Docs closed:` line.** Not now: the gate can't tell whether a pull request carries out a decision, so it would have to accept `N/A` from everyone, and it can't read Notion to check the links. The Reviewer can judge both. Worth revisiting if `missed-by:reviewer` defects show the check being skipped.
- **The Coordinator syncs everything at the end of each round, with no pull request step.** That is what failed: one step, owned by one role, done from memory. Closing in the pull request puts the update next to the change, and the round step catches what happens outside pull requests.

## Consequences

Pull requests that carry out decisions take a few more minutes and need Notion access from whoever opens them. The Reviewer opens three more links on those pull requests. The weekly retro can count `missed-by:coordinator` and `missed-by:reviewer` defects for this rule to see whether it holds.

## Links

- #194, #195, #145, #189
- AGENTS.md "How work flows", docs/process/workflow.md "End of each round", docs/process/roles.md (Reviewer, Coordinator)
