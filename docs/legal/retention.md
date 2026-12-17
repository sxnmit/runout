# Retention and data minimisation rules (DRAFT for lawyer review)

> DRAFT, 2026-12-17, Accounts area (decision 0033, D-A04). The numbers live in code; change them here and there together.

| Data | Kept for | How it is removed | Where the rule lives |
|---|---|---|---|
| Account (display name), roles, links to players, consent history | Until the person deletes the account | `server_account_delete` removes them at once (foreign keys cascade) | migration 0100 |
| Sign-in (email, password hash, sessions, identities) | Until the account is deleted | Same transaction deletes the `auth.users` row; if the database refuses, the id goes on `account_deletions` for a service job | migration 0100 |
| Audit log | 2 years (730 days) | `server_audit_purge`, daily at 03:17 UTC by pg_cron where the project has it (migration 0101), or an admin's `POST /api/v1/admin/audit/purge` | `RETENTION_DAYS.auditLog` in `packages/domain/src/accounts.ts`; migration 0101 |
| Data export | Never stored | Built per request, sent with `no-store` | `packages/api/src/server/account-handle.ts` |
| Request-limit counters (hashed address or user) | About an hour after their window | Swept a few rows per request | migration 0013 |
| Event sign-ups (name, phone, email, Fargo) | With the event (open question 1 in the privacy notice) | Deleted with the event | migrations 0002, 0010 |

## Minimisation rules for new code

- An account holds a display name, nothing else personal. Email stays in Supabase Auth. No phone, address or birth date on an account.
- The audit log holds ids, role names, document versions and counts. Never a name, an email, a phone or free text someone typed.
- Logs (request logs, Sentry) hold route patterns, statuses and request ids. Never a token, a user id, a code or a body. Sentry strips URL fragments, where sign-in links carry their tokens.
- A new kind of personal data needs a row in this table and in the privacy notice in the same pull request.
