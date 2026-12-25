-- Runout: a director corrects a sign-up's or a team request's details.
--
-- The privacy notice (docs/legal/privacy-notice-draft.md, "Correct") tells
-- players and captains to ask the event's director to correct what they
-- typed. Until now a director could only confirm, waitlist, remove, add,
-- decline or restore. This adds the correction itself, and writes each one to
-- the audit log (0100) with the names of the fields that changed: never the
-- old or the new values, so the log holds no contact details.
--
--   server_signup_edit  a player sign-up's name, phone and email. Called by
--                       the server's route only (runout_server, after the
--                       director key has passed, with the event's sign-up
--                       settings row and event row locked as every director
--                       change to sign-ups takes them; packages/db store.ts).
--                       The input checks are the sign-up's own (checkSignup
--                       in packages/domain), run by the route first.
--   edit_team_request   a team request's team name, captain's name, phone
--                       and email, and its players' names. Needs the key, like
--                       the other team sign-up functions (0226), which have no
--                       server route yet. Checked exactly as register_team
--                       checks a new request.
--
-- Neither is locked once the event is over or cancelled: a director's other
-- changes to sign-ups still work then (Move up, Remove, Restore, Decline), and
-- a correction is a player's right for as long as the details are kept
-- (docs/legal/retention.md: with the event). A team already added to the
-- event is corrected on the Teams tab, where its copy lives.
--
-- Depends on 0002 (registrations, players, phone_key), 0010, 0012
-- (runout_server), 0100 (audit_log), 0102 and 0193 (the audit actions so
-- far) and 0226 (team requests). The audit action list also carries 0228's
-- two league actions, so this can land before or after 0228; if 0228 lands
-- after this file, 0228's list must carry this file's two actions too (its
-- add constraint would fail once a correction was logged).
-- Safe to run more than once.
--
-- To take it back: drop the two functions; to narrow the action check, first
-- delete the audit rows with action 'signup.updated' or 'team_request.updated',
-- then re-run 0193's two constraint lines.

do $migration$
begin
  alter table public.audit_log drop constraint if exists audit_log_action_check;
  alter table public.audit_log add constraint audit_log_action_check check (action in (
    'account.created', 'account.updated', 'account.exported', 'account.deleted',
    'consent.changed', 'player.linked', 'player.unlinked',
    'role.granted', 'role.revoked', 'audit.purged', 'account.deletion_unfinished',
    'venue.invited', 'venue.invite_cancelled', 'venue.joined', 'venue.role_changed', 'venue.left',
    'venue.profile_unlinked',
    'league.hall_set', 'league.hall_cleared',
    'signup.updated', 'team_request.updated'
  ));
end
$migration$;

-- ---------------------------------------------------------------------------
-- A player sign-up's name, phone and email
-- ---------------------------------------------------------------------------

