-- Download my data, complete (Dec 25): 0100's server_account_export answered
-- the account, roles, consents, linked sign-ups and audit entries only. The
-- privacy notice promises a portable copy of everything Runout keeps about
-- you, so this replaces it (same argument, same grants) with the rest of the
-- caller's own rows. The file's format goes from runout-account-export/1 to
-- runout-account-export/2; every /1 field keeps its name and meaning, and
-- these are added:
--
--   memberships   each membership the account holds: venue, plan (name,
--                 price, currency, interval, member discount), status, price
--                 paid, dates, and its history (what changed, when, whether
--                 you did it). No Stripe ids, no other member.
--   leagues       each league roster row of a linked player record (current
--                 and left): the name and role on the team, joined and left,
--                 the team, division, season and league. Teammates are not
--                 listed, so no captain's or teammate's name, phone or email.
--   rankings      visibility: each linked record's leaderboard choice (public
--                 or hidden, whether they ever chose, when).
--                 matches: every rated match of a linked record, from that
--                 record's side: when, where, game type, event, won or lost,
--                 both scores, voided or corrected, and each change's kind
--                 and time. The opponent is named only when they chose to be
--                 on public leaderboards or are one of your own records, as
--                 the rankings profile does; otherwise "Hidden player" with no
--                 id. A director's correction reason is not included.
--                 appeals: each appeal a linked record made: the match, your
--                 reason, status, when, and the decision's answer to you.
--                 Never who decided it.
--                 (ratingHistory, the rating before and after each match, is
--                 worked out by the server from all matches and added by the
--                 route: packages/api/src/server/accounts.ts.)
--   practice      the account's own drills (shared by link or not; never the
--                 link's token), practice sessions with notes, and each score.
--
-- Reads only; changes no row or grant. Security definer with an empty
-- search_path, runout_server's alone, like 0100's. Numbered 0231 in the 0221
-- block: 0227 to 0230 are on open pull requests (league finder, league hall,
-- admin screens, sign-up corrections), so packages/db/src/local.ts lets this
-- skip them; it must reach dev after 0229 (PR 384) and 0230. Depends on
-- 0005, 0100, 0120, 0121, 0140, 0141, 0160 and 0180. Safe to run more than
-- once.
--
-- To take it back: re-run 0100's create or replace of server_account_export
-- (no row changes).

