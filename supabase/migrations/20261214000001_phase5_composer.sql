-- Phase 5: composer (drafts, optimistic locking), per-target retry / mark-published / cancel, delete post,
-- interim stuck-target sweeper. All state transitions are SECURITY DEFINER functions callable by the service role only;
-- every one takes the owner's user id and filters on it AND on the expected current status, atomically.
-- posts.version (optimistic lock) already exists since the schema migration.

-- ---------------------------------------------------------------------------
-- Users may only delete a post that has no queued/publishing target (direct deletes via the API must not
-- orphan in-flight publishing). The app deletes through delete_post() below, which also returns the media paths.
-- ---------------------------------------------------------------------------
drop policy posts_delete_own on public.posts;
create policy posts_delete_own on public.posts
  for delete to authenticated using (
    user_id = (select auth.uid())
    and not exists (
      select 1 from public.post_targets t
       where t.post_id = posts.id and t.status in ('queued', 'publishing')
    )
  );

-- ---------------------------------------------------------------------------
-- save_draft: edit a draft with optimistic locking.
-- result: ok | not_found | not_draft | conflict | bad_account | bad_media
-- Replaces the target set (pending/cancelled targets of dropped accounts are deleted, new ones inserted as pending),
-- applies per-platform caption overrides ({"facebook": "...", ...}; blank = none) and swaps the image
-- (p_media_id null = no image). removed_paths = storage objects of detached media; the caller deletes them.
-- ---------------------------------------------------------------------------
create or replace function public.save_draft(
  p_user_id uuid,
  p_post_id uuid,
  p_expected_version int,
  p_caption text,
  p_account_ids uuid[],
  p_overrides jsonb,
  p_media_id uuid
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
begin
  select * into v_post from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, null::int, '{}'::text[];
    return;
  end if;
  if v_post.status <> 'draft' then
    return query select 'not_draft'::text, v_post.version, '{}'::text[];
    return;
  end if;
  if v_post.version <> p_expected_version then
    return query select 'conflict'::text, v_post.version, '{}'::text[];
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

  insert into public.post_targets (post_id, user_id, social_account_id, platform, status, caption_override)
  select p_post_id, p_user_id, a.id, a.platform, 'pending', nullif(btrim(coalesce(p_overrides ->> a.platform, '')), '')
    from public.social_accounts a
   where a.id = any (v_ids)
  on conflict (post_id, social_account_id) do update
     set status = 'pending', caption_override = excluded.caption_override, last_error = null
   where public.post_targets.status in ('pending', 'cancelled');

  update public.posts p set caption = p_caption, version = p.version + 1 where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);

  return query select 'ok'::text, v_post.version + 1, v_paths;
end;
$$;

-- ---------------------------------------------------------------------------
-- publish_draft: pending -> queued for the whole draft (same dispatch path as before: the caller then POSTs the
-- dispatch id to n8n). result: ok | not_found | not_draft | conflict | inactive_account | nothing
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
  if v_post.status <> 'draft' then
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
-- retry_targets: failed -> queued (only the given targets, or every failed target of the post when p_target_ids is
-- null). p_include_unknown additionally allows `unknown` (the "Retry anyway" action; never automatic, C5).
-- Only targets of active accounts are moved. Returns the ids that were queued.
-- ---------------------------------------------------------------------------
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
       set status = 'queued', due_at = now(), dispatch_id = p_dispatch_id, claimed_at = null, last_error = null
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

