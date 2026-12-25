# Runout

Runout is a pool tournament and venue app. A director runs a tournament from their phone, and it keeps working with no signal: the director's device is the source of truth and changes publish when the connection comes back. Players sign up through a shared link, everyone follows a public live view on their phone, and a big-screen board shows the tables on the bar TV. A back office for pool halls (table time and bar tabs) is in progress.

What is built, what is next and what waits on a decision is in [Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf) in Notion.

## What it does today

**Lives tournaments** (`/t/<id>` for the director)

- Lives come from the Fargo chart (600+ 1, U600 2, U530 3, U460 4, U400 5), or the director sets them for a player with no rating. Lives can be changed by hand for corrections, rebuys and withdrawals.
- A fresh random draw every round, shown as a deck of cards being shuffled and dealt. The shuffle avoids rematches. With up to 20 players left, nobody meets the same player twice while there is a draw without a repeat. Bigger fields get far fewer repeats, though on a crowded night one may slip through. When a repeat can't be avoided, repeats are kept few, with back-to-back repeats avoided most. An odd field's bye still goes to someone with the fewest byes; among them, it goes to whoever sitting out helps avoid a rematch. Each tournament has a private seed fixed at creation, so a draw can't be re-rolled: undoing a result and entering it again deals the same draw.
- Matches are called to tables automatically. Tap the winner, confirm, and the loser drops a life. Undo covers mis-taps.
- Late players can join after the start; they sit out the round in play.
- Payouts: pot, house cut per player, and the 1st and 2nd split.

**Team events** (`/team/<id>` for the director): registration only so far. Roster size and a combined skill cap checked as you type, deposits and balances, a Money tab, and a public sign-up board. Captains, contacts, notes, payments and the budget never reach the public copy.

**For players**

- `/join/<id>`: player sign-up through a shared link, with a cap and a waitlist. A sign-up comes back with a private code kept on that phone and shown as the player's private link (`/join/<id>#c=<code>`), with which they can see or cancel their spot from any phone (`apps/events/lib/my-signup.ts`).
- `/live/<id>`: read-only live view.
- `/live/<id>/board`: the big-screen board for a bar TV, sized to read from across the room, with nothing to tap.

**Venue back office** (`apps/venue`): Floor, Tabs, Menu, Revenue and Admin pages exist as placeholders. The database side is further along: migration 0005 adds venues, staff and their access rules, 0006 adds table sessions and tabs, and the billing rules (table time, peak hours, business day, tax) are in `packages/domain/src/venue.ts`. The pages don't read that data yet.

## Repo layout

An npm workspaces monorepo run with Turborepo.

