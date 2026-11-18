# Runout

Run pool tournaments from your phone. It runs lives tournaments on the night and handles registration for team events.

- Add players with a Fargo rating and the lives come from the chart (600+ 1, U600 2, U530 3, U460 4, U400 5). For a player with no rating, the director sets the lives on a counter. Lives can be changed by hand afterwards.
- A fresh random draw every round: everyone still alive is shuffled and paired off. With an odd number, the bye goes to someone with the fewest byes so far. When every match of the round is played, the survivors are shuffled again.
- The draw is shown as a deck of cards. Every name is laid out face up, the cards are turned over and shuffled, then dealt into the matches one by one. Anyone on the live link watches it happen, and every round's draw stays in a history they can open or replay.
- A draw cannot be re-rolled. Each tournament has a private seed fixed when it is created, and every round's shuffle is worked out from it. Undoing a result and entering it again deals the same draw.
- Matches are called to tables automatically. Tap the winner, confirm, and the loser drops a life.
- Undo for mis-taps, plus manual life changes for corrections, rebuys and withdrawals.
- The player list locks at Start. Nobody can be added once the first round is drawn.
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

Open http://localhost:3000. With no database connected it still works. Everything is saved on the device, and the live view only works in the same browser.

To try the live view across devices, connect the test database as described under "Two databases" below. Never put the live database's address or key in `.env.local`.

## Put it on your phone (about 15 minutes)

1. **Database.** Create a project at supabase.com. In the SQL editor, paste and run `supabase/migrations/0001_tournaments.sql`. Run it again whenever that file changes: it is safe to re-run, and the app keeps working in the meantime without the newer protections. The script also adds the table to the realtime publication, which is the only other setting the app needs.
2. **Hosting.** Import this repo at vercel.com. Add the environment variables described under "Two databases" below.
3. **Install.** Open the Vercel URL on your phone and use Add to Home Screen.

The header shows "Live" when changes are reaching the database, and "Saved offline" when they are not. The director's phone is always the source of truth, so a dropped connection never loses the tournament. Changes made offline are published when the connection returns.

## Two databases

Only the production site may write to the live database. Preview deployments and local development use a second, separate Supabase project, so testing can never touch a real tournament.

| Variable | Production on Vercel | Preview and Development on Vercel, and `.env.local` |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | live project URL | test project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | live project anon key | test project anon key |
| `NEXT_PUBLIC_PRODUCTION_SUPABASE_URL` | live project URL | live project URL |

The last variable is how a build recognises the live database. Set it to the live URL in every environment.

The code backs this up in case the variables are set wrong (`lib/database.ts`, covered by `tests/database.test.ts`). Only a build that Vercel marks as production may use the live database. Any other build, including local development, saves on the device only, and says why in a banner at the top of every page, when:

- its database URL is the live one, or
- `NEXT_PUBLIC_PRODUCTION_SUPABASE_URL` is empty, so it cannot tell.

A non-production build on a different database shows a "Test database" banner instead, so a preview is never mistaken for the real site.

Limits: the guard compares the address the build was given, so it is only as good as the live URL in `NEXT_PUBLIC_PRODUCTION_SUPABASE_URL`, and it does not stop someone running SQL against the live project by hand. A production build that is pointed at the test database is not caught either; the header shows "Live" there too, so check which URL the production variables hold. Changing a variable in Vercel only takes effect on the next deployment.

### Setting it up (Sunny)

1. In Supabase, create a second project for testing. Name it so it cannot be confused with the live one, for example `runout-test`.
2. In the test project's SQL editor, paste and run `supabase/migrations/0001_tournaments.sql`. Nothing else needs enabling: the script creates the table and functions and adds the table to the realtime publication.
3. From the test project's API settings, copy the project URL and the anon key. From the live project, copy its project URL.
4. In Vercel, open the project's Settings, then Environment Variables. For `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, set the live values for Production only, and add the test values scoped to Preview and Development only. Make sure no variable is ticked for all three environments.
5. Add `NEXT_PUBLIC_PRODUCTION_SUPABASE_URL` with the live project URL, ticked for Production, Preview and Development.
6. Locally, copy `.env.example` to `.env.local` and fill it in with the test URL and anon key, and the live URL in `NEXT_PUBLIC_PRODUCTION_SUPABASE_URL`.
7. Redeploy a preview, for example by pushing to a branch or redeploying an existing preview from the Vercel dashboard. Do not redeploy production until after the event.
8. Check it. Open the preview and confirm the "Test database" banner is at the top of the page. Create an event, add a player, and open its `/live/<id>` link on another device: the header should say "Live". In the test project's Table Editor the `tournaments` table should hold the event, and the live project's table should not. Open the production site and confirm there is no banner.
9. To see the guard work, temporarily set the Preview `NEXT_PUBLIC_SUPABASE_URL` to the live URL and redeploy a preview. It should show a red banner saying it is pointed at the live database and save on the device only. Then put the test URL back.

## How it is put together

| Path | What it is |
|---|---|
| `lib/engine.ts` | The lives tournament rules as pure functions. No UI or network, so it can move to a native app unchanged. |
| `lib/teams.ts` | Team events: registration, deposits, budget, and the public copy. |
| `lib/board.ts` | What the big-screen board shows, as a plain shape any format can produce. |
| `lib/store.ts` | Local-first storage, plus the optional push to Supabase. |
| `lib/database.ts` | Decides whether this build may use the configured database (see "Two databases"). |
| `lib/use-event.ts` | Load, change, undo and publish one event. Shared by every director screen. |
| `lib/use-public-event.ts` | Follow the public copy of one event. Shared by the live view and the board. |
| `components/` | Director screens, live view, shared pieces. `draw.tsx` is the card draw, written so any format can use it. |
| `tests/` | Unit tests for the rules. |
| `e2e/` | Browser tests for every flow. |
| `public/sw.js` | Service worker for offline reloads. |
| `supabase/migrations/` | Database setup. |

## Checks

```bash
npm run check      # everything below, in order
npm run lint
npm run typecheck
npm test           # rules: unit tests, including 300 simulated tournaments
npm run test:e2e   # builds, then drives the real screens in Chrome
```

The browser tests cover a full lives tournament, the big-screen board, team registration, an offline reload, the test-database banner, and syncing between devices against a stand-in database. The unit tests cover which builds may use which database. `tests/db.test.ts` runs the database script on a real Postgres engine (PGlite) and checks its rules. CI runs all of it on every pull request.

## Known limits

- **Two directors at once.** A second device can open the event with the director link, and each follows the other within a few seconds. Every save says which version it was based on, and the database refuses one based on an old version, so no device overwrites another. The device that was behind shows the newer version and a message, and its own unsent changes are dropped: redo them. Undo takes back the last change to the event, whichever device made it, as far back as that device has been open on the event. A device that joined later cannot undo what happened before it joined. A device that was offline for a while loses everything it changed while offline if another device changed the event in that time.
- **No accounts.** Whoever has the director link can edit, so keep it private.
- **Open sign-up to the database.** Anyone could create junk events in your database by calling it directly. They cannot read or change yours.
- **Offline.** An installed app reloads and keeps working with no signal, or on a connection that stalls, on pages you have opened before. The public live view needs a connection.
