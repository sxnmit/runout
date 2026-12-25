-- Admin screens (Dec 25): what /admin/people and /admin/audit need that 0100
-- doesn't give. 0100 lets an admin grant and take away roles by user id and
-- read the audit log newest first, but nothing finds an account, and the log
-- can't be filtered or show who an id is. Two read-only functions, admins only:
--
--   server_admin_find_accounts(actor, query)
--     Accounts whose sign-in email is exactly `query` (any case), or whose
--     display name contains it. Up to 25, each with its roles. The email is
--     matched, never answered: a reply holds the user id, display name,
--     created time, roles and how it matched, and nothing else. An email
--     prefix finds nothing, so the search can't list addresses.
--   server_admin_audit_page(actor, limit, before, action, account)
--     0100's server_audit_read with two filters (one action; one account,
--     as the one who acted or the one it was done to) and the display names
--     of both, read now from accounts (null once an account is gone, so the
--     screen falls back to a short id). Also the actions the log holds, for
--     the filter. The log itself still holds ids only.
--
-- Both are security definer with an empty search_path, check the actor is an
-- admin (42501 otherwise) as a bug guard behind the server's own check, and
-- are runout_server's alone, like 0100's. No table or audit action changes.
-- Numbered 0229 in the 0221 block: 0227 and 0228 are on open pull requests
-- (league finder, league hall), so packages/db/src/local.ts lets this skip them.
-- Safe to run more than once.

do $migration$
begin
  -- One account as the people search answers it (no email, no contact detail).
  create or replace function public.admin_account_json(p_user uuid, p_name text, p_created timestamptz, p_matched text)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select jsonb_build_object(
      'userId', p_user,
      'displayName', p_name,
      'createdAt', p_created,
      'roles', coalesce((select jsonb_agg(r.role order by r.role) from public.account_roles r where r.user_id = p_user), '[]'::jsonb),
      'matchedBy', p_matched
    )
  $fn$;

  create or replace function public.server_admin_find_accounts(p_actor uuid, p_query text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  declare
    v_q text := pg_catalog.btrim(coalesce(p_query, ''));
    v_like text;
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can look up accounts' using errcode = '42501';
    end if;
    if pg_catalog.char_length(v_q) < 2 or pg_catalog.char_length(v_q) > 200 then
      return '[]'::jsonb;
    end if;
    if pg_catalog.strpos(v_q, '@') > 0 then
      return coalesce((
        select jsonb_agg(public.admin_account_json(a.user_id, a.display_name, a.created_at, 'email') order by a.created_at)
          from public.accounts a
          join auth.users u on u.id = a.user_id
         -- to_jsonb: a stand-in auth.users may have no email column (0102 reads it the same way).
         where pg_catalog.lower(pg_catalog.btrim(pg_catalog.to_jsonb(u) ->> 'email')) = pg_catalog.lower(v_q)), '[]'::jsonb);
    end if;
    v_like := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    return coalesce((
      select jsonb_agg(public.admin_account_json(f.user_id, f.display_name, f.created_at, 'name') order by f.exact desc, f.display_name, f.created_at)
        from (select a.user_id, a.display_name, a.created_at, pg_catalog.lower(a.display_name) = pg_catalog.lower(v_q) as exact
                from public.accounts a
               where a.display_name ilike v_like escape '\'
               order by 4 desc, a.display_name, a.created_at
               limit 25) f), '[]'::jsonb);
  end
  $fn$;

  create or replace function public.server_admin_audit_page(p_actor uuid, p_limit integer, p_before bigint, p_action text, p_account uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.account_is_admin(p_actor) then
      raise exception 'only an admin can read the audit log' using errcode = '42501';
    end if;
    return jsonb_build_object(
      'entries', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', e.id, 'at', e.at, 'actor', e.actor, 'subject', e.subject, 'action', e.action, 'detail', e.detail,
                 'actorName', (select a.display_name from public.accounts a where a.user_id = e.actor),
                 'subjectName', (select a.display_name from public.accounts a where a.user_id = e.subject)
               ) order by e.id desc)
          from (select * from public.audit_log l
                 where (p_before is null or l.id < p_before)
                   and (p_action is null or l.action = p_action)
                   and (p_account is null or l.actor = p_account or l.subject = p_account)
                 order by l.id desc
                 limit greatest(1, least(coalesce(p_limit, 50), 200))) e), '[]'::jsonb),
      'actions', coalesce((select jsonb_agg(d.action order by d.action) from (select distinct l.action from public.audit_log l) d), '[]'::jsonb)
    );
  end
  $fn$;

  -- One statement per function, so each is revoked by name (checks-from-lessons).
  revoke all on function public.server_admin_find_accounts(uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.admin_account_json(uuid, text, timestamptz, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_admin_audit_page(uuid, integer, bigint, text, uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_admin_find_accounts(uuid, text), public.admin_account_json(uuid, text, timestamptz, text),'
         || ' public.server_admin_audit_page(uuid, integer, bigint, text, uuid) from service_role';
  end if;
  grant execute on function public.server_admin_find_accounts(uuid, text) to runout_server;
  grant execute on function public.server_admin_audit_page(uuid, integer, bigint, text, uuid) to runout_server;
end
$migration$;
