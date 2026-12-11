-- Phase 3: automatic per-user n8n provisioning (reconcile).
-- * token_fingerprint: sha256 of the secret/token currently stored in the n8n credential, so a token change
--   is detected without ever storing the token twice.
-- * retired_credential_ids: n8n credentials that are no longer referenced by the workflow and must be deleted
--   AFTER the workflow update (crash safe: the list is persisted before the update).
-- * lock_token / lock_expires_at: per-user lease so concurrent reconciles cannot create two workflows.
alter table public.n8n_credentials add column token_fingerprint text;

alter table public.n8n_workflows
  add column retired_credential_ids text[] not null default '{}',
  add column lock_token uuid,
  add column lock_expires_at timestamptz;

-- Acquire the lease; returns the lock token, or null when somebody else holds a live lease.
create or replace function public.acquire_n8n_reconcile_lock(p_user_id uuid, p_ttl_seconds int default 120)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token uuid := gen_random_uuid();
  v_rows int;
begin
  insert into public.n8n_workflows (user_id) values (p_user_id) on conflict (user_id) do nothing;
  update public.n8n_workflows
     set lock_token = v_token,
         lock_expires_at = now() + make_interval(secs => p_ttl_seconds)
   where user_id = p_user_id
     and (lock_token is null or lock_expires_at is null or lock_expires_at < now());
  get diagnostics v_rows = row_count;
  if v_rows = 1 then return v_token; end if;
  return null;
end;
$$;

create or replace function public.release_n8n_reconcile_lock(p_user_id uuid, p_token uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.n8n_workflows set lock_token = null, lock_expires_at = null
   where user_id = p_user_id and lock_token = p_token;
$$;

revoke all on function public.acquire_n8n_reconcile_lock(uuid, int) from public, anon, authenticated;
revoke all on function public.release_n8n_reconcile_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.acquire_n8n_reconcile_lock(uuid, int) to service_role;
grant execute on function public.release_n8n_reconcile_lock(uuid, uuid) to service_role;
