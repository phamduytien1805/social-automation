-- RLS + grants. Rule: RLS enabled on EVERY table; users only get what is listed here.
-- Everything else (secrets, n8n_*, status transitions) goes through the service role,
-- which bypasses RLS.

-- Defence in depth: nothing is exposed by default, now or for future tables.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
-- service_role keeps full access
grant all on all tables in schema public to service_role;

alter table public.profiles               enable row level security;
alter table public.user_config            enable row level security;
alter table public.social_accounts        enable row level security;
alter table public.social_account_secrets enable row level security;
alter table public.n8n_workflows          enable row level security;
alter table public.n8n_workflow_secrets   enable row level security;
alter table public.n8n_credentials        enable row level security;
alter table public.posts                  enable row level security;
alter table public.post_media             enable row level security;
alter table public.post_targets           enable row level security;
alter table public.publish_attempts       enable row level security;

-- profiles: select + update own (full_name only). Insert/delete: trigger / cascade only.
grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- user_config: read-only for users
grant select on public.user_config to authenticated;
create policy user_config_select_own on public.user_config
  for select to authenticated using (user_id = (select auth.uid()));

-- social_accounts: read-only for users (writes via service role / OAuth callbacks)
grant select on public.social_accounts to authenticated;
create policy social_accounts_select_own on public.social_accounts
  for select to authenticated using (user_id = (select auth.uid()));

-- Secrets + n8n tables: RLS on, NO policies, NO grants for anon/authenticated.
-- (revoked above; repeated explicitly for the secrets tables as documentation)
revoke all on public.social_account_secrets from anon, authenticated;
revoke all on public.n8n_workflow_secrets   from anon, authenticated;
revoke all on public.n8n_credentials        from anon, authenticated;
revoke all on public.n8n_workflows          from anon, authenticated;
-- Decision: n8n_workflows is also service-role only. It holds no secrets, but webhook_path is
-- an unguessable per-user URL segment and users have no need to see it. Revisit if the UI wants
-- to show "last reconciled" status (expose via a route handler instead).

-- posts: full CRUD on own rows
grant select, insert, update, delete on public.posts to authenticated;
create policy posts_select_own on public.posts
  for select to authenticated using (user_id = (select auth.uid()));
create policy posts_insert_own on public.posts
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy posts_update_own on public.posts
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy posts_delete_own on public.posts
  for delete to authenticated using (user_id = (select auth.uid()));

-- post_media: full CRUD on own rows, and may only attach to own posts
grant select, insert, update, delete on public.post_media to authenticated;
create policy post_media_select_own on public.post_media
  for select to authenticated using (user_id = (select auth.uid()));
create policy post_media_insert_own on public.post_media
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p
                where p.id = post_id and p.user_id = (select auth.uid()))
  );
create policy post_media_update_own on public.post_media
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p
                where p.id = post_id and p.user_id = (select auth.uid()))
  );
create policy post_media_delete_own on public.post_media
  for delete to authenticated using (user_id = (select auth.uid()));

-- post_targets: select own; insert/delete own only while the post is a draft.
-- No UPDATE grant/policy at all: status etc. is written by the service role only.
grant select, insert, delete on public.post_targets to authenticated;
create policy post_targets_select_own on public.post_targets
  for select to authenticated using (user_id = (select auth.uid()));
create policy post_targets_insert_own_draft on public.post_targets
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and exists (select 1 from public.posts p
                where p.id = post_id and p.user_id = (select auth.uid()) and p.status = 'draft')
    and exists (select 1 from public.social_accounts a
                where a.id = social_account_id and a.user_id = (select auth.uid()))
  );
create policy post_targets_delete_own_draft on public.post_targets
  for delete to authenticated using (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p
                where p.id = post_id and p.user_id = (select auth.uid()) and p.status = 'draft')
  );

-- publish_attempts: read-only for users
grant select on public.publish_attempts to authenticated;
create policy publish_attempts_select_own on public.publish_attempts
  for select to authenticated using (user_id = (select auth.uid()));
