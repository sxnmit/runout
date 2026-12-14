# Runout

Run pool tournaments from your phone. It runs lives tournaments on the night and handles registration for team events.

- Add players with a Fargo rating and the lives come from the chart (600+ 1, U600 2, U530 3, U460 4, U400 5). For a player with no rating, the director sets the lives on a counter. Lives can be changed by hand afterwards.
- A fresh random draw every round: everyone still alive is shuffled and paired off. With an odd number, the bye goes to someone with the fewest byes so far. When every match of the round is played, the survivors are shuffled again.
- The draw is shown as a deck of cards. Every name is laid out face up, the cards are turned over and shuffled, then dealt into the matches one by one. Anyone on the live link watches it happen, and every round's draw stays in a history they can open or replay.
- A draw cannot be re-rolled. Each tournament has a private seed fixed when it is created, and every round's shuffle is worked out from it. Undoing a result and entering it again deals the same draw.
- Matches are called to tables automatically. Tap the winner, confirm, and the loser drops a life.
- Undo for mis-taps, plus manual life changes for corrections, rebuys and withdrawals.
- A player who arrives after Start can still be added. They sit out the round in play and are in the next draw. Nobody can be removed once the first round is drawn.
- Payouts: pot, your cut per player, and the 1st and 2nd split.
- A read-only live view at `/live/<id>` for players' phones.
- A big-screen board at `/live/<id>/board` for the bar TV or a hall: every table's match and the next calls, sized to be read from across the room. It follows the tournament on its own and has nothing to tap. Share it from Payouts, or open it from the link on the live view.

What is built, what is next and what is blocked is on the board: the `roadmap.md` doc in the Pool Tournament Hosting Project on claude.ai.

## Team events

Choose "Team event" on the start screen. So far this covers registration, not match play.

- Teams with a fixed roster size and a combined skill level cap, both checked as you type.
- Deposits and balances. A team holds a spot once its deposit is in, and the team cap is enforced.
- A Money tab: collected, owed, break-even team count, and what is left after prizes and costs.
- A public sign-up board at `/live/<id>` showing spots left, prizes and the teams that are in.
- Captains, contacts, notes, payments and the budget never reach the public page. They are stored separately and can only be read with the director link.

## Run it locally

```bash
npm install
npm run dev
```

Run both from the repo root. Open http://localhost:3000. To connect a database, put the variables from `apps/events/.env.example` in `apps/events/.env.local`. With no database connected it still works. Everything is saved on the device, and the live view only works in the same browser.

## The venue back office (early)

`apps/venue` is the back office for a pool hall: Floor, Tabs, Menu, Revenue, and Admin (Tables, Rates, Staff, Settings). So far every page is a placeholder, with no data and no database. It shares Runout's look with the events app through `packages/ui`.

```bash
npm install
npm run dev:venue
```

Run both from the repo root. Open http://localhost:3001 (the events app keeps port 3000, so both can run at once). On a phone the sections are tabs at the bottom; from tablet width they move to a sidebar.

## The native app (early)

`apps/mobile` is an Expo app that shows an event's live standings. It reads only the public copy of an event, and it shares its rules with the web app through `packages/domain`.

```bash
cd apps/mobile
cp .env.example .env   # the staging project's URL and publishable key, never the live one
npx expo start
```

Scan the QR code with Expo Go on a phone, then type an event id or paste its live link.

## The MCP server (early)

`packages/mcp` serves the actions in `packages/api` as MCP tools over stdio, so an assistant on your computer can run a tournament for a director: create an event, take sign-ups, add players, start, and report results. It has the same access as the web app. Tools that change an event or read its sign-ups need the event's director key; without it a caller can only read the public copy, sign players up as anyone with the register link can, or create a new event of its own.

Point it at the staging project (or a local Supabase on `localhost`) with its URL and publishable key. It refuses every other project, and any key that is not a publishable or legacy anon key.

```bash
RUNOUT_SUPABASE_URL=... RUNOUT_SUPABASE_ANON_KEY=... node packages/mcp/src/main.ts
```

In an MCP client's config, the command is `node` with the absolute path to `packages/mcp/src/main.ts`, and the two variables go in its `env`.

