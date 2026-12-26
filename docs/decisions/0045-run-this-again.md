# 0045 Run this again

| Field | Value |
|---|---|
| id | 0045 (records D-A01 to D-A07) |
| date | 2026-12-25 |
| role | Builder (agent/run-event-again) |
| type | assumption |
| size | medium (ASSUMED, Sunny informed in the lead's report) |
| status | assumed |

## Context

A hall's weekly tournament is the same event every week, and a director had to set it up from scratch each time, on the web and on the phone (audit of Dec 25, gap 2). The lead asked for "Run this again" on a finished or past event: a new event with the same settings on a date the director picks, with no players, results or sign-ups copied, reviewed before it's published, working with the device keys of decision [0041](0041-get-my-events-back.md), and with no format or rule changed.

## What an event's settings are today

| Setting | Where it lives | Copied |
|---|---|---|
| Lives: entry, your cut, first place's share, tables, the deposit note | the event (`Tournament`) | Yes |
| Team: format words, start time, where, team size, team fee, deposit, max teams, skill level cap, prizes, how to register, other costs | the event (`TeamEvent`) | Yes |
| Format (lives or team) | the event's kind | Yes (the same kind) |
| Game type | none yet (open question F-2 on the Waiting page) | Nothing to copy |
| Hall | `event_venues` (0181), read through the public price route | Yes, if the director may put events there (D-A04) |
| Sign-ups taken, and the number of spots | `signup_settings` / `team_signup_settings`, read through the public summary | Yes (D-A03) |
| Co-directors | whoever holds the director link | No: they get the new link (D-A05) |
| Players, teams, matches, draws, results, payments, sign-ups, the draw seed, the director key | the event and the sign-up tables | Never |

## Decisions

- **D-A01 (medium) Which events offer it, and the date.** A finished lives tournament, or any event whose date has passed (by the device's own day). The review starts on the same weekday a week after the old event, moved on whole weeks until it's today or later (today for an event with no date). The director can pick any day from today on; a past date is refused on the field.
- **D-A02 (medium) Review first, nothing before the tap.** "Run this again" opens a review screen (web `/again/<id>`, phone `/director/again/<id>`): the name (editable), the date, what's copied, the sign-up switch, the hall, what stays behind and the co-directors note. Nothing is kept on the device, saved or sent until "Make the new event". Then the new event is kept here, its first save is sent and waited for, and only once the server has it are its sign-ups and hall set up. Offline, it stays on this device and goes online through the usual save; the done screen says sign-ups and the hall need setting up once it's online.
- **D-A03 (medium) Sign-ups.** If the old event took sign-ups through Runout, the switch "Open sign-ups as soon as it's made" starts on (sign-ups close when an event starts, whatever its switch says, so last week's switch says little about next week, and a weekly event wants them open), and the spots are copied. The director can switch it off; the spots are still set. An event that never took sign-ups gets none.
- **D-A04 (medium) The hall.** The new event asks the old event's hall with the hall request route (decision 0050), signed in, with the new event's key: the hall's owner or a manager is put there at once; anyone else leaves a request the hall answers in the app, and the done screen says so. Signed out, or when the ask fails, the line says to ask from the Hall card on the Sign-ups tab. The director link is never handed to the hall's people. No permission is widened. (Changed Dec 26 with PR 407; before, only the hall's owner or a manager could, and others were told to send the hall the director link.)
- **D-A05 (medium) Co-directors and keys.** The new event gets its own new key, id and draw seed, from the same secure sources as a new event. Last week's key is never reused: reusing it would let anyone who ever had last week's link run every future week, and there is no way to take a link back. The done screen gives the new director link to copy or share, and says last week's link only opens last week's event.
- **D-A06 (medium) Device keys and the account.** Nothing is read with the old event's key: its sign-up summary and hall come from public reads anyone may make, and the settings from the copy on this device. So an old copy that holds a device key (`rk1_`, from Get my events back) works the same as one with the event's own key. The new event is marked made on this device and linked to the signed-in account once the server has it, exactly as a new event is (0041 D-K01), so it belongs to the same account and device.
- **D-A07 (small) Privacy.** The copy holds no person, team, phone, payment, match, draw or seed of the old event, and nobody on last week's list is told. The only calls about the old event are the two public reads; every write goes to the new event with its new key. Tests in all three packages record every call and check it.

## Not done here

- A repeating schedule (make the next four weeks at once) and "run again" from a hall's page. Both are later ideas.
- Game type: nothing to copy until F-2 is decided.

## Files

- Rule: `packages/domain/src/director/run-again.ts` (shared by the web and the phone).
- Web: `apps/events/lib/run-again.ts`, `lib/run-again-browser.ts`, `components/run-again.tsx`, `components/run-again-card.tsx`, `app/again/[id]/page.tsx`.
- Phone: `apps/mobile/lib/director/run-again.ts`, `lib/director/run-again-app.ts`, `app/director/again/[id].tsx`, `components/director/run-again/run-again-card.tsx`.
- No migration, no new route, no server rule.
