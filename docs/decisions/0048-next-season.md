# 0048 Start next season with last season's teams

| Field | Value |
|---|---|
| id | 0048 (records D-N01 to D-N07) |
| date | 2026-12-25 |
| role | Builder (agent/season-carry-over) |
| type | assumption |
| size | medium (ASSUMED, Sunny informed in the lead's report) |
| status | assumed |

## Context

Product audit, Dec 25, gap 5: a league operator starting a new season starts from nothing. Every captain makes their team again and every player rejoins by link. The lead asked for a "Start next season" step on web and phone where the operator picks which of last season's teams and players come back (all by default). Copy team names, captains and rosters only, never results or standings. Contacts come along only while the old row still holds them, and nobody gets a message. Each captain keeps their captain powers through their existing device keys or account (decision [0041](0041-get-my-events-back.md)). No format, rule or fee changes.

## What it does

- `GET /api/v1/leagues/:leagueId/seasons/:seasonId/next` (operator key): last season's teams with their active players (name, captain or player, whether their player record is still there), its divisions, and the settings the next season gets. No phone, email, code or hash.
- `POST` to the same address (operator key) with `{ name, startsOn, weekday?, skipTeams, skipPlayers }`: in one transaction, a new draft season with last season's settings, its divisions by name, and the teams and players not left out. Answers the new season and each team's name and player count, plus a new `captainCode` for each team that gets one (D-N03), shown once. No other code of any kind. A second next season with the same name in the league (a double tap, two devices) is refused.
- A team read with its captain code (`GET .../teams/:teamId`) now also lists `later`: the same team in later seasons, which opens with the same code.
- Web: a "Start next season" button on a season that has started (manage screen), opening the picker in place; on a captain's team page, a "You're back for <season>" card. Phone: the same card on the operator's season screen, a picker screen (`/leagues/run/<league>/next?from=<season>`), and the captain's card on the team page.
- Rules: `packages/domain/src/league-carry.ts`; statements: `packages/db/src/league/carry.ts`; route: `packages/api/src/server/league/carry.ts`. No migration.

## Decisions

- **D-N01 (medium) Same settings, only the dates change.** The next season copies game, format, rounds, games per match, points, roster limits and playoff size as they are. The operator gives a name, first night and league night (last season's by default). Nights off don't carry: they are last season's dates. The new season starts in setup (draft), so the operator can change any setting before opening it, through the existing edit step and its checks. Nothing about format, rules or fees is decided here; leagues have no fee.
- **D-N02 (medium) Only from a season that has started.** Running, playoffs or done. Such a season can't be deleted, so last season's teams (and the device keys and owners tied to them) stay. A draft, open or cancelled season answers "A next season starts from one that has started." An archived league is refused as elsewhere.
- **D-N03 (medium) A team keeps its captain code while everyone who could hold it comes back.** A captain code is one per team, given to whoever made the team (a co-captain made by a role change gets none). A brought-back team gets last season's captain code hash, so the captain's code, and a device key for last season's team (0232 resolves it to the same hash within the league), open the new team with no new code made or shown. "Get my events back" still lists last season's team; its page points to the new one. No owner row is copied, so no migration is needed. The new team gets a new join code nobody is shown: last season's link stays last season's, and the captain makes a new link on the new team's page.
  - **Except (Reviewer, PR 402):** when the team's maker or any captain doesn't come back (left out, no longer on record, or left during the season), the old code must not run the new team. The new team gets a new captain code: only its hash is stored, and the code is answered once in the POST reply for the operator to pass to a captain who did come back. It is never logged, audited or kept on the operator's device; both screens show it until the operator taps Done. The picker says which teams get one before sending. The maker is found by their row's `joined_at` matching the team's `created_at` (both are written in one transaction; a copied team's rows all match, so each counts). Leaving resets role to player, so role alone can't find them; a maker who stepped down to player still counts, and a team whose maker row is gone (left, or deleted before the start) always gets a new code. Last season's team keeps its own code and is untouched, and its `later` list doesn't show a team that got a new code.
  - **Device-key captains (known limit).** The new team has no owner row. So claiming the new team to an account with a device key for last season's team answers wrong-key (claim it with the captain code instead), and if last season is later cancelled and deleted, that device key stops opening the new team; the captain code still does. A team that got a new code doesn't open with last season's device key at all, by design.
- **D-N04 (medium) Players come by record, never by contact.** A brought-back roster row points at the same player record (`player_id`), with the same name and role, so the operator sees the phone the record still holds, and no contact is copied anywhere. A row whose record is gone (`player_id` null, the person's data deleted) can't come back. Players who left last season aren't listed. A withdrawn team can't come back. Brought-back players have no leave code (their phone's code is for last season's row): their captain or the operator takes them off.
- **D-N05 (small) A team must keep one of its captains.** A team that comes back without any of its captains (on record) is refused with the team's name, so a team never lands with no captain. Leaving the whole team out is fine.
- **D-N06 (small) The operator sends what is left out.** All by default, so the body names only what doesn't come; at most 150 teams and 150 players a request (the league routes' 8 KB body cap). An id that isn't one of last season's is refused, so a stale screen can't pass. Nothing is written on any refusal.
- **D-N07 (small) Nobody is told.** No email, text or push. Players see the new season on My leagues (through their record) and the league page; captains see the card on last season's team page.

## Privacy

No new data and no new reader: the new rows hold the same names and roles and link the same records, read by the same people (operator: phones; captains: names). It does put a person's record in another season without them joining it again, which moves "their last league season" later for the retention rule still waiting on Sunny (privacy notice question 10, retention questions A and B). The privacy notice and retention table say so.

## Open for Sunny (not blocking)

- Should brought-back players be told, or be able to say no themselves (today only the captain or operator can take them off)? A later option (Reviewer, PR 402, not built): let a player's last-season leave code take that same person off their brought-back row in a later season of the same league, checked on the server, and show the new season on the phone's Leave card.
