-- Audit fixes B, item 1: sign-up allowlist. Only allowlisted emails may sign in (app checks) and, with the Auth hook
-- enabled, only allowlisted emails may be CREATED as users at all (defence in depth).

-- ---------------------------------------------------------------------------
-- allowed_emails: service-role only (RLS on, no policies, no grants for anon/authenticated). Seeded EMPTY on purpose:
-- the owner is allowed through the ALLOWED_EMAILS environment variable (comma separated) until rows are added here.
-- ---------------------------------------------------------------------------
create table public.allowed_emails (
  email      text primary key check (email = lower(btrim(email)) and email <> ''),
  note       text,
  created_at timestamptz not null default now()
);
alter table public.allowed_emails enable row level security;
revoke all on public.allowed_emails from public, anon, authenticated;
grant select, insert, update, delete on public.allowed_emails to service_role;

-- The app asks this (service role) in addition to the env list.
create or replace function public.is_email_allowed(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.allowed_emails a where a.email = lower(btrim(coalesce(p_email, ''))));
$$;
revoke all on function public.is_email_allowed(text) from public, anon, authenticated;
grant execute on function public.is_email_allowed(text) to service_role;

-- ---------------------------------------------------------------------------
-- before_user_created Auth hook. Input (Supabase docs): { metadata: {...}, user: { email, ... } }.
-- Return `{}` to allow, or { "error": { "http_code": 403, "message": ... } } to refuse the sign-up.
-- It only sees THIS table (Postgres cannot read the app's ALLOWED_EMAILS env var): when the hook is enabled, add every
-- invited email here. It fires only when a user is about to be CREATED, so existing users can still sign in.
-- Hosted step: Dashboard > Authentication > Hooks > Before User Created > Postgres function > public.allowlist_signup.
-- ---------------------------------------------------------------------------
create or replace function public.allowlist_signup(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(event -> 'user' ->> 'email', '')));
begin
  if v_email <> '' and exists (select 1 from public.allowed_emails a where a.email = v_email) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'This email address has not been invited.'));
end;
$$;

grant usage on schema public to supabase_auth_admin;
revoke all on function public.allowlist_signup(jsonb) from public, anon, authenticated;
grant execute on function public.allowlist_signup(jsonb) to supabase_auth_admin;
-- The hook runs as supabase_auth_admin but the function is SECURITY DEFINER (owner reads the service-role-only table).
