# 0031: What the Merger's comment says, and Fix commits on dev

- **id:** 0031
- **date:** 2026-12-17
- **role:** Reviewer (findings); Process agent (fixes)
- **type:** process
- **size:** small
- **status:** accepted

## Context

The Reviewer checked the six merges into `dev` on Dec 17 (#131, #250, #229, #137, #178, #261). Every "Sign-off: Merger" comment's head matched the merge commit's second parent and its counts matched the log, so nothing is at risk. It found five gaps: the logs didn't record the sha they ran on; the logs lived only on this machine; the Merger's line 1 wasn't the standard format and had no `Role:` line; for #137 and #261 the comment named the last Fix commit but not the merge commit; and Fix commits went straight to `dev` with no pull request (30b0742, f6e8d4b and 10e5a66 tests only; 0f711f0 changes behaviour, and matches rehearsal Fix 436fb37, which the Reviewer approved in both rehearsals). It also confirmed #248 and #142's heads haven't moved since their sign-offs.

## Decision

1. and 2. Fixed by `.github/scripts/local-gate.sh` ([0025](0025-local-gate-is-the-dev-check.md)): its log starts with the sha, from a clean checkout, and its summary block goes on the pull request.
3. The Merger posts the local gate block, then `Merged as: <merge commit>` and `Role: Merger`.
4. When Fix commits follow a merge, the comment names both the merge commit and the dev head after the fixes.
5. A Fix commit on `dev` that changes behaviour names, in the Merger's comment, the rehearsal commit it matches and that commit's Reviewer sign-off. Test-only Fix commits name their rehearsal commit.

## Alternatives

- **Every Fix commit through its own pull request:** safer, but each needs a full gate and review round; the rehearsal already reviewed them.

## Consequences

- Each merge leaves a trail Sunny can follow from the pull request alone.

## Links

- LEAD.md "The local gate"; [0025](0025-local-gate-is-the-dev-check.md); docs/process/merge-rehearsal-2026-12-17.md (on agent/merge-rehearsal-2)
