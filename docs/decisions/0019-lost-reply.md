# 0019: A save whose reply was lost is sent again before the next change

- **id:** 0019
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** medium
- **status:** proposed

Number 0019 is the next free one across open branches today (0013 to 0018 are taken); the lead renumbers it at merge if needed.

## Context

A director saves, the reply is lost (venue wifi drops), and they make another change. The newer change has a new save id and is based on the old revision, so the server calls it stale even when the earlier save landed. The director saw "Another device changed this event first" and lost the change, with no other device involved (#267).

## Decision

The phone records each change it sends as `unanswered` (copy, base revision, save id, undo count) in the event's stored copy, and any answer from the server clears it. While a newer change waits behind it, `apps/events/lib/lost-reply.ts` sends the earlier save again first, exactly as it went, so the server's replay-by-save-id rule settles it. The choices in it, each with its size:

- **Two writes, small.** A save that never arrived is written as its own revision, then the newer change goes on top: two requests and two revisions instead of one combined save. Both count toward the per-event save limit (120 a minute), which a director can't get near by hand. One rule for "landed" and "never arrived" is simpler than telling them apart, which the phone can't do anyway.
- **A refused resend is dropped quietly, small.** If the server refuses the earlier save as it is now (invalid, or its save id reused with another body), the record is let go and its message isn't shown. The newer change carries the same state plus more, so it is sent next the usual way, and if that is refused too, the director sees that message once. Showing both would tell them the same thing twice.
- **A record that doesn't fit the copy is dropped quietly, small.** It is resent only when it is for the same event, based on the copy's current revision, and has a save id. An older app version (a rollback, or a bundle cached from before the deploy) keeps the copy but not this record, and can save newer revisions on top; resending the leftover would be stale and lose the newer change, the #267 symptom. On the new code's own paths the revisions always match, so this costs nothing.
- **Stale retries across save paths, medium (Dec 26 rehearsal).** The older database function has no save IDs. If either attempt used it, a successful write can look stale. For a retry only, load the event with the director key. Accept the save only at the next revision and only when the entire private copy matches, including its timestamp. The authenticated load marks unchanged private data with `exactPrivate`. Upgraded, reconstructed and unmarked responses cannot establish a match. A failed read keeps both pending changes for the next connection. A different copy or revision still goes through conflict handling. The next write must pass the usual revision check.
- **One extra stored copy, small.** While a save is unanswered, the device stores one more copy of the event in its slot. The slot already holds a copy per undo step, so this adds one more, until the next answer clears it.

Every save outcome is mapped in a switch with a `never` check, so a new outcome is a type error until it is mapped (#131's `deleted` is: nothing is kept and the hook lets go of the copy, as before), instead of reading as offline and being retried every 5 seconds forever.

## Alternatives

- Ask the server "did save X land?" before the newer change: a new route and a round trip, and it still needs the record.
- Send only the newer change with the earlier save id: the server refuses a save id with another body (422).
- Rebase the newer change on whatever revision the server reports: that would overwrite another device's save, which the conflict rule exists to stop.

## Consequences

- Fixes #267 for saves through the server route, and the revision-aware fallback. No new route or migration is required.
- If #265 merges after this, it must route its senders through `sendNext` (its `sync-event.ts` loop and `flush.ts` `sendOne`), or the bug comes back at app launch. On dev today `use-event.ts` is the only sender.
- Watch: conflict messages reported by directors with only one device.

## Links

- Issue #267, pull request #270
- Reviewer and Backend QA round 1 comments on #270
- [0006](0006-logic-in-repo.md) (the replay rule this relies on)