## Put it on your phone (about 15 minutes)

1. **Database.** Create a project at supabase.com. In the SQL editor, paste and run every file in `packages/db/supabase/migrations`, in number order: `0001_tournaments.sql`, `0002_signups.sql` (player sign-up), `0003_save_rows.sql` (player rows on each save), and any newer ones. Whenever any of them changes, run all of them again, in the same order, not only the one that changed: each is safe to re-run, and the app keeps working in the meantime without the newer protections. Until 0002 has been run, the Sign-ups tab tells the director what is missing.
2. **Hosting.** Import this repo at vercel.com and set the Root Directory to `apps/events`. Add two environment variables from Supabase's API settings:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. **Install.** Open the Vercel URL on your phone and use Add to Home Screen.

The header shows "Live" when changes are reaching the database, and "Saved offline" when they are not. The director's phone is always the source of truth, so a dropped connection never loses the tournament. Changes made offline are published when the connection returns.

## Error monitoring (Sentry)

Sentry is wired into `apps/events` for errors, tracing (10% of requests) and logs. It stays off until a DSN is set: with no Sentry variables at all, nothing is sent and local runs, tests and builds behave as before. Player names, phone numbers and the director key are kept out of what is sent (see `apps/events/sentry.shared.ts`).

| Variable | Where it is used | Needed for |
|---|---|---|
| `NEXT_PUBLIC_SENTRY_DSN` | Browser, and server and edge unless `SENTRY_DSN` is set | Turning Sentry on |
| `SENTRY_DSN` | Server and edge only | Optional, a separate DSN for the server |
| `SENTRY_ORG` | Build only | Source map upload |
| `SENTRY_PROJECT` | Build only | Source map upload |
| `SENTRY_AUTH_TOKEN` | Build only, secret | Source map upload |

Source maps upload only when `SENTRY_ORG`, `SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` are all set.

