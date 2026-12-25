# 0041 Changing the sign-in email

| Field | Value |
|---|---|
| id | 0041 (records D-E01 to D-E07) |
| date | 2026-12-25 |
| role | Builder (agent/change-signin-email) |
| type | decision |
| size | medium (assumed, Sunny informed in the lead's report) |
| status | assumed |

## Context

The lead's remaining accounts scope includes "change sign-in email", on the web account page and the phone's Account screen. Rules from the brief: use Supabase Auth's own email change flow (never our own email sending), show the waiting address with a cancel, say plainly that nothing changes until it's confirmed, limit requests per account, audit them with ids only, and answer an address that another account has exactly like a sent one. Decision [0033](0033-accounts-area.md) keeps the email in Supabase Auth only (D-A01) and the audit log to ids (D-A04).

## Decisions

- **D-E01 (medium) The server sends the request to Supabase Auth, with the person's own token.** `POST /api/v1/account/email` checks the token, counts the request, writes the audit entry and then calls Supabase Auth's user endpoint (`PUT /auth/v1/user?redirect_to=<this site>/account`) exactly as supabase-js's `updateUser({ email })` does. Supabase sends the confirm link (to both addresses when secure email change is on) and swaps the address when it's opened. Why not the client calling Supabase directly: the limit and the audit would then only be advice. The server needs the project's publishable key (`RUNOUT_SUPABASE_ANON_KEY`, else the already-set `NEXT_PUBLIC_SUPABASE_ANON_KEY`); without it the routes answer use-legacy. Supabase's own endpoint stays reachable by anyone holding their own token, so Supabase's own email limits still apply on top of ours.
- **D-E02 (medium) Limits.** Per account: 5 requests an hour and 10 a day (`EMAIL_CHANGES_PER_HOUR`, `_PER_DAY`), counted before the body is read; and one request every 120 s (`EMAIL_CHANGE_SPACING_S`), checked inside 0233's `server_account_email_begin` under a per-account lock against both our last request and Supabase's last send. The spacing must stay at or above Supabase's per-user email interval (Auth, Rate limits; 60 s by default), or Supabase would refuse a quick second request to a free address but not to a taken one.
- **D-E03 (medium) Cancel clears Supabase Auth's email change fields.** Supabase Auth has no cancel. 0233's `server_account_email_cancel` blanks `email_change`, its two tokens, its confirm status and sent time on the user, and deletes the user's email-change rows in `auth.one_time_tokens` where that table exists, so both links stop working. A reset link in flight is left alone. Where the database won't let 0233's owner update `auth.users`, cancel answers 409 in plain words ("you can ignore the email") and changes nothing. A new request also replaces the waiting one (Supabase overwrites it).
- **D-E04 (medium) A taken address answers exactly like a sent one.** Same status, headers (but the request id), body (the typed address, shown as waiting), audit entry, and no faster than 1.5 s (`EMAIL_CHANGE_FLOOR_MS`), since Supabase answers a taken address at once but waits on the email for a free one. Supabase never marks a taken address as waiting, so the screen's waiting line comes from the device's own note (`runout.email-change`: account id, address, time) when Supabase has none, for up to a day (`emailView`); Supabase's own waiting change is also shown for a day only. What still differs: another device, or a direct call to Supabase's endpoint (which answers 422 for a taken address), and Supabase's project-wide email limit or its built-in email (which only reaches the project's team) refusing a free address.
- **D-E05 (small) An account is needed.** Requests and cancels need a Runout account (the audit subject); without one they answer 404 "Finish making your account first." The read works for any signed-in person.
- **D-E06 (small) Where the link comes back to.** `redirect_to` is the server's own origin plus `/account`, never a value from the request. On the phone the link opens the web account page (the app doesn't claim `/account`); the phone's card shows the new address on its next read.
- **D-E07 (small) The audit log's action check is widened by reading it.** 0233 reads the current `audit_log_action_check` and adds its two actions, so it keeps actions that other blocks added first in any order. A migration applied after it on staging that rewrites the list by hand must include `account.email_change_requested` and `account.email_change_cancelled`.

## How to check

`packages/db/tests/account-email.test.ts` (0233 on PGlite with Supabase Auth's columns), `packages/api/tests/account-email-routes.test.ts` (routes with a Supabase Auth stand-in, and the real call's shape with a fetch stand-in), `packages/domain/tests/email-change.test.ts` (shared rules and steps), `apps/events/tests/sign-in-email.test.ts` and `apps/mobile/tests/sign-in-email.test.ts` (the cards, pressed). No test sends a real email or reaches a real project.