| Path | What it is |
|---|---|
| `apps/events` | The live Runout web app (Next.js): director screens, sign-up, live view and board. Local-first storage with an optional push to Supabase (`lib/store.ts`), shared event hooks (`lib/use-event.ts`, `lib/use-public-event.ts`), a service worker for offline reloads, Sentry, and the server routes (`app/api/v1/[...path]/route.ts`: saving an event, and loading the director's copy and its revision). |
| `apps/venue` | The venue back office (Next.js), early. Placeholder pages for each section in Runout's look, and the venue routes (`app/api/v1/[...path]/route.ts`: making a venue, its settings, invites and staff roles; slice 5, no screen calls them yet). Runs on port 3001. |
| `apps/mobile` | Phone app (Expo, React Native, Expo Router, NativeWind): tab shell with placeholder screens, live standings for one event, sign-in client. |
| `packages/domain` | Pure rules with no UI, storage or network: `engine.ts` (lives tournaments), `teams.ts` (team events), `board.ts` (what the big screen shows), `signup.ts` (sign-up checks, phone matching), `sync.ts` (following an event another device changes), `random.ts` (the cryptographic source for each event's seed and the director keys; the draws come from the seed), `venue.ts` (table time, peak hours, tax, checkout totals), `save.ts` and `access.ts` (when a save is accepted, and the director key), `venue-access.ts` (who may do what at a venue, invites, a venue's settings). |
| `packages/db` | The one Supabase migrations folder (`supabase/migrations`, 0001 to 0006, 0012 to 0014, 0016 and 0017), `src/local.ts`, which builds a local Postgres (PGlite) from it for tests, and the database tests. `src/server.ts` is the server's connection (`@runout/db/server`, server only), `src/store.ts` the locked reads and writes behind a save, a sign-up, the director's sign-up changes and venue access, and `src/cluster.ts` a throwaway real Postgres for the race tests. |
| `packages/api` | Typed actions over the database functions and the rules in `packages/domain`: read, create, load and save an event, sign-ups, start, report a result. Each takes a small `Db` client and answers in plain words. Used by the sign-up calls in `apps/events` and by the MCP server. `@runout/api/server` holds the server routes' use cases (server only), `@runout/api/contract` the request and reply shapes, and `@runout/api/client` the browser's caller. |
| `packages/mcp` | The `packages/api` actions as an MCP server over stdio, so an assistant can run a tournament for a director. Refuses any Supabase project but staging or a local one, and any key but a publishable one. |
| `packages/ui` | Runout's look for both web apps: the paper theme, its fonts, `Logo`, `ThemeToggle` and `ThemeInit`. |

## Stack, and why

- **Next.js 16 and React 19** for the web apps. This Next.js has breaking changes from older versions; read the guide in `node_modules/next/dist/docs/` before writing code (see AGENTS.md).
- **Supabase Postgres** for the shared copy of each event, sign-ups and the venue schema. The app reaches it with the publishable key through database functions and row-level security.
- **npm workspaces and Turborepo** so the apps share `packages/domain`, `packages/api` and `packages/ui`, and lint, type-check and tests run across all of them in one command.
- **PGlite** to run the real migrations on an in-process Postgres in tests, so nothing touches a hosted database.
- **Playwright** for browser tests of every flow, the screenshots in pull requests, and the QA walk-through of each pull request (with `@axe-core/playwright` for accessibility).
- **Expo** for the native app, sharing rules with the web through `packages/domain`.
- **Sentry** for errors, traces and logs in `apps/events`, off until a DSN is set, with player names, phones and director keys kept out.
- **Vercel** for hosting, two branches only: the `runout-dev` project builds `dev` against the staging Supabase project, so Sunny can see what is on `dev`, and the live `runout` project builds only `main`. Pull requests get no Vercel preview; GitHub Actions builds and walks through each one instead (see Tests and QA).

## Run it locally

Node 22.18 or newer (`engines` in `package.json`; CI uses Node 22). From the repo root:

```bash
npm ci
npm run dev          # apps/events on http://localhost:3000
npm run dev:venue    # apps/venue on http://localhost:3001
```

The mobile app (Expo Router, NativeWind and React Native Reusables components on the design kit in `packages/ui`):

```bash
cd apps/mobile
cp .env.example .env               # optional: without it the app runs, with no live data or sign-in
npx expo start                     # scan the QR code with a development build or Expo Go; w opens the web build
npx expo export --platform web     # the web build, into apps/mobile/dist (also `npm run build`)
npx expo serve                     # serves that build on localhost
```

Tabs: Home, Events, News, Me. On Events, type an event id or paste its live link. Links to `/live/<id>`, `/join/<id>` (the sign-up QR code) and `/leagues/team/join` open the app's own screens (`lib/links.ts`, `app.json`). Me > My sign-ups (`/me/signups`) lists the sign-ups saved on this phone and checks each one when the screen opens or on pull to refresh (`lib/my-signups*.ts`; it calls `my_signup` and `cancel_signup` over REST like `lib/public-event.ts`, until a server route exists). Screens use only kit classes (`bg-card`, `text-body`, `rounded-box`); `tests/kit.test.ts` fails on a colour class that isn't a kit colour. New library components go in `components/ui`, copied from React Native Reusables and fitted to the kit the same way as the ones there.

The MCP server:

```bash
RUNOUT_SUPABASE_URL=... RUNOUT_SUPABASE_ANON_KEY=... node packages/mcp/src/main.ts
```

In an MCP client's config, the command is `node` with the absolute path to `packages/mcp/src/main.ts`, and the two variables go in its `env`. Tools that change an event or read its sign-ups need the event's director key. A sign-up's private code is enough to see or cancel that one sign-up (`my_signup`, `cancel_signup`).

With no database settings, `apps/events` still works: everything is saved on the device, and the live view only works in the same browser.

### Environment variables

Names only; never commit values. `apps/events` reads `apps/events/.env.local` (copy `apps/events/.env.example`), the mobile app reads `apps/mobile/.env`. Point every Supabase setting at staging (`runout_local`) or a local Supabase, never the live project.

| Variable | Used by | What it is for |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `apps/events` | Supabase project URL. Optional: without it the app runs on the device only. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `apps/events` | Supabase publishable key, paired with the URL. |
| `NEXT_PUBLIC_SENTRY_DSN` | `apps/events` | Turns Sentry on, in the browser and on the server unless `SENTRY_DSN` is set. |
| `SENTRY_DSN` | `apps/events` | Optional separate DSN for the server and edge. |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | `apps/events` build | Source map upload, only when all three are set. The token is a secret. |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `apps/mobile` | Same project URL and publishable key as the events app. |
| `EXPO_PUBLIC_RUNOUT_WEB_URL` | `apps/mobile` | Optional, not secret. Runout's web site (an https origin) where the app opens the privacy notice, terms and web account page. Unset: the web build's own origin, else `https://runout-dev.vercel.app`. |
| `RUNOUT_SUPABASE_URL`, `RUNOUT_SUPABASE_ANON_KEY` | `packages/mcp` | Project URL and publishable key for the MCP server. |
| `RUNOUT_DATABASE_URL` | `apps/events` and `apps/venue` servers | Optional, secret, never `NEXT_PUBLIC_`. The server's own database login; with `RUNOUT_LIMITS_SECRET`, turns on saving and loading through the server (see below). |
| `RUNOUT_LIMITS_SECRET` | `apps/events` and `apps/venue` servers | Optional, secret, never `NEXT_PUBLIC_`, at least 32 characters. The key the request limits hash callers' addresses with. Without it the server routes stay off, even with `RUNOUT_DATABASE_URL` (see "Request limits" below). |
| `RUNOUT_SUPABASE_URL` | `apps/venue` and `apps/events` servers | Optional, not secret, never `NEXT_PUBLIC_`. The Supabase project's URL (`https://<project ref>.supabase.co`, the same value the MCP server's variable holds for its project). The venue routes check staff sign-in tokens against this project's published signing keys, issuer and audience. Without it they answer `use-legacy` (see "Venue access through the server" below). |
| `RUNOUT_SUPABASE_JWT_SECRET` | `apps/venue` server | Optional, secret, never `NEXT_PUBLIC_`, at least 32 characters. Only for a project that still signs tokens with the legacy JWT secret (HS256). |
| `STAGING_DATABASE_URL` | GitHub Actions secret, the `Staging migrations` apply job | Postgres connection string for staging (`runout_local`) through Supabase's session pooler, as a login that can apply migrations. Never live: the workflows refuse a URL that names the live project or doesn't name staging. Set by Sunny in the repository's Actions secrets. |
| `STAGING_READONLY_DATABASE_URL` | GitHub Actions secret, the `Staging migrations` dry run and the `Staging drift check` | The same kind of string for the `runout_ci_reader` login: read-only sessions, at most 3 connections, select on the migration history only. Same guard as above. Set by Sunny (Dec 15). |
| `RUNOUT_PUSH` | `apps/events` server | Optional, not secret. `on` opens the phone's push-token route and the notifier (PH8); anything else: off, the route answers 503 `use-legacy`. |
| `PUSH_TOKENS_ENABLED` | `apps/events` server | Optional, not secret, off by default everywhere. Only `true` lets the push-token route store a phone's push token and lets pushes go out, and only with `RUNOUT_PUSH=on`. Off: saving a token answers 503 `use-legacy` (the phone shows nothing), forgetting one still works, an ended event's tokens are still deleted and no phone is called. Stays off until Sunny answers how long a token may be kept (Waiting page F-3). |
| `RUNOUT_PG_BIN` | `packages/db` and `packages/api` tests | Optional. A Postgres 16 bin folder to run the real lock races in `races.test.ts`; skipped otherwise. CI's `races` job sets it. |

