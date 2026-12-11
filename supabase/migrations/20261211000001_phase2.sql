-- Phase 2: Page-connect sessions + atomic dispatch claim.

-- Short-lived storage for the Pages list returned by Facebook between callback and selection page.
-- Service role only: RLS on, no policies, no grants.
create table public.social_connect_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('facebook')),
  payload_encrypted text not null,
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now()
);
create index social_connect_sessions_user_idx on public.social_connect_sessions (user_id);
create index social_connect_sessions_expires_idx on public.social_connect_sessions (expires_at);
alter table public.social_connect_sessions enable row level security;
revoke all on public.social_connect_sessions from anon, authenticated;
grant all on public.social_connect_sessions to service_role;

-- Atomic queued -> publishing claim (C5.1). A second call for the same dispatch returns no rows.
create or replace function public.claim_dispatch(p_user_id uuid, p_dispatch_id uuid)
returns table (
  target_id uuid,
  post_id uuid,
  platform text,
  social_account_id uuid,
  platform_account_id text,
  caption text,
  attempt_count int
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
    returning t.id, t.post_id, t.platform, t.social_account_id, t.caption_override, t.attempt_count
  )
  select c.id, c.post_id, c.platform, c.social_account_id, a.platform_account_id,
         coalesce(c.caption_override, p.caption), c.attempt_count
    from claimed c
    join public.social_accounts a on a.id = c.social_account_id
    join public.posts p on p.id = c.post_id;
$$;

revoke all on function public.claim_dispatch(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_dispatch(uuid, uuid) to service_role;
