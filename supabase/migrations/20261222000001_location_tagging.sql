-- Feature: native location tagging ("is at <place>") on posts + the Facebook user token used only for place search.
--
-- 1. posts.location_id / location_name: the Facebook "location page" id (numeric string) and its display name. Both or
--    neither (CHECK). Used for Facebook (`place`) and Instagram (`location_id`); Threads ignores it.
-- 2. meta_user_tokens: the long-lived Facebook USER token (encrypted with the keyring, key_version) stored at Facebook
--    connect. Fallback credential for `GET /pages/search` ONLY (never in dispatch payloads or logs). RLS on, no policies,
--    no grants to anon/authenticated: service role only.
-- 3. save_post gets two trailing optional parameters (location). The old 10-argument uuid[] signature is dropped (an
--    overload with only defaulted extras would make every call ambiguous); callers that do not send the new parameters
--    keep working through the defaults (an older deployed app simply never sets a location). The legacy single-media
--    wrapper (uuid p_media_id) keeps delegating to this function.
-- 4. delete_user_data also removes meta_user_tokens.

alter table public.posts
  add column if not exists location_id text check (location_id is null or location_id ~ '^[0-9]{1,24}$'),
  add column if not exists location_name text check (location_name is null or char_length(location_name) between 1 and 200);
alter table public.posts
  add constraint posts_location_pair check ((location_id is null) = (location_name is null));

create table public.meta_user_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token_enc text not null,
  key_version int not null default 1,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.meta_user_tokens enable row level security;
revoke all on public.meta_user_tokens from anon, authenticated;
grant all on public.meta_user_tokens to service_role;

drop function if exists public.save_post(uuid, uuid, int, text, uuid[], jsonb, uuid[], text, timestamptz, text);

-- save_post (new): p_media_ids = ordered list, empty = no media; p_location_* = optional place tag (both or neither).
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
  p_timezone text default null,
  p_location_id text default null,
  p_location_name text default null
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
  v_loc_id text := nullif(btrim(coalesce(p_location_id, '')), '');
  v_loc_name text := nullif(btrim(coalesce(p_location_name, '')), '');
begin
  if p_mode not in ('draft', 'scheduled', 'keep') then
    raise exception 'invalid mode';
  end if;
  if v_loc_id is null or v_loc_name is null then
    v_loc_id := null;
    v_loc_name := null;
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
         location_id = v_loc_id,
         location_name = v_loc_name,
         version = p.version + 1,
         status = v_target,
         scheduled_at = v_due,
         timezone = case when v_target = 'scheduled' and p_timezone is not null then left(p_timezone, 64) else p.timezone end
   where p.id = p_post_id;
  perform public.recompute_post_status(p_post_id);

  return query select 'ok'::text, v_post.version + 1, v_paths;
end;
$$;

do $$
begin
  execute 'revoke all on function public.save_post(uuid, uuid, int, text, uuid[], jsonb, uuid[], text, timestamptz, text, text, text) from public, anon, authenticated';
  execute 'grant execute on function public.save_post(uuid, uuid, int, text, uuid[], jsonb, uuid[], text, timestamptz, text, text, text) to service_role';
end $$;

create or replace function public.delete_user_data(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.publish_attempts where user_id = p_user_id;
  delete from public.post_targets where user_id = p_user_id;
  delete from public.post_media where user_id = p_user_id;
  delete from public.posts where user_id = p_user_id;
  delete from public.n8n_credentials where user_id = p_user_id;
  delete from public.social_account_secrets where user_id = p_user_id;
  delete from public.social_connect_sessions where user_id = p_user_id;
  delete from public.social_accounts where user_id = p_user_id;
  delete from public.n8n_workflow_secrets where user_id = p_user_id;
  delete from public.n8n_workflows where user_id = p_user_id;
  delete from public.meta_user_tokens where user_id = p_user_id;
  delete from public.notification_outbox where user_id = p_user_id;
  delete from public.user_config where user_id = p_user_id;
end;
$$;
revoke all on function public.delete_user_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_user_data(uuid) to service_role;
