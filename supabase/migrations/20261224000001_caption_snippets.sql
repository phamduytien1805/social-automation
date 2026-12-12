-- Feature: saved caption snippets and hashtag groups (per user, owner-only).
--
-- caption_snippets.kind = 'snippet' (reusable text block) or 'hashtags' (a hashtag group). Names are unique per
-- (user, kind, lower(name)). At most 100 rows per user, enforced by a BEFORE INSERT trigger (the cap is checked under
-- an advisory lock per user so two concurrent inserts cannot both slip past it).
-- user_id references auth.users ON DELETE CASCADE; delete_user_data also removes the rows explicitly.

create table public.caption_snippets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('snippet', 'hashtags')),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  body text not null check (char_length(body) between 1 and 2200),
  use_count int not null default 0 check (use_count >= 0),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index caption_snippets_user_kind_name_key on public.caption_snippets (user_id, kind, lower(name));
create index caption_snippets_user_kind_used_idx on public.caption_snippets (user_id, kind, last_used_at desc nulls last);

create or replace function public.caption_snippets_enforce_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('caption_snippets:' || new.user_id::text, 0));
  if (select count(*) from public.caption_snippets where user_id = new.user_id) >= 100 then
    raise exception 'caption_snippets limit reached (100 per user)' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger caption_snippets_cap
  before insert on public.caption_snippets
  for each row execute function public.caption_snippets_enforce_cap();

create or replace function public.caption_snippets_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger caption_snippets_touch_updated
  before update on public.caption_snippets
  for each row execute function public.caption_snippets_touch();

alter table public.caption_snippets enable row level security;

create policy caption_snippets_select on public.caption_snippets for select to authenticated using (user_id = (select auth.uid()));
create policy caption_snippets_insert on public.caption_snippets for insert to authenticated with check (user_id = (select auth.uid()));
create policy caption_snippets_update on public.caption_snippets for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy caption_snippets_delete on public.caption_snippets for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.caption_snippets from anon, authenticated;
grant select, insert, update, delete on public.caption_snippets to authenticated;
grant all on public.caption_snippets to service_role;

-- delete_user_data: also remove the snippets (belt and braces; the FK cascade would do it too).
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
  delete from public.caption_snippets where user_id = p_user_id;
  delete from public.user_config where user_id = p_user_id;
end;
$$;
revoke all on function public.delete_user_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_user_data(uuid) to service_role;
