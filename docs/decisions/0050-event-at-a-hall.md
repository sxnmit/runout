# 0050: A director puts their own event at a hall

Status: assumed (medium and small), by the Builder on Dec 26, for the audit's memberships gap "A director can't put their own event at a hall". Migration `0243_event_hall_requests.sql`. Builds on 0181 (`event_venues`: which hall an event is at, so its members see their member price) and 0036 (a hall page linked to the venue account behind its plans). The memberships area had no decision record; this is its first.

## Context

Until now only a hall's owner or manager could put an event at the hall, on the web only, by pasting the event's director link on the hall's memberships page. A director who runs a weekly night at a hall had to send that link to the hall's staff and wait for them to paste it. The phone couldn't do it at all. So member prices and the hall's events list depended on a copy and paste between two people.

## Decisions

- Medium D-H01: the director asks from the event itself: the web's Sign-ups tab and the phone's Sign-ups tab show a Hall card. They pick a hall from the hall finder (search by city, the finder's own public read); only hall pages linked to a venue account (0036) can take an event, the others show "Can't take Runout events yet". Asking needs the event's director key and a sign-in; reading the card needs the key alone.
- Medium D-H02: a director signed in as the hall's owner or a manager is put there at once. Anyone else, the hall's plain staff included, sends a request that waits for the hall's owner or managers. Plain staff can't link today (0181: owner or manager), so they ask like anyone else; the task's "staff at that hall" is read as owner or manager. No permission is widened.
- Medium D-H03: the hall's owner and managers see the waiting requests in the apps only, and accept (the event is put there, replacing any other hall) or turn it down. Web: the venue's memberships page (always) and its staff page (when something waits). Phone: Me, "Events asking to play at your hall", listing every hall they own or manage. Nobody is emailed or texted. The director sees the answer on the event's card.
- Medium D-H04 (privacy): a request names the event and the hall, never who asked. The table keeps no account id (the audit log has it); the hall's list shows the event's name and date from its public copy and when it asked. The director's card shows only the hall's name. A wrong key gets the same refusal as on the other director routes.
- Small D-H05: one request per event. A new request to another hall replaces the waiting one; asking the same hall again while it waits changes nothing and writes no second audit entry. The director can take a waiting request back. A hall that turned an event down can't be asked again for that event for 24 hours (another hall can be asked at once). At most 50 requests wait at one hall; past that the hall answers busy.
- Small D-H05a (review of PR 407): the 24 hours after a no are kept in their own table, `event_hall_refusals` (event, hall, when), not on the request row, so asking another hall, taking that back, or taking the event off its hall can't clear them. A no ends early only when that hall puts the event there itself (pastes the director link, or its owner or manager is the director). A no older than a day is deleted the next time the event asks. A second no starts a new day.
- Small D-H05b (review of PR 407): a request nobody answers expires after 14 days (`REQUEST_DAYS`): it no longer counts toward the hall's 50, the hall no longer sees or can answer it, and the director's card says the hall didn't answer and offers the picker. Asking the same hall again starts a new 14 days. Why 14: most weekly nights are set up a week or two ahead, and the cap must not fill with requests nobody will answer (past events included). The read functions take the time (`p_at`) like the writes, so tests and the server agree on "now".
- Small D-H05c: the picker says "Put it here" (read as "Put it at {hall}") for a hall the director owns or manages, read from `GET /api/v1/venues`; every other hall says "Ask {hall}". When that read fails every hall says Ask; the server still puts it straight there. The phone's Me row shows only to an account that owns or manages a hall, read again for each account. Dates on the card and the hall's lists are on Toronto's clock (`hallDay`), as the hall finder's default zone, until the replies carry each hall's zone.
- Small D-H06: one account sends at most 10 requests an hour and 30 a day (`HALL_ASKS_PER_HOUR`, `HALL_ASKS_PER_DAY`), counted before the key is checked, wrong keys included. The other routes keep the memberships routes' per-account and per-address limits.
- Medium D-H07: the director can take their own event off its hall at any time with the key (the existing `PUT .../venue` with `venueId: null`, now on the phone too); it asks first. The hall's owner or a manager still can too. A waiting request to another hall stays when the event comes off.
- Small D-H08: every change to where an event is goes through 0243's functions and is audited with ids only: `event.hall_asked` (eventId, venueId, the hall it replaced), `event.hall_ask_withdrawn`, `event.hall_accepted` (and the hall it came from), `event.hall_refused`, `event.hall_linked` (by director when the director runs the hall, by hall when its owner or manager pasted the director link), `event.hall_unlinked` (by director or hall). The actor is the signed-in account; a director taking it off with the key alone has none. `runout_server` loses its plain insert, update and delete on `event_venues`, so nothing changes an event's hall without an entry.
- Small D-H09: member prices are worked out exactly as before (`GET .../events/:id/price`): an event at a hall gets them whichever way it got there, and it shows on the hall's events list as before.

## Routes (all under /api/v1/memberships, no-store)

- `POST /events/:eventId/hall` `{ directorKey }`: the card's read (no sign-in): `{ venue, request }`.
- `POST /events/:eventId/hall-request` `{ venueId, directorKey }` (signed in): `{ status: linked | waiting | already, venueName }`; 409 `refused-recently` or `busy`; 404 for no such event or hall.
- `DELETE /events/:eventId/hall-request` `{ directorKey }` (signed in): `{ status: withdrawn | none }`.
- `GET /venues/:venueId/hall-requests` (owner or manager): `{ requests: [{ eventId, name, date, askedAt }] }`.
- `POST /venues/:venueId/hall-requests/:eventId/accept` and `/refuse` (owner or manager); 404 when it no longer waits.

## Not done here

- (Done in the PR 407 fixes) Run this again (0045 D-A04) now asks last week's hall with `POST .../hall-request`: its owner or manager is put there at once, anyone else leaves a request and is told the hall answers in the app. Nothing tells a director to hand the director link to the hall's people.
- The hall's public page keeps its own list of posted events (venue-profiles events), apart from the events put at the hall (the audit's open "two event lists" question).
- Near me in the picker: only a city search for now (the finder's location search works, the picker just doesn't offer it yet).
- Browser screenshots: this machine has no browser; the web and phone pieces are pressed in Node tests, and UI QA's walk on `runout-dev` covers the look.

## How to check

`packages/db/tests/event-hall-requests.test.ts` (every function, the cap, the day after a refusal and the three ways round it the review found, expiry, cascades, grants, the audit rows hold ids only, re-run), `packages/db/tests/server-role.test.ts`, `packages/api/tests/memberships-hall-shared.ts` (the journey end to end on PGlite and real Postgres 16, privacy of every answer and of the request log, the limit), `packages/domain/tests/director-event-hall.test.ts`, `apps/events/tests/event-hall-card.test.ts` and `apps/mobile/tests/event-hall.test.ts` (the real card and lists pressed, every call logged).
