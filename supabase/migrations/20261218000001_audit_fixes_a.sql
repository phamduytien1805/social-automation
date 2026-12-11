-- Audit fixes A (docs/AUDIT.md): dispatcher heartbeat (P1-5), trigger_dispatch visibility, post_media path prefix (P2-19).

-- ---------------------------------------------------------------------------
-- 1. system_heartbeats: one row per named background loop. Service-role only (RLS on, no policies, no grants).
--    name = 'dispatcher': /api/internal/dispatch records every cycle; trigger_dispatch() records a configuration error.
-- ---------------------------------------------------------------------------
create table public.system_heartbeats (
  name          text primary key,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz,
  updated_at    timestamptz not null default now()
);
alter table public.system_heartbeats enable row level security;
revoke all on public.system_heartbeats from public, anon, authenticated;
grant select, insert, update on public.system_heartbeats to service_role;

-- Atomic upsert: ok => last_ok_at = now(); not ok => last_error(+_at) only, last_ok_at is preserved.
create or replace function public.record_heartbeat(p_name text, p_ok boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.system_heartbeats as h (name, last_ok_at, last_error, last_error_at, updated_at)
  values (
    p_name,
    case when p_ok then now() end,
    case when p_ok then null else left(coalesce(p_error, 'unknown error'), 500) end,
    case when p_ok then null else now() end,
    now()
  )
  on conflict (name) do update set
    last_ok_at    = case when p_ok then now() else h.last_ok_at end,
    last_error    = case when p_ok then h.last_error else left(coalesce(p_error, 'unknown error'), 500) end,
    last_error_at = case when p_ok then h.last_error_at else now() end,
    updated_at    = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. trigger_dispatch(): missing Vault secrets are no longer silent. A WARNING goes to the Postgres log and the reason is
--    stored on the 'dispatcher' heartbeat (shown on the Activity page). Still returns null (the cron job must not error).
-- ---------------------------------------------------------------------------
create or replace function public.trigger_dispatch()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'dispatch_url' order by s.created_at desc limit 1;
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'dispatch_secret' order by s.created_at desc limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    raise warning 'trigger_dispatch: Vault secrets dispatch_url / dispatch_secret are missing; scheduled posts are NOT being dispatched';
    perform public.record_heartbeat('dispatcher', false, 'Vault secrets dispatch_url / dispatch_secret are missing, so the cron job cannot call the app');
    return null;
  end if;
  select net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 20000
  ) into v_request_id;
  return v_request_id;
end;
$$;

revoke all on function public.record_heartbeat(text, boolean, text) from public, anon, authenticated;
grant execute on function public.record_heartbeat(text, boolean, text) to service_role;
revoke all on function public.trigger_dispatch() from public, anon, authenticated;
grant execute on function public.trigger_dispatch() to service_role;

-- ---------------------------------------------------------------------------
-- 3. post_media.storage_path must live under the owner's folder ({user_id}/...). Table CHECK (also binds the service
--    role) + the RLS WITH CHECK of insert/update. NOT VALID first so a legacy row cannot abort the migration; then try to
--    validate (a notice is raised instead of failing when a legacy row exists).
-- ---------------------------------------------------------------------------
alter table public.post_media
  add constraint post_media_storage_path_prefix check (starts_with(storage_path, user_id::text || '/')) not valid;
do $$
begin
  alter table public.post_media validate constraint post_media_storage_path_prefix;
exception when check_violation then
  raise notice 'post_media_storage_path_prefix left NOT VALID: legacy rows with a foreign path prefix exist';
end $$;

drop policy post_media_insert_own on public.post_media;
create policy post_media_insert_own on public.post_media
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and starts_with(storage_path, (select auth.uid())::text || '/')
    and (post_id is null or exists (select 1 from public.posts p where p.id = post_id and p.user_id = (select auth.uid())))
  );
drop policy post_media_update_own on public.post_media;
create policy post_media_update_own on public.post_media
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and starts_with(storage_path, (select auth.uid())::text || '/')
    and (post_id is null or exists (select 1 from public.posts p where p.id = post_id and p.user_id = (select auth.uid())))
  );