Vercel sets `VERCEL_ENV`, `NEXT_PUBLIC_VERCEL_ENV`, `VERCEL_PROJECT_NAME` and `VERCEL_GIT_COMMIT_REF` itself. The app tags Sentry events with `NEXT_PUBLIC_VERCEL_ENV` in the browser and `VERCEL_ENV` on the server, and `apps/events/scripts/vercel-ignore.sh` reads the project name and branch so `runout-dev` builds only `dev` and live only `main`.

## Saving, loading and signing up through the server (logic migration, slices 1, 2, 3A and 3B)

Rules are moving out of the database into the repo, one slice at a time ([decision 0006](docs/decisions/0006-logic-in-repo.md)). Slice 1 moved saving an event, slice 2 loading it, slice 3B the public sign-up. Every answer is `{data: ...}` or `{error:{code,message,requestId,fields}}`, with an `x-request-id` header, no CORS headers and no cookies.

| Route | Who | What it answers | Replaces |
| --- | --- | --- | --- |
| `PUT /api/v1/events/<id>` | Director: `Authorization: Bearer <key>`, an `Idempotency-Key` header, `{event, baseRev}` as `application/json` | `{data:{rev}}`. Checks the same rules `save_tournament` does. | `save_tournament` |
| `GET /api/v1/events/<id>` | Director: `Authorization: Bearer <key>` (never in the address) | `{data:{event, rev}}`: the director's copy, brought up to date on the server, and the revision it was stored as, read together. `event` is `null` with an `unusable` reason when the row holds no copy a director can work from. 401 with no usable key, 403 for a wrong key or an unknown id alike. | `load_event`, `load_private` |
| `GET /api/v1/events/<id>/rev` | Anyone, no key | `{data:{rev}}`, `null` for an event never saved. Nothing else. | `select rev from tournaments` |
| `GET /api/v1/events/<id>/signup` | Anyone, no key | `{data:{open, cap, name, date, entryFee, started, confirmed, waitlisted}}`, exactly what `signup_info` answers: confirmed players' names only, in sign-up order, and how many wait. `null` for an event that takes no sign-ups. Never a phone, email, Fargo ID or payment. | `signup_info` |
| `POST /api/v1/events/<id>/signups` | Anyone, no key: `{name, phone, email, fargoRating, skill, fargoId}` as `application/json` (blank or `null` when not given) | `{data:{status}}`: `confirmed`, `waitlisted`, or `listed` for a phone already on the list (never which). 400 `invalid` with the form's own words, 422 `refused` with `register_player`'s ("Sign-ups are closed."). | `register_player` |
| `GET /api/v1/events/<id>/signups` | Director: `Authorization: Bearer <key>` | `{data:{open, cap, registrations}}`, exactly what `load_registrations` answers: every sign-up in line order with phone, email and Fargo ID. 401 with no usable key, 403 for a wrong key or an unknown id alike. | `load_registrations` |
| `PUT /api/v1/events/<id>/signup-settings` | Director: the key, `{open, cap}` as `application/json` (`cap` 1 to 200, or `null` for no limit) | `{data:{...}}`: the public summary, as `set_signup` answers. Raising the cap lets the oldest on the waiting list in; lowering it moves nobody back. 422 for a team event. | `set_signup` |
| `PATCH /api/v1/events/<id>/signups/<registrationId>` | Director: the key, `{status}` as `application/json` (`confirmed`, `waitlisted` or `withdrawn`) | `{data:null}`. Then the oldest on the waiting list fill any free spots. 404 with `fields` naming `registrationId` when the sign-up is not this event's. | `set_registration_status` |

