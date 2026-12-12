-- Remove the sign-up allowlist (added in 20261219000001): anyone may sign up again (owner decision, 2026-12-12).
-- allowlist_signup is kept as an allow-everything no-op instead of being dropped: if the hosted
-- "Before User Created" Auth hook still points at it, dropping it would block every new sign-up.
-- Disable that hook in the dashboard (Authentication > Hooks); a later migration can then drop the function.

drop function if exists public.is_email_allowed(text);
drop table if exists public.allowed_emails;

create or replace function public.allowlist_signup(event jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select '{}'::jsonb;
$$;
revoke all on function public.allowlist_signup(jsonb) from public, anon, authenticated;
grant execute on function public.allowlist_signup(jsonb) to supabase_auth_admin;
