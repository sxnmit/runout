# Runout

Runout is a pool tournament and venue app. A director runs a tournament from their phone, and it keeps working with no signal: the director's device is the source of truth and changes publish when the connection comes back. Players sign up through a shared link, everyone follows a public live view on their phone, and a big-screen board shows the tables on the bar TV. A back office for pool halls (table time and bar tabs) is in progress.

What is built, what is next and what waits on a decision is in [Runout HQ](https://app.notion.com/p/43547b3291098183a303f438c32f38bf) in Notion.

## What it does today

**Lives tournaments** (`/t/<id>` for the director)

- Lives come from the Fargo chart (600+ 1, U600 2, U530 3, U460 4, U400 5), or the director sets them for a player with no rating. Lives can be changed by hand for corrections, rebuys and withdrawals.
- A fresh random draw every round, shown as a deck of cards being shuffled and dealt. Each tournament has a private seed fixed at creation, so a draw can't be re-rolled: undoing a result and entering it again deals the same draw.
- Matches are called to tables automatically. Tap the winner, confirm, and the loser drops a life. Undo covers mis-taps.
- Late players can join after the start; they sit out the round in play.
- Payouts: pot, house cut per player, and the 1st and 2nd split.

**Team events** (`/team/<id>` for the director): registration only so far. Roster size and a combined skill cap checked as you type, deposits and balances, a Money tab, and a public sign-up board. Captains, contacts, notes, payments and the budget never reach the public copy.

**For players**

- `/join/<id>`: player sign-up through a shared link, with a cap and a waitlist.
- `/live/<id>`: read-only live view.
- `/live/<id>/board`: the big-screen board for a bar TV, sized to read from across the room, with nothing to tap.

**Venue back office** (`apps/venue`): Floor, Tabs, Menu, Revenue and Admin pages exist as placeholders. The database side is further along: migration 0005 adds venues, staff and their access rules, 0006 adds table sessions and tabs, and the billing rules (table time, peak hours, business day, tax) are in `packages/domain/src/venue.ts`. The pages don't read that data yet.

## Repo layout

An npm workspaces monorepo run with Turborepo.

| Path | What it is |
|---|---|
| `apps/events` | The live Runout web app (Next.js): director screens, sign-up, live view and board. Local-first storage with an optional push to Supabase (`lib/store.ts`), shared event hooks (`lib/use-event.ts`, `lib/use-public-event.ts`), a service worker for offline reloads, and Sentry. |
| `apps/venue` | The venue back office (Next.js), early. Placeholder pages for each section in Runout's look. Runs on port 3001. |
| `apps/mobile` | Native app (Expo, React Native), early. Shows one event's live standings from the public copy. |
| `packages/domain` | Pure rules with no UI, storage or network: `engine.ts` (lives tournaments), `teams.ts` (team events), `board.ts` (what the big screen shows), `signup.ts` (sign-up checks, phone matching), `sync.ts` (following an event another device changes), `random.ts` (the cryptographic source for each event's seed and the director keys; the draws come from the seed), `venue.ts` (table time, peak hours, tax, checkout totals). |
| `packages/db` | The one Supabase migrations folder (`supabase/migrations`, 0001 to 0006), `src/local.ts`, which builds a local Postgres (PGlite) from it for tests, and the database tests. |
| `packages/api` | Typed actions over the database functions and the rules in `packages/domain`: read, create, load and save an event, sign-ups, start, report a result. Each takes a small `Db` client and answers in plain words. Used by the sign-up calls in `apps/events` and by the MCP server. |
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

The mobile app:

```bash
cd apps/mobile
cp .env.example .env
npx expo start       # scan the QR code with Expo Go
```

After scanning, type an event id or paste its live link.

The MCP server:

```bash
RUNOUT_SUPABASE_URL=... RUNOUT_SUPABASE_ANON_KEY=... node packages/mcp/src/main.ts
```

In an MCP client's config, the command is `node` with the absolute path to `packages/mcp/src/main.ts`, and the two variables go in its `env`. Tools that change an event or read its sign-ups need the event's director key.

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
| `RUNOUT_SUPABASE_URL`, `RUNOUT_SUPABASE_ANON_KEY` | `packages/mcp` | Project URL and publishable key for the MCP server. |
| `STAGING_DATABASE_URL` | GitHub Actions secret, `Staging migrations` and `Staging drift check` workflows | Postgres connection string for staging (`runout_local`) through Supabase's session pooler. Never live: the workflows refuse a URL that names the live project or doesn't name staging. Set by Sunny in the repository's Actions secrets. |
| `RUNOUT_PG_BIN` | `packages/db` tests | Optional. A Postgres 16 bin folder to run the real lock races in `races.test.ts`; skipped otherwise, and CI doesn't set it. |

Vercel sets `VERCEL_ENV`, `NEXT_PUBLIC_VERCEL_ENV`, `VERCEL_PROJECT_NAME` and `VERCEL_GIT_COMMIT_REF` itself. The app tags Sentry events with `NEXT_PUBLIC_VERCEL_ENV` in the browser and `VERCEL_ENV` on the server, and `apps/events/scripts/vercel-ignore.sh` reads the project name and branch so `runout-dev` builds only `dev` and live only `main`.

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

The unit tests include 300 simulated tournaments. CI (`.github/workflows/ci.yml`) runs lint, types, unit and database tests, the gate's tests and `test:e2e` on every pull request. Two more workflows run on pull requests into `dev` that change app code: `Screenshots` runs `npm run screens` in `apps/events` and `apps/venue` and puts the changed screens in the pull request's description, and `QA walk-through` runs `npm run qa`, which builds `apps/events` in production mode and walks the main journeys (director runs an event, player sign-up through the shared link, live view, bar TV board) at phone and desktop width on test data, with a full-page screenshot, an axe accessibility scan and console errors for every step. Its pictures and report are the run's `qa-walkthrough` artifact and are copied to `pr-<number>/qa/<commit>/` on the `screenshots` branch; UI QA signs off from them.

`Staging migrations` (`.github/workflows/staging-migrations.yml`) keeps the staging database in step with `dev`: when a migration merges into `dev`, it applies every migration staging hasn't recorded, in number order, one transaction each, and records it in `supabase_migrations.schema_migrations` with the file's exact text. On a pull request that touches migrations it only does a dry run: it reads staging's history in a read-only session and lists what the merge would apply. It stops without applying anything on a clash (a file whose number staging records under another name). `Staging drift check` (`.github/workflows/staging-drift.yml`) runs daily at 06:00 UTC, read-only: it fails when staging is missing a file on `dev`, and warns about recorded migrations with no file on `dev` or whose stored SQL differs from the file. Neither ever reaches the live project. Their logic and tests are in `.github/scripts/staging-migrations.mjs`.

Every pull request into `dev` uses the template in `.github/pull_request_template.md`, gets a Reviewer sign-off, and gets UI QA and Backend QA sign-offs when the files it changes call for them. The `Process gate` check enforces this. The rules are in [AGENTS.md](AGENTS.md) and [docs/process](docs/process/workflow.md), including the [QA strategy](docs/process/qa-strategy.md) and the [definition of done](docs/process/definition-of-done.md).

## The agent team

Runout is built by a team of agents, each in its own role: Project lead, PM, Engineer, Reviewer, Backend QA, UI QA and Coordinator. Nobody reviews or tests their own work. The project lead runs each round and keeps [LEAD.md](LEAD.md), the handoff a fresh lead starts from, current.

- [AGENTS.md](AGENTS.md): the quality bar and the rules every role follows. `CLAUDE.md` loads it.
- [docs/process](docs/process/workflow.md): how a ticket moves, [roles](docs/process/roles.md), the [user journey template](docs/process/journey-template.md), QA strategy and definition of done.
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
