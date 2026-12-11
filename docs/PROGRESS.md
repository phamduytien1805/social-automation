# Progress Log

> **New session? Read this file first, then `docs/architecture.md` (source of truth) and `docs/PRD.md`.**
> Update this file at the end of every work chunk.

## Decisions (confirmed by user)
- 2026-12-10: Personal, non-commercial use → n8n SUL OK; Meta app in Development mode, users added as Testers (no App Review).
- 2026-12-10: Keep one n8n workflow per user (future per-user config). Provisioning = declarative reconcile, triggered on account connect/disconnect/config change — never on login.
- 2026-12-10: Self-host n8n via Docker Compose (n8n + postgres + caddy).
- 2026-12-10: Implementation subagents use Sonnet 5.5.
- 2026-12-10: Auth is passwordless only (replaces email+password). Login = "Continue with Facebook" (Supabase `facebook` provider, scopes `public_profile email`) or "Email me a sign-in link" (magic link / signInWithOtp, shouldCreateUser). Sign-up implicit on first login; no register/password/reset pages. Facebook login is identity only, NOT the Page/IG publishing connection (separate custom OAuth, Phase 2); Supabase provider_token is never stored/used. Meta app needs "Facebook Login" with the Supabase callback URL as a valid OAuth redirect URI; in Development mode only app Testers can log in. PRD §5.1 and architecture.md §6 updated.
- 2026-12-10: UI uses shadcn/ui (radix base, style radix-nova) + next-themes (light/dark toggle in the user menu). architecture.md §6 notes it.

## Phase status
| Phase | Status |
|---|---|
| 1. Foundation | done (unverified: real Facebook login, hosted Supabase, n8n stack not deployed; see Phase 1 section) |
| 2. Walking skeleton (FB text via hand-built workflow) | in progress |
| 3. Provisioning (reconcile) | not started |
| 4. Instagram + Threads | not started |
| 5. Composer + media + Publish Now | not started |
| 6. Scheduling | not started |
| 7. Hardening | not started |

