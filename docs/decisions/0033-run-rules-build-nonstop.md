# 0033: Run rules: build nonstop, spend usage on building

- **id:** 0033
- **date:** 2026-12-17
- **role:** Merger (Queue crew), from Sunny's directive of Dec 17, 12:05 to 12:07 AM Toronto
- **type:** process
- **size:** medium
- **status:** accepted

## Context

Sunny said the team was going too slow and planning on human timelines: "Keep doing until your limit is reached, then start again and again until it's built." He also asked the team to cut wasted tokens without losing quality, to try different ways of running agent crews, and to "track everything and figure out what is the best on quality and speed".

## Decision

A new top section in LEAD.md, "Run rules", that comes before everything else:

- Never idle while usage is under the stop; a finished or blocked crew starts the next area at once; when scope runs dry, journey walk-throughs and research.
- Resume at the exact reset minute after a usage stop; the hourly routine is only a backup.
- Building takes the most usage, QA second; everything else is cut.
- A token loop each wave: the token split by role, change the one biggest waste, measure, keep or roll back, one line each.
- Cheap wins: grep first, summary-only gate output, short briefs that point to LEAD.md, compact role notes each wave, close idle agents, narrow tests while building and the full gate once per pull request.
- The orchestration experiment: Teams A, B and C (one owner end to end; planner plus many ticket builders; tests first beside the builder), with the same report lines from each.
- A standing research agent sends at most one batch of idea questions a day.

## Alternatives

- Keep the hourly restart routine as the main way to resume. Rejected: it can lose up to an hour of usage after each reset.
- One way of running crews for everything. Rejected: Sunny asked for an experiment to find the best one.

## Consequences

- Wave reports carry the token split by role, the one change made and its effect, and the experiment's report lines per team.
- Process and docs work shrink to what keeps quality up: the local gate, sign-offs and checks.

## Links

- `/tmp/team/build-scope.md` (team machine), LEAD.md "Run rules"
