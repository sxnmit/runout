# 0029: Corrections become checks (Sunny: apply Lauren Tan's advice)

- **id:** 0029
- **date:** 2026-12-17
- **role:** Sunny (the ask); Coordinator (what it means here)
- **type:** process
- **size:** medium
- **status:** accepted

## Context

Sunny, Dec 17, asked the team to learn from the advice Lauren Tan has been giving on working with coding agents and apply it to Runout. The Coordinator turned it into the six changes below. Swarm waves on Dec 16 and 17 merged many pull requests at once, and several needed fixes after merge.

## Decision

1. **Corrections become checks.** Each Reviewer finding says whether it can become a check: a lint rule, a type rule or a test. If yes, the builder adds the check in the same pull request. LEAD.md and the role files keep only judgment calls.
2. **Architecture is enforced mechanically:** package boundaries and server-only code are lint or type rules, not prose.
3. **A feature map with browser proof:** each user journey on the Roadmap names the pull requests that built it and the browser proof that it works; every user-facing pull request has a `## Browser proof` section.
4. **A fuzz run after merges:** after each wave of merges into `dev`, one race and fuzz run on the merged head.
5. **A fix-or-revert count:** each wave report gives how many pull requests merged in earlier waves later needed a fix or revert. If it rises, the swarm shrinks.
6. **Core before polish:** core tournament flows come before visual polish.

## Alternatives

- **More prose rules in AGENTS.md and the role files:** they have been missed before; a check can't be.

## Consequences

- Pull requests get a little bigger (each fix carries its check), and the same mistake can't come back unnoticed.
- The fix-or-revert count gives Sunny one number for whether the team is getting better.

## Links

- LEAD.md "How the team learns"; [0025](0025-local-gate-is-the-dev-check.md), [0027](0027-single-dark-theme.md)
