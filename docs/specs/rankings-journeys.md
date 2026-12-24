# Rankings: user journeys and expected results

Written test-first by Team C (tester), Dec 17, 2026, before the rankings code.
Each journey names the test that checks it. Tests skip with a TODO until the
code exists:

- Domain: `packages/domain/tests/rating.test.ts` (rating engine, leaderboards, stats, corrections, appeals)
- Server: `packages/api/tests/rankings-routes.test.ts` (routes, permissions, errors)

## The rating (ASSUMED, medium: an internal Fargo-style rating)

Runout keeps its own rating on the Fargo scale. It is not FargoRate's official
number and must never be shown as one.

- Win chance per game: `1 / (1 + 2 ^ ((theirs - mine) / 100))`. 100 points ahead is 2 to 1 per game.
- Win chance for a race: the chance of reaching your race first, game by game.
- New players start at 500, or at the Fargo rating a director entered for them.
- A player is provisional until they have played `PROVISIONAL_GAMES` rated games. Provisional players move faster, move established opponents less, and are left off leaderboards unless asked for.
- Each recorded match updates both players. With a score (7-5), every game counts. Without one, the match counts as one game.
- Ratings stay between 100 and 1000. Shown ratings are whole numbers.
- Ratings are always recomputed from the recorded matches in time order, so a correction to an old match fixes every rating after it.

## Journeys

### 1. A player views their rating and history
1. Player opens their profile (`GET /api/v1/rankings/players/:id`).
2. They see their name, rating (whole number), whether it is provisional, and games played.
3. They see wins, losses, win rate, best rating, current streak, last 10 results (newest first) and a record per game type.
4. They see each match newest first: date, opponent, won or lost, rating before and after, and a "corrected" mark when a director changed it.
- Expected: numbers match the recorded matches; voided matches don't show or count. A player with no matches sees 500, provisional, an empty record.
- Tests: `profileStats: ...` (domain), `profile: rating, stats and history newest first` (server).

### 2. A spectator views leaderboards (no sign-in)
1. Opens the leaderboard (`GET /api/v1/rankings/leaderboard`).
2. Filters by venue (`?venueId=`), game type (`?gameType=`), or both.
3. Can include provisional players (`?includeProvisional=true`) and set a length (`?limit=`, 1 to 200, default 100).
- Expected: highest first; equal ratings share a rank (1, 2, 2, 4). Per game type uses ratings from that game type's matches only. Per venue lists only players who played a counted match there, on the same rating. Hidden players never appear.
- Errors: an unknown game type, a malformed venue id or a bad limit is 400 naming the field. A well-formed venue id with no venue is 404.
- Tests: `leaderboard ...` (both files).

### 3. A director corrects a result
1. The owner or manager of the venue where the match was played opens the match and picks "change winner" or "void", with a reason.
2. `POST /api/v1/rankings/matches/:matchId/corrections`.
- Expected: the match shows the new winner (or is gone, when voided); every rating after it is recomputed; both players' histories mark the match "corrected"; the leaderboard moves.
- Refused (422, nothing changes): the winner isn't in the match, the winner is the same, the match is already voided, or the reason is empty or too long.
- Not allowed (403, nothing changes): plain staff, another venue's owner, the players, anyone else. Signed out is 401. An unknown match is 404.
- Tests: `correctionRefusal`, `applyCorrection ...` (domain), `corrections: ...`, `a venue owner or manager changes a winner`, `an owner voids a match` (server).

### 4. A player appeals a result, and the director decides
1. A player in the match files an appeal with a reason within 14 days of the match (`POST /api/v1/rankings/matches/:matchId/appeals`).
2. The venue's owner or manager sees open appeals, oldest first (`GET /api/v1/rankings/appeals?venueId=`).
3. They uphold it (naming the right winner, which applies a correction) or reject it, with a note (`POST /api/v1/rankings/appeals/:appealId/decision`).
- Expected: upheld moves the ratings like a correction; rejected changes nothing; the appeal leaves the open list; an appeal is decided once.
- Refused: not in the match or no linked player (403), after 14 days, a second appeal by the same player on the same match, or a voided match (422), no reason (400). Either player may appeal; one player's appeal doesn't block the other's.
- Tests: `appealRefusal`, `decisionRefusal` (domain), the three appeals tests (server).

### 5a. Rankings are opt-in (Quebec Law 25, privacy by default)
1. A player with rated matches who never chose is on no leaderboard (overall, per venue, per game type, with provisional), their profile is 404 to everyone else, and opponents see them as "Hidden player". They still see their own profile, marked not public. Their rating still counts.
2. They turn on "Show me on public rankings" (`PATCH /api/v1/rankings/me` with `{ "public": true }`): listed everywhere they played, their name shows in opponents' histories.
3. They turn it off again (`{ "public": false }`): off every leaderboard and 404 again.
- Storage: listed only while `rating_privacy.public` is true (0141); no row means hidden.
- Tests: `opt-in: ...` (server, rankings-routes), opt-in lines in rankings-postgres (real Postgres).

### 5. A player removes themself from public leaderboards (privacy)
1. Signed-in player turns off "Show me on public leaderboards" (`PATCH /api/v1/rankings/me` with `{ "public": false }`).
- Expected: gone from every leaderboard (overall, per venue, per game type, with provisional); their profile is 404 to everyone else, the same answer as a player who doesn't exist; they still see their own profile, marked not public; in other players' histories they show as "Hidden player" with no id; nobody's rating changes.
2. They turn it back on (`{ "public": true }`): they're listed again.
- Errors: signed out 401; an account with no linked player 404; a bad body 400.
- Tests: `a player hides themself ...`, `hiding doesn't change anyone's rating`, `PATCH /me ...` (server), `leaderboard: hidden players are never listed ...` (domain).

## Cross-cutting
- When the server has no database, limits secret or sign-in keys, every route answers 503 use-legacy.
- The request log never holds a token, a user id, a player id or a body.
- A caller's players are the player records linked to the token's account in the accounts area's `account_players` (the one link; `players.account_id` is not read). An account with several records hides, shows, sees and appeals as all of them; there is no second sign-in.
