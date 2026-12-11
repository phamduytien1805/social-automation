-- Phase 6: scheduling. A scheduled post = posts.status 'scheduled' + targets 'pending' with due_at set (no new enum value
-- needed: the schema already has both). Every state transition is a SECURITY DEFINER function callable by the service role
-- only; each locks the post row (FOR UPDATE), checks the expected status/version and that no target has left
-- pending/cancelled, so an edit/unschedule/cancel that races with the dispatcher either wins completely or fails cleanly.
-- Lock order everywhere: post row first, then its targets (the dispatcher locks posts first too, with SKIP LOCKED).

-- ---------------------------------------------------------------------------
-- Hardening: scheduling makes posts.status / version / scheduled_at and post_targets.due_at dispatch inputs, so a user must
-- not be able to write them through the API (that would bypass validation and the version lock). Users keep update on
-- title/hashtags and insert of the plain content columns; everything else goes through the service-role RPCs.
-- ---------------------------------------------------------------------------
revoke update on public.posts from authenticated;
grant update (title, hashtags) on public.posts to authenticated;
revoke insert on public.posts from authenticated;
grant insert (user_id, title, caption, hashtags, timezone) on public.posts to authenticated;

drop policy post_targets_insert_own_draft on public.post_targets;
create policy post_targets_insert_own_draft on public.post_targets
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and due_at is null and dispatch_id is null and claimed_at is null
    and exists (select 1 from public.posts p
                where p.id = post_id and p.user_id = (select auth.uid()) and p.status = 'draft')
    and exists (select 1 from public.social_accounts a
                where a.id = social_account_id and a.user_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- save_post: save_draft generalised to scheduled posts.
-- p_mode: 'draft' (save as draft; unschedules a scheduled post), 'scheduled' (save + schedule at p_due_at),
--         'keep' (save content, keep the current draft/scheduled state and time).
-- result: ok | not_found | not_draft (neither draft nor scheduled) | conflict | locked (a target already left pending)
--       | bad_account | bad_media | past (due_at not in the future) | too_far (> 61 days)
-- ---------------------------------------------------------------------------
create or replace function public.save_post(
  p_user_id uuid,
  p_post_id uuid,
  p_expected_version int,
  p_caption text,
  p_account_ids uuid[],
  p_overrides jsonb,
  p_media_id uuid,
  p_mode text,
  p_due_at timestamptz default null,
  p_timezone text default null
)
returns table (result text, new_version int, removed_paths text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_ids uuid[];
  v_n int;
  v_paths text[];
  v_target text;
  v_due timestamptz;
begin
  if p_mode not in ('draft', 'scheduled', 'keep') then
    raise exception 'invalid mode';
  end if;
  select * into v_post from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, null::int, '{}'::text[];
    return;
  end if;
  if v_post.status not in ('draft', 'scheduled') then
    return query select 'not_draft'::text, v_post.version, '{}'::text[];
    return;
  end if;
  if v_post.version <> p_expected_version then
    return query select 'conflict'::text, v_post.version, '{}'::text[];
    return;
  end if;
  if exists (select 1 from public.post_targets t where t.post_id = p_post_id and t.status not in ('pending', 'cancelled')) then
    return query select 'locked'::text, v_post.version, '{}'::text[];
    return;
  end if;

  v_target := case p_mode when 'keep' then v_post.status else case p_mode when 'scheduled' then 'scheduled' else 'draft' end end;
  v_due := case v_target when 'scheduled' then coalesce(p_due_at, v_post.scheduled_at) else null end;
  if v_target = 'scheduled' and (v_due is null or (p_due_at is not null and p_due_at <= now() + interval '30 seconds')) then
    return query select 'past'::text, v_post.version, '{}'::text[];
    return;
  end if;
  if p_due_at is not null and p_due_at > now() + interval '61 days' then
    return query select 'too_far'::text, v_post.version, '{}'::text[];
    return;
  end if;

  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(p_account_ids) as x;
  select count(*) into v_n from public.social_accounts a
   where a.id = any (v_ids) and a.user_id = p_user_id and a.status = 'active'
     and a.platform in ('facebook', 'instagram', 'threads');
  if cardinality(v_ids) = 0 or v_n <> cardinality(v_ids) then
    return query select 'bad_account'::text, v_post.version, '{}'::text[];
    return;
  end if;

  if p_media_id is not null and not exists (
    select 1 from public.post_media m
     where m.id = p_media_id and m.user_id = p_user_id and (m.post_id is null or m.post_id = p_post_id)
  ) then
    return query select 'bad_media'::text, v_post.version, '{}'::text[];
    return;
  end if;

  with d as (
    delete from public.post_media m
     where m.post_id = p_post_id and (p_media_id is null or m.id <> p_media_id)
    returning m.storage_path
  )
  select coalesce(array_agg(d.storage_path), '{}') into v_paths from d;
  if p_media_id is not null then
    update public.post_media m set post_id = p_post_id where m.id = p_media_id and m.post_id is null;
  end if;

  delete from public.post_targets t
   where t.post_id = p_post_id and t.status in ('pending', 'cancelled') and t.social_account_id <> all (v_ids);

  insert into public.post_targets (post_id, user_id, social_account_id, platform, status, caption_override, due_at)
  select p_post_id, p_user_id, a.id, a.platform, 'pending', nullif(btrim(coalesce(p_overrides ->> a.platform, '')), ''), v_due
    from public.social_accounts a
   where a.id = any (v_ids)
  on conflict (post_id, social_account_id) do update
     set status = 'pending', caption_override = excluded.caption_override, last_error = null, due_at = excluded.due_at
   where public.post_targets.status in ('pending', 'cancelled');

  update public.posts p
     set caption = p_caption,
         version = p.version + 1,
         status = v_target,
         scheduled_at = v_due,
         timezone = case when v_target = 'scheduled' and p_timezone is not null then left(p_timezone, 64) else p.timezone end
   where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);

  return query select 'ok'::text, v_post.version + 1, v_paths;
end;
$$;

-- ---------------------------------------------------------------------------
-- schedule_post: draft -> scheduled, or reschedule an already scheduled post (targets stay pending, due_at set).
-- result: ok | not_found | not_draft | conflict | locked | inactive_account | nothing | past | too_far
-- ---------------------------------------------------------------------------
create or replace function public.schedule_post(
  p_user_id uuid,
  p_post_id uuid,
  p_expected_version int,
  p_due_at timestamptz,
  p_timezone text default null
)
returns table (result text, new_version int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_n int;
begin
  select * into v_post from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, null::int;
    return;
  end if;
  if v_post.status not in ('draft', 'scheduled') then
    return query select 'not_draft'::text, v_post.version;
    return;
  end if;
  if p_expected_version is not null and v_post.version <> p_expected_version then
    return query select 'conflict'::text, v_post.version;
    return;
  end if;
  if exists (select 1 from public.post_targets t where t.post_id = p_post_id and t.status not in ('pending', 'cancelled')) then
    return query select 'locked'::text, v_post.version;
    return;
  end if;
  if p_due_at is null or p_due_at <= now() + interval '30 seconds' then
    return query select 'past'::text, v_post.version;
    return;
  end if;
  if p_due_at > now() + interval '61 days' then
    return query select 'too_far'::text, v_post.version;
    return;
  end if;
  if exists (
    select 1 from public.post_targets t join public.social_accounts a on a.id = t.social_account_id
     where t.post_id = p_post_id and t.status = 'pending' and a.status <> 'active'
  ) then
    return query select 'inactive_account'::text, v_post.version;
    return;
  end if;

  update public.post_targets t set due_at = p_due_at where t.post_id = p_post_id and t.status = 'pending';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return query select 'nothing'::text, v_post.version;
    return;
  end if;
  update public.posts p
     set status = 'scheduled', scheduled_at = p_due_at, version = p.version + 1,
         timezone = coalesce(left(p_timezone, 64), p.timezone)
   where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);
  return query select 'ok'::text, v_post.version + 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- unschedule_post: scheduled -> draft (targets stay pending, due_at cleared).
-- result: ok | not_found | not_scheduled (e.g. the dispatcher already claimed it) | conflict | locked
-- ---------------------------------------------------------------------------
create or replace function public.unschedule_post(p_user_id uuid, p_post_id uuid, p_expected_version int default null)
returns table (result text, new_version int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
begin
  select * into v_post from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, null::int;
    return;
  end if;
  if v_post.status <> 'scheduled' then
    return query select 'not_scheduled'::text, v_post.version;
    return;
  end if;
  if p_expected_version is not null and v_post.version <> p_expected_version then
    return query select 'conflict'::text, v_post.version;
    return;
  end if;
  if exists (select 1 from public.post_targets t where t.post_id = p_post_id and t.status not in ('pending', 'cancelled')) then
    return query select 'locked'::text, v_post.version;
    return;
  end if;
  update public.post_targets t set due_at = null where t.post_id = p_post_id and t.status = 'pending';
  update public.posts p set status = 'draft', scheduled_at = null, version = p.version + 1 where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);
  return query select 'ok'::text, v_post.version + 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_scheduled_post: scheduled -> cancelled (pending targets cancelled; same guards as unschedule).
-- ---------------------------------------------------------------------------
create or replace function public.cancel_scheduled_post(p_user_id uuid, p_post_id uuid, p_expected_version int default null)
returns table (result text, new_version int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
begin
  select * into v_post from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, null::int;
    return;
  end if;
  if v_post.status <> 'scheduled' then
    return query select 'not_scheduled'::text, v_post.version;
    return;
  end if;
  if p_expected_version is not null and v_post.version <> p_expected_version then
    return query select 'conflict'::text, v_post.version;
    return;
  end if;
  if exists (select 1 from public.post_targets t where t.post_id = p_post_id and t.status not in ('pending', 'cancelled')) then
    return query select 'locked'::text, v_post.version;
    return;
  end if;
  update public.post_targets t set status = 'cancelled' where t.post_id = p_post_id and t.status = 'pending';
  update public.posts p set version = p.version + 1 where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);   -- every target cancelled -> 'cancelled'
  return query select 'ok'::text, v_post.version + 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- publish_draft now also accepts a scheduled post ("Publish now"): same atomic pending -> queued move. Same signature
-- as the Phase 5 function; result codes unchanged (not_draft = neither draft nor scheduled any more).
-- ---------------------------------------------------------------------------
create or replace function public.publish_draft(
  p_user_id uuid,
  p_post_id uuid,
  p_dispatch_id uuid,
  p_expected_version int default null
)
returns table (result text, queued int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_n int;
begin
  select * into v_post from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, 0;
    return;
  end if;
  if v_post.status not in ('draft', 'scheduled') then
    return query select 'not_draft'::text, 0;
    return;
  end if;
  if p_expected_version is not null and v_post.version <> p_expected_version then
    return query select 'conflict'::text, 0;
    return;
  end if;
  if exists (
    select 1 from public.post_targets t join public.social_accounts a on a.id = t.social_account_id
     where t.post_id = p_post_id and t.status = 'pending' and a.status <> 'active'
  ) then
    return query select 'inactive_account'::text, 0;
    return;
  end if;

  update public.post_targets t
     set status = 'queued', due_at = now(), dispatch_id = p_dispatch_id, claimed_at = null, last_error = null
   where t.post_id = p_post_id and t.user_id = p_user_id and t.status = 'pending';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return query select 'nothing'::text, 0;
    return;
  end if;

  update public.posts p set version = p.version + 1 where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);
  return query select 'ok'::text, v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- claim_due_targets: the dispatcher's atomic claim (C6). Locks up to p_max_posts due posts with FOR UPDATE SKIP LOCKED
-- (a concurrent call skips them, so no target is ever claimed twice), then in one transaction
--   * fails due targets whose social account is no longer active (outcome 'failed'), and
--   * moves the rest pending -> queued under one new dispatch_id per user (outcome 'queued').
-- Due = target pending, due_at <= now(), post scheduled (or processing: a post split by the per-call bound).
-- Pending targets with a future due_at, and drafts (due_at null), are never touched.
-- ---------------------------------------------------------------------------
create or replace function public.claim_due_targets(p_max_posts int default 50)
returns table (outcome text, user_id uuid, dispatch_id uuid, target_id uuid, post_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_posts uuid[];
  v_bad uuid[];
  v_queued uuid[];
  v_touched uuid[];
  v_post uuid;
begin
  select coalesce(array_agg(x.id), '{}') into v_posts from (
    select p.id
      from public.posts p
     where p.status in ('scheduled', 'processing')
       and exists (
         select 1 from public.post_targets t
          where t.post_id = p.id and t.status = 'pending' and t.due_at is not null and t.due_at <= now()
       )
     order by p.scheduled_at nulls last, p.id
     limit greatest(p_max_posts, 1)
       for update of p skip locked
  ) x;
  if cardinality(v_posts) = 0 then
    return;
  end if;

  with bad as (
    update public.post_targets t
       set status = 'failed',
           last_error = 'This account is no longer connected, so the scheduled post was not published. Reconnect it, then retry.'
     where t.post_id = any (v_posts) and t.status = 'pending' and t.due_at <= now()
       and exists (select 1 from public.social_accounts a where a.id = t.social_account_id and a.status <> 'active')
    returning t.id, t.user_id
  ), logged as (
    insert into public.publish_attempts (target_id, user_id, started_at, finished_at, outcome, error)
    select b.id, b.user_id, now(), now(), 'failed', 'Account no longer connected (scheduled post skipped).' from bad b
    returning 1
  )
  select coalesce(array_agg(b.id), '{}') into v_bad from bad b;

  with due as (
    select t.id, t.user_id
      from public.post_targets t
     where t.post_id = any (v_posts) and t.status = 'pending' and t.due_at is not null and t.due_at <= now()
  ), per_user as (
    select u.user_id, gen_random_uuid() as did from (select distinct d.user_id from due d) u
  ), moved as (
    update public.post_targets t
       set status = 'queued', dispatch_id = pu.did, claimed_at = null, last_error = null
      from due d join per_user pu on pu.user_id = d.user_id
     where t.id = d.id and t.status = 'pending'
    returning t.id
  )
  select coalesce(array_agg(m.id), '{}') into v_queued from moved m;

  select coalesce(array_agg(distinct t.post_id), '{}') into v_touched
    from public.post_targets t where t.id = any (v_bad) or t.id = any (v_queued);
  foreach v_post in array v_touched loop
    perform public.recompute_post_status(v_post);
  end loop;

  return query
    select case when t.id = any (v_bad) then 'failed' else 'queued' end, t.user_id, t.dispatch_id, t.id, t.post_id
      from public.post_targets t
     where t.id = any (v_bad) or t.id = any (v_queued);
end;
$$;

-- ---------------------------------------------------------------------------
-- Trigger: pg_cron every minute -> trigger_dispatch() -> pg_net POST to the app's /api/internal/dispatch.
-- The URL and the Bearer secret come from Supabase Vault (secrets named dispatch_url and dispatch_secret, created once
-- by the operator in the SQL editor; never in a migration). Missing secrets = silent no-op.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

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

do $$
declare f text;
begin
  foreach f in array array[
    'save_post(uuid, uuid, int, text, uuid[], jsonb, uuid, text, timestamptz, text)',
    'schedule_post(uuid, uuid, int, timestamptz, text)',
    'unschedule_post(uuid, uuid, int)',
    'cancel_scheduled_post(uuid, uuid, int)',
    'publish_draft(uuid, uuid, uuid, int)',
    'claim_due_targets(int)',
    'trigger_dispatch()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Idempotent job registration (re-running the migration replaces the job).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'dispatch-due-posts') then
    perform cron.unschedule('dispatch-due-posts');
  end if;
  perform cron.schedule('dispatch-due-posts', '* * * * *', 'select public.trigger_dispatch()');
end $$;
