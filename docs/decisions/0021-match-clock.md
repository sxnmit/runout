# 0021: How the director's match times are kept and when a match counts as long

- **id:** 0021
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

Issue #255 asks for a time on each table card on the director's Round tab, with long matches flagged, so the director knows where to go and look. The issue sets the default (20 minutes for a lives rack), says the times and the limit stay on the director's device, and says a second device shows "about". It leaves the details below open. None of it changes a format, a rule or money: the clock never stops, scores or changes a match.

## Decision

- **Where the times come from.** Each director device keeps its own record per event in localStorage (`runout:tables-seen:<event id>`): which match is on which table and when this device first saw it there. No start time goes into the event, the database or the public copy, so no migration. `public.matches.started_at` (migration 0004) is not used: the client doesn't write it today, and filling it would change the event's shape. The rules live in `packages/domain/src/match-clock.ts` (`watchTables`), the storage in `apps/events/lib/match-clock.ts`.
- **Exact or "about".** A time is exact when this device was watching as the match went on: it last looked at a copy it trusts within 2 minutes before. A copy is trusted unless the app is still checking it against the database after opening (sync "saving"), so an old copy on a phone opened after a while can't pass its matches off as just started. A look more than 2 minutes after the last one (a phone woken from the lock screen or brought back to the front) doesn't renew trust either: it is made with the copy the phone held while away, and the app may still be fetching a newer one while sync reads "live". So from that look on, however many looks follow, none renews trust until the database has answered a question the app asked after it: a newer copy, or word that the copy is current (`apps/events/lib/heard.ts`). A match that a copy brings before then, which may have gone on while the phone slept, says "about". While it waits the screen looks again every 5 seconds, so trust comes back within seconds of the answer. Otherwise the card says "About 12 min" (or "Seen just now" in the first minute).
- **When it looks.** The director screen looks whenever the matches on tables change, every 30 seconds, and when the screen is shown again, on any tab and during a draw. Cards show whole minutes ("Under 1 min", "12 min", "1 h 5 min").
- **Long.** A match is long from the limit on: at 20 minutes with the default, the card reads "On for 20 min". The card turns amber and the words change, so colour is never the only sign. A line at the top of the Round tab says "2 matches running long: tables 2 and 5", in a polite live region that speaks when it changes, not every minute. While any match is on a table the line keeps its room, so the cards don't move under a finger when it appears.
- **The limit.** One setting per device (`runout:long-match-min`), not per event, as the issue's "set once" reads: whole minutes from 5 to 240, default 20, on the Payouts tab under Tables. A value outside that is refused in words under the field. It takes effect at once on every open screen.
- **A result clears the time.** If the result is undone within 15 minutes and the match goes back on the same table, it gets its old time back, so a wrong tap doesn't reset the clock.
- **Clocks.** Each device only compares its own readings, so two devices' clocks disagreeing doesn't matter. A clock set back by more than a minute restarts the times as "about"; a smaller correction shows 0, never a negative time.
- **Housekeeping.** A record no screen has looked at for 14 days is removed the first time a director screen opens.

## Alternatives

- Stamp the start time into the event when the engine puts a match on a table. Every device would agree, but it changes the event's shape and its public copy, and the issue rules that out.
- A per-event limit saved in the event's settings. Rejected by the issue: the limit never goes into the event.
- An "off" setting. Not asked for; 240 minutes is effectively off. Easy to add later.
- Ticking every second. Busier for nothing: the cards show minutes.

## Consequences

- Two director devices show slightly different times; the one that didn't see the start says "about". Expected and labelled.
- A second director phone that was locked or in the background for more than 2 minutes marks every match that went on meanwhile as "about", including one put on by MCP's result reporting or another device. The same goes for a match put on after waking on that phone itself before the database has answered (usually a few seconds, longer on bad wifi): "about" when it could be exact, the safe side for a nudge.
- A director device that stays open but loses its connection for a while can still mark a match that went on meanwhile as exact, starting from when the copy came back. Its looks every 30 seconds count as watching, because the common case is one director phone on patchy venue wifi, where every change is made on that phone.
- Clearing the browser's storage clears the times and the limit.
- `apps/events/e2e/match-clock.spec.ts` moves a fake clock past the limit; `packages/domain/tests/match-clock.test.ts` and `apps/events/tests/match-clock.test.ts` cover the rules and the storage.
- Which database answers count as heard lives in one tested place, `apps/events/lib/heard.ts` (`heardOnSave`, `revStep`): only a save the database took, or a revision answer no newer than this copy. "No such event" never counts, even when the deleted check fails. While a refused copy is held, the phone never asks for the revision, so after a wake the clock keeps saying "about" until the director changes something; it errs toward "about".

## Links

- Issue #255
- Plan: `/mnt/project-files/runout/journeys/PLAN.md`, journey J6
