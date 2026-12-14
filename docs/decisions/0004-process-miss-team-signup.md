# 0004: Process miss: team events showed "Sign-up open" with no way to sign up

- **id:** 0004
- **date:** 2026-12-13
- **role:** Coordinator
- **type:** process-miss
- **size:** medium
- **status:** accepted

## Context

Sunny opened a team event's shared link in a private window and found a header saying "Sign-up open" but no way for a team to register. Team events had no self sign-up at all; the director's Share button sent players to a read-only board. Earlier work on sign-ups had merged into `dev` with green CI. In the same review Sunny also found that players can't unregister themselves and that directors can start tournaments but not stop or delete them.

## Decision

What slipped and where it should have been caught:

- **Issue (PM):** the sign-up tickets described the director's side and the single-player form, not every actor's journey. No one wrote down "a captain opens the link and registers a team", or the reverse actions (unregister, stop, delete).
- **Issue review:** there was none. Nobody read the ticket asking "what will a real player try?"
- **UI QA:** there was no browser check of the deployed preview. Tests ran on the fake database and covered the paths that were built, not the ones a player would try.
- **Review:** reviewed the diff, not the journey.

Fixes: #80 adds team self sign-up. This process adds the PM journey template with every verb and its reverse, a Reviewer issue review before build, a UI QA walk-through on the Vercel preview at phone and desktop width, Backend QA load and race tests, and the Process gate that blocks a merge without those sign-offs. The unregister and stop/delete gaps get their own issues labelled `gap:slipped`.

## Alternatives

Adding more E2E tests alone: tests only cover what someone thought to write. The gap was in the journey, so the fix starts at the issue.

## Consequences

Tickets take longer to write and review. Every user-facing pull request waits for a preview, which the Vercel Hobby plan's daily deploy cap can delay.

## Links

- #80, docs/process/workflow.md, docs/process/journey-template.md, docs/process/qa-strategy.md
