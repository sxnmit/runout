# 0011: Weekly review sitting, and what the team does when the build queue is empty

- **id:** 0011
- **date:** 2026-12-14
- **role:** Sunny
- **type:** process
- **size:** medium
- **status:** accepted

## Context

On Dec 14 (05:27 UTC) Sunny answered how decisions reach him and what the team does when it runs out of buildable work. In his words: "ideally we keep all decisions waiting for me somewhere in Notion for me to do myself or I'll call you and we can discuss them together... In the case that you no longer have work to do and roadmap items require decisions from me, I want you to do 2 things - go through the app however you want and identify potential improvements to any part of the flow ... touching all the user journeys and document your findings. then once you've done that, we can have a weekly or monthly chat where you suggest your best new ideas that you have for the app that we have never discussed. This can be from using it yourself, doing research on what cool things are other builders doing, what do other pool apps do, what do other SaaS companies offer, etc. ... Go crazy, shoot shots and we can have a sit down go through them and accept them into the roadmap, or you can POC it, or it's rejected."

## Decision

Sunny's call. Two rules, recorded in [LEAD.md](../../LEAD.md) and [workflow.md](../process/workflow.md#when-the-build-queue-is-empty):

- **Weekly review sitting:** every decision waiting on Sunny lives on the Notion Waiting on Sunny page. He works through it himself in one weekly sitting, or calls the Coordinator to go through it together. Only urgent decisions interrupt him (the major ones, as AGENTS.md sizes them).
- **When the build queue is empty** (nothing buildable: the queue is empty, or everything left waits on his decisions), the team doesn't idle. Within the pace rules in LEAD.md:
  1. **Walk every user journey** on `dev` (the `runout-dev` site against staging, or the QA walk-through's screenshots), for the director, the player, venue staff and the public viewer, and write each finding on the Notion page "Runout improvement findings" with a screenshot and a severity (blocker, high, medium, low). Bugs become GitHub issues through the normal defect flow.
  2. **Keep the Notion page "Fresh ideas":** bold new ideas never discussed, from using the app and from research on other pool apps, other builders and other software products. Each idea gets an answer box (accept into the roadmap, build a proof of concept, reject) in the same format as the Waiting on Sunny answer boxes. The Coordinator brings the best ones to Sunny in a weekly or monthly sit-down.

Assumed (small) while writing it down:

- The Runout lead runs both, one agent at a time, Sonnet by default (AGENTS.md, "Models").
- Walks use `dev` and staging only, never live, and test data only in screenshots.
- Research reads public pages only: no sign-ups, trials or paid accounts on other products. Agents never contact Vish, venues, players or anyone outside the team.
- An idea is built only after Sunny ticks "accept" or "proof of concept"; a proof of concept goes through the normal gates into `dev`, never `main`.

## Alternatives

- **Idle until Sunny answers:** wastes the time he wants used, and he said not to.
- **Start roadmap items that wait on his decisions anyway:** risks the heavy rebuilding the major-decision rule exists to avoid.
- **Ask him each decision as it comes up:** against "keep all decisions waiting for me somewhere in Notion".

## Consequences

- Waiting on Sunny has to stay the single, current list, since it is what he reads in his sitting.
- Findings and ideas pages need the same upkeep as the other Notion pages: the lead keeps their status current each round.
- Watch usage: walks and research are optional work and stop at the pace limits like anything else.

## Links

- LEAD.md "Weekly review sitting", "When the build queue is empty"; [workflow.md](../process/workflow.md#when-the-build-queue-is-empty)
- Notion: Runout improvement findings (https://app.notion.com/p/43647b32910981b99b85f90ba3202faa), Fresh ideas (https://app.notion.com/p/43647b32910981359979c26c7487e29c), Waiting on Sunny, Roadmap; Agent decision log entry "Empty build queue: walk the app, fresh ideas"
- #200