Every answer is `Cache-Control: no-store` except a successful `/rev`, which is `public, max-age=0, s-maxage=2`: Vercel's edge may answer it for up to 2 seconds, so the director screen's 5-second follow loop costs almost no function calls. The service worker never caches anything under `/api/`.

The sign-up page tries the two sign-up routes first and falls back to `signup_info` and `register_player` on `use-legacy`, the same way and for the same 10 minutes as the director screen. The director's Sign-ups tab does the same with its three routes and `load_registrations`, `set_signup` and `set_registration_status` (slice 4; migration `0016_server_signup_admin.sql`, see decision 0006, "Slice 4 notes"). Input checks are `checkSignup` in `packages/domain`, one copy for the form and the server; the sign-up itself is decided by `decideSignup` inside one transaction that locks the event's `signup_settings` row, as `register_player` does. Migration `0014_server_signups.sql` gives `runout_server` what that needs (see decision 0006, "Slice 3B notes").

The routes are on only when the server has both `RUNOUT_DATABASE_URL` and `RUNOUT_LIMITS_SECRET` (slice 3A: the server path never runs without its request limits). Without either, or when the database value is not a valid connection string or the secret is shorter than 32 characters (spaces and line breaks at either end don't count), they answer 503 `use-legacy`, the server logs once why (never the value), and the app saves and loads through the old functions as before (for 10 minutes before asking the server again). A load also falls back to `load_event` when the server gives no clear answer, since a read changes nothing; a save never does. Local runs, tests and e2e builds need nothing new.

**The server's database login.** Migration `0012_server_role.sql` adds the role `runout_server` with no login. It can read `tournaments` and `tournament_keys` (all slice 2's loads need), insert rows, and update only the columns a save writes, and nothing else. To turn it on in a Supabase project:

