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

## Put it on your phone (about 15 minutes)

1. **Database.** Create a project at supabase.com. In the SQL editor, paste and run `supabase/migrations/0001_tournaments.sql`, then `supabase/migrations/0002_signups.sql` (player sign-up). Run them again whenever a file changes: both are safe to re-run, and the app keeps working in the meantime without the newer protections. Until 0002 has been run, the Sign-ups tab tells the director what is missing.
2. **Hosting.** Import this repo at vercel.com. Add two environment variables from Supabase's API settings:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. **Install.** Open the Vercel URL on your phone and use Add to Home Screen.

The header shows "Live" when changes are reaching the database, and "Saved offline" when they are not. The director's phone is always the source of truth, so a dropped connection never loses the tournament. Changes made offline are published when the connection returns.

## How it is put together

| Path | What it is |
|---|---|
| `lib/engine.ts` | The lives tournament rules as pure functions. No UI or network, so it can move to a native app unchanged. |
| `lib/teams.ts` | Team events: registration, deposits, budget, and the public copy. |
| `lib/signup.ts` | Player sign-up rules: the form checks, spots left, and turning confirmed sign-ups into players. |
| `lib/signup-api.ts` | The database calls behind sign-up. The public register page is `/join/<event id>`. |
| `lib/board.ts` | What the big-screen board shows, as a plain shape any format can produce. |
| `lib/store.ts` | Local-first storage, plus the optional push to Supabase. |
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

The browser tests cover a full lives tournament, the big-screen board, team registration, an offline reload, and syncing between devices against a stand-in database. `tests/db.test.ts` runs the database script on a real Postgres engine (PGlite) and checks its rules. CI runs all of it on every pull request.

## Known limits

- **Two directors at once.** A second device can open the event with the director link, and each follows the other within a few seconds. Every save says which version it was based on, and the database refuses one based on an old version, so no device overwrites another. The device that was behind shows the newer version and a message, and its own unsent changes are dropped: redo them. Undo takes back the last change to the event, whichever device made it, as far back as that device has been open on the event. A device that joined later cannot undo what happened before it joined. A device that was offline for a while loses everything it changed while offline if another device changed the event in that time.
- **No accounts.** Whoever has the director link can edit, so keep it private.
- **Open sign-up to the database.** Anyone could create junk events in your database by calling it directly. They cannot read or change yours.
- **Offline.** An installed app reloads and keeps working with no signal, or on a connection that stalls, on pages you have opened before. The public live view needs a connection.
