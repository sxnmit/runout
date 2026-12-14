# 0006: Business logic moves out of the database into the repo

- **id:** 0006
- **date:** 2026-12-14
- **role:** Engineer (repo copy of Sunny's ADR 0006 in Notion; slice 1 notes added)
- **type:** decision
- **size:** major (the ADR itself, accepted by Sunny); the slice 1, slice 2 and slice 3A notes below are small or medium as marked
- **status:** accepted for the ADR; the slice 1 notes merged with #189; the slice 2 notes merged with #212 (ticket #211); the slice 3A notes are proposed with ticket #215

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

How a refusal shows: every save answers 503 `unavailable` (the browser keeps the change and retries; it never falls back on a 503), and Sentry gets `api PUT /api/v1/events/:id: unavailable <code>` with one of these codes:

- `28P01`: wrong password for `runout_server` (or the role has no login yet).
- `28000`: the role may not log in this way (for example `pg_hba` or the pooler's own rules).
- `XX000` with "Tenant or user not found": Supavisor does not know the user. Usually the user is not written as `runout_server.<project ref>`, or the pooler does not accept custom roles: this is the case for the fallbacks above.

A server that offers no TLS is answered the same way: 503 `unavailable`, with `SSL_NOT_SUPPORTED` in Sentry (the server always asks for TLS; see "Changes after the second review").

A malformed `RUNOUT_DATABASE_URL` (for example an unescaped `#`, space, `[`, `@` or a stray `%` in the password, or no user) is not a refusal: the server logs once that the variable "is not a valid connection string" and answers `use-legacy`, so the app saves the old way until the value is fixed.

### Choices (small unless marked)

- `postgres` ^4.3, with `prepare: false` for the transaction pooler (was 3.4.11; changed after Backend QA, see "Changes after review" below).
- The key check (`sameKey`) is a plain constant-time compare in `packages/domain`, so the domain package stays free of Node APIs.
- Server-only imports are guarded by the `server-only` package in `packages/db/src/server.ts` (Next.js refuses a client bundle that reaches it, even through another module) and by an ESLint rule for direct imports. Node runs the package tests with `--conditions=react-server` for it.
- The size limit counts the request body's UTF-8 bytes, now 265,000 (see "Changes after the second review").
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

## Changes after review (PR #189)

The Reviewer and Backend QA asked for these on the first head. Small unless marked.

- **Wrong key before the lock.** The store reads the key hash without a lock first and answers a wrong key at once; the check runs again under the lock. A caller without the key can no longer queue on, or hold up, the director's row lock. Parity with `save_tournament`, which also compares the key before locking.
- **medium: postgres 4.3.** With 3.4.11 and `max: 1`, a connection that dropped mid-save left the instance's only slot dead until restart. 4.3 reconnects on the next save. What changed in 4.x that could touch us: parameter types are decided by the server (we cast every parameter in SQL, so nothing changes), the package is ESM only (fine on Node 22 and in Next), `sql.array()` is gone (unused), and transactions are stricter (we use only `sql.begin`). All tests and the Postgres 16 races pass unchanged.
- **medium: a 6-second time limit on each save's transaction.** The database's statement and lock timeouts cannot fire when the database or the network goes silent. Past 6 seconds the server ends that connection, answers 503 `unavailable`, and the next save opens a new connection. A legitimate save ends well inside it: the lock wait is capped at 2 seconds. This is our own timer rather than postgres.js's `query_timeout`: that one first sends a cancel through the database and waits up to `cancel_timeout` for it, and starts its clock per statement, so the total is longer and harder to bound. Ours bounds the whole transaction, including the wait for the instance's one connection.
- **medium: the same `Idempotency-Key` with a different body is refused with 422 `save-id-reused`, never answered 200.** Chosen over only clearing the save id on the client, because it holds for every client (the mobile app and the MCP server come later). The server stores the SHA-256 of the request body in `tournament_keys.last_save_hash` (0012, additive) and a replay must match it. The web app also gives a copy changed on load (an upgrade of an old shape) a new save id, so it never sends a reused id itself; the browser shows the 422 message once, and the next change gets a new id.
- **medium: the size limit is now 275,000 bytes of body, to stay inside `save_tournament`'s cap.** That cap is 400,000 bytes of `pg_column_size` per copy, and jsonb is about 1.45 times the JSON text for tournaments of 32 to 512 players. So anything the route takes would also save through the old function if the route were turned off. A 512-player tournament played to the end is 213,000 bytes of body, so no real event comes near either limit. (Lowered to 265,000 after the second review, below.)
- `runout_server` can update only the columns a save writes: `tournaments (state, rev, updated_at)` and `tournament_keys (private, last_save_id, last_save_hash)`. It still reads and inserts whole rows and deletes nothing.
- Auth and pooler refusals (`28P01`, `28000`, Supavisor's `XX000` "Tenant or user not found") are 503 `unavailable`, not 500 (see "Fallback" above).
- Sentry gets a fixed kind (`unavailable` or `internal`) and the error's code, never the error's class name, which minifying turns into a letter.
- A malformed `RUNOUT_DATABASE_URL` never throws when the route loads and is never logged: one fixed line, then `use-legacy`.
- The `Bearer` scheme is matched in any case. A body not sent as `application/json` is 415 `unsupported-media-type`.
- 0012 depends on none of 0007 to 0011 (the Reviewer checked), so staging can take it before or after them. `WAITING_FOR` in `migrationOrder` stays until they merge.

## Changes after the second review (PR #189)

The Reviewer asked for these on head `1a67f63`. Small unless marked.

- **medium: TLS is required unless a local URL turns it off.** postgres.js 4.3 connects without TLS unless told otherwise, so a connection string copied without `?sslmode=require` would have sent the login and every save in plain text. A URL with no `sslmode` now connects with `ssl: "require"`. An explicit `require`, `verify-ca` or `verify-full` is passed on (`verify-ca` as `verify-full`, since postgres.js has no `verify-ca`). `disable`, `allow` and `prefer` can fall back to plain text, so they are honoured only when every host in the authority (after the `@`) is `localhost`, `127.0.0.1` or `::1`, and the query sets no host (see the third review, below). For any other host the string is refused, the server logs one fixed line and answers `use-legacy`. Chosen over silently upgrading to `require`: the person who set `sslmode=disable` on a remote host made a mistake, and a refusal shows it in the log the first time instead of hiding it. `require` encrypts but does not check the server's certificate, like `psql`; `verify-full` needs Supabase's CA certificate as `sslrootcert` and is left as a later hardening step. A server that offers no TLS is 503 `unavailable` (`SSL_NOT_SUPPORTED`), like a refused login. Driver options passed as an object (the race tests' Unix socket) are unchanged.
- **The user and password are read the way postgres.js reads them:** everything before the last `@` of the authority, split at the first `:`, and the server passes that user and password to the driver itself, so the login that was checked is the login used. A string with no user is not valid (postgres.js would otherwise fall back to `PGUSER` or the operating system's user).
- **`idle_in_transaction_session_timeout` 10 s, per transaction.** A server instance that freezes or vanishes mid-save would otherwise hold the event's row lock until the database notices the dead connection. It is set per transaction beside the statement and lock timeouts (now one `set_config(..., true)` call for all three, the same as `set local`, see below), not as a startup parameter: through Supabase's transaction pooler a startup parameter applies to the pooler's session, not to whichever backend runs our transaction, so it would not take effect. A backend ended this way (`25P03`) is 503 `unavailable`.
- **Reconnect backoff capped at about 1 s** (postgres.js's own curve and jitter, capped at 1 s instead of 20). A save waits at most 6 s, so a longer pause only turns the next saves into 503s after the database is back.
- **The size limit is now 265,000 bytes of body** (was 275,000). At the measured 1.44 to 1.45 times, 275,000 bytes of body is about 398,750 bytes of jsonb, 1,250 under `save_tournament`'s 400,000 cap. 265,000 is about 384,000, leaving about 4% for a tournament whose ratio runs higher than the ones measured. The largest real event (512 players, played to the end) is 213,000 bytes, still well under.
- **Setting the password:** the README now says to use psql's `\password`, which hashes the password on the client, instead of `alter role ... password '...'`, which puts it in the statement, the log and the SQL editor's history.
- **`runout-dev`'s scope:** `RUNOUT_DATABASE_URL` is Preview-scoped on `runout-dev`, which works because `dev` is not that project's Production Branch. If the Production Branch is ever set to `dev`, the variable has to move to the Production scope in the same change, or the route quietly goes back to `use-legacy`. Noted in the README.

## Changes after the third review (PR #189)

The Reviewer asked for the first on head `c6178c5`; Backend QA raised the rest. Small unless marked.

- **medium: a query that sets the host, port, login or database makes the string invalid.** postgres.js 4.3 reads `host`, `port`, `user`, `password` and `dbname` from the query before the authority (libpq also reads `hostaddr`), so `postgres://u:p@localhost:5432/postgres?sslmode=disable&host=db.example.com` passed the "TLS off only on this machine" check and reached db.example.com in plain text. A string whose query has any of `host`, `hostaddr`, `port`, `user`, `password` or `dbname` is now not valid: the route answers `use-legacy` and logs the fixed "not a valid connection string" line. Chosen over passing the parsed host to the driver ourselves, which loses a written port such as 6543, and over checking the query host too, which would keep two places that say where the server connects. Nobody needs these parameters: the authority holds all of them. Names are matched as the drivers read them (lower case, after the query is decoded).
- **`sslrootcert` with no `sslmode` is `verify-full`,** as libpq does, instead of `require` (which ignored the certificate and, with `sslrootcert=system`, overrode postgres.js's own `verify-full`).
- **More setup mistakes are 503 `unavailable`, not 500 `internal`:** certificate failures under `verify-full` (Node's `DEPTH_ZERO_SELF_SIGNED_CERT`, `SELF_SIGNED_CERT_IN_CHAIN`, `UNABLE_TO_GET_ISSUER_CERT`, `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `ERR_TLS_CERT_ALTNAME_INVALID`, `CERT_HAS_EXPIRED`, `CERT_NOT_YET_VALID`, `CERT_UNTRUSTED`), a database that does not exist (`3D000`) and `EAFNOSUPPORT`, like `SSL_NOT_SUPPORTED` and a refused login.
- **The three per-transaction limits are one statement:** `select set_config('statement_timeout', '3s', true), set_config('lock_timeout', '2s', true), set_config('idle_in_transaction_session_timeout', '10s', true)`. `true` makes each local to the transaction, as `set local` did, and the values are unchanged; it saves two round trips per save.

## Slice 2 notes (load the director's copy, #211)

Two routes replace `load_event`, `load_private` and the direct `select rev from tournaments` in `fetchRev`: `GET /api/v1/events/:id` (director) and `GET /api/v1/events/:id/rev` (anyone). The rule for which stored shapes load is `directorCopy` in `packages/domain/src/load.ts`; the use case is `packages/api/src/server/load-event.ts`; the reads are `loadEvent` and `readRev` in `packages/db/src/store.ts`. No migration: 0012 already grants `runout_server` select on both tables.

### Deviations from the plan

- **medium: no wrong-key rate limit on the load route, because none exists yet** (added in slice 3A, see "Slice 3A notes" below). The plan and the ticket say the load route takes "the same wrong-key limit" as the save. Slice 1 shipped without one (its pull request says so: it needs slice 3's `api_limits` table), so there is nothing to reuse, and adding the table here would be a migration, which this slice was told not to add. What the load route does instead: the key is parsed before any database call (401 `no-key`), and a wrong key is answered from the key hash alone, without reading either copy, so a guess costs one indexed read and returns nothing. When slice 3 adds the limit it should cover `GET /events/:id` exactly as it covers `PUT`: same bucket (event and caller), same 10 a minute.
- **medium: a row with no usable director copy is 200 with `event: null`, the reason and the revision, not an error.** The plan names the shapes (private copy, public-only legacy copy, wrong kind, unreadable) but not the answer. The app needs the revision even then: settling a copy stored on the device before revisions existed (`settleLegacyCopy` in `use-event.ts`) keeps its own copy and saves it on top at that revision when the database holds nothing usable, exactly as it does with `load_event`'s answer today. An error code would have lost the revision or needed a new code. `unusable` is `no-director-copy`, `wrong-kind` or `unreadable`. The public copy is never sent on this route.

### Choices (small unless marked)

- **medium: `GET /events/:id/rev` needs no key and ignores one if sent.** The number is already readable by anyone with the public key (`select rev from tournaments`), the plan's route table says "Anyone", and the answer may be served from Vercel's edge, where no key could be checked anyway (Next's own guide: cache only what is safe to serve to anyone with the URL). It answers `{rev}` and nothing else: no copy, no name, no key hash, and `null` for an event never saved (also readable today). Revisit at slice 14, when `anon` loses `select` on `tournaments`: the number stays public by design there too, as the "changed" ping carries it.
- **The edge cache:** a successful `/rev` answer is `Cache-Control: public, max-age=0, s-maxage=2`: shared caches may answer it for 2 seconds, browsers ask again every time. No `stale-while-revalidate`, which would let the edge serve a number older than 2 seconds. Every other answer, refusals and 503s included, is `no-store`. The browser asks for `/rev` with the default cache mode, not `no-store`: the Fetch standard adds `Cache-Control: no-cache` and `Pragma: no-cache` to a `no-store` request, which a CDN may take as "skip your copy".
- **small: `/rev` refuses any query string the handler sees** (400 `invalid`, `no-store`, before any database call): the edge caches by the full address, so `?x=1` would skip its copy and turn every request into a database call on the server's one connection. The app never sends one. Next.js drops an empty query before the handler sees it, though, so `/rev?`, `/rev?&`, `/rev?&&` and the like reach the handler as the plain address and are answered, even if the edge keys them as other addresses (Backend QA on #212, issue #213). Slice 3A bounds their database reads with a per-instance memo instead (see "Slice 3A notes").
- **An unknown id and a wrong key get the same 403 `wrong-key`,** with the same message, as `load_event` gives, so the director route does not say which events exist. An event row with no key row is the same.
- **The key is read first, then both copies and the revision in one statement**, inside one transaction with the save's limits (3 s statement, 2 s lock, 10 s idle, 6 s overall). One statement is one snapshot, and a save writes the copy and the revision in one transaction, so a load can never pair a newer revision with an older copy. The Postgres 16 race test checks this with 20 connections loading during 20 saves, and fails when the copy and the revision are read in two statements (checked by putting that back).
- **A load takes no lock,** so it never waits on a save and never holds one up (race test: a load, a revision read and a wrong key all answer at once while another connection holds the event's row lock).
- **What loads is what a save would take back:** after `upgrade`, the copy must pass `checkSnapshot`, the save's own check (its id is the event's, a full director's copy, its lists are lists). So an event from an old version opens once and saves through the route. This is stricter than the app's own check for corrupt rows only (a public copy stored as the private one, a copy with another event's id, a lives copy in an unknown format): those now answer `event: null` with `unreadable` where the app used to open them and fail later. One side effect: a device holding a copy saved before revisions existed settles it against that answer (`settleLegacyCopy` in `use-event.ts`), and with no usable copy to compare it saves its own local copy on top at the stored revision, where the old app compared `updatedAt` first and could have adopted the stored copy. Acceptable: it affects corrupt rows only, and the device's copy is the readable one.
- **"Wrong kind" means a kind this version does not know** (anything but a lives tournament, which has no `kind`, or `"team"`). Whether the event's kind matches the screen (`/t/` for lives, `/team/` for team events) stays the app's check, as today: the route does not know which screen asked, and a `?kind=` parameter would add surface nobody else needs.
- **A team event's public copy alone never loads,** as in the app today: it has no contacts or payments. A lives copy published whole by format 1 or 2 (before private copies) does, upgraded with its derived seed.
- **The app's fallback for loads is wider than for saves, as the ticket asks:** it tries `load_event` (or the direct `select rev`) when the server answers `use-legacy` (404, 405, 501, 503 `use-legacy`) and also when it gives no clear answer (offline, timeout, 503 `unavailable`, 5xx). A load changes nothing, so trying the other path cannot do anything twice. For the director load, a 400, 401 or 403 is final: the old function would refuse the same key. `/rev` falls back to the direct `select rev` on any refusal, including its 400 for a query string, which the app never sends. After `use-legacy` from any route the app uses the old functions for 10 minutes, saves and loads alike (one shared pause).
- **Load messages never say "Nothing was saved."** A 503 or 500 on a `GET` says only that the database could not be reached or that something went wrong.
- **Browser test:** the new journey in `apps/events/e2e/cloud.spec.ts` (a second device opens and follows through the routes, and never calls `load_event`, `load_private`, `select rev` or `save_tournament`) runs against a stand-in for the routes in `e2e/fake-db.ts`, not the real handler: the in-process PGlite store for browser tests (plan, section 5, `RUNOUT_E2E=1`) does not exist yet. The real handler's rules are covered by `packages/api/tests/load.test.ts` and the races. The slice's exit check ("the two-device journey green in browser tests on the real handler") needs that store first.

## Slice 3A notes (request limits, #215)

The project lead split slice 3 in two (**medium**, the lead's: smaller pieces so review and QA can stress-test each). Part A, here, adds the request limits for the routes that exist; part B (the public sign-up through the server, replacing `register_player` and `signup_info`) comes later and adds its own buckets on the same table. Migration `0013_api_limits.sql` adds the counter table `api_limits (bucket, window_start, window_end, count)`, primary key `(bucket, window_start)`, row security on with one policy, for `runout_server` only, and no grant or policy for `anon` or `authenticated`. The server may select, insert and delete rows and update only `count`. The numbers are in `packages/api/src/server/limit-numbers.ts`, the rules in `limits.ts` and `rev-memo.ts`, the statements in `packages/db/src/store.ts` (`limit`, and `count` inside a save's transaction).

| What | Bucket | Limit |
| --- | --- | --- |
| New event (first save of a new id) | `create-hour:<caller>`, `create-day:<caller>` | 10 an hour, 30 a day |
| Save | `save:<event>` | 120 a minute |
| Wrong director key, `GET` and `PUT /events/:id` | `wrong-key:<event>:<caller>`, then `key-block:<event>:<caller>` | 10 a minute, then 5 minutes of 429 |

### Decisions (small unless marked)

- **medium: without `RUNOUT_LIMITS_SECRET` (or with one shorter than 32 characters), every `/api/v1` route answers 503 `use-legacy`,** exactly as without `RUNOUT_DATABASE_URL`, and the server logs one fixed line, never the value. The server path is never open without its limits, and the app keeps saving and loading the old way, which works as before. Chosen over running without limits (not safe) and over a random secret per instance (each instance would hash one address differently, so counts would split across instances). Consequence: once this merges, `runout-dev`'s `dev` deployment goes back to the old path until the secret is set there (Preview scope, beside `RUNOUT_DATABASE_URL`). `/rev` needs no caller, but follows the same switch so there is one rule.
- **medium: during the 5-minute block, every request from that caller on that event is refused, with any key, the right one included.** If the right key still worked, a blocked caller would get 429 for a wrong guess and 200 for the right one, so the block would stop nothing. The cost: someone on the same connection as the director (venue wifi) who sends 10 wrong keys holds that event's server path off for that connection for 5 minutes at a time. The director's device keeps every change and saves when the block ends, a load falls back to `load_event` until slice 2's close-out, and another connection (a phone on mobile data) is not affected. Revisit before the close-outs remove the fallback.
- **medium: the 10th wrong key in a minute is still answered 403 and starts the block; the 11th request is the first 429.** That is "10 a minute, then 429 for 5 minutes". The block runs 5 minutes from that 10th wrong key and is not extended by requests during it (they are refused before the key is read, so they are not counted). A wrong key is counted in its own short transaction after the key check; an unknown id on `GET` counts like a wrong key, since the answer is the same.
- **medium: saves and new events are counted only once the key is right, inside the save's transaction and after its write.** Someone without the key cannot use up an event's 120 saves (they meet the wrong-key limit instead). A stale save, a replay and a reused save id are counted: they come from a key holder. When a count passes its limit the save's write and its counts are rolled back together, so **a refused save or new event is not counted**. Chosen because the web app retries a save it got no clear answer to on every follow round: if refused tries counted, one new event refused at its hour's limit would use up the caller's day. It also keeps the old answer when two first saves of one id race: the loser's insert fails before anything is counted, and it is told "wrong key" as before (Postgres 16 race test). A save that is over its limit still does its write before the rollback; only a key holder can make one.
- **medium: `/rev` is bounded by a memo in each server instance, not by a per-caller bucket** (#213). Each instance reuses an event's revision for 1 second and lets requests that arrive while a read runs share it, so its reads per event are at most about one a second, whatever the address (`/rev?&` included). A per-caller bucket in `api_limits` would turn every `/rev` read, which the follow loop makes every 5 seconds per open screen, into a database write, the opposite of what #213 asks. A save through the same instance forgets its memo, so that instance answers the new revision at once; another instance may answer up to 1 second late, plus the edge's 2 seconds, inside the follow loop's 5. A failed read is never remembered. One instance remembers at most 5,000 events, dropping the oldest. Not covered: a stream of different unknown ids still costs one read each, as before; floods of that kind are for Vercel's firewall.
- **medium: the caller is the address Vercel reports:** `x-real-ip`, else the first entry of `x-forwarded-for`. This assumes Vercel sets both itself and drops a value the client sent (its documentation says so); Backend QA can confirm on `runout-dev` once the secret is set. An IPv6 address counts by its /64 network (a home or phone gets a whole /64 and can change the rest at will), an IPv4 address written as IPv6 (`::ffff:a.b.c.d`) as that IPv4 address, and requests with no address share one caller, `unknown` (only outside Vercel, such as tests and local runs).
- **medium: the web app is unchanged.** It already reads a 429 as "no clear answer" (`client.ts`, and its test): a save stays on the device and is tried again on the next round (the sync dot shows offline meanwhile), a load falls back to `load_event`. So no wording a director sees changes in this slice; the 429's message is there for clients that show it (the mobile app and the MCP server, later). A follow-up could show it in the web app and wait for `Retry-After`.
- The caller is stored as HMAC-SHA-256 of that key with the secret, base64url (43 characters). The address is never written, logged or sent to Sentry; the request log is unchanged.
- Windows are fixed and aligned to UTC (a minute at :00 seconds, an hour at :00, a day at midnight UTC). A burst across a boundary can get up to twice a minute's or an hour's limit in a short span; the day's limit still caps new events at 30.
- `Retry-After` is the whole seconds until the window (or block) that frees up last ends, at least 1. The message says the wait in words ("in a minute", "in 23 minutes", "in 3 hours"). A 429 is `no-store` like every refusal.
- Clean-up: every `GET` and `PUT /events/:id` first makes one small statement that reads the caller's block for that event and deletes up to 100 rows whose window ended more than an hour ago (`for update skip locked`, so two requests never wait on each other's clean-up). `window_end` is stored so the clean-up knows when a row ended. No scheduled job, no extension.
- Each `GET` and `PUT /events/:id` makes one more short transaction than before (that check); a wrong key makes one more (its count), and the 10th one more again (the block).
- One statement adds to each counter (`insert ... on conflict do update set count = count + 1 returning count`): the row lock makes parallel requests count one after the other. PGlite (100 at once) and Postgres 16 (200 from 20 connections; 130 saves of one event from 20 connections: 119 judged, 11 refused, counter 120) show no lost update.
- The secret's minimum length is 32 characters.
- Part of #117 for the server path only: one caller is held to 10 new events an hour and 30 a day. Not done here: `save_tournament` still creates events with no limit until slice 1's close-out revokes it, and #117's smaller size caps and takedown path are still open.

## Links

- Notion: ADR 0006 and "Logic migration plan"
- Migration `0012_server_role.sql`, `packages/domain/src/save.ts`, `packages/domain/src/load.ts`, `packages/api/src/server/`, `packages/db/src/server.ts`, `packages/db/src/store.ts`
