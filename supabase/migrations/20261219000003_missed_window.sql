-- Audit fixes B, item 3: a scheduled target that is more than 6 hours past due when the dispatcher claims it is NOT
-- published (a post that appears hours late is worse than a visible failure). It is failed with a clear message and a
-- publish_attempts row, the post status is recomputed, and the notify trigger (20261219000002) raises the alert.
-- "Retry" (retry_targets) sets due_at = now(), so a retried target is dispatched immediately.
-- Same transaction, same SKIP LOCKED claim as before: only the `missed` step and the outcome value are new.
create or replace function public.claim_due_targets(p_max_posts int default 50)
returns table (outcome text, user_id uuid, dispatch_id uuid, target_id uuid, post_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_posts uuid[];
  v_missed uuid[];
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

  -- Missed window: due more than 6 hours ago.
  with missed as (
    update public.post_targets t
       set status = 'failed',
           last_error = 'Missed its scheduled time by more than 6 hours (scheduler was unavailable). Retry to publish now.'
     where t.post_id = any (v_posts) and t.status = 'pending' and t.due_at is not null and t.due_at < now() - interval '6 hours'
    returning t.id, t.user_id
  ), logged as (
    insert into public.publish_attempts (target_id, user_id, started_at, finished_at, outcome, error)
    select m.id, m.user_id, now(), now(), 'failed', 'Missed its scheduled time by more than 6 hours (not published).' from missed m
    returning 1
  )
  select coalesce(array_agg(m.id), '{}') into v_missed from missed m;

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
    from public.post_targets t where t.id = any (v_missed) or t.id = any (v_bad) or t.id = any (v_queued);
  foreach v_post in array v_touched loop
    perform public.recompute_post_status(v_post);
  end loop;

  return query
    select case when t.id = any (v_missed) then 'missed' when t.id = any (v_bad) then 'failed' else 'queued' end,
           t.user_id, t.dispatch_id, t.id, t.post_id
      from public.post_targets t
     where t.id = any (v_missed) or t.id = any (v_bad) or t.id = any (v_queued);
end;
$$;

revoke all on function public.claim_due_targets(int) from public, anon, authenticated;
grant execute on function public.claim_due_targets(int) to service_role;
