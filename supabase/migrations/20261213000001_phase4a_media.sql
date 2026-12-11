-- Phase 4a: media upload (signed upload URLs) + Instagram publishing.

-- Instagram feed images must be JPEG; the browser converts to JPEG and caps at 8 MiB.
update storage.buckets
   set file_size_limit = 8388608,
       allowed_mime_types = array['image/jpeg']
 where id = 'post-media';

-- Media is uploaded before the post exists (composer): post_id is null until the post is created.
-- Unattached rows older than a day are orphans (cleanup job: Phase 7 TODO).
alter table public.post_media alter column post_id drop not null;
create unique index if not exists post_media_storage_path_key on public.post_media (storage_path);
create index if not exists post_media_orphans_idx on public.post_media (created_at) where post_id is null;

drop policy post_media_insert_own on public.post_media;
create policy post_media_insert_own on public.post_media
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and (post_id is null or exists (select 1 from public.posts p where p.id = post_id and p.user_id = (select auth.uid())))
  );
drop policy post_media_update_own on public.post_media;
create policy post_media_update_own on public.post_media
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (post_id is null or exists (select 1 from public.posts p where p.id = post_id and p.user_id = (select auth.uid())))
  );

-- claim_dispatch also returns the stored container id (C5: a retry can check the container instead of re-publishing).
drop function if exists public.claim_dispatch(uuid, uuid);
create function public.claim_dispatch(p_user_id uuid, p_dispatch_id uuid)
returns table (
  target_id uuid,
  post_id uuid,
  platform text,
  social_account_id uuid,
  platform_account_id text,
  caption text,
  attempt_count int,
  platform_container_id text
)
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.post_targets t
       set status = 'publishing', claimed_at = now(), attempt_count = t.attempt_count + 1
     where t.dispatch_id = p_dispatch_id
       and t.user_id = p_user_id
       and t.status = 'queued'
    returning t.id, t.post_id, t.platform, t.social_account_id, t.caption_override, t.attempt_count, t.platform_container_id
  )
  select c.id, c.post_id, c.platform, c.social_account_id, a.platform_account_id,
         coalesce(c.caption_override, p.caption), c.attempt_count, c.platform_container_id
    from claimed c
    join public.social_accounts a on a.id = c.social_account_id
    join public.posts p on p.id = c.post_id;
$$;
revoke all on function public.claim_dispatch(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_dispatch(uuid, uuid) to service_role;
