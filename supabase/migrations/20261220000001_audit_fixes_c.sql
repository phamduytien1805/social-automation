-- Audit fixes C: AI assistant usage log + rate limit, search/filter indexes.

-- ---------------------------------------------------------------------------
-- ai_usage: one row per AI assistant request (rate limiting + token accounting). Service role only: RLS is on and there
-- are NO policies and no grants for users. Never stores caption text, only the action and token counts.
-- ---------------------------------------------------------------------------
create table public.ai_usage (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  action        text not null check (action in ('generate', 'rewrite', 'adapt', 'hashtags', 'translate')),
  input_tokens  int,
  output_tokens int
);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from public, anon, authenticated;
grant select, insert, update, delete on public.ai_usage to service_role;
create index ai_usage_user_created_idx on public.ai_usage (user_id, created_at desc);

-- Atomically reserve one request slot: returns the new row id, or null when the user already used p_limit requests in
-- the last hour. A per-user advisory lock makes parallel requests unable to overshoot the limit. Rows older than
-- 90 days are pruned on the way.
create or replace function public.ai_usage_reserve(p_user_id uuid, p_action text, p_limit int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_used int;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('ai_usage:' || p_user_id::text, 0));
  delete from public.ai_usage where user_id = p_user_id and created_at < now() - interval '90 days';
  select count(*) into v_used from public.ai_usage where user_id = p_user_id and created_at > now() - interval '1 hour';
  if v_used >= p_limit then
    return null;
  end if;
  insert into public.ai_usage (user_id, action) values (p_user_id, p_action) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.ai_usage_reserve(uuid, text, int) from public, anon, authenticated;
grant execute on function public.ai_usage_reserve(uuid, text, int) to service_role;

-- ---------------------------------------------------------------------------
-- Indexes for the History / Posts filters and the per-platform stats. The caption/title search uses ilike with a page
-- limit (personal scale, a few thousand rows at most), so no pg_trgm index: it would add an extension and write cost
-- for a query that already scans only the user's own rows through posts_user_id_created_idx.
-- ---------------------------------------------------------------------------
create index if not exists publish_attempts_user_started_idx on public.publish_attempts (user_id, started_at desc);
create index if not exists posts_user_scheduled_idx on public.posts (user_id, scheduled_at desc) where scheduled_at is not null;
