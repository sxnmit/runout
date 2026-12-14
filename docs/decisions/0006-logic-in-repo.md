# 0006: Business logic moves out of the database into the repo

- **id:** 0006
- **date:** 2026-12-14
- **role:** Engineer (repo copy of Sunny's ADR 0006 in Notion; slice 1 notes added)
- **type:** decision
- **size:** major (the ADR itself, accepted by Sunny); the slice 1 notes below are small or medium as marked
- **status:** accepted for the ADR; the slice 1 notes are proposed until the slice 1 pull request merges into `dev`

## Context

Today the rules for saving, signing up and reporting live in Postgres functions (`save_tournament` and friends) that the browser calls with the public anon key. They are hard to test, hard to review, and every rule change is a migration. The plan in Notion ("Logic migration plan") moves them one slice at a time.

## Decision

- Rules are pure TypeScript in `packages/domain`, with a unit test per rule.
- Use cases live in `@runout/api/server`, the request and reply shapes in `@runout/api/contract` (Zod), the browser's caller in `@runout/api/client`, and the database access in `@runout/db/server`.
- The app mounts them at `apps/events/app/api/v1/[...path]/route.ts`. The server reaches Postgres as its own role, `runout_server`, with a connection string in `RUNOUT_DATABASE_URL` (server only, never `NEXT_PUBLIC_`).
- Replies are `{data}` or `{error:{code,message,requestId,fields,rev?}}`, never cached, with an `x-request-id` header.
- Each slice keeps the old database path working until its close-out pull request, which revokes the old function after the exit check.

## Alternatives

- Keep the rules in SQL and add tests around them: still a migration per change, and the browser keeps writing with the anon key.
- Supabase Edge Functions: a second runtime and deploy path for the same team.

## Consequences

Rules can be read and tested like the rest of the app, and the anon key can lose write access once every slice is done. Until then two paths exist, and each slice has to prove they agree.

## Slice 1 notes (save an event)

### Fallback if the pooler refuses the custom role (assumption, medium)

The plan assumes `runout_server` can connect through Supabase's pooled connection (Supavisor, transaction mode, user written as `runout_server.<project ref>`). That is not checked yet. The connection lives in one small module, `packages/db/src/server.ts`. If the pooler refuses it, the fallbacks in order are: the session pooler or the direct connection with the same role (one connection per function instance, `max: 1`), or a thin compare-and-swap function that the server calls with the anon key.

### Choices (small unless marked)

- `postgres` 3.4.11 (the 3.x API the plan was written against), with `prepare: false` for the transaction pooler.
- The key check (`sameKey`) is a plain constant-time compare in `packages/domain`, so the domain package stays free of Node APIs.
- Server-only imports are guarded by an ESLint rule rather than the `server-only` package.
- The size limit counts the request body's UTF-8 bytes (400,000), not `pg_column_size`.
- A malformed event id is 400 `invalid`, not 404, so the browser does not mistake it for "no route" and fall back.
- A first save ignores `baseRev`, like `save_tournament`. An event row with no key row is answered 403 `wrong-key`.
- A lives event's `seed` must be a non-empty string.
- `migrationOrder` skips 0007 to 0011 while their pull requests are open (`WAITING_FOR` in `packages/db/src/local.ts`). Empty the list once they merge.
- After a `use-legacy` answer the browser saves through `save_tournament` for 10 minutes before trying the route again.
- The MCP server keeps saving through `save_tournament` until its own slice.
- **medium:** `lock_timeout` is 2 seconds, not the plan's 300 ms. `save_tournament` waits up to 3 seconds today, and a short timeout turned bursts of saves into 503s.
- **medium:** a retried save counts as a replay only when its `Idempotency-Key` matches the stored one and the stored revision is exactly `baseRev + 1`. Anything else is judged as a new save, so a save through the old function in between is never hidden.
- **medium:** the route is on when `RUNOUT_DATABASE_URL` is set. Without it the route answers 503 `use-legacy` and the app saves through `save_tournament` as before.
- **medium:** a 403 from the server now shows the server's message once instead of retrying silently.

## Links

- Notion: ADR 0006 and "Logic migration plan"
- Migration `0012_server_role.sql`, `packages/domain/src/save.ts`, `packages/api/src/server/`, `packages/db/src/server.ts`
