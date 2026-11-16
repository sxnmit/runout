# Runout

Run pool tournaments from your phone. It runs lives tournaments on the night and handles registration for team events.

- Add players with a Fargo rating and the lives fill in from the chart (600+ 1, U600 2, U530 3, U460 4, U400 5). Unrated players default to 3. Every value can be changed by hand.
- Random draw each round. With an odd number, the bye goes to someone with the fewest byes so far.
- Matches are called to tables automatically. Tap the winner, confirm, and the loser drops a life.
- Undo for mis-taps, plus manual life changes for corrections, rebuys and withdrawals.
- Late entries join from the next round.
- Payouts: pot, your cut per player, and the 1st and 2nd split.
- A read-only live view at `/live/<id>` for players' phones or the bar TV.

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

1. **Database.** Create a project at supabase.com. In the SQL editor, paste and run `supabase/migrations/0001_tournaments.sql`.
2. **Hosting.** Import this repo at vercel.com. Add two environment variables from Supabase's API settings:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. **Install.** Open the Vercel URL on your phone and use Add to Home Screen.

The header shows "Live" when changes are reaching the database, and "Offline, saved here" when they are not. The director's phone is always the source of truth, so a dropped connection never loses the tournament.

## How it is put together

| Path | What it is |
|---|---|
| `lib/engine.ts` | The lives tournament rules as pure functions. No UI or network, so it can move to a native app unchanged. |
| `lib/teams.ts` | Team events: registration, deposits, budget, and the public copy. |
| `lib/store.ts` | Local-first storage, plus the optional push to Supabase. |
| `components/` | Director screens, live view, shared pieces. |
| `tests/` | Rules tests, including 300 simulated tournaments. Run with `npm test`. |
| `supabase/migrations/` | Database setup. |

## Known limits in v1

- One director device at a time. The director link opens the tournament on a second phone, but two people editing at once will overwrite each other.
- No accounts. Whoever has the director link can edit, so keep it private.
- No offline app shell yet. The page needs a connection to load, then keeps working if it drops.
