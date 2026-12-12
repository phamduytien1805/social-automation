# Social Publisher

A personal (single-owner, per-user tenancy) app to compose, schedule and publish posts to Facebook Pages, Instagram and Threads.
Next.js 16 (App Router) + Supabase (Postgres, Auth, Storage, RLS) + a self-hosted n8n that performs the actual publishing.
Docs: `docs/PRD.md` (original requirements), `docs/architecture.md` (source of truth, overrides the PRD), `docs/PROGRESS.md` (status, decisions, owner steps), `docs/AUDIT.md` (audit + fix status), `docs/design-system.md` (Swiss UI rules).

## Features
- **Accounts:** connect Facebook Pages (and their linked Instagram accounts) and Threads; tokens are AES-256-GCM encrypted; needs-reconnect detection; Facebook video-permission hint.
- **Composer:** base caption plus per-platform overrides, multi-image/video media manager (reorder, validation per platform), live platform previews, draft / schedule (your local time) / publish now, optimistic locking on edits.
- **Caption writing helpers:** saved snippets and hashtag groups (insert at the cursor, manage in Settings), `#hashtag` / `@mention` suggestions from your own history (diacritic-insensitive, Vietnamese safe) with highlighting, auto-growing caption boxes, Ctrl/Cmd+Enter to save a draft, unsaved-changes warning.
- **Location tagging:** pick a Facebook place ("is at ...") with a searchable Location field; tagged on Facebook posts/photos and Instagram images, Reels and carousels (not Threads, not Facebook videos). Search uses your Page token, falling back to your stored Facebook user token (reconnect Facebook once to store it).
- **AI caption assistant (OpenRouter):** per caption "Assist" panel: generate from a brief, rewrite (tone), adapt to platform, suggest hashtags, translate. Suggestions only, you choose Replace / Add to end, with Undo. Optional brand voice in Settings. Needs `OPENROUTER_API_KEY` (optional `AI_MODEL`, `AI_FALLBACK_MODELS`); 30 requests per hour per user.
- **Posts:** list with text search, status/platform tabs and date range; detail page with per-target status, retry, mark as published, reschedule/cancel, delete, **duplicate** (media is copied).
- **History:** every publishing attempt with outcome/platform tabs, post search and date range.
- **Calendar:** month, week and day views (mobile agenda fallback), times in your browser zone.
- **Overview:** KPI tiles, upcoming scheduled, recent attempts and a per-platform success table (last 30 days).
- **Languages:** English and Vietnamese UI (cookie or browser language, EN/VI switcher in the sidebar and on public pages); emails stay English.
- **Reliability and safety:** scheduler heartbeat, 6 h missed-window cutoff, unknown-state handling, dashboard alert banner + digest e-mails (SMTP), open sign-up, delete my account, per-user RLS on every table.

## Stack
Next.js 16 (`proxy.ts` instead of middleware), React 19, TypeScript strict, Tailwind 4 + shadcn/ui (Swiss design system), Supabase, Zod, `openai` (OpenRouter client), nodemailer, Sentry (optional), Vitest. Publishing runs in one n8n workflow per user that the app generates and reconciles (`src/services/n8n/`). pg_cron calls `/api/internal/dispatch` every minute; Vercel Cron refreshes Threads tokens daily.

## Prerequisites
- Node 22 (`.nvmrc`): `source ~/.nvm/nvm.sh && nvm use`
- pnpm 9
- Docker (running) for the local Supabase stack

