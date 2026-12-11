-- Feature: multi-image carousels + video. Backend half.
-- 1. post-media bucket accepts MP4/MOV (still <= 50 MB = Supabase free plan limit; phase 4a had lowered it to 8 MB).
-- 2. post_media.media_type ('image' | 'video') + duration_ms (browser-reported, videos only).
-- 3. set_post_media: attach an ORDERED list (max 10) of media to a post, setting position = index.
-- 4. save_post takes p_media_ids uuid[] (ordered). The old p_media_id signature stays as a thin wrapper so an older
--    deployed app keeps working between `supabase db push` and the new deploy.
-- Everything stays SECURITY DEFINER + search_path '' + service-role-only.

update storage.buckets
   set file_size_limit = 52428800,
       allowed_mime_types = array['image/jpeg', 'video/mp4', 'video/quicktime']
 where id = 'post-media';

alter table public.post_media
  add column if not exists media_type text not null default 'image' check (media_type in ('image', 'video')),
  add column if not exists duration_ms int check (duration_ms is null or duration_ms > 0);

-- Ordered attach. ok=false (nothing changed) when: more than 10 ids, duplicate ids, the post is not the user's, or an id is not
-- the user's media that is unattached or already on this post. Media of the post that is not in the list is deleted
-- (removed_paths = their storage objects, which the caller removes).
create or replace function public.set_post_media(p_user_id uuid, p_post_id uuid, p_media_ids uuid[])
returns table (ok boolean, removed_paths text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_media_ids, '{}');
  v_paths text[];
begin
  if cardinality(v_ids) > 10
     or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) as x)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.user_id = p_user_id)
     or (select count(*) from public.post_media m
          where m.id = any (v_ids) and m.user_id = p_user_id and (m.post_id is null or m.post_id = p_post_id)) <> cardinality(v_ids)
  then
    return query select false, '{}'::text[];
    return;
  end if;

  with d as (
    delete from public.post_media m where m.post_id = p_post_id and m.id <> all (v_ids) returning m.storage_path
  )
  select coalesce(array_agg(d.storage_path), '{}') into v_paths from d;

  update public.post_media m set post_id = p_post_id, position = o.ord::int - 1
    from unnest(v_ids) with ordinality as o(id, ord)
   where m.id = o.id;

  return query select true, v_paths;
end;
$$;

-- save_post (new): p_media_ids = ordered list, empty = no media.
create or replace function public.save_post(
  p_user_id uuid,
  p_post_id uuid,
  p_expected_version int,
  p_caption text,
  p_account_ids uuid[],
  p_overrides jsonb,
  p_media_ids uuid[],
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
  v_media_ok boolean;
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

  -- Ordered media list (position = index). set_post_media validates everything before changing anything.
  select s.ok, s.removed_paths into v_media_ok, v_paths from public.set_post_media(p_user_id, p_post_id, p_media_ids) s;
  if not v_media_ok then
    return query select 'bad_media'::text, v_post.version, '{}'::text[];
    return;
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

-- save_post (legacy single-media signature, delegates to the new one).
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
language sql
security definer
set search_path = ''
as $$
  select * from public.save_post(
    p_user_id, p_post_id, p_expected_version, p_caption, p_account_ids, p_overrides,
    case when p_media_id is null then '{}'::uuid[] else array[p_media_id] end,
    p_mode, p_due_at, p_timezone);
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'set_post_media(uuid, uuid, uuid[])',
    'save_post(uuid, uuid, int, text, uuid[], jsonb, uuid[], text, timestamptz, text)',
    'save_post(uuid, uuid, int, text, uuid[], jsonb, uuid, text, timestamptz, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
