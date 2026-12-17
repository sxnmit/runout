# 0032: Recurring review findings become ESLint rules

- **id:** 0032
- **date:** 2026-12-17
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

[0029](0029-corrections-become-checks.md) says corrections become checks. Several Reviewer findings recur across pull requests.

## Decision

- Recurring findings become ESLint rules in the app and domain configs, listed in `docs/process/checks-from-lessons.md`. `.github/scripts/checks-from-lessons.test.mjs` lints a probe file per app, so a dropped rule fails the gate.
- Code that breaks a new rule today goes on commented allowlists naming its issue: #286 (the events data layer's Supabase fallback), #287 (domain clock reads), #126 (legacy migrations' search_path).
- Typed lint runs only on `packages/domain/src` and `apps/events/lib`, to keep the gate's memory low on the shared machine. No new dependencies.
- The role files keep only judgment calls.

## Alternatives

- **Typed lint everywhere:** too much memory for the shared machine today.

## Consequences

- The allowlists shrink as #286, #287 and #126 are fixed; the gate fails if a rule is removed.

## Links

- Branch `agent/checks-from-lessons`; [0029](0029-corrections-become-checks.md); #286, #287, #126