To turn it on for the previews, open the `runout-dev` project on vercel.com, go to Settings, then Environment Variables, and add `NEXT_PUBLIC_SENTRY_DSN` (from the Sentry project's Client Keys page) for the Preview and Development environments. Add the three build variables there too if you want readable stack traces; mark `SENTRY_AUTH_TOKEN` as sensitive. Then redeploy, because `NEXT_PUBLIC_` values are baked in at build time. The environment Sentry shows comes from Vercel's `VERCEL_ENV` (`preview`, `production`), or `NODE_ENV` locally. Never commit any of these values; locally they go in `apps/events/.env.local`.

## Saving through the server (logic migration, slice 1)

Rules are moving out of the database into the repo, one slice at a time ([decision 0006](docs/decisions/0006-logic-in-repo.md)). Slice 1 moves saving an event. The app saves with `PUT /api/v1/events/<id>`, sending the director key as `Authorization: Bearer <key>`, an `Idempotency-Key` header and `{event, baseRev}`. The route checks the same rules `save_tournament` does and answers `{data:{rev}}` or `{error:{code,message,requestId,fields}}`.

The route is on only when the server has its own database login:

| Variable | Where it is used | Needed for |
|---|---|---|
| `RUNOUT_DATABASE_URL` | Server only, secret. Never `NEXT_PUBLIC_` | Turning on saves through the server |

Without it the route answers 503 `use-legacy`, logs once that the variable is missing (never its value), and the app saves through `save_tournament` as before. Nothing else changes, so local runs, tests and e2e builds need nothing new.

**The server's database login.** Migration `0012_server_role.sql` adds the role `runout_server` with no login. It can read, insert and update `tournaments` and `tournament_keys` and nothing else. To turn it on in a Supabase project:

1. Apply the migrations up to 0012.
2. In that project's SQL editor run `alter role runout_server login password '<a long generated password>';`. The password lives only there and in the variable.
3. Build the connection string from the project's pooled connection (transaction mode, port 6543), with the user written as `runout_server.<project ref>`.
4. Put it in `RUNOUT_DATABASE_URL` on the Vercel project (Preview scope for `runout-dev`), mark it sensitive, and redeploy.

Whether a custom role can connect through the pooler is not checked yet. If it can't, use the session pooler or the direct connection with the same role (see decision 0006). To turn the route off, remove the variable and redeploy.

## How it is put together

The repo is an npm workspaces monorepo run with Turborepo.

| Path | What it is |
|---|---|
| `apps/events` | Today's Runout app: director screens, live view, big-screen board. |
| `apps/events/lib/store.ts` | Local-first storage, plus the optional push to Supabase. |
| `apps/events/lib/use-event.ts` | Load, change, undo and publish one event. Shared by every director screen. |
| `apps/events/lib/use-public-event.ts` | Follow the public copy of one event. Shared by the live view and the board. |
| `apps/events/lib/signup-api.ts` | The database calls behind player sign-up. The public sign-up page is `/join/<event id>`. |
| `apps/events/app/api/v1/[...path]/route.ts` | The server routes. Today only saving an event. |
| `apps/events/components/` | Director screens, live view, shared pieces. `draw.tsx` is the card draw, written so any format can use it. |
| `apps/events/e2e/` | Browser tests for every flow. |
| `apps/events/public/sw.js` | Service worker for offline reloads. |
| `apps/venue` | The venue back office (Next.js), early. Placeholder pages for each section, with their browser tests in `apps/venue/e2e/`. |
| `apps/mobile` | The native app (Expo, React Native), early. Shows one event's live standings from the public copy. |
| `packages/domain` | Pure rules, no UI or network: `engine.ts` (lives tournaments), `teams.ts` (team events), `board.ts` (what the big screen shows), `signup.ts` (sign-up form checks, phone matching, turning registrations into players), `save.ts` and `access.ts` (when a save is accepted, and the director key), with their unit tests. |
| `packages/db` | The one Supabase migrations folder, `src/local.ts`, which builds a local Postgres (PGlite) from it for tests, and `tests/db.test.ts`, which checks its rules there. `src/server.ts` is the server's connection (`@runout/db/server`, server only), `src/store.ts` the locked read and write behind a save, and `src/cluster.ts` a throwaway real Postgres for the race tests. |
| `packages/ui` | Runout's look for both web apps: the paper theme and its fonts (`@runout/ui/theme`), `Logo`, `ThemeToggle` and `ThemeInit`. |
| `packages/api` | Typed actions over the database functions and the rules in `packages/domain`: read an event, create, load and save it, sign-ups, start, report a result. Each takes a small `Db` client, checks its input and answers in plain words. Tested on the local Postgres. The register page reads its summary through it. `@runout/api/server` holds the server's use cases (server only), `@runout/api/contract` the request and reply shapes, and `@runout/api/client` the browser's caller. |

## Checks

```bash
npm run check      # everything below, in order
npm run lint
npm run typecheck
npm test           # unit and database tests in every package, including 300 simulated tournaments
npm run test:e2e   # builds, then drives the real screens in Chrome
```

The browser tests cover a full lives tournament, the big-screen board, team registration, an offline reload, and syncing between devices against a stand-in database. `packages/db/tests/db.test.ts` runs the database script on a real Postgres engine (PGlite) and checks its rules. CI runs all of it on every pull request, plus a `races` job that runs concurrent saves against a real Postgres 16 (`packages/db/tests/races.test.ts` and `packages/api/tests/races.test.ts`; locally, set `RUNOUT_PG_BIN` to Postgres 16's `bin` folder, or they skip).

## Known limits

- **Two directors at once.** A second device can open the event with the director link, and each follows the other within a few seconds. Every save says which version it was based on, and the database refuses one based on an old version, so no device overwrites another. The device that was behind shows the newer version and a message, and its own unsent changes are dropped: redo them. Undo takes back the last change to the event, whichever device made it, as far back as that device has been open on the event. A device that joined later cannot undo what happened before it joined. A device that was offline for a while loses everything it changed while offline if another device changed the event in that time.
- **No accounts.** Whoever has the director link can edit, so keep it private.
- **Open sign-up to the database.** Anyone could create junk events in your database by calling it directly. They cannot read or change yours.
- **Offline.** An installed app reloads and keeps working with no signal, or on a connection that stalls, on pages you have opened before. The public live view needs a connection.
