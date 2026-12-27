# 0052: An admin merges two player records of the same person, after a preview

Status: assumed (medium and small), by the Builder on Dec 27, for audit gap "Admin can't merge duplicate player records" (decision of Dec 25 08:30 left it for later). Migration `0245_player_merge.sql`. Builds on 0033 (accounts), 0040 (D-C02: a director's correction never moves or merges a record; this is the admin step that one points to) and 0046 (claims).

## Context

One person can end up with more than one player record. A walk-in typed in by a director each week gets a record per event (0003's `only_in_event`), and someone who signed up with two phones has a record per phone. Their sign-ups, results and rating are then split, and a typed-in record whose event's director can't be reached can never join the person's account. Only an admin may join them, because a wrong merge gives one person's sign-ups (with what they typed: phone, email, Fargo ID) to another person's account.

## Decisions

- Medium D-M01: likely duplicates come from three signals, strongest first: records linked to one account, records sharing an email on the record or on any of its sign-ups (matched, never answered), and records with the same name (case and runs of spaces ignored). A record with nothing in it (no sign-up, rated match or league team) is left out, and so is a merged-away record. The same set found two ways shows once, under the stronger reason. Up to 25 groups of up to 6. An admin can also search by part of a name or paste a rankings link or id.
- Medium D-M02: what the admin sees: each record's name, whether it signed up or was typed in, when it was first seen, its newest 8 events (name, date, signed up or typed in), counts of sign-ups, event match results, rated matches, league teams and appeals, the linked account's display name and whether it is on public rankings. Never a phone, an email, a Fargo ID or a rating. Names of hidden players do show here: an admin can't tell two records apart without them.
- Medium D-M03: which record stays is the server's rule, not the admin's pick: a sign-up's record (found by phone, with the name the player typed) over a typed-in one; otherwise the older. The screen says which and why.
- Medium D-M04: a merge moves every sign-up, the event matches and racks that name them, rated matches and the winners in their corrections, appeals, league roster rows and the account link. Live claim codes for both records are cancelled. The kept record is on public rankings only if both records said yes (the more private choice wins). Ratings and seeds are worked out from the rated matches on every read, so the kept record's rating and seed come out of both records' histories after the merge, and its opponents' ratings can move a little too; the preview says so whenever rated matches move. It is refused (clash) when both records are on one event's list, played each other in a rated match, are linked to two different accounts, or are both on a team in the same league season; the admin fixes the cause first (the screen says how: for one event, ask that event's director to take the wrong entry off, since only they can).
- Medium D-M05: the merged-away record stays as a pointer (`merged_into`, `merged_at`). Nothing else on it changes: its name, phone and email stay, so a sign-up with that phone still finds the person and an undo needs nothing about it written down (Dec 27, Reviewer on PR 414: the first version cleared the email and copied in the kept name, which an undo could not put back). Every lookup of a player by phone follows the pointer to the kept record (`coalesce(merged_into, id)`): the server's sign-up (`READ_SIGNUP`, `ADD_REGISTRATION`, `ISSUE_NEW_CODE` in `packages/db/src/store.ts`), the old functions (`register_player`, `sign_up`, `relink_signup_player`, redefined at the end of 0245), a director's phone correction (`server_signup_edit`'s same-phone check) and league joins (`playerFor`). So after a merge, that phone's sign-up for an event the person is already on answers "listed", a new event gets a sign-up on the kept record with its own code, a withdrawn sign-up can come back, and a league join sees the person's team this season. A trigger on every table that names a player sends anything new aimed at a pointer to the kept record, waiting on a merge in progress, so a sign-up racing a merge lands right too. An old rankings link to it opens the kept record's page, under the same rules (a hidden kept record is still not found). Earlier pointers to the merged-away record are moved to the kept one, so a link is one step.
- Medium D-M06: the kept record's name stays as it is when a director's list renames the entry; the event's registration keeps the name typed for it. A kept typed-in record holds other events' rows, so it no longer belongs to one event: deleting its first event no longer deletes it, and a director's claim code can't hand it over after this (the preview says so). A pointer that belonged to one event still goes when that event is deleted.
- Medium D-M07: the merge happens only with the token of the preview the admin read, in one transaction with both records locked. If anything changed (a new sign-up, a result), it answers "changed" and the screen reads the preview again, so a new yes is needed. A retry of the same merge after a lost answer says "already merged" and changes nothing.
- Small D-M08: the confirm is two taps: "Merge these records" opens a question that says it can't be undone from the page; "Yes, merge them" sends once. Nothing is sent before the yes. No button shows while a clash is left.
- Small D-M09: audited with ids only: `player.merged` (actor the admin; subject the linked account, if any). Its `detail` holds everything a hand undo needs and nothing that names or reaches a person: `keepId`, `dropId`; the ids of every row moved (`registrations`, `matches`, `games`, `ratedMatches`, `corrections`, `appeals`, `roster`) and of earlier pointers re-pointed (`repointed`); `accountLink` (`moves`, `same-account`, `none`) and `droppedLinkAt` (when the link that went was made, for `same-account`); `publicBefore` (each record's leaderboard choice before: true, false, or null for none); `keptBefore` (the kept record's `only_in_event` and `kept_at` before); `claimCodesCancelled` (a count). No name, phone or email: the pointer keeps its own (D-M05), so none is needed.
- Small D-M10: routes, all admin only (the role table first, then 0245 again) and no-store: `GET /api/v1/admin/players/duplicates`, `POST /api/v1/admin/players/search` (`{ query }`, words in the body), `GET /api/v1/admin/players/merge?a=&b=` (preview), `POST /api/v1/admin/players/merge` (`{ a, b, token }`). Web page `/admin/players` ("Duplicate players" in the admin pages). No phone screen: the admin pages are web only.

## Undoing a merge by hand

No undo button yet (admin only, a fresh preview token, two taps and clashes refused keep a wrong merge rare). To undo one, an engineer with database access runs the block below on that database as `postgres`, in one go, with `AUDIT_ID` replaced by the `player.merged` entry's id. It puts back, from the entry alone, every row the merge moved, the earlier pointers it re-pointed, the account link, both leaderboard choices and the kept record's event link. The pointer stops pointing first, so the follow trigger leaves rows aimed at it alone. It does not bring back cancelled claim codes (they last 15 minutes; the director makes a new one) and does not move anything written after the merge (a sign-up made since with the merged-away phone stays on the kept record: check sign-ups after `merged_at` and move them the same way if they belong to the other person). There is no audit action for an undo yet: note it in the incident register. `packages/db/tests/player-merge.test.ts` runs this exact block.

```sql
do $undo$
declare
  d jsonb := (select a.detail from public.audit_log a where a.id = AUDIT_ID and a.action = 'player.merged');
  k uuid := (d ->> 'keepId')::uuid;
  x uuid := (d ->> 'dropId')::uuid;
  u uuid := (select a.subject from public.audit_log a where a.id = AUDIT_ID);
  n bigint;
begin
  if d is null then raise exception 'no such merge'; end if;
  perform 1 from public.players p where p.id in (k, x) order by p.id for update;
  if (select p.merged_into from public.players p where p.id = x) is distinct from k then
    raise exception 'that record no longer points at the kept one';
  end if;
  update public.players set merged_into = null, merged_at = null where id = x;
  update public.players set merged_into = x where id in (select jsonb_array_elements_text(d -> 'repointed')::uuid);
  -- Sign-ups and their event matches in one statement (each match names a player registered in its event).
  with r as (
    update public.registrations set player_id = x where id in (select jsonb_array_elements_text(d -> 'registrations')::uuid) returning 1
  ), m as (
    update public.matches
       set player_a = case when player_a = k then x else player_a end,
           player_b = case when player_b = k then x else player_b end,
           winner = case when winner = k then x else winner end
     where id in (select jsonb_array_elements_text(d -> 'matches')::uuid) returning 1
  ) select (select count(*) from r) + (select count(*) from m) into n;
  update public.games
     set winner = case when winner = k then x else winner end,
         breaker = case when breaker = k then x else breaker end
   where id in (select jsonb_array_elements_text(d -> 'games')::uuid);
  update public.rated_matches
     set player_a = case when player_a = k then x else player_a end,
         player_b = case when player_b = k then x else player_b end,
         winner = case when winner = k then x else winner end
   where id in (select jsonb_array_elements_text(d -> 'ratedMatches')::uuid);
  update public.rating_corrections
     set old_winner = case when old_winner = k then x else old_winner end,
         new_winner = case when new_winner = k then x else new_winner end
   where id in (select jsonb_array_elements_text(d -> 'corrections')::uuid);
  update public.rating_appeals set player_id = x where id in (select jsonb_array_elements_text(d -> 'appeals')::uuid);
  update league.roster set player_id = x where id in (select jsonb_array_elements_text(d -> 'roster')::uuid);
  if d ->> 'accountLink' = 'moves' then
    update public.account_players set player_id = x where player_id = k and user_id = u;
  elsif d ->> 'accountLink' = 'same-account' then
    insert into public.account_players (user_id, player_id, linked_at) values (u, x, (d ->> 'droppedLinkAt')::timestamptz);
  end if;
  delete from public.rating_privacy where player_id in (k, x);
  insert into public.rating_privacy (player_id, public)
  select v.id, v.public from (values (k, (d -> 'publicBefore' ->> 'keep')::boolean), (x, (d -> 'publicBefore' ->> 'drop')::boolean)) v(id, public)
   where v.public is not null;
  update public.players
     set only_in_event = d -> 'keptBefore' ->> 'onlyInEvent', kept_at = (d -> 'keptBefore' ->> 'keptAt')::timestamptz
   where id = k;
end
$undo$;
```

## Not done here (later)

- Before running the undo block, keep the more private leaderboard choice: if the person has turned public leaderboards off since the merge, leave it off rather than putting back `publicBefore`.
- A sign-up through the server route at the very moment of a merge, for an event the kept record is already on, can get a one-off error; a retry answers "listed". `READ_SIGNUP` doesn't yet wait on the merge's row lock the way `register_player` does.

- No undo button: the steps above, by hand.
- Download my data lists the kept record's sign-ups (with what was typed on them), not the pointer itself (its own name, phone and email). That is fine while every sign-up it held moved with what was typed on it, which a merge always does; a pointer with nothing moved (it held nothing) holds only what the person typed once. Revisit if a pointer ever holds something no moved row carries.
- Re-running 0003 alone after a merge kept a typed-in record would refuse 0003's narrower players check; the files run in number order, as 0003 says.
- Browser screenshots: this machine has no browser. The screen is drawn and pressed in Node tests; UI QA's walk on `runout-dev` covers the look.

## How to check

`packages/api/tests/player-merge-signups-postgres.test.ts` (real Postgres 16, the real routes: after merging two signed-up records, the merged-away phone signs up for a new event with a code, answers "listed" for an event the person is on, comes back after a withdrawal, signs up through the old `sign_up` and `register_player`, and a league join sees the person's team; each fails on the first version).

`packages/db/tests/player-merge.test.ts` (every function, clash, move, pointer, trigger, grant; 23 of 23 mutations of the migration's rules bite), `packages/db/tests/player-merge-races.test.ts` (real Postgres, two connections: a sign-up and a rated match racing a merge land on the kept record, and a merge that waited on a new sign-up says changed), `packages/api/tests/player-merge-routes.test.ts` (the journey end to end, admin only on the server and in the database, no contact detail in any answer or log, the old rankings link), `apps/events/tests/admin-players.test.ts` (the screen's steps) and `apps/events/tests/admin-screens.test.ts` (the real screen pressed).