1. Apply migration 0012. It depends on none of 0007 to 0011, so it can go before or after them.
2. Give the role a login and a password with psql's `\password`, not a plain `alter role ... password '...'`: `\password` hashes the password on your machine and sends only the hash, so the password itself is never in the statement, the server's log, `pg_stat_statements` or the SQL editor's history. Connect with psql to that project as a user allowed to manage roles, then run `alter role runout_server login;` and `\password runout_server`, and type the password at the prompt. Use a long password of letters and digits only (for example `openssl rand -hex 32`). Any other character has to be URL-encoded in the connection string (`#` as `%23`, `@` as `%40`, `%` as `%25`, a space as `%20`), or the string is not valid and the route stays on `use-legacy`.
3. Build the connection string from the project's pooled connection (transaction mode, port 6543), with the user written as `runout_server.<project ref>` and `?sslmode=require` at the end: `postgres://runout_server.<project ref>:<password>@<pooler host>:6543/postgres?sslmode=require`.
4. Put it in `RUNOUT_DATABASE_URL` on the Vercel project (Preview scope for `runout-dev`), mark it sensitive, and redeploy.

**Encryption.** The server always asks for TLS: with no `sslmode` in the string it uses `require` (postgres.js's own default would be no TLS at all). `sslmode=verify-full` (or `verify-ca`, which postgres.js checks as `verify-full`) also checks the certificate, which needs Supabase's CA certificate passed as `sslrootcert`; `require` encrypts without checking it, like `psql`'s `require`. With an `sslrootcert` and no `sslmode`, it uses `verify-full`, as `psql` does. `sslmode=disable`, `allow` or `prefer` can send the login in plain text, so they are honoured only when every host in the address part (after the `@`) is this machine (`localhost`, `127.0.0.1` or `::1`, for local tests and a local Postgres). For any other host the server refuses the string, logs once that `RUNOUT_DATABASE_URL` "turns TLS off ... for a host that is not this machine", and answers `use-legacy`. The host, port, user, password and database come only from the address part: a string whose query sets `host`, `hostaddr`, `port`, `user`, `password` or `dbname` is not valid (the driver would read those first, so `?host=` could send a "localhost" string elsewhere in plain text), and the route stays on `use-legacy`. If the server at the other end offers no TLS, or its certificate fails `verify-full`, saves answer 503 `unavailable` and Sentry shows `SSL_NOT_SUPPORTED` or the certificate error's code.

**The `runout-dev` scope.** `runout-dev` builds only `dev`, and `dev` deployments get the Preview environment's variables only because `dev` is not that project's Production Branch. If `runout-dev`'s Production Branch is ever set to `dev`, its `dev` deployments read the Production scope instead, the Preview-scoped `RUNOUT_DATABASE_URL` is no longer there, and the route quietly goes back to `use-legacy` (the log says the variable "is not set"). Move the variable to the Production scope in the same change.

**Limits on the connection.** Each save's or load's transaction sets `statement_timeout` 3 s, `lock_timeout` 2 s and `idle_in_transaction_session_timeout` 10 s (with one `set_config(..., true)` call, the same as `set local`, because through the transaction pooler a connection setting would reach a backend other than ours), and the server ends any save past 6 s itself. After a failed connection attempt the driver waits at most about 1 s before trying again.

**Round trips.** The server sends a transaction's statements in as few round trips as it can (issue #222): the `begin` and those time limits go with the first statements, the `commit` with the last, several statements go together with postgres.js's `sql.batch`, and every parameter is sent as text with its type given, so no statement waits on a describe round trip. A sign-up or a director's sign-up change holds the event's lock for one round trip: lock and read, then the rule decides in TypeScript, then the writes and the commit. So a burst for one event finishes inside the 2 s `lock_timeout` as long as the callers waiting at once, times the round trip, stay under about 2 s (measured: 30 sign-ups and 10 director changes at once all succeed with the database 10, 20 and 40 ms away; at 40 ms with little to spare). Keep the functions in the region next to the database. This needs a pooler that answers pipelined statements (Supavisor 2.10 or later); check it on staging before the server path is switched on (decision 0006, "Sign-up bursts and the event's lock").

**Request limits (slice 3A).** Counted in the `api_limits` table (migration `0013_api_limits.sql`), which only `runout_server` can read or write. Every number is in `packages/api/src/server/limit-numbers.ts`; the reasons are in [decision 0006](docs/decisions/0006-logic-in-repo.md), "Slice 3A notes".

| What | Counted per | Limit |
| --- | --- | --- |
| New events (the first save of a new id) | Caller | 10 an hour and 30 a day (UTC); a refused try is not counted |
| Saves | Event | 120 a minute; counted before the save writes, so a refused one writes nothing |
| Wrong director key on `GET` or `PUT /api/v1/events/<id>` | Event and caller | 10 a minute, even when sent all at once; then that caller's wrong keys for that event are refused, uncounted, for 5 minutes (the right key still works) |
| Sign-ups (`POST /api/v1/events/<id>/signups`) | Event and caller, and caller | 5 in a 10-minute window (UTC-aligned) per event, and 30 an hour across events; every sign-up that reaches the database counts (a "listed" or a refused one too), a refused try does not |
| Venue routes (`/api/v1/venues...`, `/api/v1/invites/accept`) | Signed-in user | 120 a minute across all of them; every request with a valid sign-in counts, a refused one too |
| Venue routes without a valid sign-in | Caller | 30 a minute, then 429 instead of 401; a valid sign-in from the same connection is not held back |
| `GET /api/v1/events/<id>/rev` | Event, per server instance | Not refused: each instance reuses an event's revision for 1 second from when its read started and shares a read already running, so odd addresses (`/rev?&`) cost no extra reads |

A refusal is 429 `rate-limited` with a `Retry-After` header (seconds) and a plain message; other callers are not affected. The director screen treats a 429 like any answer it cannot use yet: it keeps the change on the device and tries again later (a load falls back to `load_event`). The sign-up page shows the message ("Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in 7 minutes.") and does not fall back, so the limit holds. The sign-up summary is not limited: the page reads it every 8 seconds. The caller is the client address Vercel reports (`x-real-ip`, else the first `x-forwarded-for` entry; an IPv6 address by its /64), turned into an HMAC-SHA-256 with `RUNOUT_LIMITS_SECRET` before it is counted: the table and the logs never hold an address. Rows are deleted an hour after their window ends, a few on each request; nothing is scheduled. To set the secret on a Vercel project: make a random value of at least 32 characters (for example `openssl rand -base64 48`), put it straight into `RUNOUT_LIMITS_SECRET` (Preview scope for `runout-dev`, like `RUNOUT_DATABASE_URL`), mark it sensitive, and redeploy. Never paste it anywhere else. Changing it starts every caller's counts again. The old database path (`save_tournament`, `load_event`, `register_player`, `signup_info`) has no limits until each slice's close-out revokes it.

Whether a custom role can connect through the pooler is not checked yet. If it can't (the route answers 503 `unavailable` and Sentry shows `28P01`, `28000` or `XX000`), use the session pooler or the direct connection with the same role (see decision 0006). To turn the route off, remove the variable and redeploy.

## Venue access through the server (logic migration, slice 5)

The venue app's server (`apps/venue/app/api/v1/[...path]/route.ts`) answers the routes that replace `create_venue`, `create_invite`, `accept_invite` and the direct writes signed-in staff make to `venue.venues`, `venue.staff` and `venue.invites` ([decision 0006](docs/decisions/0006-logic-in-repo.md), "Slice 5 notes"). Nothing in the venue app calls them yet: it has no sign-in screen. Every request carries the caller's Supabase sign-in token as `Authorization: Bearer <token>`; the server checks its signature against the project's published keys, its expiry, its issuer (`<project URL>/auth/v1`) and that it is a signed-in user's (`aud` and `role` `authenticated`). Who may do what is one table, `ALLOWED` in `packages/domain/src/venue-access.ts`, the same as 0005's policies. Every answer is `Cache-Control: no-store`.

| Route | Who | What it answers | Replaces |
| --- | --- | --- | --- |
| `POST /api/v1/venues` | Anyone signed in: `{name, timezone}` | `{data:{venue, role:"owner"}}`, the caller as owner and Runout's defaults for the rest. | `create_venue` |
| `PATCH /api/v1/venues/<venueId>` | Owner or manager: any of the venue's settings | `{data:venue}`. Checks the values, and a new currency only with no rates and nothing open. | update of `venue.venues` |
| `POST /api/v1/venues/<venueId>/invites` | Owner: `{role}` | `{data:{inviteId, token, role, expiresAt}}`. The token is shown this once; only its SHA-256 is stored. It works once, for 7 days. | `create_invite` |
| `DELETE /api/v1/venues/<venueId>/invites/<inviteId>` | Owner | `{data:null}` | delete from `venue.invites` |
| `POST /api/v1/invites/accept` | Anyone signed in: `{token}` (never in the address) | `{data:{venueId, role}}`, or 422 in `accept_invite`'s words (not valid, already used, expired, already on the staff). | `accept_invite` |
| `PATCH /api/v1/venues/<venueId>/staff/<userId>` | Owner: `{role}` | `{data:{userId, role}}`. 422 when it would leave the venue without an owner. | update of `venue.staff` |
| `DELETE /api/v1/venues/<venueId>/staff/<userId>` | Owner | `{data:null}`. 422 for the last owner. | delete from `venue.staff` |

401 `not-signed-in` for a missing, expired, forged or other project's token (one answer for all), 403 `forbidden` for a venue the caller is not on, a venue that does not exist and a malformed venue id alike, or a role the action is not for, and 404 with `fields` for an unknown invite or member, only after the caller's rights are checked. The routes are on only when the venue app's server has `RUNOUT_DATABASE_URL`, `RUNOUT_LIMITS_SECRET` and `RUNOUT_SUPABASE_URL` (see `apps/venue/.env.example`); without any of them they answer 503 `use-legacy`, never "allowed". Migration `0017_server_venue_access.sql` gives `runout_server` no table in the `venue` schema (box 8: venue data only through approved functions): the routes call 13 `security definer` functions in `public` (`server_venue_*`, `server_invite_*`), each checking the caller's venue role, executable by `runout_server` only. It takes nothing from `anon` or `authenticated`; the old functions and policies stay until slice 5's close-out.

## Accounts (sign-in, profile, roles, privacy)

Player accounts sit on Supabase Auth (staging `runout_local` only for now): Supabase keeps the email, the password hash, sessions and the confirm, reset and magic links; Runout keeps a profile on top (migration `0100_accounts.sql`, decision record [0033](docs/decisions/0033-accounts-area.md)). The rules are in `packages/domain/src/accounts.ts` (role-by-action table for player, director, venue_staff and admin, consent, retention, sign-in form checks), the routes in `packages/api/src/server/account-handle.ts` (contract: `packages/api/src/account-contract.ts`), the SQL in `packages/db/src/accounts-store.ts`. The events app mounts the routes under `/api/v1/account` and `/api/v1/admin` when its server has `RUNOUT_DATABASE_URL`, `RUNOUT_LIMITS_SECRET` and `RUNOUT_SUPABASE_URL`; without any of them they answer 503 `use-legacy`. A signed-in user reads their own account rows through row security and writes none; every change goes through 11 `security definer` functions (`server_account_*`, `server_audit_*`) that only `runout_server` may run, each writing its audit entry in the same transaction. Making the first admin is one SQL line on staging (in the decision record). Real emails: the hosted project sends Supabase's own confirm and reset mails; tests never trigger one (they use fakes, or `generateLink` with the admin API). Custom SMTP is Sunny's step. Privacy: the notice draft for a lawyer is [docs/legal/privacy-notice-draft.md](docs/legal/privacy-notice-draft.md) (PIPEDA baseline, Law 25 notes, open questions), the retention rules [docs/legal/retention.md](docs/legal/retention.md); the app shows a summary at `/privacy` and placeholder terms at `/terms`, both marked draft.

## Branches

- `main` is production. Only Sunny merges `dev` into `main`.
- `dev` is where work lands. Agents branch from `dev` as `agent/<issue>-<short-name>` and merge back into `dev` after review and QA sign off and the checks are green.
- Nobody else pushes to `main` or opens a pull request into it.

## Tests and QA

```bash
npx turbo run lint typecheck test       # lint, types, unit tests and PGlite database tests in every package
npm run test:e2e                        # builds, then drives the real screens with Playwright (needs Chromium)
node --test .github/scripts/*.test.mjs  # the process gate's and staging migrations' own tests
npm run check                           # lint, typecheck, test, then e2e
npm run qa && npm run qa:report         # in apps/events: the QA walk-through, into apps/events/qa-report (needs Chromium)
```

The unit tests include 300 simulated tournaments. CI (`.github/workflows/ci.yml`) runs lint, types, unit and database tests and the gate's tests on every pull request that isn't a draft and doesn't change only Markdown files (drafts run it once marked ready); `test:e2e` and the `races` job run after merge into `dev` or `main`, or by hand. The `races` job runs concurrent saves, loads, sign-ups, self-cancels, the director's sign-up changes, event deletes and venue access against a real Postgres 16 (`packages/db/tests/races.test.ts`, `packages/db/tests/signup-codes-postgres.test.ts` (self-cancel), `packages/api/tests/races.test.ts`, `packages/api/tests/signup-races.test.ts`, `packages/api/tests/signup-admin-races.test.ts`, `packages/api/tests/signup-burst-races.test.ts` (a burst of sign-ups and director changes through a proxy that puts the database 10, 20 and 40 ms away), `packages/api/tests/lifecycle-races.test.ts` and `packages/api/tests/venue-races.test.ts`). Locally, set `RUNOUT_PG_BIN` to Postgres 16's `bin` folder to run them, or they skip:

```bash
RUNOUT_PG_BIN=/usr/lib/postgresql/16/bin node --conditions=react-server --test packages/db/tests/races.test.ts packages/db/tests/signup-codes-postgres.test.ts packages/api/tests/races.test.ts packages/api/tests/signup-races.test.ts packages/api/tests/signup-admin-races.test.ts packages/api/tests/signup-burst-races.test.ts packages/api/tests/lifecycle-races.test.ts packages/api/tests/venue-races.test.ts
```

Two more workflows run on pull requests into `dev` that change app code: `Screenshots` runs `npm run screens` in `apps/events` and `apps/venue` and puts the changed screens in the pull request's description, and `QA walk-through` runs `npm run qa`, which builds `apps/events` in production mode and walks the main journeys (director runs an event, player sign-up through the shared link, live view, bar TV board) at phone and desktop width on test data, with a full-page screenshot, an axe accessibility scan and console errors for every step. Its pictures and report are the run's `qa-walkthrough` artifact and are copied to `pr-<number>/qa/<commit>/` on the `screenshots` branch; UI QA signs off from them.

`Staging migrations` (`.github/workflows/staging-migrations.yml`) keeps the staging database in step with `dev`: when a migration merges into `dev`, it applies every migration staging hasn't recorded, in number order, one transaction each, and records it in `supabase_migrations.schema_migrations` with the file's exact text. On a pull request that touches migrations it only does a dry run: it reads staging's history in a read-only session and lists what the merge would apply. It stops without applying anything on a clash (a file whose number staging records under another name). `Staging drift check` (`.github/workflows/staging-drift.yml`) runs daily at 06:00 UTC, read-only: it fails when staging is missing a file on `dev`, and warns about recorded migrations with no file on `dev` or whose stored SQL differs from the file. Neither ever reaches the live project. Their logic and tests are in `.github/scripts/staging-migrations.mjs`.

Every pull request into `dev` uses the template in `.github/pull_request_template.md`, gets a Reviewer sign-off, and gets UI QA and Backend QA sign-offs when the files it changes call for them. The `Process gate` check enforces this. The rules are in [AGENTS.md](AGENTS.md) and [docs/process](docs/process/workflow.md), including the [QA strategy](docs/process/qa-strategy.md) and the [definition of done](docs/process/definition-of-done.md).

## The agent team

Runout is built by a team of agents, each in its own role: Project lead, PM, Engineer, Reviewer, Backend QA, UI QA and Coordinator. Nobody reviews or tests their own work. The project lead runs each round and keeps [LEAD.md](LEAD.md), the handoff a fresh lead starts from, current.

- [AGENTS.md](AGENTS.md): the quality bar and the rules every role follows. `CLAUDE.md` loads it.
- [docs/process](docs/process/workflow.md): how a ticket moves, [roles](docs/process/roles.md), the [user journey template](docs/process/journey-template.md), QA strategy, the [design checklist](docs/process/design-checklist.md) for every change to a screen, and definition of done.
- `.claude/`: role definitions and per-role lessons, arriving with PR #142. Until then, [roles.md](docs/process/roles.md) is the role reference.
- [docs/decisions](docs/decisions/README.md): a record for every non-obvious decision, assumption, question and process miss, each sized small, medium or major. GitHub issues and pull request comments are the channel; the Coordinator mirrors decision records into the Notion "Agent decision log".

## Docs and direction

- [Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf) in Notion: the project's roadmap, decisions and changelog.
- Current direction: business logic is moving out of Postgres functions and into `packages/domain`, behind server routes, one slice at a time. See the [Logic migration plan](https://app.notion.com/p/43647b32910981b88956f914a85e0aa7) and [ADR 0006: Business logic lives in the repo](https://app.notion.com/p/43647b32910981cf980bd88a52c7ba42).
- Any pull request that changes setup, structure, commands, env vars or architecture updates this README or the relevant docs in the same pull request.

## Known limits

- **No accounts.** Whoever has the director link can edit, so keep it private.
- **Two directors at once.** A second device can open the event with the director link and each follows the other within seconds. The database refuses a save based on an old version, so no device overwrites another; the device that was behind shows the newer version and drops its own unsent changes.
- **Offline.** An installed app reloads and keeps working with no signal on pages opened before. The public live view needs a connection.
- **Open sign-up to the database.** Anyone could create junk events by calling the database directly. They can't read or change yours.
