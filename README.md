# Social Automation

Multi-tenant app to publish to Facebook Pages, Instagram and Threads (Next.js + Supabase + self-hosted n8n).
Docs: `docs/PRD.md` (original requirements), `docs/architecture.md` (source of truth, overrides the PRD), `docs/PROGRESS.md` (status, decisions, next steps).

Stack: Next.js 16 (App Router, `proxy.ts` instead of middleware), TypeScript strict, Tailwind 4, shadcn/ui, Supabase (Postgres/Auth/Storage/RLS), Zod, Vitest.

## Prerequisites
- Node 22 (`.nvmrc`): `source ~/.nvm/nvm.sh && nvm use` (the system default may be older)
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

# 2. app env
cp .env.example .env.local                   # fill NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
openssl rand -base64 32                      # -> TOKEN_ENCRYPTION_KEY

# 3. run
pnpm dev                                     # http://127.0.0.1:3001 (port fixed in package.json)
```
Magic-link emails in local dev land in Mailpit: http://127.0.0.1:54324.
Reset the DB (re-applies migrations): `pnpm supabase db reset`. Regenerate types: `pnpm db:types`.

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