## Pre-Phase-2 setup checklist (user tasks, given 2026-12-10)
Mark each [x] when the user confirms. Phase 2 starts when all are done.
- [x] 1. Local run: `pnpm supabase start ...` + `pnpm dev` (port 3001); magic-link login works via Mailpit (http://127.0.0.1:54324)
- [x] 2. Hosted Supabase project created; `supabase link` + `supabase db push --remote` (CLI v3 targets the local stack unless `--remote` is passed); URL config (Site URL + redirect URLs) set; **email templates "Confirm signup" and "Magic Link" pasted from `supabase/templates/confirmation.html` / `magic_link.html`** (Dashboard > Authentication > Emails), otherwise hosted magic links use the PKCE flow and break across browsers
- [x] 3. Meta App A (FB Login + Pages + Instagram w/ FB Login use cases), Development mode, Testers added; Supabase callback URIs registered; Facebook provider enabled in hosted Supabase + local `supabase/.env`
- [x] 3b. Threads app (App B, separate if Meta requires) created, Threads testers accepted
- [x] 4. Private GitHub repo + Vercel deploy with env vars; Facebook login works on Vercel URL
- [x] 5. n8n on VPS (infra/n8n/README.md): HTTPS up, owner account created, API key created, smoke curls pass, N8N_ENCRYPTION_KEY backed up
- [x] 5b. GitHub Actions secrets/vars configured (production env) and first CI run green
- [x] 6. `.env.local` filled (Meta, Threads, n8n)
- Record here (non-secret): Vercel domain = ?, n8n domain = n8n.brewthings.dev, Threads separate app = no (same app as Page+IG)

## Log
- 2026-12-11: Setup finished: n8n owner account + API key created; N8N_BASE_URL/N8N_API_KEY in .env.local and Vercel; backup cron; GitHub `production` env secrets (VPS_*, var N8N_HOST) using deploy key `deploykey/n8n_deploy`; repo pushed. **Phase 2 started** (Sonnet agent).
- 2026-12-11: **n8n is live at https://n8n.brewthings.dev** (VPS 61.28.228.68, pinned n8nio/n8n:1.123.106, Postgres, Caddy). Verified from outside: Let's Encrypt cert valid; `/webhook/*` public (404 on unknown path); editor, `/rest`, `/api/v1` return 401 behind Caddy basic auth. Remaining in step 5: n8n owner account, API key, authenticated `/api/v1` = 200 test, backup cron, N8N_BASE_URL/N8N_API_KEY in .env.local + Vercel, GitHub `production` env secrets for deploy-n8n (VPS_* + var N8N_HOST=n8n.brewthings.dev).
- 2026-12-11: VPS = GreenNode `n8n-tests` (Ubuntu 22.04, HCM-1B). Public IP **61.28.228.68** (floating IP on internal interface); SSH port **234**, user `n8nadmin01`. Security groups: Default (234, 3490) + `n8n-inbound` (80, 443). The extra External Interface 61.28.228.97 does not route (unused; user may delete it to save cost). Docker being installed (setup step 5 in progress).
- 2026-12-11: Added GitHub Actions: `ci.yml` (typecheck/lint/unit/build with dummy env + RLS tests on local Supabase), `deploy-n8n.yml` (scp compose+Caddyfile → compose up → caddy reload → smoke test; VPS keeps its own .env), `db-migrate.yml` (hosted `db push --remote=$SUPABASE_DB_URL` via Session pooler URI, dry run first; deliberately no account-wide SUPABASE_ACCESS_TOKEN). Build verified locally with CI dummy env; workflows not yet run on GitHub. Secrets setup documented in README.md + infra/n8n/README.md (GitHub `production` environment).
- 2026-12-11: Threads use case added to the **same** Page+Instagram app (allowed there). THREADS_APP_ID/SECRET = the Threads-specific id/secret from that use case's settings. App deployed to **Vercel**; Facebook login works on the Vercel URL. Setup steps 3b and 4 done. User has a VPS → step 5 (n8n) next.
- 2026-12-11: Gotcha: after login user landed on an unexpected page because hosted Supabase **Site URL / Redirect URLs** were misconfigured. If `redirectTo` (APP_BASE_URL/auth/callback) is not in the allow-list, Supabase silently falls back to Site URL and skips our callback. Site URL must be the bare origin; Redirect URLs must include `<origin>/**` for every environment (127.0.0.1:3001, localhost:3001, Vercel). Fixed by user; login works.
- 2026-12-11: Business-type App A cannot offer `email`/`public_profile` (Login for Business configs only list Page/IG/business perms) → created a **separate Meta app "Social Login"** (use case: Facebook Login only, `email` added) whose App ID/Secret are in the **Supabase Facebook provider**. Facebook app login works against hosted Supabase. `META_LOGIN_CONFIG_ID` stays unset. Meta apps now: (1) "Social Login" → Supabase provider; (2) Page+Instagram app → META_APP_ID/SECRET (Phase 2); (3) Threads app → THREADS_APP_ID/SECRET (Phase 4).
- 2026-12-11: Setup 3.6 Facebook login failed with "Ứng dụng này cần ít nhất một supported permission" (Business-type app rejects plain scopes). Added optional `META_LOGIN_CONFIG_ID` (env.ts, .env.example): when set, app login passes `config_id` to Facebook (Login for Business configuration with public_profile + email). Fix order: (1) add `email`/`public_profile` permissions to the Page use case; (2) else create a Login Configuration and set META_LOGIN_CONFIG_ID (also in Vercel).
- 2026-12-11: Meta App A created with use cases **Page + Instagram** (the standalone "Facebook Login" use case cannot be combined with Page; Threads cannot be combined with anything → separate App B). App A therefore uses **Facebook Login for Business**, which may require a `config_id` (Login Configuration) instead of `scope`. **Phase 2 must check this**: the Page/IG connect OAuth URL may need `config_id=<META_LOGIN_CONFIG_ID>`; and Supabase app-login (scopes `public_profile email`) must be verified in setup step 3.6.
- 2026-12-11: Hosted Supabase project created and migrated (`db push --remote`). Hosted email templates require custom SMTP → configured **Gmail SMTP with app password** (smtp.gmail.com:465), templates pasted, email rate limit raised. Setup step 2 done.
- 2026-12-10: **Fixed magic-link login** ("Sign-in failed or the link has expired"). Causes: (1) PKCE `?code=` email links need the code_verifier cookie from the browser that requested the link (fails across localhost/127.0.0.1 or devices); (2) absolute redirects built from `request.nextUrl` switched 127.0.0.1 → localhost, dropping the fresh session cookie. Fix: email links now go to `/auth/confirm?token_hash=&type=email` (server-side `verifyOtp`, no PKCE cookie; templates in `supabase/templates/`, wired in `supabase/config.jsonc`); `/auth/callback` is now Facebook-OAuth only; route handlers use `relativeRedirect`, proxy uses `sameHostRedirect` (`src/lib/http/redirect.ts`). Verified: magic link from a cookie-less client → /dashboard 200; reused link → login error; logout → /login; typecheck/lint/16 unit/19 RLS pass.
- 2026-12-10: Local dev port standardized to **3001** (3000 is occupied on the user machine): package.json dev/start scripts, APP_BASE_URL, supabase/config.jsonc site_url + redirect URLs. Supabase must be restarted after config changes.
- 2026-12-10: Architecture review done (docs/architecture.md). Repo initialized. Phase 1 started.

## Next steps
- See "Phase 1 > Next steps (Phase 2)" below.

## Blockers / needs from user
- (none yet)

---

## Phase 1 (Foundation): done (unverified: see "Not verified")

### What was built
- **App**: Next.js 16.5.1 (App Router, `src/`, TS strict, Tailwind 4, ESLint), pnpm 9, Node 22 (`.nvmrc`). In Next 16 middleware is `src/proxy.ts` (verified in `node_modules/next/dist/docs`). I removed the scaffold's `cacheComponents`/`partialPrefetching` flags to keep ordinary dynamic rendering.
- **Env** `src/lib/env.ts` (Zod schemas + parsers; public vs server) and `src/lib/env.server.ts` (`server-only`, `getServerEnv()`). Required: Supabase URL/anon/service role, `TOKEN_ENCRYPTION_KEY` (base64 32B), `TOKEN_ENCRYPTION_KEY_VERSION` (default 1), `APP_BASE_URL`. Optional until later phases: META_*, THREADS_*, N8N_BASE_URL, N8N_API_KEY, INTERNAL_API_SECRET.
- **Supabase clients** `src/lib/supabase/{client,server,admin,proxy}.ts` (admin is `server-only`, service role).
- **Auth** (passwordless, see Decisions): `src/app/(auth)/login/{page,actions,magic-link-form}`, `src/app/auth/callback/route.ts` (code exchange, open-redirect-safe `next`), `src/app/auth/logout/route.ts`, `src/proxy.ts` (session refresh, `/dashboard/**` -> `/login`, logged-in `/login` -> `/dashboard`). Zod in `src/lib/validation/auth.ts`.
- **UI**: shadcn/ui components in `src/components/ui/`, `src/components/app-sidebar.tsx` (sidebar nav, user menu with theme toggle + logout), dashboard stat cards from real counts (`src/app/dashboard/page.tsx`), placeholder Posts and Social Accounts pages, `/dashboard/settings` profile form (full_name, via RLS-scoped update).
- **DB** `supabase/migrations/`: `..01_schema.sql` (all tables from architecture §3, CHECK enums, FKs/cascades, indexes incl. `post_targets(status,due_at)`, `updated_at` triggers, `handle_new_user` trigger filling full_name from `full_name`/`name` metadata + `user_config` row, `recompute_post_status`), `..02_rls_and_grants.sql` (RLS on all 11 tables, explicit grants, revokes), `..03_storage.sql` (private `post-media` bucket, `{uid}/` prefix policies; jpeg/png/webp, 50 MiB).
- **Crypto** `src/lib/security/secret-box.ts` (pure AES-256-GCM, `v<ver>:<iv>:<tag>:<ct>`, multi-key keyring for rotation, optional AAD) and `crypto.ts` (server-only env-wired `encryptSecret/decryptSecret/sha256Hex/randomSecret`).
- **Types** `src/types/database.ts` generated with `pnpm db:types` (local stack). Re-run after every migration.
- **n8n infra** `infra/n8n/{docker-compose.yml,Caddyfile,.env.example,README.md}`; n8n pinned `1.123.106` (latest 1.x on Docker Hub, 2026-12-10).
- **Tests**: `tests/unit/*` (crypto round trip/tamper/wrong key/version/rotation/AAD, env, auth validation), `tests/rls/rls.test.ts` (+helpers).
- `README.md` with setup; `supabase/config.jsonc` (new CLI uses jsonc, not toml): email confirmations on, min password 8, redirect URLs for localhost, facebook provider enabled with `env(SUPABASE_AUTH_FACEBOOK_CLIENT_ID|SECRET)`; `supabase/.env.example`.

### Verification (run on 2026-12-10, Node 22, local Supabase stack up)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm test` | pass, 16 tests (crypto, env, auth validation) |
| `pnpm build` | pass (Next 16.5.1, Turbopack) |
| `pnpm test:rls` | pass, 19 tests against local Supabase; also after `supabase db reset` (migrations apply from scratch). With the stack unreachable it reports 19 skipped plus a console message |
| Smoke (manual, prod build on :3917) | unauthenticated `/dashboard*` -> 307 `/login`; `/login` 200 with both buttons; bad `/auth/callback` -> `/login?error=...`; with a real session cookie (user made via admin API) `/dashboard` renders stat cards, settings/posts 200, `/login` redirects to `/dashboard` |
| `docker compose config` and `caddy validate` on infra files | valid |

RLS tests cover: profiles auto-created (name from metadata or `name`), cross-user read/update/delete denied for posts, social_accounts, post_targets, publish_attempts, post_media; secrets/`n8n_*` tables return 0 rows for both users and anon and reject writes; users cannot update post_targets (no UPDATE grant); targets insertable/deletable only on own draft posts and own accounts; `recompute_post_status` not callable by users and derives published/partially_published/failed/processing/scheduled/cancelled; storage bucket private and prefix-scoped.

### Not verified
- Real "Continue with Facebook" login: needs a Meta app (local config uses dummy client id/secret in the gitignored `supabase/.env`). Only the code path to start OAuth and the callback error path were exercised, not a real round trip.
- Magic-link email round trip through Mailpit and the `/auth/callback` success path were not exercised end to end (Server Actions are hard to drive without a browser); the session/cookie handling was verified with an admin-created session.
- Hosted Supabase project: nothing created or migrated (`supabase db push` not run).
- n8n stack was never deployed or started (only config validated); the pinned image tag was confirmed to exist on Docker Hub but not run.
- Dark-mode/visual appearance not eyeballed in a browser.

### Deviations from architecture.md (and why)
- Auth is passwordless/Facebook (user decision), shadcn/ui (user decision).
- `post_targets` has extra columns `dispatch_id` and `claimed_at` (needed for `/api/internal/jobs/:dispatchId` and the stale-lease sweeper, C5.4) and `unique(post_id, social_account_id)`. `posts` has `published_at` (set by `recompute_post_status`), `timezone`, `scheduled_at`. `n8n_credentials` has a `kind` (`social|callback`).
- `n8n_workflows` has NO user policies (service role only), because `webhook_path` is an unguessable URL segment; expose status through a route handler if the UI needs it.
- `post_targets.social_account_id` FK is NO ACTION (not cascade) so publishing history survives; "disconnect" is a status change, hard-deleting an account with targets will fail.
- `recompute_post_status`: `unknown` counts with `failed`; pending + terminal mix = `scheduled` (or `draft` if post is still draft); all-cancelled = `cancelled`.
- Users have full CRUD on `posts` as specified, including `status`; a user could mark their own post "published". Writes that matter (targets) are protected; tighten with a column grant if it ever matters.
- Local Supabase CLI is v3.6 (`config.jsonc`). `components.json` style is `radix-nova`; the shadcn CLI emitted `from "cn"` imports which I rewrote to `@/lib/utils`.
- `src/lib/env.ts` holds schemas only and `env.server.ts` the server-only accessor (so schemas are unit-testable). Crypto is split into pure `secret-box.ts` + env-wired `crypto.ts` for the same reason.
- `pnpm typecheck` runs `next typegen` first (Next 16 generates `LayoutProps`).
- Vitest `server-only` is aliased to a stub (`tests/stubs/server-only.ts`).
- Email/password signup cannot be disabled by Supabase config alone while the email provider is on (needed for OTP). The app exposes no password UI, but `POST /auth/v1/signup` with a password still works against the Supabase API; accounts created that way still go through email confirmation (enabled). Acceptable for personal use; revisit in Phase 7 (e.g. a before-user-created hook).

### Env vars the user must provide
Web (`.env.local`; see `.env.example`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`), `TOKEN_ENCRYPTION_KEY_VERSION`, `APP_BASE_URL`. Later phases: `META_APP_ID/SECRET`, `THREADS_APP_ID/SECRET`, `N8N_BASE_URL`, `N8N_API_KEY`, `INTERNAL_API_SECRET`.
Supabase local: `supabase/.env` with `SUPABASE_AUTH_FACEBOOK_CLIENT_ID/SECRET`. Hosted: configure the Facebook provider in the dashboard (+ Site URL / redirect URLs).
n8n VPS: everything in `infra/n8n/.env.example`.
Local dev needs (gitignored, already created on this machine): `.env.local`, `supabase/.env` (dummy Facebook values).

### Local stack notes
Start: `pnpm supabase start -x logflare,vector,edge-runtime,imgproxy,studio,supavisor` (Docker running). Port 3000 was occupied on this machine by something else, so smoke tests used 3917.

### Next steps (Phase 2: walking skeleton, FB text post)
1. User: create the hosted Supabase project (`pnpm supabase link`, `pnpm supabase db push --remote`), a Meta app (Development mode, Facebook Login for the login redirect URI; Pages permissions per architecture C9), deploy `infra/n8n` per its README, create the n8n API key.
2. Implement `src/services/n8n/n8n-client.ts` against pinned n8n 1.123.106 (typed, Zod-validated responses; basic auth header + `X-N8N-API-KEY`).
3. Custom Facebook Page connect OAuth (separate from login): `POST /api/social/facebook/connect`, `GET /api/social/facebook/callback`; list Pages, store page token via `encryptSecret` into `social_account_secrets` using the admin client; upsert `social_accounts`.
4. Internal routes under `src/app/api/internal/`: `dispatch`, `jobs/[id]` (atomic `queued -> publishing` claim, callback-secret auth via `sha256Hex` lookup in `n8n_workflow_secrets`), `results` (update target, insert `publish_attempts`, call `recompute_post_status`). Add the claim RPC as a new migration (security definer, service role only) and regenerate types (`pnpm db:types`).
5. Hand-build one n8n workflow (webhook with header auth -> GET job -> HTTP Request with httpHeaderAuth to Graph API -> POST result) and publish a text post end to end. Capture the exported JSON as the basis for Phase 3 fragments.
6. Add tests: claim idempotency (double dispatch -> one claim), callback auth/tenant check. Extend `tests/rls` for any new tables/functions.
7. Social Accounts page: list accounts (RLS select), connect/disconnect buttons.

### Phase 1 commits
scaffold; db schema/RLS/storage; app (env, supabase, auth, crypto, unit tests); shadcn UI + RLS tests; n8n infra; docs.