-- ---------------------------------------------------------------------------
-- mark_target_published: the user confirmed an `unknown` target was published (optionally with its URL).
-- ---------------------------------------------------------------------------
create or replace function public.mark_target_published(p_user_id uuid, p_target_id uuid, p_url text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post uuid;
begin
  update public.post_targets t
     set status = 'published', platform_post_url = nullif(btrim(coalesce(p_url, '')), ''),
         published_at = now(), last_error = null
   where t.id = p_target_id and t.user_id = p_user_id and t.status = 'unknown'
  returning t.post_id into v_post;
  if v_post is null then
    return false;
  end if;
  insert into public.publish_attempts (target_id, user_id, started_at, finished_at, outcome, error)
  values (p_target_id, p_user_id, now(), now(), 'success', 'Marked as published manually.');
  perform public.recompute_post_status(v_post);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- cancel_target: pending -> cancelled (drafts only have pending targets).
-- ---------------------------------------------------------------------------
create or replace function public.cancel_target(p_user_id uuid, p_target_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post uuid;
begin
  update public.post_targets t set status = 'cancelled'
   where t.id = p_target_id and t.user_id = p_user_id and t.status = 'pending'
  returning t.post_id into v_post;
  if v_post is null then
    return false;
  end if;
  perform public.recompute_post_status(v_post);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_post: result ok | not_found | busy (a target is queued/publishing). Deletes only the app record
-- (targets/attempts/media rows cascade); removed_paths = storage objects the caller must delete.
-- ---------------------------------------------------------------------------
create or replace function public.delete_post(p_user_id uuid, p_post_id uuid)
returns table (result text, removed_paths text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paths text[];
begin
  perform 1 from public.posts p where p.id = p_post_id and p.user_id = p_user_id for update;
  if not found then
    return query select 'not_found'::text, '{}'::text[];
    return;
  end if;
  if exists (select 1 from public.post_targets t where t.post_id = p_post_id and t.status in ('queued', 'publishing')) then
    return query select 'busy'::text, '{}'::text[];
    return;
  end if;
  select coalesce(array_agg(m.storage_path), '{}') into v_paths from public.post_media m where m.post_id = p_post_id;
  delete from public.posts p where p.id = p_post_id and p.user_id = p_user_id;
  return query select 'ok'::text, v_paths;
end;
$$;

-- ---------------------------------------------------------------------------
-- sweep_stuck_targets: INTERIM sweeper (Phase 6 will call it from pg_cron). Targets still `publishing`
-- (lease older than the threshold) or `queued` (never claimed) become `unknown`: we cannot tell whether the
-- platform published (C5). p_user_id null = every user. Returns the affected post ids (statuses recomputed).
-- ---------------------------------------------------------------------------
create or replace function public.sweep_stuck_targets(p_user_id uuid, p_older_than interval default interval '15 minutes')
returns table (post_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_posts uuid[];
  v_post uuid;
begin
  with moved as (
    update public.post_targets t
       set status = 'unknown',
           last_error = 'No result was received in time. We can''t tell whether this was published. Check the platform.'
     where (p_user_id is null or t.user_id = p_user_id)
       and (
         (t.status = 'publishing' and coalesce(t.claimed_at, t.updated_at) < now() - p_older_than)
         or (t.status = 'queued' and greatest(t.updated_at, coalesce(t.due_at, t.updated_at)) < now() - p_older_than)
       )
    returning t.id, t.post_id, t.user_id
  ), logged as (
    insert into public.publish_attempts (target_id, user_id, started_at, finished_at, outcome, error)
    select m.id, m.user_id, now(), now(), 'unknown', 'No result was received in time (marked unknown by the sweeper).' from moved m
    returning 1
  )
  select array_agg(distinct m.post_id) into v_posts from moved m;
  foreach v_post in array coalesce(v_posts, '{}') loop
    perform public.recompute_post_status(v_post);
  end loop;
  return query select unnest(coalesce(v_posts, '{}'));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'save_draft(uuid, uuid, int, text, uuid[], jsonb, uuid)',
    'publish_draft(uuid, uuid, uuid, int)',
    'retry_targets(uuid, uuid, uuid[], boolean, uuid)',
    'mark_target_published(uuid, uuid, text)',
    'cancel_target(uuid, uuid)',
    'delete_post(uuid, uuid)',
    'sweep_stuck_targets(uuid, interval)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
