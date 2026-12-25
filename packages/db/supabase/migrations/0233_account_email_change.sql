-- Changing the sign-in email (decision 0042). Supabase Auth runs the change
-- itself: the server sends the person's own request to Supabase Auth's user
-- endpoint, Supabase emails the confirm link (to the new address, and to the
-- current one when secure email change is on) and swaps the address only once
-- the links are opened. Nothing here sends an email or stores an address.
-- This file adds what the server needs around that:
--
--   server_account_email_get     the sign-in email and a change waiting for its
--                                confirm link (address and when it was sent),
--                                read from auth.users; null without an auth user
--   server_account_email_begin   before a request goes to Supabase: one at a
--                                time per account (advisory lock), refused as
--                                too-soon within p_spacing_s seconds of the last
--                                request or of Supabase's last email-change send,
--                                else clears the change already waiting (as
--                                cancel does, so its link stops working) and is
--                                written to the audit log as
--                                'account.email_change_requested' (ids only)
--   server_account_email_cancel  takes back a waiting change: clears Supabase
--                                Auth's email change fields on the user (and its
--                                email-change one-time tokens, where that table
--                                exists), so the links stop working; written as
--                                'account.email_change_cancelled'. Answers
--                                not-allowed, changing nothing, on a database
--                                where this file's owner may not update
--                                auth.users. Supabase Auth has no cancel of its
--                                own (decision 0042, D-E03)
--
-- Every request and every cancel is audited the same way whether or not the
-- new address belongs to another account, so the audit log in a person's data
-- export never tells them either.
--
-- The audit log's action check gains the two actions. The list is read from
-- the check itself (not copied from an older file), so this file keeps any
-- action another block added first, whatever order they land in.
--
-- Execute is runout_server's only. Safe to run more than once. Depends on 0100
-- (accounts, audit_log, account_audit) and 0012 (runout_server).
--
-- To take it back: drop the three functions. To narrow the action check, first
-- delete the audit rows with the two actions, then re-add the check without them.

do $migration$
declare
  v_def text;
  v_list text;
begin
  -- -------------------------------------------------------------------------
  -- Audit actions: whatever the check allows now, plus this file's two
  -- -------------------------------------------------------------------------
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0233 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select unnest(array['account.email_change_requested', 'account.email_change_cancelled'])
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server)
  -- -------------------------------------------------------------------------

  -- {email, pending, sentAt}: the sign-in email, the address waiting for its
  -- confirm link (null when none) and when Supabase sent it. Null when Supabase
  -- Auth has no such user. Read through to_jsonb so the function also builds
  -- on a database whose auth.users lacks a column (local tests).
  create or replace function public.server_account_email_get(p_user uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  declare
    v jsonb;
  begin
    select pg_catalog.to_jsonb(u) into v from auth.users u where u.id = p_user;
    if v is null then
      return null;
    end if;
    return jsonb_build_object(
      'email', v ->> 'email',
      'pending', nullif(v ->> 'email_change', ''),
      'sentAt', case when nullif(v ->> 'email_change', '') is null then null else v ->> 'email_change_sent_at' end);
  end
  $fn$;

  -- {status}: ok (audited; the server may send the request now), too-soon
  -- (with retryAfter, whole seconds), no-account or no-user. One request per
  -- account at a time: two at once wait on the lock, and the second sees the
  -- first's audit entry.
  create or replace function public.server_account_email_begin(p_user uuid, p_spacing_s integer)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v jsonb;
    v_last timestamptz;
    v_sent timestamptz;
    v_wait numeric := 0;
  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.accounts.email:' || p_user::text));
    select pg_catalog.to_jsonb(u) into v from auth.users u where u.id = p_user;
    if v is null then
      return jsonb_build_object('status', 'no-user');
    end if;
    if not exists (select 1 from public.accounts a where a.user_id = p_user) then
      return jsonb_build_object('status', 'no-account');
    end if;
    select max(e.at) into v_last from public.audit_log e
     where e.actor = p_user and e.action = 'account.email_change_requested';
    v_sent := nullif(v ->> 'email_change_sent_at', '')::timestamptz;
    if v_last is not null then
      v_wait := greatest(v_wait, extract(epoch from (v_last + pg_catalog.make_interval(secs => p_spacing_s) - now())));
    end if;
    if v_sent is not null then
      v_wait := greatest(v_wait, extract(epoch from (v_sent + pg_catalog.make_interval(secs => p_spacing_s) - now())));
    end if;
    if v_wait > 0 then
      return jsonb_build_object('status', 'too-soon', 'retryAfter', ceil(v_wait)::integer);
    end if;
    -- A new request replaces the waiting one here, before it goes to Supabase, so the
    -- older link stops working whatever Supabase does next: a free address becomes the
    -- waiting one, and a taken one (Supabase changes nothing) leaves nothing waiting
    -- rather than the older address. Free and taken do the same work here. The same clear
    -- as cancel, for this account only. Where the owner may not touch auth.users the
    -- request still goes (the older link then lasts until it expires; the screens show
    -- the newer request either way, emailView in @runout/domain/email-change).
    begin
      update auth.users
         set email_change = '', email_change_token_new = '', email_change_token_current = '',
             email_change_confirm_status = 0, email_change_sent_at = null
       where id = p_user;
      if pg_catalog.to_regclass('auth.one_time_tokens') is not null then
        execute 'delete from auth.one_time_tokens where user_id = $1'
             || ' and token_type::text in (''email_change_token_new'', ''email_change_token_current'')'
          using p_user;
      end if;
    exception when insufficient_privilege or undefined_column then
      null;
    end;
    perform public.account_audit(p_user, p_user, 'account.email_change_requested');
    return jsonb_build_object('status', 'ok');
  end
  $fn$;

  -- cancelled, not-allowed (this database won't let the owner change
  -- auth.users; nothing changed), no-account or no-user.
  create or replace function public.server_account_email_cancel(p_user uuid)
  returns text
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.accounts.email:' || p_user::text));
    if not exists (select 1 from auth.users u where u.id = p_user) then
      return 'no-user';
    end if;
    if not exists (select 1 from public.accounts a where a.user_id = p_user) then
      return 'no-account';
    end if;
    begin
      update auth.users
         set email_change = '', email_change_token_new = '', email_change_token_current = '',
             email_change_confirm_status = 0, email_change_sent_at = null
       where id = p_user;
      if pg_catalog.to_regclass('auth.one_time_tokens') is not null then
        execute 'delete from auth.one_time_tokens where user_id = $1'
             || ' and token_type::text in (''email_change_token_new'', ''email_change_token_current'')'
          using p_user;
      end if;
    exception when insufficient_privilege or undefined_column then
      return 'not-allowed';
    end;
    perform public.account_audit(p_user, p_user, 'account.email_change_cancelled');
    return 'cancelled';
  end
  $fn$;

  revoke all on function public.server_account_email_get(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_email_begin(uuid, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_account_email_cancel(uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_account_email_get(uuid), public.server_account_email_begin(uuid, integer),'
         || ' public.server_account_email_cancel(uuid) from service_role';
  end if;
  grant execute on function public.server_account_email_get(uuid) to runout_server;
  grant execute on function public.server_account_email_begin(uuid, integer) to runout_server;
  grant execute on function public.server_account_email_cancel(uuid) to runout_server;
end
$migration$;