## Setup
```sh
nvm use
pnpm install

# 1. local Supabase (Postgres, Auth, Storage, Mailpit). Applies supabase/migrations/* automatically.
cp supabase/.env.example supabase/.env      # Facebook login client id/secret (dummy values are fine for magic-link-only dev)
pnpm supabase start -x logflare,vector,edge-runtime,imgproxy,studio,supavisor
pnpm supabase status -o env                  # API_URL, ANON_KEY, SERVICE_ROLE_KEY
# If start fails because supabase/.temp/rest-version pins an unpublished PostgREST version, move that git-ignored file aside for the start.

# 2. app env
cp .env.example .env.local
openssl rand -base64 32                      # -> TOKEN_ENCRYPTION_KEY

# 3. run
pnpm dev                                     # http://127.0.0.1:3001
```
Magic-link emails in local dev land in Mailpit: http://127.0.0.1:54324. Reset the DB: `pnpm supabase db reset`. Regenerate types: `pnpm db:types`.

## Environment variables (names only; see `.env.example` for notes)
- Public: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SENTRY_DSN`.
- Required server: `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY`, `TOKEN_ENCRYPTION_KEY_VERSION`, `APP_BASE_URL`; rotation: `TOKEN_ENCRYPTION_KEY_V<n>`.
- Meta/Threads: `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `META_CONNECT_CONFIG_ID`, `META_GRAPH_VERSION`, `THREADS_APP_ID`, `THREADS_APP_SECRET`.
- n8n: `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_BASIC_AUTH_USER`, `N8N_BASIC_AUTH_PASSWORD`, `N8N_RETIRED_CREDENTIAL_GRACE_SECONDS`.
- Internal: `INTERNAL_API_SECRET`, `CRON_SECRET`.
- Access and alerts: `PRIVACY_CONTACT_EMAIL` (optional, shown on the public `/privacy` page), `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.
- AI assistant: `OPENROUTER_API_KEY` (server only); optional `AI_MODEL` (default `google/gemini-2.5-flash-lite`) and `AI_FALLBACK_MODELS` (comma list, default `qwen/qwen3.5-flash-02-23,openai/gpt-5-nano`).
- Optional Sentry: `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`.

## Scripts
| Command | What |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js (port 3001) |
| `pnpm typecheck` | `next typegen` + `tsc --noEmit` |
| `pnpm lint` | ESLint |
| `pnpm test` | Unit tests (no services needed) |
| `pnpm test:rls` | RLS/grant tests against the local Supabase stack |
| `pnpm test:integration` | Integration tests on the local stack (claim/results, reconcile against a fake n8n, duplicate, search, AI usage limit, ...) |
| `pnpm n8n:reconcile -- --email <e>` / `-- --all` | Operator CLI: run the n8n reconcile (template upgrades, repairs) |
| `pnpm secrets:reencrypt` | Re-encrypt stored secrets after a key rotation (dry run; `--apply`) |
| `pnpm db:types` | Regenerate `src/types/database.ts` from the local DB |

Tests never call real Meta, n8n or OpenRouter APIs. CI (`.github/workflows/ci.yml`) runs typecheck, lint, unit tests, build and the RLS/integration tests.

## Deployment and owner setup
1. Vercel deploys every push (production on `main`). Set the env vars above in Vercel (at least the required server ones, Meta/Threads, n8n, `CRON_SECRET`, SMTP for alerts, `OPENROUTER_API_KEY` for the AI assistant).
2. Database: pushing migrations to `main` runs the DB migrations workflow, or `pnpm supabase link --project-ref <ref>` then `pnpm supabase db push --remote` (CLI v3 targets the local stack without `--remote`). Latest: `20261220000001_audit_fixes_c.sql` (AI usage + indexes).
3. Supabase Auth: Site URL/Redirect URLs = your app, custom SMTP, paste `supabase/templates/*` email templates, enable the hooks `public.reject_password_sessions` (Custom Access Token). Do NOT enable a Before User Created hook (the sign-up allowlist was removed on 2026-12-12).
4. Scheduler: Vault secrets `dispatch_url` and `dispatch_secret` (= `CRON_SECRET`); see docs/PROGRESS.md Phase 6.
5. n8n VPS: `infra/n8n/README.md`.
6. Meta: Facebook Login for Business configuration must include `publish_video`; reconnect Pages afterwards. Threads app: redirect, uninstall and delete URLs below.

## Authentication
Passwordless only: "Continue with Facebook" (Supabase `facebook` provider, scopes `public_profile email`) or an emailed magic link. Signing in the first time creates the account; a DB trigger creates the profile.
Facebook login is **identity only**; connecting Pages/Instagram/Threads for publishing is a separate OAuth flow (Phase 2).

Meta app setup for Facebook login:
1. In the Meta app add the **Facebook Login** product.
2. Add the Supabase callback as a valid OAuth redirect URI: hosted `https://<project-ref>.supabase.co/auth/v1/callback`, local `http://127.0.0.1:54321/auth/v1/callback`.
3. Put the app id/secret in the Supabase dashboard (Auth > Providers > Facebook) for hosted, or `supabase/.env` (`SUPABASE_AUTH_FACEBOOK_CLIENT_ID`, `SUPABASE_AUTH_FACEBOOK_SECRET`) for local.
4. In Development mode only app admins/developers/Testers can log in.
5. Hosted Supabase: `pnpm supabase link --project-ref <ref>` then `pnpm supabase db push --remote` (CLI v3 defaults to the local stack without `--remote`). Set Site URL / Redirect URLs to your app (`<APP_BASE_URL>/**`), and paste `supabase/templates/confirmation.html` + `magic_link.html` into Authentication > Emails ("Confirm signup" and "Magic Link").

## Scripts
| Command | What |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js |
| `pnpm typecheck` | `next typegen` + `tsc --noEmit` |
| `pnpm lint` | ESLint |
| `pnpm test` | Unit tests (crypto, env, validation); no services needed |
| `pnpm test:integration` | Integration tests on the local Supabase stack: claim/results/tenant checks, connect sessions, reconcile against a fake n8n server (create/no-op/rotate/disconnect/recreate/concurrency), dispatch self-heal, operator CLI |
| `pnpm n8n:reconcile -- --email <e>` / `-- --all` (`--force`, `--rotate-secrets`) | Operator CLI: run the n8n reconcile (template upgrades, repairs); prints the Supabase and n8n hosts first |
| `pnpm test:rls` | RLS integration tests against the local Supabase stack (skips with a message if it is not running) |

## Facebook Pages + n8n (Phase 2 env)
Extra env (see `.env.example`): `META_APP_ID/SECRET` (the Page+Instagram app, NOT the login app), `META_CONNECT_CONFIG_ID`
(Facebook Login for Business configuration: user access token with pages_show_list, pages_read_engagement,
pages_manage_posts, business_management, instagram_basic, instagram_content_publish; unset = plain `scope` fallback),
`META_GRAPH_VERSION` (default `v25.0`), `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_BASIC_AUTH_USER/PASSWORD` (Caddy basic auth).
Add `<APP_BASE_URL>/api/social/facebook/callback` to the Meta app's Valid OAuth Redirect URIs.

## Automatic n8n provisioning (Phase 3)
Users never touch n8n. Connecting/disconnecting/reconnecting a Facebook Page runs `reconcileWorkflow(userId)`
(`src/services/n8n/reconcile.ts`), which generates the per-user secrets, creates/rotates the n8n credentials, renders the
user's workflow from code (`src/services/n8n/template/`: Webhook -> Load job -> Split -> Switch per Page -> Post to Page
-> Report result) and creates/updates + activates it in n8n. Publishing also self-heals: if the workflow is missing,
failed to reconcile or the template is outdated, dispatch reconciles first. The Social Accounts page shows the setup
state (ready / setting up / failed + Retry).

Operator CLI (template upgrades, repairs, adopting a Phase 2 manual setup):
`pnpm n8n:reconcile -- --email you@x.com` or `-- --all`. **It targets whatever Supabase `.env.local` or the process env
points at** (hosts are printed first). For production use hosted Supabase + the SAME `TOKEN_ENCRYPTION_KEY` and
`APP_BASE_URL` as Vercel, e.g.
`NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... TOKEN_ENCRYPTION_KEY=... APP_BASE_URL=https://social.brewthings.dev pnpm n8n:reconcile -- --all`.
After changing a node fragment bump `TEMPLATE_VERSION` in `src/services/n8n/template/index.ts`; dispatch then re-renders each
user's workflow lazily, or run `--all`. `pnpm exec tsx scripts/n8n-live-verify.ts` is the manual live check against the
real n8n (local Supabase; only `zz-test-` objects, all deleted afterwards).

## Images + Instagram (Phase 4a)
- The composer (Posts page) uploads one image straight from the browser to the private `post-media` bucket through a
  signed upload URL (`POST /api/media/upload-url`, then `POST /api/media/finalize`; `DELETE /api/media/:id`). The
  browser converts to JPEG (quality 0.9), caps the longest side at 1440 px, max 8 MB, and for Instagram enforces the
  4:5 to 1.91:1 ratio (offers to pad with white).
- "Connect Facebook Pages" now also lists each Page's linked Instagram account (@username); tick it to connect. It uses
  the Page access token (Instagram API with Facebook Login). Disconnecting a Page also disconnects its Instagram account.
- The workflow template is v2: Facebook text -> `/feed`, Facebook image -> `/photos`; Instagram -> container, poll,
  `media_publish`, permalink. Existing users are upgraded automatically on their next publish (or `pnpm n8n:reconcile -- --all`).
- Run `pnpm supabase migration up` locally (or push for hosted) for `20261213000001_phase4a_media.sql`.

## Threads (Phase 4b)
- Threads has its own app id/secret (Threads use case settings): `THREADS_APP_ID`, `THREADS_APP_SECRET`. Register in that use
  case: redirect `<APP_BASE_URL>/api/social/threads/callback`, uninstall `.../api/social/threads/uninstall`, delete
  `.../api/social/threads/delete`. Users must be Threads Testers and accept the invite (Threads > Settings > Account > Website permissions).
- "Connect Threads" (Social Accounts) -> long-lived token (60 days), refreshed daily by Vercel Cron
  (`vercel.json` -> `/api/internal/cron/refresh-tokens`, bearer `CRON_SECRET` or `INTERNAL_API_SECRET`). Set `CRON_SECRET` in Vercel.
- Template v3 adds the Threads branch (text or single image, 500 characters); users upgrade automatically on their next publish.

## Layout
- `supabase/migrations/` schema, RLS + grants, storage bucket (architecture.md §3)
- `src/lib/env.ts` (schemas) / `env.server.ts` (server-only secrets), `src/lib/supabase/{client,server,admin,proxy}.ts`
- `src/lib/security/` AES-256-GCM secret box (`key_version` embedded)
- `src/proxy.ts` session refresh + `/dashboard` gate
- `infra/n8n/` Docker Compose, Caddy and runbook for the n8n VPS (not deployed yet)

## Security notes
- Never prefix a secret with `NEXT_PUBLIC_`. Server secrets are only read via `getServerEnv()` (imports `server-only`).
- RLS is enabled on every table; secrets and `n8n_*` tables have no user policies and no grants (service role only).

## CI/CD
- **App**: Vercel deploys every push (production on `main`).
- **CI** (`.github/workflows/ci.yml`): every push/PR runs typecheck, lint, unit tests, build (dummy env), then RLS tests against a throwaway local Supabase.
- **DB migrations** (`.github/workflows/db-migrate.yml`): push to `main` touching `supabase/migrations/**` runs `supabase db push --remote` (dry run first). Needs one `production` environment secret: `SUPABASE_DB_URL` = the **Session pooler** connection string (Dashboard → Connect → Session pooler; IPv4, since GitHub runners have no IPv6), with the DB password filled in and URL-encoded. No account-wide access token is used. Keep migrations backward-compatible: Vercel deploys the new code at the same time.
- **n8n** (`.github/workflows/deploy-n8n.yml`): see `infra/n8n/README.md` → CI/CD.
