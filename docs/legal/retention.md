# Retention and data minimisation rules (DRAFT for lawyer review)

> DRAFT, 2026-12-17, Accounts area (decision record D-A, D-A04 and D-A09). The numbers live in code; change them here and there together.

| Data | Kept for | How it is removed | Where the rule lives |
|---|---|---|---|
| Account (display name), roles, links to players, consent history | Until the person deletes the account | `server_account_delete` removes them at once (foreign keys cascade) | migration 0100 |
| Sign-in (email, password hash, sessions, identities) | Until the account is deleted | Same transaction deletes the `auth.users` row; if the database refuses, the id goes on `account_deletions` for a service job | migration 0100 |
| Deletion queue (`account_deletions`: an auth user id and when) | Until the auth user is gone, at most 30 days | Each retention run (`server_audit_purge`, same daily job or admin call) retries the auth user delete and drops finished rows; after 30 days drops the rest with an `account.deletion_unfinished` audit entry for an admin to finish in Supabase | `RETENTION_DAYS.deletionQueue`, migration 0100 |
| Audit log | 2 years (730 days) | `server_audit_purge`, daily at 03:17 UTC by pg_cron where the project has it (migration 0101), or an admin's `POST /api/v1/admin/audit/purge` | `RETENTION_DAYS.auditLog` in `packages/domain/src/accounts.ts`; migration 0101 |
| Data export | Never stored | Built per request, sent with `no-store` | `packages/api/src/server/account-handle.ts` |
| Request-limit counters (hashed address or user) | About an hour after their window | Swept a few rows per request | migration 0013 |
| Event sign-ups (name, phone, email, Fargo) | With the event (open question 1 in the privacy notice) | Deleted with the event | migrations 0002, 0010 |
| Team sign-up requests (team name; captain's name, phone and optional email; each teammate's name and skill level, typed by the captain). Kept so the director can contact the captain and add the team. Only the event's director sees the phone, email and players (`load_team_requests` needs the director's key), on the web or on the phone app's Sign-ups tab, which holds the request list in memory only and never stores it on the device (a team the director adds goes into the event copy the phone keeps for director mode, captain's phone and email included, as for any added team); the public page shows only the names of teams still waiting. A team the director adds is copied into the event's private copy, captain's phone and email included (the public copy strips contacts) | With the event. **Retention period after the event: proposed, waiting on Sunny** (no rule today; review suggested a purge 90 days after the event date; open question 1 in the privacy notice) | Deleted with the event: `delete_event` removes the event row, and `team_requests` and `team_signup_settings` go with it (`on delete cascade`). A declined request is kept, so the director can restore it. Account deletion does not touch them: a team request is never linked to an account, the same as an unlinked player sign-up | migrations 0226, 0010 |

## Minimisation rules for new code

- An account holds a display name, nothing else personal. Email stays in Supabase Auth. No phone, address or birth date on an account.
- The audit log holds ids, role names, document versions, counts and the names of fields a director corrected on a sign-up or a team request (`signup.updated`, `team_request.updated`, migration 0230). Never a name, an email, a phone or free text someone typed, and never the old or the new value of a corrected field.
- Logs (request logs, Sentry) hold route patterns, statuses and request ids. Never a token, a user id, a code or a body. Sentry strips URL fragments, where sign-in links carry their tokens.
- A new kind of personal data needs a row in this table and in the privacy notice in the same pull request.
