# 0035: Push tokens for "Get called to my table" (PH8, server data)

Status: proposed. Built on `agent/ph8-1` (migration 0200, the push store, the token route). **Not applied to staging and not merged into dev until Sunny signs off F-3** (what is kept, for how long, and the privacy notice wording): the staging job applies every new migration on a push to dev.

## What it does

A phone that signed up for an event can send its Expo push token, with the sign-up's private code, to `POST /api/v1/events/:id/signups/push-token`. The server keeps the token against that sign-up so it can tell the player when their match is on a table, or when they come off the waiting list (the sender and triggers are ph8-2). `DELETE` with the code forgets it.

## Decisions

- ASSUMED (medium) D-P01: the proof that a phone holds a sign-up is its private code (0011), as for cancelling. The code is looked up by its sha256, as `cancel_signup` does, and never stored with the token. Only a live sign-up (confirmed or waitlisted, made by sign-up, not typed in by the director) can save a token.
- ASSUMED (medium, part of F-3) D-P02: a token is kept until the first of: the sign-up is withdrawn (a trigger on `registrations`, so it covers a cancel by code in Supabase, a director's Remove and the server's status change); the event ends or is cancelled (the server calls `server_push_forget_event` after that save, ph8-2); the event or sign-up is deleted (cascade); Expo reports the phone dropped the app (`server_push_forget_tokens`); or 30 days after it was saved (every claim deletes up to 100 older tokens and 100 older sent keys). The 30 days is an assumption.
- ASSUMED (medium) D-P03: migration 0200 starts a new block for the phone app (`BLOCK_STARTS` gains 200, blocks end at 220). The next free number after 0190 would be 0191, the venue finder's block.
- Small D-P04: each notification is claimed once per event and key (`table:<matchId>:<table>`, `promoted:<registrationId>`) in `push_sent`, in the database, so two saves at once or the same copy saved again send it once. A match moved to another table is a new key, so the players hear of the new table.
- Small D-P05: request limits for the token route: 20 calls a minute per caller per event, 200 a day per caller, counted after the body's shape and before the database (a malformed call costs no write). A venue's wifi is one caller, so the minute limit leaves room for a room of phones signing up.
- Small D-P06: nobody reads or writes `push_tokens` or `push_sent` directly: row level security with no policy, every grant revoked from anon, authenticated, service_role and runout_server. runout_server runs the five `server_push_*` functions only, each security definer with an empty search path. The route's log line keeps its shape (method, route, status, ms, request id, event id) and error reports hold a kind and a code only: never a code, a token or a sign-up id.
- Small D-P07: `server_push_token_put` takes the event row (key share) before the sign-up row (share), the order a save and `cancel_signup` use, so it never waits on a save while holding a sign-up a save may change. A put racing a cancel of the same sign-up either saves first (and the cancel's trigger deletes the token) or finds the sign-up withdrawn and answers 404; the race test runs it 20 times.
- Small D-P08: a code that matches no live sign-up of the event is 404 `not-found` with `fields: [{ path: "code" }]`, so the app can tell it from "no such route". A `DELETE` answers 200 `{ deleted: false }` when there was nothing to delete, so a retry is safe.

## Not done here

The sender, the two triggers and the wiring in `route.ts` are ph8-2. The phone side is ph8-3. Push stays off everywhere until the lead sets `RUNOUT_PUSH=on` (route.ts builds the push store only then); with it off the route answers 503 use-legacy.
