# 0001: GitHub issues and PR comments are the agent communication channel

- **id:** 0001
- **date:** 2026-12-13
- **role:** Coordinator
- **type:** process
- **size:** medium
- **status:** accepted

## Context

Runout is built by several agents working at once in separate sessions. Sunny asked for a way for them to clarify requirements and record decisions and assumptions, and for a trail he can read to see which part of the team is failing. Until now, decisions lived inside sessions and in pull request descriptions, and nothing showed who decided what or why.

## Decision

GitHub is the one channel. Requirements and questions go in the issue; review findings, QA results and sign-offs go in pull request comments, each starting with the author's role; lasting decisions, assumptions and process misses go in `docs/decisions/` in the pull request where they happen. Nothing is decided only inside a session. If an agent decides something in its session that changes behaviour or scope, it writes it down in one of those places before it counts.

## Alternatives

- A separate message bus or shared document for agents: one more system to keep in sync, invisible from the code, and agents' sandboxes can't reach most of them.
- Notion as the source of truth: Sunny reads Notion, but agents can't all write to it and it drifts from the code. Notion stays a mirror the Coordinator updates.

## Consequences

The trail lives next to the code and survives any session. All agents post through one GitHub account, so role prefixes and the sign-off format are what tell them apart. Comments on issues and pull requests become part of the work, so agents must keep them short and factual.

## Links

- docs/process/workflow.md, docs/process/roles.md
- Notion "Agent decision log" (mirror)
