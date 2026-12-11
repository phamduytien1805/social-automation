-- Audit fixes B, item 4: "Delete my account". Removes every application row of one user in an order that respects the
-- NO ACTION foreign key post_targets.social_account_id -> social_accounts. The auth user itself is deleted afterwards by
-- the app through the Auth admin API (the remaining cascades handle profiles, user_config and anything left).
-- Idempotent: running it again on an already-cleaned user is a no-op. Service role only. Storage objects and the n8n
-- workflow/credentials are removed by the app BEFORE this runs (SQL must not delete storage objects directly).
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
  delete from public.notification_outbox where user_id = p_user_id;
  delete from public.user_config where user_id = p_user_id;
end;
$$;
revoke all on function public.delete_user_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_user_data(uuid) to service_role;
