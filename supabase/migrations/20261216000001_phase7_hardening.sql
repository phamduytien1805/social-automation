-- Phase 7 (hardening): container-check retry transitions (C5), orphaned media cleanup (C7), passwordless enforcement.
-- All new functions are SECURITY DEFINER and callable by the service role only (except the Auth hook, which only
-- supabase_auth_admin may call).

-- ---------------------------------------------------------------------------
-- 1. Retry-time container check (C5.2)
-- ---------------------------------------------------------------------------

-- retry_targets now clears platform_container_id: a retried target always gets a FRESH container from n8n, and a stale
-- id must never be re-checked later. (The app has already checked the old container; PUBLISHED ones never get here.)
create or replace function public.retry_targets(
  p_user_id uuid,
  p_post_id uuid,
  p_target_ids uuid[],
  p_include_unknown boolean,
  p_dispatch_id uuid
)
returns table (target_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with moved as (
    update public.post_targets t
       set status = 'queued', due_at = now(), dispatch_id = p_dispatch_id, claimed_at = null, last_error = null,
           platform_container_id = null
     where t.post_id = p_post_id
       and t.user_id = p_user_id
       and (t.status = 'failed' or (p_include_unknown and t.status = 'unknown'))
       and (p_target_ids is null or t.id = any (p_target_ids))
       and exists (select 1 from public.social_accounts a where a.id = t.social_account_id and a.status = 'active')
    returning t.id
  )
  select m.id from moved m;
  perform public.recompute_post_status(p_post_id);
end;
$$;

-- mark_target_published_from_check: the platform itself said the container is PUBLISHED, so a failed/unknown target is
-- really published. Records a publish_attempts row. The container id does not expose the media id/permalink, so the URL
-- stays empty (the user can add it by hand later only while the target is unknown; here it stays empty).
-- Returns true when a row was changed.
create or replace function public.mark_target_published_from_check(p_user_id uuid, p_target_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post uuid;
begin
  update public.post_targets t
     set status = 'published', published_at = now(), last_error = null
   where t.id = p_target_id and t.user_id = p_user_id and t.status in ('failed', 'unknown')
  returning t.post_id into v_post;
  if v_post is null then
    return false;
  end if;
  insert into public.publish_attempts (target_id, user_id, started_at, finished_at, outcome, error)
  values (p_target_id, p_user_id, now(), now(), 'success', 'Already published (container check).');
  perform public.recompute_post_status(v_post);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Orphaned media cleanup (C7)
-- ---------------------------------------------------------------------------

-- Objects in the private post-media bucket that no post_media row points at (never finalized, or their post/row is
-- gone) and that are older than p_older_than. The app deletes them through the Storage API (never by SQL).
create or replace function public.list_orphan_media_objects(p_older_than interval default interval '24 hours', p_limit int default 200)
returns table (name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'post-media'
     and o.created_at < now() - p_older_than
     and not exists (select 1 from public.post_media m where m.storage_path = o.name)
   order by o.created_at
   limit greatest(p_limit, 1);
$$;

-- Daily trigger: pg_cron -> trigger_cleanup() -> pg_net POST. Reuses the Phase 6 Vault secrets: the URL is the origin
-- of `dispatch_url` plus /api/internal/cron/cleanup-media, the Bearer secret is `dispatch_secret`. No new operator
-- step; missing secrets = silent no-op (same as trigger_dispatch).
create or replace function public.trigger_cleanup()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_origin text;
  v_request_id bigint;
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'dispatch_url' order by s.created_at desc limit 1;
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'dispatch_secret' order by s.created_at desc limit 1;
  v_origin := substring(coalesce(v_url, '') from '^https?://[^/]+');
  if coalesce(v_origin, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  select net.http_post(
    url := v_origin || '/api/internal/cron/cleanup-media',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 30000
  ) into v_request_id;
  return v_request_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Passwordless enforcement: Custom Access Token hook.
-- Input (Supabase docs): { user_id, claims: { ..., amr: [ { method, timestamp } ], ... }, authentication_method }.
-- A token whose amr contains "password" is refused (HTTP 403), so password sign-in/refresh never yields a session.
-- Magic link (otp), OAuth (facebook) and admin-created sessions are unaffected.
-- Hosted step: Dashboard > Authentication > Hooks > Customize Access Token > Postgres function > this function.
-- ---------------------------------------------------------------------------
create or replace function public.reject_password_sessions(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if event ->> 'authentication_method' = 'password'
     or exists (
       select 1
         from jsonb_array_elements(case when jsonb_typeof(event -> 'claims' -> 'amr') = 'array' then event -> 'claims' -> 'amr' else '[]'::jsonb end) a
        where (case jsonb_typeof(a) when 'string' then a #>> '{}' else a ->> 'method' end) = 'password'
     ) then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Password sign-in is disabled. Use an email sign-in link or Facebook.'));
  end if;
  return event;
end;
$$;

grant usage on schema public to supabase_auth_admin;
revoke all on function public.reject_password_sessions(jsonb) from public, anon, authenticated;
grant execute on function public.reject_password_sessions(jsonb) to supabase_auth_admin;

do $$
declare f text;
begin
  foreach f in array array[
    'retry_targets(uuid, uuid, uuid[], boolean, uuid)',
    'mark_target_published_from_check(uuid, uuid)',
    'list_orphan_media_objects(interval, int)',
    'trigger_cleanup()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Idempotent daily job (03:30 UTC; the token refresh runs at 03:00).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'cleanup-orphan-media') then
    perform cron.unschedule('cleanup-orphan-media');
  end if;
  perform cron.schedule('cleanup-orphan-media', '30 3 * * *', 'select public.trigger_cleanup()');
end $$;
