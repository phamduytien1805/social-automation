-- AI assistant moved to OpenRouter: record which model actually answered (fallback routing can change it).
-- Same access pattern as before: RLS on, no policies, service role only (grants from 20261220000001 cover new columns).
alter table public.ai_usage add column if not exists model text;
