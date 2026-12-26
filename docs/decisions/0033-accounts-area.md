# 0033 Player accounts: data model, roles and what stays in Supabase Auth

| Field | Value |
|---|---|
| id | 0033 (Accounts area records D-A01 to D-A10) |
| date | 2026-12-17 |
| role | Engineer (Team A, Accounts) |
| type | decision |
| size | medium (assumed, Sunny informed in the wave report) |
| status | proposed |

## Context

Sunny's Dec 17 scope adds player accounts, roles, privacy compliance (PIPEDA, Quebec Law 25) and an audit log. Supabase Auth on staging already gives sign-up, sessions, reset and magic links; Runout needs a profile, roles, links to the players a sign-up made, consent records, deletion and export.

## Decisions

- **D-A01 (medium) Auth stays Supabase's; the account is a profile on top.** `public.accounts` is keyed by the auth user's id and holds a display name only. The email stays in Supabase Auth; no phone, address or birth date is stored on the account (data minimisation). Every write goes through the server (`runout_server` and migration 0100's `server_account_*` functions); a signed-in user can only read their own rows through row security.
- **D-A02 (medium) Roles: player for everyone, plus granted director, venue_staff, admin.** One role-by-action table in `packages/domain/src/accounts.ts`. Only an admin grants or takes away roles, and Runout always keeps one admin (a trigger and the server both check). venue_staff is an account-level flag; who works at which venue, and as what, stays in each venue's own staff list (0005). The first admin is set by hand on staging with one SQL line (`insert into public.account_roles (user_id, role) values ('<id>', 'admin')`).
- **D-A03 (medium) Linking an account to a player proves it with the sign-up's private code** (0011's `signup_codes`): only the device that signed up holds it. A phone number proves nothing (anyone can type one) and texting a code is Sunny's step later. One account per player record; a clash says to ask the event's director.
- **D-A04 (medium) Retention:** the account, its consent history and links last until the person deletes the account, then go at once. The audit log keeps ids and role names only (never a name or contact detail) for 2 years, then `server_audit_purge` removes older entries: daily by pg_cron where the project has it (migration 0101), or by an admin's purge route. Rules: `docs/legal/retention.md`. Exports are built on request, never stored. Awaiting a lawyer with the privacy notice.
- **D-A05 (medium) Deleting an account leaves the player records** a sign-up made (they belong to the events they played in and their directors), unlinked. The auth user is deleted in the same transaction; on a database where the migration owner may not delete from `auth.users`, the id goes on `account_deletions` for a service job instead. Open legal question for the lawyer: whether a deletion request should also blank the name and phone on past sign-ups.
- **D-A06 (small) Consent:** terms and privacy are required and recorded with their document version; marketing is optional and starts off (Law 25 privacy by default). A new document version asks again (`needsConsent`). A yes records the version the person was shown: the account reply names each current version (`versions`), the web and phone send it back with the yes, and the server records it only while it is current, otherwise it refuses with nothing written (409 `conflict` on `version`) and the app shows the new one (Dec 26, PR 405 review). Withdrawing terms or privacy is deleting the account.
- **D-A07 (small) Migration numbers from 0100 come in blocks of 20, one per area** (`packages/db/src/local.ts` `migrationOrder`): no gaps inside a block, and a block may be missing while its area builds.
- **D-A08 (small) The accounts part of the store sits in its own file** (`packages/db/src/accounts-store.ts`) as an optional `Store.accounts`, so other areas' store changes don't collide with it and stand-in stores need not carry it.
- **D-A09 (medium, ASSUMED) The deletion queue empties itself.** `account_deletions` only fills on a database whose migration owner may not delete auth users. Each retention run (`server_audit_purge`: the daily job in 0101 or an admin) retries every queued auth user, drops rows whose auth user is gone, and after 30 days (`RETENTION_DAYS.deletionQueue`) drops the rest with an `account.deletion_unfinished` audit entry (the id only) so an admin finishes it in Supabase. Alternative: keep rows until done; rejected because the queue would hold ids forever with nobody looking.
- **D-A10 (medium, ASSUMED) The sign-in client is a permanent lint exception.** `apps/events/lib/auth.ts` talks to Supabase Auth from the browser (sign up, in, out, reset, emailed links), so `apps/events/eslint.config.mjs` lets that one file import `@supabase/*`, for auth only. It is a separate entry from the legacy list that #286 empties; `@runout/api`, server-only modules and package source files stay banned there.

## How to check

`packages/db/tests/accounts.test.ts` (row security, every function and guard), `packages/domain/tests/accounts.test.ts` (every cell of the role table).
