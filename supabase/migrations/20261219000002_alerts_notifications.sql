-- Audit fixes B, item 2: alerts (in-app banner acknowledgement) and the e-mail notification outbox.

-- ---------------------------------------------------------------------------
-- profiles: alerts_ack_at (banner "Dismiss") and email_alerts (Settings toggle, default on).
-- Users may update only these two columns (plus full_name); RLS already limits updates to the own row.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column alerts_ack_at timestamptz,
  add column email_alerts boolean not null default true;
grant update (alerts_ack_at, email_alerts) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- notification_outbox: service-role only (RLS on, no policies, no grants for users). One row per event; a cron entry
-- point claims pending rows per user and sends ONE digest e-mail per user per 15 minutes. payload is a whitelist of
-- display fields (platform, account name, caption excerpt, normalised error): never tokens.
-- ---------------------------------------------------------------------------
create table public.notification_outbox (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  kind            text not null check (kind in ('target_failed', 'target_unknown', 'account_needs_reconnect')),
  payload         jsonb not null default '{}'::jsonb,
  status          text not null default 'pending' check (status in ('pending', 'sent', 'dropped')),
  attempts        int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until    timestamptz,
  last_error      text,
  sent_at         timestamptz,
  created_at      timestamptz not null default now()
);
alter table public.notification_outbox enable row level security;
revoke all on public.notification_outbox from public, anon, authenticated;
grant select, insert, update, delete on public.notification_outbox to service_role;
create index notification_outbox_pending_idx on public.notification_outbox (next_attempt_at) where status = 'pending';
create index notification_outbox_sent_idx on public.notification_outbox (user_id, sent_at) where status = 'sent';

-- Events are recorded by triggers, so EVERY path that fails a target (n8n result, dispatch failure, sweeper, missed
-- window, account problem) is covered in the same transaction as the state change.
create or replace function public.notify_target_problem()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account text;
  v_caption text;
begin
  select a.display_name into v_account from public.social_accounts a where a.id = new.social_account_id;
  select left(p.caption, 80) into v_caption from public.posts p where p.id = new.post_id;
  insert into public.notification_outbox (user_id, kind, payload)
  values (
    new.user_id,
    case when new.status = 'failed' then 'target_failed' else 'target_unknown' end,
    jsonb_build_object('target_id', new.id, 'post_id', new.post_id, 'platform', new.platform, 'account', v_account,
                       'caption', v_caption, 'error', left(coalesce(new.last_error, ''), 300))
  );
  return new;
end;
$$;
create trigger post_targets_notify
  after update of status on public.post_targets
  for each row
  when (new.status in ('failed', 'unknown') and old.status is distinct from new.status)
  execute function public.notify_target_problem();

-- needs_reconnect covers a Threads token refresh that the platform refused (the refresh job sets that status), an
-- expired token and an invalid-token publish result.
create or replace function public.notify_account_problem()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notification_outbox (user_id, kind, payload)
  values (
    new.user_id,
    'account_needs_reconnect',
    jsonb_build_object('account_id', new.id, 'platform', new.platform, 'account', new.display_name,
                       'message', left(coalesce(new.metadata ->> 'status_message', ''), 300))
  );
  return new;
end;
$$;
create trigger social_accounts_notify
  after update of status on public.social_accounts
  for each row
  when (new.status = 'needs_reconnect' and old.status is distinct from new.status)
  execute function public.notify_account_problem();

-- ---------------------------------------------------------------------------
-- claim_notification_batches: drops events that are stale (> 24 h), exhausted (>= 8 attempts) or belong to a user who
-- turned e-mail alerts off; then leases (5 min) every due pending row of up to p_max_users users that have NOT received
-- a digest in the last 15 minutes. Concurrent callers get disjoint rows (SKIP LOCKED).
-- ---------------------------------------------------------------------------
create or replace function public.claim_notification_batches(p_max_users int default 50)
returns table (id uuid, user_id uuid, kind text, payload jsonb, created_at timestamptz, attempts int)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notification_outbox o
     set status = 'dropped', last_error = coalesce(o.last_error, 'expired or retries exhausted')
   where o.status = 'pending' and (o.created_at < now() - interval '24 hours' or o.attempts >= 8);
  update public.notification_outbox o
     set status = 'dropped', last_error = 'email alerts disabled'
   where o.status = 'pending'
     and exists (select 1 from public.profiles p where p.id = o.user_id and not p.email_alerts);

  return query
  with due as (
    select o.id, o.user_id
      from public.notification_outbox o
     where o.status = 'pending' and o.next_attempt_at <= now() and (o.locked_until is null or o.locked_until < now())
       for update skip locked
  ), eligible as (
    select d.user_id
      from due d
     group by d.user_id
    having not exists (
      select 1 from public.notification_outbox s
       where s.user_id = d.user_id and s.status = 'sent' and s.sent_at > now() - interval '15 minutes'
    )
     limit greatest(p_max_users, 1)
  )
  update public.notification_outbox o
     set locked_until = now() + interval '5 minutes'
   where o.id in (select d.id from due d where d.user_id in (select e.user_id from eligible e))
  returning o.id, o.user_id, o.kind, o.payload, o.created_at, o.attempts;
end;
$$;

-- finish_notifications: ok => sent; failure => attempts + 1 and exponential backoff (1, 2, 4 ... capped at 60 minutes).
create or replace function public.finish_notifications(p_ids uuid[], p_ok boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_ok then
    update public.notification_outbox o
       set status = 'sent', sent_at = now(), locked_until = null, last_error = null
     where o.id = any (p_ids);
  else
    update public.notification_outbox o
       set attempts = o.attempts + 1,
           next_attempt_at = now() + make_interval(mins => least(power(2, o.attempts)::int, 60)),
           locked_until = null,
           last_error = left(coalesce(p_error, 'send failed'), 300)
     where o.id = any (p_ids);
  end if;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'notify_target_problem()',
    'notify_account_problem()',
    'claim_notification_batches(int)',
    'finish_notifications(uuid[], boolean, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  execute 'grant execute on function public.claim_notification_batches(int) to service_role';
  execute 'grant execute on function public.finish_notifications(uuid[], boolean, text) to service_role';
end $$;