do $migration$
begin
  create or replace function public.server_account_export(p_user uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_doc jsonb;
  begin
    select jsonb_build_object(
      'format', 'runout-account-export/2',
      'exportedAt', now(),
      'userId', p_user,
      'email', (select pg_catalog.to_jsonb(u) ->> 'email' from auth.users u where u.id = p_user),
      'account', (select jsonb_build_object('displayName', a.display_name, 'createdAt', a.created_at, 'updatedAt', a.updated_at)
                    from public.accounts a where a.user_id = p_user),
      'roles', coalesce((select jsonb_agg(jsonb_build_object('role', r.role, 'grantedAt', r.granted_at) order by r.role)
                           from public.account_roles r where r.user_id = p_user), '[]'::jsonb),
      'consents', coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'version', c.version, 'granted', c.granted, 'at', c.at) order by c.at, c.id)
                              from public.account_consents c where c.user_id = p_user), '[]'::jsonb),
      'players', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'playerId', p.id, 'name', p.name, 'phone', p.phone, 'email', p.email, 'linkedAt', l.linked_at,
                 'signups', coalesce((
                   select jsonb_agg(jsonb_build_object(
                            'eventId', g.event_id, 'event', t.state ->> 'name', 'status', g.status, 'name', g.name,
                            'phone', g.phone, 'email', g.email, 'fargoId', g.fargo_id, 'at', g.created_at) order by g.created_at)
                     from public.registrations g left join public.tournaments t on t.id = g.event_id
                    where g.player_id = p.id), '[]'::jsonb)) order by l.linked_at)
          from public.account_players l join public.players p on p.id = l.player_id
         where l.user_id = p_user), '[]'::jsonb),

      'memberships', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'membershipId', m.id,
                 'venue', jsonb_build_object('id', m.venue_id, 'name', v.name),
                 'plan', jsonb_build_object('id', pl.id, 'name', pl.name, 'priceCents', pl.price_cents, 'currency', pl.currency,
                                            'interval', pl."interval", 'eventDiscountPct', pl.event_discount_pct),
                 'status', m.status, 'priceCents', m.price_cents, 'startedAt', m.started_at, 'periodEnd', m.period_end,
                 'cancelAt', m.cancel_at, 'createdAt', m.created_at, 'updatedAt', m.updated_at,
                 'history', coalesce((
                   select jsonb_agg(jsonb_build_object('at', h.at, 'action', h.action, 'status', h.status,
                                                       'byYou', h.by_user is not distinct from p_user) order by h.at, h.id)
                     from public.membership_history h where h.membership_id = m.id), '[]'::jsonb)) order by m.created_at, m.id)
          from public.memberships m
          join public.membership_plans pl on pl.id = m.plan_id
          left join venue.venues v on v.id = m.venue_id
         where m.user_id = p_user), '[]'::jsonb),

      'leagues', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'rosterId', r.id, 'playerId', r.player_id, 'displayName', r.display_name, 'role', r.role,
                 'joinedAt', r.joined_at, 'leftAt', r.left_at,
                 'team', jsonb_build_object('id', tm.id, 'name', tm.name, 'withdrawn', tm.withdrawn_at is not null),
                 'division', jsonb_build_object('id', d.id, 'name', d.name),
                 'season', jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'gameType', s.game_type, 'startsOn', s.starts_on),
                 'league', jsonb_build_object('id', lg.id, 'name', lg.name, 'archived', lg.archived_at is not null))
                 order by r.joined_at, r.id)
          from public.account_players l
          join league.roster r on r.player_id = l.player_id
          join league.teams tm on tm.id = r.team_id
          join league.divisions d on d.id = tm.division_id
          join league.seasons s on s.id = r.season_id
          join league.leagues lg on lg.id = s.league_id
         where l.user_id = p_user), '[]'::jsonb),

      'rankings', jsonb_build_object(
        'visibility', coalesce((
          select jsonb_agg(jsonb_build_object('playerId', l.player_id, 'public', coalesce(rp.public, false),
                                              'chosen', rp.player_id is not null, 'updatedAt', rp.updated_at)
                           order by l.linked_at, l.player_id)
            from public.account_players l left join public.rating_privacy rp on rp.player_id = l.player_id
           where l.user_id = p_user), '[]'::jsonb),
        'matches', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'matchId', m.id, 'playerId', l.player_id, 'playedAt', m.played_at, 'recordedAt', m.recorded_at,
                   'venue', jsonb_build_object('id', m.venue_id, 'name', v.name),
                   'gameType', m.game_type, 'eventId', m.event_id, 'event', t.state ->> 'name',
                   'won', m.winner = l.player_id,
                   'yourScore', case when m.player_a = l.player_id then m.score_a else m.score_b end,
                   'opponentScore', case when m.player_a = l.player_id then m.score_b else m.score_a end,
                   'opponent', case
                     when coalesce(op.public, false)
                          or exists (select 1 from public.account_players l2 where l2.user_id = p_user and l2.player_id = o.id)
                       then jsonb_build_object('playerId', o.id, 'name', o.name)
                     else jsonb_build_object('playerId', null, 'name', 'Hidden player')
                   end,
                   'voided', m.voided, 'corrected', m.corrected,
                   'changes', coalesce((
                     select jsonb_agg(jsonb_build_object('kind', c.kind, 'at', c.made_at, 'byAppeal', c.appeal_id is not null)
                                      order by c.made_at, c.id)
                       from public.rating_corrections c where c.match_id = m.id), '[]'::jsonb))
                   order by m.played_at, m.id, l.player_id)
            from public.account_players l
            join public.rated_matches m on l.player_id in (m.player_a, m.player_b)
            cross join lateral (select case when m.player_a = l.player_id then m.player_b else m.player_a end as id) x
            join public.players o on o.id = x.id
            left join public.rating_privacy op on op.player_id = o.id
            left join venue.venues v on v.id = m.venue_id
            left join public.tournaments t on t.id = m.event_id
           where l.user_id = p_user), '[]'::jsonb),
        'appeals', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'appealId', a.id, 'matchId', a.match_id, 'playerId', a.player_id, 'reason', a.reason,
                   'openedAt', a.opened_at, 'status', a.status, 'decidedAt', a.decided_at, 'answer', a.note)
                   order by a.opened_at, a.id)
            from public.account_players l join public.rating_appeals a on a.player_id = l.player_id
           where l.user_id = p_user), '[]'::jsonb)),

      'practice', jsonb_build_object(
        'drills', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'drillId', d.id, 'name', d.name, 'setup', d.setup, 'goal', d.goal, 'skill', d.skill, 'level', d.level,
                   'scoreKind', d.score_kind, 'outOf', d.out_of, 'shared', d.share_token is not null,
                   'createdAt', d.created_at, 'updatedAt', d.updated_at) order by d.created_at, d.id)
            from practice.drills d where d.owner_id = p_user), '[]'::jsonb),
        'sessions', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'sessionId', s.id, 'practisedOn', s.practised_on, 'notes', s.notes,
                   'createdAt', s.created_at, 'updatedAt', s.updated_at,
                   'scores', coalesce((
                     select jsonb_agg(jsonb_build_object(
                              'drillId', coalesce(sc.drill_id::text, sc.builtin_slug), 'builtIn', sc.builtin_slug is not null,
                              'drillName', sc.drill_name, 'scoreKind', sc.score_kind, 'outOf', sc.out_of,
                              'value', sc.value, 'source', sc.source) order by sc.position)
                       from practice.scores sc where sc.session_id = s.id and sc.owner_id = p_user), '[]'::jsonb))
                   order by s.practised_on, s.created_at, s.id)
            from practice.sessions s where s.owner_id = p_user), '[]'::jsonb)),

      'audit', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'action', e.action, 'byYou', e.actor = p_user, 'detail', e.detail) order by e.at, e.id)
                           from public.audit_log e where e.actor = p_user or e.subject = p_user), '[]'::jsonb)
    ) into v_doc;
    if v_doc -> 'account' = 'null'::jsonb and v_doc ->> 'email' is null
       and not exists (select 1 from auth.users u where u.id = p_user) then
      return null;
    end if;
    perform public.account_audit(p_user, p_user, 'account.exported');
    return v_doc;
  end
  $fn$;

  revoke all on function public.server_account_export(uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_account_export(uuid) from service_role';
  end if;
  grant execute on function public.server_account_export(uuid) to runout_server;
end
$migration$;
