-- Phase 2: the per-user webhook (backend -> n8n) header credential is also recorded in n8n_credentials.
alter table public.n8n_credentials drop constraint n8n_credentials_kind_check;
alter table public.n8n_credentials
  add constraint n8n_credentials_kind_check check (kind in ('social', 'callback', 'webhook'));
create unique index n8n_credentials_one_webhook_per_user
  on public.n8n_credentials (user_id) where kind = 'webhook';
