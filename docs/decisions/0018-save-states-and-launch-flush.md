# 0018: A refused save stops until the next change; every unsent event is sent at launch

- **id:** 0018
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** medium (the home page line, which #198 said not to add); the rest small
- **status:** proposed

## Context

Two cutover steps before the server's save route is switched on for directors (#206, #198). A save the route refused for good kept showing "Saved offline" and was sent again every 5 seconds. And an event changed on a phone and never opened again stayed only on that phone, which matters once the old save path is turned off for the publishable key: directors' events live in `runout:index` and `runout:t:<id>` on their phones.

## Decision

- **Refusals that can't succeed stop.** 400, 401, 403, 413, 415 and 422 put the director screen in a "Not saved" state with one line: the server's words, "Your changes are kept on this phone.", and what to do (`refusalNote` in `apps/events/lib/sync-event.ts`). That copy is not sent again until the director's next change, which has a new save id. 409 keeps the conflict path. A network error, 503 unavailable and other 5xx keep "Saved offline" and are tried again with the same save id. 503 use-legacy, 404, 405 and 501 keep the 10-minute switch to the old path.
- **small: 429 stays a retry.** The save limit counts per minute, so a later try can succeed. Its words are not shown; the badge says "Saved offline" until it goes through.
- **small: the refusal is kept in memory, not stored.** A reload sends the refused copy once more, so a fixed server or a new app version clears it without a change. One request per load, not a loop.
- **small: one save path.** The settle, upgrade and after-save steps moved out of the hook into `lib/sync-event.ts`, and each kind's settings into `lib/kinds.ts`, so the director screen and the launch flush send an event the same way (AGENTS.md "slop": no second copy of the sync logic).
- **Launch flush (`lib/flush.ts`).** On every page load, once, and again on `online`: copies with a key that are `unsent` or have no revision, oldest change first, one at a time, through `pushCloud` with their own key, revision and save id. Saved: revision stored, unsent cleared (`afterSaved`, the hook's own step). Stale or refused: left exactly as it is, for the director screen. A network error or 5xx stops the pass; no retry loop.
- **small: tabs.** Each event's save runs under a Web Locks lock (`runout:save:<id>`) that the director screen's sync also takes. The flush asks with `ifAvailable` and skips an event another tab is sending, and skips events whose screen is open in its own tab. A director screen that waited for the lock takes the revision the flush stored (`sentElsewhere`) instead of sending the same copy again.
- **small: copies from before revisions** (no `rev`, never marked `unsent`) are settled as the director screen settles them when the database holds the event. When it holds nothing, the flush leaves them alone: #198 says never make a row for a copy that is not unsent. Opening the event does what it always did.
- **small: old-format copies** are brought up to date (`upgrade`) before the flush sends them, as the director screen does, so the route's shape check takes them.
- **medium: a visible state for the flush.** The lead's brief asked for a clear state while it runs and on failure, while #198 said nothing users see should change. Added one line in the home page's "On this device" list ("Sending 2 events that are only on this phone.", "2 events are only on this phone. They will be sent when the connection is back.", "1 event could not be sent. Open the ones marked Not sent to see why.") and a "Not sent" tag on the event's row. Nothing else changes.
- **small: plain refusal words on the server.** "A save has to be sent as JSON", "The save id is not valid." and "The save is not in the expected shape" now read "This app sent the save in a form the server can't read.", "This app sent the save without a usable save id." and "This app sent a save the server can't read.", each with "Nothing was saved." The MCP server and future apps read the same words.

## Alternatives

- Storing the refusal with the copy so a reload doesn't retry: rejected, a fixed server would then need a change from the director to clear it.
- Flushing through a hidden director screen per event: rejected, heavier and the same code path anyway.
- Making the use-legacy check quiet in the console (#206 "consider"): not done here; the browser logs any 503, so it needs the route to answer use-legacy another way. Left for the slice close-out.

## Consequences

- Events reach other devices sooner, and before the old path is turned off.
- The "Not saved" line has no way to fix a wrong key from this phone; it says to run the event from the phone that created it.
- Watch: Backend QA should run parallel launches against the route on a preview, as #198's test plan says.

## Links

- #206, #198, #188, #189 (slice 1); ADR [0006](0006-logic-in-repo.md)
