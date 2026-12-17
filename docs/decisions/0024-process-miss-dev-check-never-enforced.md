# 0024: The "required check" on dev was never enforced

- **id:** 0024
- **date:** 2026-12-17
- **role:** Coordinator
- **type:** process-miss
- **size:** medium
- **status:** accepted

## Context

The team's docs and plans treated a green CI run as a "required check" before any merge into `dev`, and the self-hosted runner steps for Sunny included re-enabling it. On Dec 16 the Actions minutes ran out, and checking how to keep merging showed that `dev` never had branch protection: `sxnmit/runout` is a private repo on GitHub's free plan, which has no branch protection or rulesets for private repos.

## Decision

Recorded as a process miss. GitHub never enforced the check; only the team's own agreement did (workflow.md already said "required by agreement, not by GitHub", but LEAD.md and the runner steps implied more). The fix is [0025](0025-local-gate-is-the-dev-check.md): a local gate that the Reviewer enforces, with a tested Process gate rule that the pull request names a passing gate on its exact head.

The stage that should have caught it: the Coordinator, when it wrote the runner steps and the "required check" wording without checking the repo's plan.

## Alternatives

- **GitHub Pro for branch protection:** a paid plan; Sunny (Dec 14): "I don't really want to pay for more things until we actually have to."
- **Make the repo public:** Sunny keeps it private.

## Consequences

- Nothing for Sunny to do: no step to re-enable CI or a required check on `dev`; that step is gone from the Waiting on Sunny runner steps.
- Before calling any check "required", say who enforces it: GitHub (needs a plan with protection) or the team (the Reviewer and the Process gate).

## Links

- [0025](0025-local-gate-is-the-dev-check.md), [0012](0012-ci-minutes.md); LEAD.md "The local gate"; docs/process/workflow.md (Process gate)
