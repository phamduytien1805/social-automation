-- Phase 1: core schema (architecture.md §3). RLS + grants live in the next migration.

-- ---------------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users, created by trigger)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- user_config (per-user workflow settings; written by service role only)
-- ---------------------------------------------------------------------------
create table public.user_config (
  user_id uuid primary key references auth.users (id) on delete cascade,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- social_accounts (NO token columns, see social_account_secrets)
-- ---------------------------------------------------------------------------
create table public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram', 'threads')),
  platform_account_id text not null,
  display_name text,
  username text,
  status text not null default 'active'
    check (status in ('active', 'needs_reconnect', 'disconnected')),
  token_expires_at timestamptz,
  last_checked_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, platform, platform_account_id)
);
create index social_accounts_user_id_idx on public.social_accounts (user_id);

create table public.social_account_secrets (
  social_account_id uuid primary key references public.social_accounts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  access_token_enc text not null,
  refresh_token_enc text,
  key_version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index social_account_secrets_user_id_idx on public.social_account_secrets (user_id);

-- ---------------------------------------------------------------------------
-- n8n bookkeeping (service role only)
-- ---------------------------------------------------------------------------
create table public.n8n_workflows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  n8n_workflow_id text,
  webhook_path text unique,
  template_version int,
  rendered_hash text,
  last_reconciled_at timestamptz,
  last_reconcile_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.n8n_workflow_secrets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  webhook_secret_enc text not null,            -- backend -> n8n inbound webhook secret (encrypted)
  callback_secret_hash text not null unique,   -- sha256 of n8n -> backend callback secret (lookup)
  callback_secret_enc text not null,           -- same secret, encrypted (to re-push to n8n credential)
  key_version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.n8n_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'social' check (kind in ('social', 'callback')),
  social_account_id uuid references public.social_accounts (id) on delete cascade,
  n8n_credential_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'social') = (social_account_id is not null)),
  unique (social_account_id)
);
create unique index n8n_credentials_one_callback_per_user
  on public.n8n_credentials (user_id) where kind = 'callback';
create index n8n_credentials_user_id_idx on public.n8n_credentials (user_id);

-- ---------------------------------------------------------------------------
-- posts
-- ---------------------------------------------------------------------------
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text,
  caption text not null default '',
  hashtags text[] not null default '{}',
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'processing', 'partially_published',
                      'published', 'failed', 'cancelled')),
  timezone text not null default 'UTC',          -- IANA tz the user scheduled in
  scheduled_at timestamptz,                      -- UTC
  published_at timestamptz,
  version int not null default 1,                -- optimistic lock (C6)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index posts_user_id_created_idx on public.posts (user_id, created_at desc);
create index posts_user_status_idx on public.posts (user_id, status);

create table public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null,                    -- {user_id}/... in bucket post-media; no public_url (C10)
  mime_type text not null,
  size_bytes bigint,
  width int,
  height int,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index post_media_post_id_idx on public.post_media (post_id);
create index post_media_user_id_idx on public.post_media (user_id);

-- ---------------------------------------------------------------------------
-- post_targets: unit of work = one post x one social account (C4)
-- ---------------------------------------------------------------------------
create table public.post_targets (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- NO ACTION (not cascade): publishing history must survive; "disconnect" is a status change.
  social_account_id uuid not null references public.social_accounts (id),
  platform text not null check (platform in ('facebook', 'instagram', 'threads')),
  caption_override text,
  status text not null default 'pending'
    check (status in ('pending', 'queued', 'publishing', 'published', 'failed', 'unknown', 'cancelled')),
  due_at timestamptz,                            -- null while draft; set on publish/schedule
  dispatch_id uuid,                              -- set when claimed by dispatch (jobs/:dispatchId)
  claimed_at timestamptz,                        -- lease start, used by the stale-lease sweeper (C5.4)
  platform_container_id text,
  platform_post_id text,
  platform_post_url text,
  last_error text,
  attempt_count int not null default 0,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_id, social_account_id)
);
create index post_targets_due_idx on public.post_targets (status, due_at);
create index post_targets_user_id_idx on public.post_targets (user_id);
create index post_targets_post_id_idx on public.post_targets (post_id);
create index post_targets_social_account_idx on public.post_targets (social_account_id);
create index post_targets_dispatch_idx on public.post_targets (dispatch_id) where dispatch_id is not null;

create table public.publish_attempts (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.post_targets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  n8n_execution_id text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text check (outcome in ('success', 'failed', 'unknown')),
  error text,
  created_at timestamptz not null default now()
);
create index publish_attempts_target_id_idx on public.publish_attempts (target_id);
create index publish_attempts_user_id_idx on public.publish_attempts (user_id);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'user_config', 'social_accounts', 'social_account_secrets',
    'n8n_workflows', 'n8n_workflow_secrets', 'n8n_credentials', 'posts', 'post_targets'
  ] loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- auto-create profile + user_config on signup
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), nullif(new.raw_user_meta_data ->> 'name', '')))
  on conflict (id) do nothing;

  insert into public.user_config (user_id) values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- recompute_post_status (C4): posts.status is derived from targets
-- ---------------------------------------------------------------------------
create or replace function public.recompute_post_status(p_post_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current text;
  v_total int;
  v_active int;     -- non-cancelled targets
  v_pending int;
  v_inflight int;   -- queued | publishing
  v_published int;
  v_bad int;        -- failed | unknown
  v_cancelled int;
  v_new text;
  v_last_published timestamptz;
begin
  select status into v_current from public.posts where id = p_post_id for update;
  if not found then
    return null;
  end if;

  select
    count(*),
    count(*) filter (where status <> 'cancelled'),
    count(*) filter (where status = 'pending'),
    count(*) filter (where status in ('queued', 'publishing')),
    count(*) filter (where status = 'published'),
    count(*) filter (where status in ('failed', 'unknown')),
    count(*) filter (where status = 'cancelled'),
    max(published_at)
  into v_total, v_active, v_pending, v_inflight, v_published, v_bad, v_cancelled, v_last_published
  from public.post_targets
  where post_id = p_post_id;

  if v_total = 0 then
    return v_current;                 -- nothing to derive from
  elsif v_active = 0 then
    v_new := 'cancelled';             -- every target cancelled
  elsif v_inflight > 0 then
    v_new := 'processing';
  elsif v_pending > 0 then
    -- waiting to be dispatched; a never-scheduled post stays a draft
    v_new := case when v_current = 'draft' then 'draft' else 'scheduled' end;
  elsif v_published = v_active then
    v_new := 'published';
  elsif v_published > 0 then
    v_new := 'partially_published';   -- some published, rest failed/unknown
  else
    v_new := 'failed';                -- failed/unknown only
  end if;

  update public.posts
     set status = v_new,
         published_at = case when v_published > 0 then v_last_published else published_at end
   where id = p_post_id
     and (status is distinct from v_new
          or (v_published > 0 and published_at is distinct from v_last_published));

  return v_new;
end;
$$;

revoke all on function public.recompute_post_status(uuid) from public, anon, authenticated;
grant execute on function public.recompute_post_status(uuid) to service_role;
