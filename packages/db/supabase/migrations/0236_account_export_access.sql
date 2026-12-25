-- Download my data lists the account's devices and what it owns (Dec 25).
-- Decision 0041 (get my events back, migration 0232) said the complete export
-- must list what the account owns and its devices, never a key or a key's
-- hash; 0231 was written before 0232 and doesn't. This replaces
-- server_account_export once more (same argument, same grants, the format
-- stays runout-account-export/2: /2 has not reached production, and every
-- field 0231 answers keeps its name and meaning), adding one section:
--
--   access        devices: each phone or browser the account got its events
--                 back on (access.devices): its id, phone or browser, when it
--                 was added and last used, and keysFor, the owned things it
--                 holds a device key for (kind, id, when the key was given).
--                 owned: each event, league or team the account owns
--                 (access.owners): kind, id, name and when it was linked.
--                 Never a device key, a key's hash, a grant's id or the
--                 thing's own key hash. Only the account's own rows: another
--                 account's devices and things are not listed.
--
-- Everything else is 0231's function as it stands, copied unchanged (pinned
-- by packages/db/tests/account-export.test.ts). Reads only; changes no row or
-- grant. Security definer with an empty search_path, runout_server's alone.
-- Numbered 0236 in the 0221 block after 0235; it skips 0233 and 0234 while
-- they wait (packages/db/src/local.ts). Depends on 0231 and 0232. Safe to run
-- more than once.
--
-- To take it back: re-run 0231 (no row changes).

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

      'access', jsonb_build_object(
        'devices', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'deviceId', d.id, 'kind', d.kind, 'addedAt', d.created_at, 'lastUsedAt', d.last_used_at,
                   'keysFor', coalesce((
                     select jsonb_agg(jsonb_build_object(
                              'kind', case when o.event_id is not null then 'event' when o.league_id is not null then 'league' else 'team' end,
                              'id', coalesce(o.event_id, o.league_id::text, o.team_id::text),
                              'givenAt', g.created_at) order by g.created_at, g.id)
                       from access.grants g join access.owners o on o.id = g.owner_id
                      where g.device_id = d.id and o.account_id = p_user), '[]'::jsonb))
                   order by d.created_at, d.id)
            from access.devices d where d.account_id = p_user), '[]'::jsonb),
        'owned', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'kind', case when o.event_id is not null then 'event' when o.league_id is not null then 'league' else 'team' end,
                   'id', coalesce(o.event_id, o.league_id::text, o.team_id::text),
                   'name', coalesce(t.state ->> 'name', l.name, tm.name, ''),
                   'linkedAt', o.created_at)
                   order by o.created_at, o.id)
            from access.owners o
            left join public.tournaments t on t.id = o.event_id
            left join league.leagues l on l.id = o.league_id
            left join league.teams tm on tm.id = o.team_id
           where o.account_id = p_user), '[]'::jsonb)),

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