-- The values come checked and cleaned by the route (cleanSignupDetails:
-- the name in NFC with its spaces collapsed, the phone trimmed, a blank email
-- as null). Answers { found, fields }: found false when this event has no
-- sign-up with that id (a typed-in player is not a sign-up); fields the names
-- of the fields that changed, empty when nothing did (then nothing is written
-- and nothing logged).
--
-- A new phone moves the sign-up to the person that phone belongs to (one
-- person per phone, 0002), made from these details when the phone is new, so
-- the "already on the list" check and one sign-up per person per event follow
-- the corrected phone. Refused when another sign-up for this event already
-- has that phone. The person the old phone belonged to is deleted when nothing
-- refers to them any more (no sign-up for any event, no account link, nothing
-- in any table with a key to players), as delete_event (0010) deletes people
-- on no list; otherwise they stay, with their history.
create or replace function public.server_signup_edit(p_event_id text, p_registration_id uuid, p_name text, p_phone text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.registrations%rowtype;
  v_old_key text;
  v_new_key text := public.phone_key(p_phone);
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_player uuid;
  v_fields text[] := '{}';
  v_ref record;
  v_used boolean := false;
begin
  if coalesce(btrim(p_name), '') = '' or length(p_name) > 60 then
    raise exception 'enter the player''s name';
  end if;
  if coalesce(btrim(p_phone), '') = '' or length(p_phone) > 30 then
    raise exception 'enter the player''s phone number';
  end if;

  select * into v_reg from public.registrations
   where id = p_registration_id and event_id = p_event_id and source = 'signup'
   for update;
  if not found then
    return jsonb_build_object('found', false, 'fields', '[]'::jsonb);
  end if;
  select phone_key into v_old_key from public.players where id = v_reg.player_id;

  if v_reg.name is distinct from p_name then v_fields := array_append(v_fields, 'name'); end if;
  if v_reg.phone is distinct from p_phone then v_fields := array_append(v_fields, 'phone'); end if;
  if v_reg.email is distinct from v_email then v_fields := array_append(v_fields, 'email'); end if;
  if cardinality(v_fields) = 0 then
    return jsonb_build_object('found', true, 'fields', '[]'::jsonb);
  end if;

  if v_new_key is distinct from v_old_key then
    insert into public.players (name, phone, phone_key, email)
    values (p_name, p_phone, v_new_key, v_email)
    on conflict (phone_key) do nothing;
    -- Held until this commits, so a delete_event elsewhere can't remove them in between.
    select id into v_player from public.players where phone_key = v_new_key for key share;
    if exists (select 1 from public.registrations r where r.event_id = p_event_id and r.player_id = v_player and r.id <> v_reg.id) then
      raise exception 'another sign-up for this event already has that phone';
    end if;
    update public.registrations set player_id = v_player where id = v_reg.id;

    -- The old phone's person, unless anything still refers to them.
    if not exists (select 1 from public.registrations r where r.player_id = v_reg.player_id)
       and (select to_jsonb(p) ->> 'account_id' from public.players p where p.id = v_reg.player_id) is null then
      for v_ref in
        select c.conrelid::regclass::text as tbl, a.attname as col
          from pg_catalog.pg_constraint c
          join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         where c.contype = 'f' and c.confrelid = 'public.players'::regclass
      loop
        execute format('select exists (select 1 from %s where %I = $1)', v_ref.tbl, v_ref.col) into v_used using v_reg.player_id;
        exit when v_used;
      end loop;
      if not v_used then
        begin
          delete from public.players where id = v_reg.player_id;
        exception when foreign_key_violation then
          -- Something came to refer to them meanwhile. Keep them.
          null;
        end;
      end if;
    end if;
  end if;

  update public.registrations set name = p_name, phone = p_phone, email = v_email where id = v_reg.id;
  insert into public.audit_log (actor, subject, action, detail)
  values (null, null, 'signup.updated',
          jsonb_build_object('eventId', p_event_id, 'registrationId', v_reg.id, 'fields', to_jsonb(v_fields)));
  return jsonb_build_object('found', true, 'fields', to_jsonb(v_fields));
end;
$$;

revoke all on function public.server_signup_edit(text, uuid, text, text, text) from public, anon, authenticated;
do $grants$
begin
  -- Supabase's own server role gets new functions by default too; a local database may not have it.
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_signup_edit(text, uuid, text, text, text) from service_role';
  end if;
end
$grants$;
grant execute on function public.server_signup_edit(text, uuid, text, text, text) to runout_server;

-- ---------------------------------------------------------------------------
-- A team request's team name, captain's contact and players' names
-- ---------------------------------------------------------------------------

-- Every input is checked here as register_team (0226) checks a new request,
-- with the same words: the director's form checks first (teamSignupProblems).
-- Skill levels come with the players and are checked too, so the cap still
-- holds. A request waiting for the host is checked against the other teams'
-- names and players (team_conflict, leaving itself out); a declined one is
-- checked when it is restored, as before. A phone another request for this
-- event has is refused (one request per phone). An added request is refused:
-- its team is on the event now, corrected on the Teams tab.
-- Answers { fields }: the names of the fields that changed, empty when none
-- did (then nothing is written and nothing logged).
create or replace function public.edit_team_request(
  p_id text,
  p_key text,
  p_request_id uuid,
  p_team_name text,
  p_captain_name text,
  p_captain_phone text,
  p_email text,
  p_players jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.team_requests%rowtype;
  v_team text := public.team_clean_name(p_team_name);
  v_captain text := public.team_clean_name(p_captain_name);
  v_phone text := btrim(coalesce(p_captain_phone, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_digits integer := length(regexp_replace(btrim(coalesce(p_captain_phone, '')), '\D', '', 'g'));
  v_state jsonb;
  v_size integer;
  v_cap integer;
  v_player jsonb;
  v_name text;
  v_sl numeric;
  v_names text[] := '{}';
  v_players jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_i integer := 0;
  v_problem text;
  v_fields text[] := '{}';
begin
  perform public.require_director(p_id, p_key);

  if v_team = '' then
    raise exception 'enter your team''s name';
  end if;
  if length(v_team) > 60 then
    raise exception 'that team name is too long';
  end if;
  if public.team_name_hidden(v_team) then
    raise exception 'the team name has a character that can''t be shown';
  end if;
  if v_captain = '' then
    raise exception 'enter the captain''s name';
  end if;
  if length(v_captain) > 60 then
    raise exception 'the captain''s name is too long';
  end if;
  if public.team_name_hidden(v_captain) then
    raise exception 'the captain''s name has a character that can''t be shown';
  end if;
  if not (v_phone ~ '^[0-9 ()+.-]+$' and length(v_phone) <= 30 and v_digits between 10 and 15) then
    raise exception 'enter a phone number the host can reach the captain on';
  end if;
  if v_email is not null and not (v_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and length(v_email) <= 120) then
    raise exception 'that does not look like an email address';
  end if;

  -- The locks set_team_request_status takes, in its order: the settings row
  -- (register_team's lock, so a correction and a new request take turns),
  -- the request, then the event for share.
  perform 1 from public.team_signup_settings where event_id = p_id for update;
  select * into v_request from public.team_requests where id = p_request_id and event_id = p_id for update;
  if not found then
    raise exception 'no such request';
  end if;
  if v_request.status = 'added' then
    raise exception 'this team is already on your team list. To change its details, edit it in the Teams tab';
  end if;
  select state into v_state from public.tournaments where id = p_id for share;
  v_size := public.team_event_number(v_state, 'teamSize', 1, 20);
  v_cap := public.team_event_number(v_state, 'slCap', 1, 1000);
  if (v_state ->> 'kind') is distinct from 'team' or v_size is null or v_cap is null then
    raise exception 'this event does not take team sign-ups';
  end if;

  if jsonb_typeof(p_players) is distinct from 'array' or jsonb_array_length(p_players) <> v_size then
    raise exception 'a team needs exactly % players', v_size;
  end if;
  for v_player in select value from jsonb_array_elements(p_players) loop
    v_i := v_i + 1;
    v_name := case when jsonb_typeof(v_player -> 'name') = 'string' then public.team_clean_name(v_player ->> 'name') else '' end;
    if v_name = '' then
      raise exception 'player % needs a name', v_i;
    end if;
    if length(v_name) > 60 then
      raise exception 'player %''s name is too long', v_i;
    end if;
    if public.team_name_hidden(v_name) then
      raise exception 'player %''s name has a character that can''t be shown', v_i;
    end if;
    v_sl := case when jsonb_typeof(v_player -> 'sl') = 'number' then (v_player ->> 'sl')::numeric end;
    if v_sl is null or v_sl <> trunc(v_sl) or v_sl not between 1 and 9 then
      raise exception 'player % needs a skill level from 1 to 9', v_i;
    end if;
    if lower(v_name) = any (v_names) then
      raise exception '% is listed twice', v_name;
    end if;
    v_names := v_names || lower(v_name);
    v_total := v_total + v_sl::integer;
    v_players := v_players || jsonb_build_array(jsonb_build_object('name', v_name, 'sl', v_sl::integer));
  end loop;
  if v_total > v_cap then
    raise exception 'combined skill level is %. The cap is %', v_total, v_cap;
  end if;

  if v_request.team_name is distinct from v_team then v_fields := array_append(v_fields, 'teamName'); end if;
  if v_request.captain_name is distinct from v_captain then v_fields := array_append(v_fields, 'captainName'); end if;
  if v_request.captain_phone is distinct from v_phone then v_fields := array_append(v_fields, 'phone'); end if;
  if v_request.email is distinct from v_email then v_fields := array_append(v_fields, 'email'); end if;
  if v_request.players is distinct from v_players then v_fields := array_append(v_fields, 'players'); end if;
  if cardinality(v_fields) = 0 then
    return jsonb_build_object('fields', '[]'::jsonb);
  end if;

  if public.phone_key(v_phone) is distinct from v_request.phone_key
     and exists (select 1 from public.team_requests r where r.event_id = p_id and r.phone_key = public.phone_key(v_phone) and r.id <> v_request.id) then
    raise exception 'another team request for this event already has that phone';
  end if;
  if v_request.status = 'new' then
    v_problem := public.team_conflict(p_id, v_team, v_players, v_request.id);
    if v_problem is not null then
      raise exception '%', v_problem;
    end if;
  end if;

  update public.team_requests
     set team_name = v_team, captain_name = v_captain, captain_phone = v_phone,
         phone_key = public.phone_key(v_phone), email = v_email, players = v_players
   where id = v_request.id;
  insert into public.audit_log (actor, subject, action, detail)
  values (null, null, 'team_request.updated',
          jsonb_build_object('eventId', p_id, 'requestId', v_request.id, 'fields', to_jsonb(v_fields)));
  return jsonb_build_object('fields', to_jsonb(v_fields));
end;
$$;

revoke all on function public.edit_team_request(text, text, uuid, text, text, text, text, jsonb) from public;
grant execute on function public.edit_team_request(text, text, uuid, text, text, text, text, jsonb) to anon, authenticated;
