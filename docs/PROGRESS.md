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
| 1. Foundation | done (Facebook login, hosted Supabase and n8n all verified in production) |
| 2. Walking skeleton (FB text) | done (verified in production 2026-12-11) |
| 3. Provisioning (reconcile) | done (verified in production 2026-12-11) |
| 4a. Media upload + Instagram (+ FB photo posts) | done, pending e2e on production |
| 4b. Threads | done (verified in production 2026-12-11) |
| 5. Composer + post history + per-target retry | done (in use in production 2026-12-11; failed-retry / unknown flows not explicitly exercised) |
| 6. Scheduling | done (verified in production 2026-12-11) |
| 7. Hardening | done (verified in production 2026-12-11) |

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
- Record here (non-secret): Vercel domain = https://social.brewthings.dev, n8n domain = n8n.brewthings.dev, Threads separate app = no (same app as Page+IG)

## Log
- 2026-12-11: **Phase 7 verified in production by the user; all 7 phases done.** Push, hosted migration and the Custom Access Token hook (`public.reject_password_sessions`) enabled; Facebook and email-link login still work. Gotcha: GitHub push protection blocked the first push because a redaction unit test fixture contained a Supabase-format `sb_secret_...` string (the local-dev sample key, not a real one); the fixture is now built at runtime from a fake value and the unpushed commit was amended. Never put realistic key literals in tests. Not yet observed in production: a retry-time container check on a real failed IG/Threads target, the first 03:30 UTC media cleanup run, Sentry (off, no DSN), the first Threads token refresh (~53 days after connect).
- 2026-12-11: **Phase 7 (hardening) implemented**: retry-time container check (no duplicate IG/Threads posts), daily orphaned-media cleanup (pg_cron + internal route), passwordless enforcement (Custom Access Token hook + proxy defence), secret redaction on every log/error sink, optional Sentry (off by default). New migration `20261216000001_phase7_hardening.sql`. All local checks pass (see the Phase 7 section); pending the user's push, the hosted Auth hook step and a real failed-retry on production.
- 2026-12-11: **Phase 6 verified in production by the user**: pg_cron + pg_net + Vault trigger (`dispatch_url`, `dispatch_secret` = Vercel `CRON_SECRET`) dispatches scheduled posts end to end. Phase 5 composer is in use in production (drafts/publish); the failed-retry and unknown flows were not explicitly exercised. (Note: the Phase 5/6 log entries were originally mis-dated 2026-12-14/15 by the implementing agent; corrected to 2026-12-11. Migration filenames keep their 20261214/20261215 prefixes.) Next: Phase 7 hardening on the user's go-ahead.
- 2026-12-11: **Phase 6 implemented** (schedule from the composer in the browser's local time, edit / reschedule / unschedule / cancel / publish-now of scheduled posts, `POST /api/internal/dispatch`, pg_cron + pg_net + Vault trigger, local-time display, Scheduled filter). New migration `20261215000001_phase6_scheduling.sql`. All local checks pass (see the Phase 6 section); pending the user's push, the ONE-TIME Vault SQL on hosted Supabase and a real scheduled publish on production.
- 2026-12-11: **Phase 5 implemented** (composer with drafts + per-platform overrides + optimistic locking, post history with filters, post detail with per-target retry / mark-published / retry-anyway / cancel, delete post, interim stuck-target sweeper). New migration `20261214000001_phase5_composer.sql`. All local checks pass (see the Phase 5 section); pending the user's push, CI migration and a real browser pass on production.
- 2026-12-11: **Phase 4b verified in production by the user**: Threads connect + publish work end to end ("works as expected"). Gotcha hit on the way: Meta error 1349168 "URL Blocked: redirect URI is not whitelisted" = the Threads use case's Redirect Callback URL was not saved (must be typed then Enter to become a chip, then Save; must exactly equal `APP_BASE_URL` + `/api/social/threads/callback`, https only, so Threads connect cannot be tested on http://127.0.0.1). Still unverified: first Vercel Cron refresh run (only refreshes tokens within 7 days of expiry, so first real refresh is ~53 days after connect), uninstall/delete callbacks from Meta. Next: Phase 5 (composer: drafts, edit, history, retry failed targets) on the user's go-ahead.
- 2026-12-11: **Phase 4b (Threads) implemented** (connect, token refresh cron, template v3, composer, uninstall/delete callbacks). All local checks + live n8n verification pass; see the Phase 4b section. Pending the user's Meta settings, env vars, push and a real publish.
- 2026-12-11: **Phase 4a verified in production by the user**: image upload + Instagram publish (container → status poll → media_publish → permalink) and Facebook photo posts work end to end via the auto-upgraded workflow (template v2). Phase 4b (Threads) started next.
- 2026-12-11: **First real end-to-end publish succeeded**: Quick text post → dispatch → auto-provisioned n8n workflow → Facebook Page "Mãi là Chú Tư" (100286995133063) → result callback. Phase 2 + Phase 3 verified in production. Instagram not published yet: Phase 4 (Instagram requires media, so it is bundled with image upload). Phase 4 started next.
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
- Email/password signup cannot be disabled by Supabase config alone while the email provider is on (needed for OTP). The app exposes no password UI, but `POST /auth/v1/signup` with a password still works against the Supabase API; accounts created that way still go through email confirmation (enabled). **Resolved in Phase 7**: a Custom Access Token hook now refuses any password session (see Phase 7).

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


---

## Phase 2 (Walking skeleton: FB Page text post via n8n): done (pending e2e)

> **Superseded by Phase 3:** the manual steps below (register script, template import, hand wiring) and `n8n/templates/`, `scripts/n8n-register-user.ts`, `pnpm n8n:register` no longer exist. Users only connect Pages and publish; the backend provisions n8n automatically.

### Built
- **Env**: `META_CONNECT_CONFIG_ID`, `META_GRAPH_VERSION` (default `v25.0`), `N8N_BASIC_AUTH_USER/PASSWORD` (all optional in the schema; services throw clear errors when missing).
- **Migrations** `20261211000001_phase2.sql` (`social_connect_sessions`: RLS on, no policies, no grants; RPC `claim_dispatch(p_user_id, p_dispatch_id)`, security definer, service role only, atomic `queued -> publishing`, returns target_id/post_id/platform/social_account_id/platform_account_id/caption/attempt_count) and `20261211000002_n8n_webhook_credential_kind.sql` (adds kind `webhook` to `n8n_credentials`, one per user). Types regenerated.
- **n8n client** `src/services/n8n/n8n-client.ts` (pure factory; Zod; basic auth + API key; no secrets in errors): create httpHeaderAuth credential, delete credential (404 = ok), get workflow. `get-client.ts` wires env.
- **Facebook connect** (`src/services/meta/{graph,graph.server,oauth-state}.ts`, `src/app/api/social/facebook/{connect,callback}`): CSRF state in httpOnly/Lax/10 min cookie `<userId>.<state>` scoped to `/api/social/facebook`; dialog with `config_id` (or `scope` fallback) + `response_type=code`; code -> user token -> long-lived (`fb_exchange_token`) -> `/me/accounts?fields=id,name,access_token,tasks,instagram_business_account` (follows paging) -> encrypted payload in `social_connect_sessions` (15 min, AAD-bound to the session id) -> `/dashboard/social-accounts/connect/facebook?session=`. Selection page + server actions upsert `social_accounts` (+ encrypted page token in `social_account_secrets`, AAD `social-account:<id>`), delete the session. Instagram business account ids are only stored in `social_accounts.metadata` / the session (not connected). Disconnect = `disconnected`, secret deleted, n8n credential deleted (failure only produces a warning).
- **Internal API**: `GET /api/internal/jobs/[dispatchId]` (claim), `POST /api/internal/results`; auth = `Authorization: Bearer <callback secret>` -> sha256 -> `n8n_workflow_secrets` (user id never taken from the body). Results update only the caller's `publishing` targets, insert `publish_attempts`, call `recompute_post_status`; Graph code 190 -> account `needs_reconnect`. `src/services/publishing/{dispatch,claim,results,error,internal-auth,auth-header}.ts`. Dispatch POSTs `N8N_BASE_URL/webhook/<path>` with `Authorization: Bearer <webhook secret>`, body `{dispatch_id}`, 10 s timeout; no workflow or webhook failure => still-queued targets become `failed` with a clear error ("Workflow not provisioned..." / "Dispatch to n8n failed: ...").
- **Register script (removed in Phase 3)** `scripts/n8n-register-user.ts` (`pnpm n8n:register`, uses `tsx`, added as devDependency). Idempotent: keeps webhook path and secrets, replaces per-Page credentials every run (create new -> switch DB row -> delete old), `--rotate` regenerates secrets; prints only credential ids/names, webhook path and wiring steps. Webhook secret stored encrypted (AAD `webhook-secret:<uid>`), callback secret as sha256 hash + encrypted copy (AAD `callback-secret:<uid>`). Credential value format: header `Authorization`, value `Bearer <secret|page token>`.
- **Template (removed in Phase 3)** `n8n/templates/phase2-facebook-text.json` + `n8n/templates/README.md`: Webhook(headerAuth, onReceived) -> Load job -> Split Targets -> Is this Page? -> Post to Page (HTTP POST `/{page}/feed`, `neverError` so Graph's error body is passed on, onError continue) -> Report result; false branch -> Report no credential. One Page per workflow copy.
- **UI**: Social Accounts cards + Connect/Reconnect/Disconnect; Posts page: Quick text post card + recent posts with per-target status/error/link. Added shadcn `badge`, `textarea`.
- **Tests**: unit `tests/unit/phase2.test.ts` (state/CSRF, dialog URL, bearer parsing, Zod schemas, Graph error mapping, mocked Graph and n8n clients, env). Integration `tests/integration/phase2.test.ts` (`pnpm test:integration`, also in CI): callback auth, concurrent double claim -> one winner and a repeat returns empty, tenant isolation (B cannot claim/report A's targets), results -> partial_published + attempts + needs_reconnect + replay ignored, dispatch (fake fetch, failure, unprovisioned), connect sessions encryption/owner/expiry/RLS, connect/reconnect/disconnect incl. n8n credential delete, and the register script run as a real subprocess against a fake n8n HTTP server (idempotency, `--rotate`, no secrets in output).

### Verified (2026-12-11, Node 22, local Supabase up)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm test` | pass, 28 unit tests |
| `pnpm test:rls` | pass, 19 tests |
| `pnpm test:integration` | pass, 9 tests |
| `pnpm build` | pass |

Meta docs checked via WebFetch: Graph versions page lists v26.0 (2026-07-29) as latest and v25.0 supported until 2028-02 (another docs page already shows v27.0 in examples); I defaulted to v25.0, overridable with `META_GRAPH_VERSION`. Confirmed: dialog `https://www.facebook.com/{ver}/dialog/oauth` (client_id, redirect_uri, state, response_type=code|token); `GET graph.facebook.com/{ver}/oauth/access_token` for the code exchange; `POST /{page-id}/feed` with `message` returns `{id}` and needs pages_manage_posts (+ pages_read_engagement); permalink = `https://www.facebook.com/<post id>`. `config_id` for Login for Business is documented as an optional dialog parameter and a user-token configuration returns a user access token; the `fb_exchange_token` exchange and `/me/accounts` fields were NOT retrievable from the fetched pages and are used from prior knowledge of the Graph API.

### Not verified
- Any real Facebook round trip (config_id dialog, long-lived exchange, `/me/accounts` with real tokens), real n8n API (credential create/delete response shape was written from the n8n public API as known; `N8N_BASIC_AUTH_*` were not set so no read-only calls were made), the imported template in a real n8n 1.123 (node parameter shapes written from knowledge, never imported), a real post. The Next.js route/page flow was only compiled (build) and unit/integration tested at the handler level, not clicked in a browser.
- `response_type=code` together with `config_id` for a user-token configuration is assumed to work (default for the dialog is `code`).

### Deviations
- `n8n_credentials.kind` gained `webhook` (second migration) so the webhook credential is recorded too.
- Webhook/callback secrets use per-user AAD strings in the encryption; the register script and backend must agree (`webhook-secret:<uid>`, `callback-secret:<uid>`, `social-account:<id>`).
- Re-running the register script always replaces per-Page credentials (n8n API has no credential update), so credentials must be re-selected in the node afterwards.
- Template supports one Page per workflow copy (Phase 3 renders branches per account). A target for another Page is reported failed by the "Report no credential" node.
- Brand icons are not in lucide-react 1.x; Social Accounts uses generic icons.
- Posts are created through the admin client after checking the user's own active accounts (RLS forbids users writing `queued` targets).

### User steps for the first real end-to-end test on Vercel
1. Meta app (Page+Instagram app, Development mode): Facebook Login for Business > Configurations > create one with user access token and permissions pages_show_list, pages_read_engagement, pages_manage_posts, business_management, instagram_basic, instagram_content_publish. Copy its id. Add `https://social.brewthings.dev/api/social/facebook/callback` (and `http://127.0.0.1:3001/api/social/facebook/callback` for local) to Valid OAuth Redirect URIs. The Facebook user must be an app Tester/admin and an admin of the Page.
2. Vercel env (Production): `META_APP_ID`, `META_APP_SECRET`, `META_CONNECT_CONFIG_ID`, optionally `META_GRAPH_VERSION`, `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_BASIC_AUTH_USER`, `N8N_BASIC_AUTH_PASSWORD`; `APP_BASE_URL` = `https://social.brewthings.dev`. Push `main` so the db-migrate workflow applies both new migrations to hosted Supabase; redeploy.
3. In the deployed app: Social Accounts > Connect Facebook Pages > pick the Page(s).
4. In n8n create an empty workflow and note its id; import `n8n/templates/phase2-facebook-text.json` into it.
5. From your machine, against HOSTED Supabase with the same TOKEN_ENCRYPTION_KEY as Vercel: `NEXT_PUBLIC_SUPABASE_URL=<hosted url> SUPABASE_SERVICE_ROLE_KEY=<hosted service role> TOKEN_ENCRYPTION_KEY=<same as Vercel> TOKEN_ENCRYPTION_KEY_VERSION=1 pnpm n8n:register -- --email <your login email> --workflow-id <id>` (`.env.local` must have N8N_*; BASIC_AUTH too).
6. Wire the workflow as printed / per `n8n/templates/README.md` (webhook path + webhook credential, callback credential and `https://social.brewthings.dev` in the three app HTTP nodes (URLs `https://social.brewthings.dev/api/internal/jobs/{{...}}` and `/api/internal/results`), Page id in "Is this Page?", Page credential in "Post to Page"), save, activate.
7. Posts > Quick text post > Publish now. Expect target `publishing` -> `published` with a View link. If it fails: check n8n executions, the target's error text, and Vercel logs.

### Notes from the user (2026-12-11)
- Production app domain: **https://social.brewthings.dev** (APP_BASE_URL on Vercel). Page-connect redirect URI: `https://social.brewthings.dev/api/social/facebook/callback`.
- GitHub "Deploy n8n" workflow ran successfully (setup step 5b verified); CI is green on GitHub.
- User is adding `N8N_BASIC_AUTH_USER/PASSWORD` and `META_CONNECT_CONFIG_ID` to `.env.local` and Vercel.
- Multi-user: other people can use the app only if added as Testers in BOTH Meta apps ("Social Login" for sign-in, "Social Publisher" for Page/IG/Threads), accept the invites, and are admins of their own Page. Each user gets their own n8n workflow + credentials (`pnpm n8n:register` per user). Opening it to the public needs Meta App Review + Live mode (out of scope, personal use).


---

## Phase 3 (Automatic per-user n8n provisioning / reconcile): done (pending e2e on production)

### Built
- **Renderer** `src/services/n8n/template/{base,facebook,ids,index}.ts`: `renderWorkflow({templateVersion, appBaseUrl, graphVersion, webhookPath, webhookCredId, callbackCredId, accounts[, workflowName]})` -> deterministic n8n JSON (stable node ids derived by sha1, accounts sorted by id, canonical-JSON sha256 via `hashWorkflow`). Webhook (POST, headerAuth, onReceived) -> Load job -> Split targets -> Switch "Route by account" (one rule/output per account on `social_account_id`, fallback = last output) -> "Post to <name> (<pageId>)" (URL embeds that branch's own Page id, its own credential, continue on error, `neverError`) -> Report result (`$execution.id`); fallback -> Report no credential. Zero accounts: no Switch, Split -> Report no credential. `TEMPLATE_VERSION = 1`.
- **Migration** `20261212000001_phase3_reconcile.sql`: `n8n_credentials.token_fingerprint`; `n8n_workflows.retired_credential_ids / lock_token / lock_expires_at`; RPCs `acquire_n8n_reconcile_lock(user, ttl)` / `release_n8n_reconcile_lock(user, token)` (security definer, service role only). Types regenerated.
- **n8n client** gained `createWorkflow / updateWorkflow (PUT) / activateWorkflow / deactivateWorkflow / deleteWorkflow`.
- **Reconcile** `reconcile-core.ts` (pure, dependency-injected; used by the CLI and tests) and `reconcile.ts` (`reconcileWorkflow(userId, {force, rotateSecrets})`, `tryReconcile` never throws). Under a per-user lease lock (others wait up to 30 s, lease 120 s): ensure workflow row + webhook path, ensure webhook/callback secrets (same storage/AAD as the Phase 2 script, so existing ones are adopted), ensure credentials by sha256 fingerprint (changed -> create new, old id goes to `retired_credential_ids` BEFORE the update), non-active/removed accounts' credentials retired and row deleted, render, GET remote (404 -> recreate), PUT only when the hash/template version differs (or `force`), activate if inactive, save id/hash/version/`last_reconciled_at`, clear error, then delete retired credentials (failures stay in the list and are retried; reported as warnings). Failure -> `last_reconcile_error` (500 chars, known secrets redacted) + typed `ReconcileError` (`lock_timeout|db|n8n|config`). Accounts with an unsafe Page id or without a stored token are skipped with a warning.
- **Triggers**: after Page selection, disconnect, and via a Retry button (reconnect goes through the same selection page). If reconcile fails the action still succeeds and the notice says "Publishing setup failed, retrying automatically". **Dispatch self-heal** (`dispatchToN8n(userId, dispatchId, fetch?, reconcile?)`): reconcile first if there is no workflow/secrets, `last_reconcile_error` is set or `template_version` is outdated; a 404 from the webhook triggers one forced reconcile + retry; failures fail the queued targets with "Publishing setup failed: ...".
- **UI** Social Accounts: "Publishing setup: Ready / Setting up / Failed" card (failed shows the error) with a "Retry setup" button (server action -> reconcile). State derived in `setup-state.ts` / `status.ts`.
- **Operator CLI** `pnpm n8n:reconcile -- --email <e> | --all [--force] [--rotate-secrets]` (`scripts/n8n-reconcile.ts`); prints Supabase + n8n + app hosts first; no secrets. `scripts/n8n-register-user.ts`, `n8n/templates/*` and `pnpm n8n:register` deleted.
- **Diagnostics fix**: new `src/lib/supabase/admin-error.ts` (`adminError(action, err)` -> `store connect session failed (PGRST205 ...)`, also `console.error`s). Applied to connect sessions, account save/disconnect, claim, results (an update error used to be treated as "not applied"; it now throws), callback auth lookup (logged), failQueued, quick-post creation. Production's earlier "Could not store connect session" is most likely the hosted migration `20261211000001_phase2.sql` not yet applied (table `social_connect_sessions` missing); with this change the log shows the PostgREST code (PGRST205 / 42P01 would confirm).
- **Tests**: unit `phase3-render` (determinism incl. account order, one branch per account + fallback, zero accounts, injected base URL/graph version/path/credentials, valid connections) and `phase3-misc` (adminError, setup state); RLS: lock RPCs service-role only, lease exclusive; integration `reconcile.test.ts` against a fake n8n (`tests/helpers/fake-n8n.ts`) + local Supabase: first run creates, second is a no-op (no mutating calls), add Page -> branch + credential, token change -> create, PUT, then DELETE old (order asserted), disconnect -> branch + credential removed (also to zero accounts), missing remote workflow recreated / inactive reactivated, 6 concurrent reconciles -> exactly one workflow and 3 credentials, error recorded (truncated, no token) and recovered, adoption of a Phase 2 hand-wired workflow (same id, same webhook path, same callback secret hash, legacy credentials replaced and deleted), operator CLI subprocess, dispatch self-heal (no workflow, error flag, outdated template, reconcile failure, 404 -> forced reconcile + retry). Phase 2 integration tests updated (register-script test removed; disconnect no longer talks to n8n).

### Verified (2026-12-11, Node 22, local Supabase up)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm test` | pass, 35 unit tests |
| `pnpm test:rls` | pass, 20 tests |
| `pnpm test:integration` | pass, 19 tests |
| `pnpm build` | pass |
| `pnpm exec tsx scripts/n8n-live-verify.ts` (real n8n, local Supabase) | all 16 checks PASS, 0 cleanup failures, no `zz-test` workflow left |

### Live n8n 1.123.106 observations (https://n8n.brewthings.dev, real API)
- `POST /credentials` (type `httpHeaderAuth`, data `{name,value}`) -> 200 with id, name, type, createdAt, updatedAt, isManaged, isGlobal. `GET /credentials/schema/httpHeaderAuth` = `{name, value}`. No credential update endpoint (create new / delete old, as designed). Deleting an unreferenced credential -> 200; deleting an unknown one -> 404 (client treats as done).
- `POST /workflows` needs `{name, nodes, connections, settings}` (no `active`, no extra top-level keys); creates INACTIVE. Response has id (string), active, nodes, versionId, activeVersionId, isArchived, etc.
- Before activation `POST /webhook/<path>` -> 404 "not registered". `POST /workflows/{id}/activate` -> 200 `active:true`; then webhook with the correct `Authorization: Bearer <secret>` -> 200 `{"message":"Workflow was started"}`; wrong header -> **403**, missing header -> **403** ("Authorization data is wrong!"), not 401.
- `PUT /workflows/{id}` on an ACTIVE workflow -> 200, stays `active:true`, the webhook keeps working immediately; no deactivate/activate needed (reconcile still activates if a GET says inactive). `PUT` on an inactive workflow keeps it inactive. `POST /deactivate` -> `active:false`, webhook back to 404.
- `GET /workflows/<unknown>` -> 404 `{"message":"Not Found"}`.
- n8n replaces the credential `name` inside nodes with the credential's real name on read, so the remote JSON never equals the rendered JSON: change detection therefore uses the stored `rendered_hash`, not a remote diff (consequence: manual edits in the n8n UI are not detected unless `--force`).
- The Switch v3 node JSON (rules with `outputKey`/`renameOutput`, `fallbackOutput: extra`) was accepted by the API; whether the Switch routes correctly at run time was NOT exercised (executions call a fake app URL and fail, by design).
- Webhook paths are random hex (`webhook_path`), only the workflow/credential names carry the `zz-test` prefix.

### Not verified
- A real execution end to end (Load job -> Switch -> Graph post -> Report result) and Meta calls: no real Facebook round trip yet. Node parameter shapes were accepted by n8n's API but the Switch/HTTP behaviour at run time and the `$('Split targets').item` pairing across a Switch were never run.
- Hosted Supabase (migration, CLI against hosted), Vercel runtime; the Next.js server actions/UI were compiled and unit-tested at service level, not clicked in a browser.
- If the process dies between creating an n8n credential and saving its id, that one credential is orphaned in n8n (named `sp-<user8>-...`); harmless, delete by hand.

### Deviations / decisions
- Lock is a lease in `n8n_workflows` (not `pg_advisory_xact_lock`, which cannot span HTTP calls); concurrent callers wait, then see a no-op.
- `reconcile-core.ts` split from `reconcile.ts` so the CLI/tests avoid `server-only`.
- Reconnect has no separate trigger: it is the same Page-selection step as connect.
- Secret rotation is available only through the CLI (`--rotate-secrets`); there is no automatic rotation.
- Disconnect no longer deletes the n8n credential itself; reconcile does (after the workflow no longer references it).
- `n8n/templates/` was deleted outright (no README left).
- Name prefix `sp` for n8n objects (`sp-<user8>-webhook|callback|fb-<pageId>`, workflow `sp-<user8> Social Publisher`); configurable (`namePrefix`) for tests.

### Phase 2 leftovers on production
- If you already ran `pnpm n8n:register` on hosted and hand-wired a workflow: just run reconcile (connect/disconnect/Retry or the CLI). It ADOPTS that workflow id (content replaced in place, same webhook path and secrets) and replaces the old credentials with fingerprinted ones; the old credentials are deleted afterwards. You never need to touch it again.
- If you only created an empty or hand-wired workflow in n8n but never ran the register script, reconcile ignores it and creates its own; delete the manual one in the n8n UI.

### User steps to test on production
1. `git push` (Vercel deploys; the `db-migrate` workflow applies `20261211000001`, `20261211000002` and `20261212000001` to hosted Supabase; check the Actions run is green, otherwise run `pnpm supabase db push --remote` yourself).
2. Vercel env must include (Production): `META_APP_ID/SECRET`, `META_CONNECT_CONFIG_ID`, `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_BASIC_AUTH_USER/PASSWORD`, `APP_BASE_URL=https://social.brewthings.dev` (embedded into the workflow), optional `META_GRAPH_VERSION`.
3. In the app: Social Accounts > Connect Facebook Pages > pick Page(s). Expect "Connected N Pages. Publishing is ready." and the "Publishing setup: Ready" card. (If the connect step still fails, the Vercel log now contains the PostgREST code, e.g. `store connect session failed (PGRST205 ...)`.)
4. Posts > Quick text post > Publish now. Expect `publishing` -> `published` with a View link. If it fails: the target error text, n8n executions of the `sp-<id> Social Publisher` workflow, Vercel logs.
5. Optional: `pnpm n8n:reconcile -- --email <you>` from your machine (hosted Supabase env, see README) to re-render without the UI.


---

## Phase 4a (Image upload + Instagram publishing + Facebook photo posts): done (verified in production 2026-12-11)

### Built
- **Migration** `20261213000001_phase4a_media.sql`: bucket `post-media` now JPEG only, 8 MiB; `post_media.post_id` nullable (media is uploaded before the post exists; RLS insert/update policies allow `post_id is null` or an own post), unique `storage_path`; `claim_dispatch` also returns `platform_container_id` (function dropped and recreated, still service role only). Types regenerated.
- **Upload**: `POST /api/media/upload-url` (authenticated; server picks `{user_id}/{uuid}.jpg`, `createSignedUploadUrl`), browser `uploadToSignedUrl` directly to Storage, `POST /api/media/finalize` (path must be the caller's prefix, object must exist, Zod: JPEG, 1 B to 8 MB; invalid object is removed; idempotent), `DELETE /api/media/:id` (owner only; refused when the post is not draft/failed/cancelled; removes object + row). `src/services/media/media.ts`, `src/lib/validation/{media,caption}.ts`, browser prep `src/lib/media/client-image.ts` (canvas to JPEG q0.9, fall back to 0.8/0.7 if > 8 MB, longest side 1440).
- **Aspect ratio decision (pragmatic)**: if Instagram is selected and the image is outside 4:5 to 1.91:1, the composer shows the error and offers "Pad with white to fit" (letterbox to the nearest allowed ratio) or Cancel. If only Facebook is selected the original ratio is kept; ticking Instagram afterwards shows the ratio error inline and blocks Publish until the image is removed and re-added. No crop UI.
- **Instagram connect**: the callback fetches `username,profile_picture_url` for each Page's `instagram_business_account` with that Page's token (failure falls back to "Instagram account"); the selection screen lists each IG account under its Page with its own checkbox; saving creates `social_accounts` (platform `instagram`, id = IG user id, name `@username`, metadata `{parent_page_id, parent_page_name, username, profile_picture_url}`) with the Page access token as its own encrypted secret. Reconnecting a Page refreshes the token copy of its already-connected IG accounts. Disconnecting a Page also disconnects (and drops the token of) its IG accounts; the notice says so. Reconcile renders `facebook` and `instagram` accounts (credential name `sp-<user8>-ig-<igId>`).
- **Jobs payload**: `GET /api/internal/jobs/:dispatchId` targets now include `media: [{url, type:'image'}]` (signed, 3600 s, created at claim time, only rows with `user_id` = caller) and `platform_container_id`.
- **Renderer** `TEMPLATE_VERSION = 2`. Facebook per Page: IF "Has image" -> true: `POST /{page}/photos` (`url`, `caption`), false: `POST /{page}/feed` (`message`, unchanged); both -> Report result (now `post_id || id`). Instagram per account (`template/instagram.ts`): IF has image -> `POST /{ig}/media` (`image_url`, `caption`) -> IF container id -> Wait 5 s -> `GET /{container}?fields=status_code` -> IF `FINISHED` -> `POST /{ig}/media_publish` (`creation_id`) -> IF id -> `GET /{media}?fields=permalink` -> report ok; not FINISHED -> IF `IN_PROGRESS && $runIndex < 5` loops back to the Wait (max 6 checks, about 30 s), else report failed (ERROR/EXPIRED/timeout). Every failure path goes to "IG report failed" which sends `platform_container_id` when the container node ran. IG node names use only the numeric IG id (they are referenced in expressions).
- **Validation before dispatch**: `createAndPublishPost` (`services/publishing/create-post.ts`) checks accounts, media ownership and caption rules (IG needs an image, 2,200 chars, 30 hashtags) before creating anything; `dispatchToN8n` additionally fails any queued IG target whose post has no media ("Instagram needs an image.") and returns without calling n8n when nothing is left.
- **Results**: `platform_container_id` accepted and stored even on failure; permalink/post id stored as before. Error mapping (`publishing/error.ts`): 190 -> account `needs_reconnect`; subcode 2207042 (or code 9) -> "Instagram daily publishing limit reached (about 100 API posts per 24 hours...)"; codes 4/17/32/613 -> rate limit text; 2207009/2207023 aspect ratio, 2207004 too large, 2207005 format, 2207003/2207052 download failed, other 2207xxx -> "Instagram rejected the image: ..." with the Graph message; code (and subcode) appended.
- **Posts UI**: composer card (caption + live Instagram counters, image picker with preview and remove, account checkboxes with platform icons/labels, inline validation, form resets after sending) and recent posts with thumbnails (signed URLs via the user's own RLS storage access), per-target status, error and permalink.

### Verified (2026-12-11, Node 22, local Supabase up)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm test` | pass, 46 unit tests |
| `pnpm test:rls` | pass, 23 tests |
| `pnpm test:integration` | pass, 28 tests |
| `pnpm build` | pass |
| `pnpm exec tsx scripts/n8n-live-verify.ts` (real n8n 1.123.106, local Supabase) | all 22 checks PASS, 0 cleanup failures, no `zz-test` workflow left. New: workflow with 1 IG + 2 FB accounts is accepted by PUT, stays active, remote has the IG nodes (incl. Wait) and the FB photo nodes, webhook auth still 200 / 403 |

Integration tests (mocked Meta/n8n) cover: upload URL path scoped to the caller, finalize rejects other users' paths / missing objects / bad refs (bucket rejects PNG), delete (owner only, not for published posts), jobs payload with fetchable signed URL and no foreign media, IG-without-image rejected before dispatch (n8n fetch never called), caption rule and media ownership rejections, IG account + Page-token secret + parent link + disconnect cascade + token refresh, result container id on success and failure, error mapping, an IG branch in a reconcile against the fake n8n. RLS: unattached media, cannot attach to another user's post, bucket limits, `claim_dispatch` not callable by users. The `/api/media/*` route handlers are not driven directly (they need Next cookies); the services they call are.

### Meta docs verified (WebFetch, 2026-12-11)
- IG content publishing (Instagram API with Facebook Login, host graph.facebook.com): `POST /<IG_ID>/media` with `image_url` (public JPEG, only JPEG supported), returns container id; `GET /<CONTAINER>?fields=status_code` values `EXPIRED|ERROR|FINISHED|IN_PROGRESS|PUBLISHED`; `POST /<IG_ID>/media_publish` with `creation_id` returns the media id; 100 API-published posts per rolling 24 h enforced at `media_publish`, `GET /<IG_ID>/content_publishing_limit`; permissions `instagram_basic`, `instagram_content_publish`, `pages_read_engagement` (+ `ads_management`/`ads_read` if a Business Manager role). Meta suggests polling about once a minute for up to 5 minutes; we poll every 5 s for about 30 s (images are normally ready almost immediately), see unverified.
- `POST /{page-id}/photos`: `url` (publicly reachable), `caption`, `published` default true; response `{id, post_id}`; needs a Page token with CREATE_CONTENT, `pages_read_engagement`, `pages_manage_posts`, `pages_show_list`.
- NOT retrievable from docs fetches (prior knowledge): `caption` as a documented param of `/media` (shown in examples), `permalink` field on IG media, `username`/`profile_picture_url` on the IG user node (that reference page returned 404), and the 2207xxx subcode meanings.

### Deviations / decisions
- `sharp` (architecture C7) replaced by browser canvas conversion because uploads go direct to Storage.
- `post_media.post_id` became nullable (upload precedes post creation).
- Retry-time container check (C5.2: on retry, GET the stored container's status and record success instead of re-publishing) is NOT implemented: retries arrive with Phase 5/7. The container id is stored and returned in the job payload (`platform_container_id`) so it can be added cheaply. **Resolved in Phase 7** (retry-time container check).
- Orphan cleanup (**resolved in Phase 7**, daily job): `post_media` rows with `post_id is null` older than 24 h and their storage objects (index `post_media_orphans_idx` exists).
- Instagram account carries the Page's token copy; Page token rotation reaches the IG copy only when the Page is reconnected.
- Facebook text path is unchanged apart from sitting behind an IF node (feed node and its form-urlencoded body are the same).

### Not verified
- Any real Instagram or Facebook photo publish, a real execution of the new branches (IF/Wait loop, `$runIndex` loop counter, `$('Split targets').item` pairing across Wait/IF nodes, `isExecuted` in the failure report), real profile fetch, browser behaviour (canvas conversion, signed-upload from the browser, pad flow) was compiled and unit-tested but not clicked through. n8n accepted the JSON (save + activate), nothing more.
- The IG image URL is a Supabase signed URL (`https://<project>.supabase.co/storage/v1/object/sign/...`); Meta must be able to fetch it (should be fine; first thing to check if the container ends with a download error 2207003/2207052).

### User test steps
1. `git push` (Vercel deploys; `db-migrate` applies `20261213000001_phase4a_media.sql`; check the Actions run, or run `pnpm supabase db push --remote`). Ensure the Meta connect configuration includes `instagram_basic` and `instagram_content_publish` (already listed in the Phase 2 steps) and your IG account is a Professional account linked to the Page.
2. Social Accounts > Connect Facebook Pages (reconnect) > tick the Page AND the Instagram account shown under it > Connect selected. Expect "Connected ... and 1 Instagram account. Publishing is ready." The first publish after deploy re-renders your workflow to template v2 automatically.
3. Posts > New post: write a caption, choose an image (try a very tall one to see the pad prompt), tick the Facebook Page and the Instagram account > Publish now. Refresh after ~30 s: both targets `published` with View links (Instagram permalink). If Instagram fails: the target error text, then the n8n execution of `sp-... Social Publisher`, then Vercel logs.
4. Also try: Facebook only without image (text, as before), Facebook only with image (photo post), Instagram without image (blocked in the form).


---

## Phase 4b (Threads: connect + publish text and single-image posts): done (verified in production 2026-12-11)

### Built
- **Threads client** `src/services/threads/threads.ts` (pure, fetch injectable): authorize URL, code exchange, long-lived exchange, refresh, `/me`. Big numeric `user_id` kept exact (quoted before JSON parse). `signed-request.ts` verifies Meta `signed_request` (HMAC-SHA256, timing-safe). `threads.server.ts` wires env.
- **Connect**: `POST /api/social/threads/connect` (state cookie `threads_connect_state` = `<userId>.<state>`, httpOnly/Lax/10 min, path `/api/social/threads`) -> Threads authorize; `GET /api/social/threads/callback` validates state, code -> short -> long-lived (60 d) -> `/me` -> `connectThreadsAccount` (platform `threads`, id = Threads user id, name `@username`, `token_expires_at`, metadata `token_issued_at`, AES-GCM secret with AAD `social-account:<id>`) -> reconcile -> back to Social Accounts with a notice or error. Reconnect = same flow; disconnect = existing action (reconcile removes branch + credential). Social Accounts has "Connect Threads", a Reconnect button for Threads cards, and shows token expiry and the `needs_reconnect` message.
- **Token refresh** `src/services/threads/refresh.ts` (`refreshThreadsTokensWith`, DI) + `refresh.server.ts` (`refreshThreadsTokens()`): active accounts expiring within 7 days; skips tokens younger than 24 h; expired or missing token -> `needs_reconnect` (no Threads call); a Threads rejection of the refresh -> `needs_reconnect` with message (token deleted); a network failure only skips (retried next day). On success stores new token + expiry, then reconcile per affected user (fingerprint change -> credential rotation). Route `GET|POST /api/internal/cron/refresh-tokens`, Bearer `INTERNAL_API_SECRET` or `CRON_SECRET` (timing-safe). `vercel.json` cron daily 03:00 UTC (Vercel Cron issues GET). `CRON_SECRET` added to the env schema and `.env.example`.
- **Uninstall / delete callbacks**: `POST /api/social/threads/uninstall` and `/delete` verify `signed_request` with `THREADS_APP_SECRET` (invalid -> 400), disconnect every account with that Threads user id (any tenant), delete its secret, reconcile the owners. Delete also wipes name/metadata and returns `{url, confirmation_code}` (url = `GET /api/social/threads/delete?code=...` returning `{status:"deleted"}`).
- **Renderer** `TEMPLATE_VERSION = 3`, `template/threads.ts`: per account `TH has image` IF -> `TH container image` (media_type IMAGE, image_url, text) | `TH container text` (TEXT, text) -> `TH container ok` -> Wait 30 s -> `GET /{container}?fields=status,error_message` -> FINISHED -> `POST /{id}/threads_publish` (creation_id) -> `GET /{media}?fields=permalink` -> report ok; IN_PROGRESS and `$runIndex < 2` -> Wait 10 s -> status again (max 3 checks); ERROR/EXPIRED/timeout -> `TH report failed`. Container id is reported on every path once the container exists. Bearer credential `sp-<user8>-th-<id>`; host `https://graph.threads.com/v1.0`. FB/IG branches unchanged (a unit test asserts their nodes are identical with and without Threads). Existing users are upgraded by the dispatch self-heal (outdated `template_version`).
- **Composer**: Threads accounts appear in the checkboxes; live Threads counter (500; emoji counted by UTF-8 byte size per Meta docs); image optional. `validateCaption` has the 500 rule; `createAndPublishPost` and the Posts page include `threads`.
- **Error mapping**: `normalizeError(error, platform)`: code 190 or `OAuthException` mentioning token/session -> account `needs_reconnect`; Threads + code 4/17/32/613 or a limit-like message -> "Threads publishing limit reached (250 posts per 24 hours)".
- No migration needed (the schema already allowed platform `threads`, `token_expires_at`, metadata jsonb).

### Verified (2026-12-11, Node 22, local Supabase up)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm test` | pass, 59 unit tests (13 new: renderer TEXT/IMAGE, hash determinism, caption + emoji, error mapping, signed_request, cron auth, Threads client) |
| `pnpm test:rls` | pass, 23 tests |
| `pnpm test:integration` | pass, 35 tests (7 new: connect state cookie, CSRF mismatch rejected, callback saves account + encrypted secret + reconcile against fake n8n, refresh picks only eligible tokens and rotates the credential, refresh rejection / expiry -> needs_reconnect, cron auth, uninstall/delete valid + invalid signatures) |
| `pnpm build` | pass |
| `pnpm exec tsx scripts/n8n-live-verify.ts` (real n8n 1.123.106, local Supabase) | all 29 checks PASS, 0 cleanup failures, no `zz-test` workflow left. New: FB + IG + Threads workflow accepted by PUT, stays active, Threads nodes present (3 Wait nodes), webhook 200 / 403, second reconcile a no-op |

Existing integration tests that seed `template_version: 2` were bumped to 3 (otherwise dispatch correctly self-heals first).

### Docs verified (WebFetch 2026-12-11) vs assumed
- Verified: authorization window `https://threads.com/oauth/authorize` (client_id, redirect_uri, response_type=code, scope, state; codes valid 1 h, single use); scopes `threads_basic`, `threads_content_publish`; code exchange `POST https://graph.threads.com/oauth/access_token` (returns `user_id` as a JSON number); `GET /access_token?grant_type=th_exchange_token` and `GET /refresh_access_token?grant_type=th_refresh_token` (60 d, refresh needs >= 24 h old, not expired); publishing `POST /v1.0/{id}/threads` (media_type TEXT|IMAGE|VIDEO, text, image_url public) and `/threads_publish` (creation_id); "wait about 30 seconds"; container `GET /{id}?fields=status,error_message` values EXPIRED|ERROR|FINISHED|IN_PROGRESS|PUBLISHED (Meta suggests polling once a minute up to 5 minutes); text limit 500 (emoji by UTF-8 bytes); 250 posts / 24 h, `GET /{id}/threads_publishing_limit`; media `permalink` field; Bearer header accepted; apps without advanced access only work for Threads testers; `signed_request` envelope and the `{url, confirmation_code}` response (Meta data deletion callback docs).
- **Deviation from the brief:** current docs use `threads.com` / `graph.threads.com` (the brief said `threads.net`); I followed the docs.
- Assumed (not in fetched docs): `GET /me?fields=id,username,threads_profile_picture_url`; the Threads uninstall callback using the same `signed_request` envelope (Threads-specific uninstall payload was not documented; the `user_id` in it is assumed to equal the Threads user id from `/me`); Threads error codes for rate limits (generic Meta codes + message match used); `threads_publishing_limit` is not called by the app.

### Deviations / decisions
- Container status values and `error_message` come from docs; the loop allows 30 s + 2 x 10 s (about 50 s) vs Meta's one-per-minute advice. A still-`IN_PROGRESS` container is reported failed with its container id (the retry-time container check was added in Phase 7).
- Refresh deletes the token when Threads rejects it (reconnect required); the 24 h age uses `metadata.token_issued_at` (falls back to `created_at`).
- The cron uses `INTERNAL_API_SECRET` or `CRON_SECRET`; Vercel Cron only sends `CRON_SECRET`.

### Not verified
- Any real Threads round trip (authorize, exchange, `/me`, container, publish, permalink, refresh), a real execution of the Threads branch in n8n (n8n accepted the JSON only; `$('TH container ok').item` pairing across Wait/IF, `$runIndex` loop), the uninstall/delete callbacks against Meta, the Vercel Cron run, the UI in a browser.
- First thing to check if the container fails: image download (signed Supabase URL must be public-fetchable by Threads; JPEG).

### User steps
1. **Meta app > Threads use case > Settings**: add Redirect Callback URL `https://social.brewthings.dev/api/social/threads/callback`, Uninstall Callback URL `https://social.brewthings.dev/api/social/threads/uninstall`, Delete Callback URL `https://social.brewthings.dev/api/social/threads/delete` (add `http://127.0.0.1:3001/api/social/threads/callback` for local only if Meta accepts it). Add yourself as a Threads Tester (App roles) and accept in Threads > Settings > Account > Website permissions.
2. **Vercel env (Production)**: `THREADS_APP_ID`, `THREADS_APP_SECRET` (Threads-specific id/secret from that use case, not the Meta app id), `CRON_SECRET` (e.g. `openssl rand -hex 32`; Vercel then sends it to the cron), keep `INTERNAL_API_SECRET` optional. Redeploy.
3. `git push` (deploys; `vercel.json` registers the daily cron; no DB migration this phase). Check Vercel > Settings > Cron Jobs shows `/api/internal/cron/refresh-tokens`.
4. App > Social Accounts > **Connect Threads** > approve. Expect "Connected @you. Publishing is ready." and a token expiry date about 60 days out. Your workflow upgrades to template v3 on connect.
5. Posts > New post: Threads only with text, then Threads with an image, each > Publish now; refresh after about 45 s: `published` with a View link. Then tick Facebook + Instagram + Threads with an image at once.
6. Optional: trigger the cron by hand: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://social.brewthings.dev/api/internal/cron/refresh-tokens` (returns counts only).


## Phase 5 (Composer, post history, per-target retry): done (pending e2e on production)

### Built
- **Migration** `supabase/migrations/20261214000001_phase5_composer.sql` (no new tables or columns: `posts.version` already existed). All functions are SECURITY DEFINER, `search_path=''`, executable by `service_role` only, take the owner's `p_user_id` and filter on it AND on the expected current status in one statement:
  - `save_draft(user, post, expected_version, caption, account_ids, overrides jsonb, media_id)` -> `ok | not_found | not_draft | conflict | bad_account | bad_media` + new version + removed storage paths. Locks the row, checks `version`, replaces the target set (pending/cancelled targets of dropped accounts deleted, new ones inserted `pending`, cancelled ones revived), stores per-platform overrides in `post_targets.caption_override`, swaps the image, bumps `version`, recomputes.
  - `publish_draft(user, post, dispatch_id, [expected_version])`: all `pending` targets -> `queued` (`due_at=now()`, `dispatch_id`), refuses when an account is no longer active. The app then calls the existing `dispatchToN8n` (no new dispatch path).
  - `retry_targets(user, post, target_ids|null, include_unknown, dispatch_id)`: `failed` (and `unknown` only when `include_unknown`) -> `queued` for active accounts only; `platform_container_id` is kept.
  - `mark_target_published(user, target, url)` (unknown only; also writes a `publish_attempts` row `success`, error text "Marked as published manually."), `cancel_target` (pending -> cancelled), `delete_post` (refuses while a target is queued/publishing; returns media paths), `sweep_stuck_targets(user|null, interval)`.
  - Policy change: `posts_delete_own` now also requires no queued/publishing target (a direct API delete can no longer orphan an in-flight publish).
- **Sweeper (interim, Phase 6 adds pg_cron)**: `sweep_stuck_targets` moves `publishing` targets whose `claimed_at` (fallback `updated_at`) is older than 15 minutes, and `queued` targets whose `updated_at`/`due_at` are older than 15 minutes, to `unknown` (message "We can't tell whether this was published. Check the platform."), writes an `unknown` attempt, recomputes the post. Called from the Posts list and Post detail page loads (`sweepStuckTargets`, never throws). `p_user_id = null` sweeps everyone (for cron).
- **Late results**: `applyResults` now also accepts a target in `unknown` (not only `publishing`), so a real result arriving after the sweeper gave up still lands instead of being dropped.
- **Pure logic** `src/lib/posts/logic.ts` (guards `canRetry/canMarkPublished/canCancelTarget/canDeletePost/isEditableDraft`, `isStuck`, status filters, URL parsing, badge variants), `src/lib/validation/composer.ts` (`effectiveCaption`, `validateComposer` = per-platform validation with overrides using the existing `validateCaption`, `validateDraft`), `src/lib/posts/format.ts` (UTC timestamps, snippet).
- **Services** `src/services/publishing/drafts.ts` (`createDraft`, `saveDraft`, `publishDraft`), `transitions.ts` (`retryTargets`, `markTargetPublished`, `cancelTarget`, `deletePost`, `sweepStuckTargets`). `createAndPublishPost` is kept (existing tests use it) but the UI no longer calls it.
- **Drafts policy**: a draft may be saved incomplete (needs a caption or image and at least one account; no platform limits). Platform limits, the Instagram image requirement and the Instagram aspect ratio are enforced on Publish (client and `publishDraft`).
- **Routes/pages**: `/dashboard/posts` (list: newest first, 50 per page with Newer/Older, filter all/drafts/published/partially published/failed/in progress/cancelled, thumbnail, per-platform status badges, created/published time (UTC), "New post"), `/dashboard/posts/new`, `/dashboard/posts/[id]` (detail: image, caption, per-target card with platform, account, status, "View on ..." link, error, attempts count, override, attempt history with time/outcome/error/n8n execution id; Retry, Retry all failed, Mark as published with optional URL, Retry anyway (confirm dialog about duplicates), Remove from this post (pending), Edit (drafts only), Delete post with the note that platform posts are not deleted), `/dashboard/posts/[id]/edit`. Server actions in `src/app/dashboard/posts/actions.ts` (ownership is checked with the RLS-scoped client first, then the service-role RPC re-checks owner + status).
- **UI**: `composer.tsx` (replaces `quick-post-form.tsx`): base caption, optional per-platform caption (button per selected platform), live per-platform counters, image upload (as before; an image already attached to a draft is detached on save, not immediately), "Save as draft" and "Publish now". New shadcn-style `src/components/ui/alert-dialog.tsx` (written by hand: the shadcn CLI prompted to overwrite `button.tsx`), `confirm-form.tsx`, `post-status-badge.tsx`.
- Template unchanged (`TEMPLATE_VERSION` stays 3): `claim_dispatch` already uses `coalesce(caption_override, post.caption)`.

### Checks (2026-12-14, Node 22, local Supabase reset from scratch with the new migration)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass |
| `pnpm test` | pass, 77 tests (18 new in `tests/unit/phase5.test.ts`: guards, stuck detection, filters, URL parsing, validation with overrides, draft rules) |
| `pnpm test:rls` | pass, 33 tests (10 new in `tests/rls/phase5.test.ts`: every new RPC denied to anon and signed-in users, wrong-owner calls change nothing, no direct target updates, direct post delete refused while publishing) |
| `pnpm test:integration` | pass, 50 tests (15 new in `tests/integration/phase5.test.ts`: draft create/save/version conflict/media swap, owner and draft-only checks, publish validation + single dispatch + double-submit, retry only the chosen target, bulk retry, unknown excluded from bulk, retry anyway, inactive account refused, mark published, cancel, sweeper (scoped, idempotent, threshold), late result on swept target, delete + storage cleanup) |
| `pnpm build` | pass (new routes listed) |
| Smoke (`next dev` against local Supabase, user session cookie) | list, status filter, detail (retry / unknown message / mark published / retry anyway / attempt history / retry-all), draft detail, edit page, non-draft edit redirect, new page, unknown id 404 all as expected; the sweeper ran on page load and turned a 30-minute-old `publishing` target into `unknown` |

### Verified vs assumed
- Verified locally: everything in the table, migration applies from scratch, RPC grants, atomic status guards, optimistic-lock conflict, storage object cleanup.
- Assumed / not verified: the interactive browser flows (server actions via real form posts, the confirm dialog, the composer's per-platform counters and image replacement), the redirect `?notice=`/`?error=` messages, dark mode, hosted migration via CI, real n8n/Meta publishing of a retried target (the retry reuses the same dispatch path as Phase 4, template unchanged).
- Known limits: a user can still edit `posts.status` directly via RLS (Phase 1 note). The sweeper only runs when a Posts page is opened (Phase 6 adds pg_cron). Cancelling every pending target of a draft makes the post `cancelled` (no longer editable). Deleting a post never touches the platforms. (Resolved in Phase 7: retries now check the old container first.)
- Mark as published writes an attempt with outcome `success` and the error column used as a note.

### User steps (production https://social.brewthings.dev)
1. `git push`; CI applies `20261214000001_phase5_composer.sql` to hosted Supabase (check the db-migrate workflow is green) and Vercel redeploys.
2. Posts > **New post**: write a caption, pick one Facebook Page, **Save as draft**. Expect the detail page "Draft saved." with a Draft badge, a pending target and an Edit button; no publish happened.
3. **Edit** the draft: change the caption, tick Threads, write a different Threads caption ("Write a different caption for Threads"), add an image, **Save as draft**. Open the same draft in a second tab before saving in the first, then save in the second: expect "This draft was changed somewhere else ... Reload".
4. On a draft, **Remove from this post** on one target, then Edit and re-add it.
5. Edit the draft and press **Publish now**: expect statuses to move to published after ~10-45 s (reload), each with a "View on ..." link and an attempt history entry with the n8n execution id. Try Instagram without an image: Publish is disabled with "Instagram needs an image."
6. Posts list: check the filters (All / Drafts / Published / Partially published / Failed / In progress), thumbnails, per-platform badges, times (UTC).
7. Failure + retry: make one target fail (e.g. a Threads post over the limit is blocked client side, so use a revoked token or stop n8n briefly), then on the detail page press **Retry** (only that target moves) and **Retry all failed**.
8. Unknown: stuck targets appear after 15 minutes (e.g. publish while n8n is stopped mid-run, wait 15 min, reload the post). Expect "We can't tell whether this was published. Check the platform." with **Mark as published** (optional URL) and **Retry anyway** (confirm dialog warning about duplicates).
9. **Delete post** on a finished post: confirm dialog says platform posts are not deleted; the image is removed from Storage; the post cannot be deleted while a target is queued/publishing.

## Phase 6 (Scheduling): done (pending e2e on production)

### Built
- **Representation**: a scheduled post = `posts.status = 'scheduled'` + `posts.scheduled_at` (UTC) + every target still `pending` with `post_targets.due_at` set. No new enum value was needed (`scheduled` and `pending` already existed; `recompute_post_status` already maps "pending targets on a non-draft post" to `scheduled`). `posts.timezone` stores the browser's IANA zone (informational).
- **Migration** `supabase/migrations/20261215000001_phase6_scheduling.sql`. All functions are SECURITY DEFINER, `search_path=''`, executable by `service_role` only; each locks the post row (`FOR UPDATE`), then checks status, `posts.version` and that no target left `pending`/`cancelled`, so an operation racing with the dispatcher either wins completely or fails with nothing changed:
  - `save_post(user, post, expected_version, caption, account_ids, overrides, media_id, mode, [due_at], [timezone])` (`save_draft` generalised; `save_draft` is kept but no longer used by the app). `mode`: `draft` (a scheduled post is unscheduled), `scheduled` (save + schedule), `keep`. Result `ok | not_found | not_draft | conflict | locked | bad_account | bad_media | past | too_far`.
  - `schedule_post(user, post, expected_version, due_at, [timezone])`: draft -> scheduled, or reschedule. `ok | not_found | not_draft | conflict | locked | inactive_account | nothing | past | too_far`.
  - `unschedule_post(user, post, [expected_version])` (scheduled -> draft, `due_at` cleared) and `cancel_scheduled_post(...)` (pending targets -> cancelled, post -> cancelled): `ok | not_found | not_scheduled | conflict | locked`. Once the dispatcher claimed the post its status is `processing`, hence `not_scheduled` ("may already be publishing").
  - `publish_draft` (same signature) now also accepts a scheduled post: "Publish now" uses the same pending -> queued move and then `dispatchToN8n`.
  - `claim_due_targets(p_max_posts default 50)`: locks up to N due posts with `FOR UPDATE OF p SKIP LOCKED` (so a concurrent call skips them), then in the same transaction fails due targets whose social account is not `active` (message "This account is no longer connected ...", a `failed` attempt row) and moves the rest `pending -> queued` under ONE new `dispatch_id` per user. Due = target `pending`, `due_at <= now()`, post `scheduled`/`processing`. Returns one row per target (`outcome` queued|failed, user, dispatch id, target, post). Future targets and drafts (`due_at` null) are never touched. The bound is on posts (each has a few targets), the remainder is picked up by the next minute's call.
  - `trigger_dispatch()`: reads `dispatch_url` and `dispatch_secret` from `vault.decrypted_secrets` and `net.http_post`s `{}` with `Authorization: Bearer <secret>`; returns null and does nothing when either secret is missing. Granted to `service_role` only (cron runs it as the job owner).
  - Extensions `pg_cron` (schema `pg_catalog`), `pg_net` (schema `extensions`), `supabase_vault` (`if not exists`), and `cron.schedule('dispatch-due-posts', '* * * * *', 'select public.trigger_dispatch()')`, unscheduled first if it exists (idempotent).
  - **Hardening (needed because status/version/due_at are now dispatch inputs)**: `authenticated` lost direct UPDATE on `posts` except `title, hashtags`, and direct INSERT is limited to `user_id, title, caption, hashtags, timezone`; the draft-target insert policy now requires `due_at`, `dispatch_id`, `claimed_at` null. This closes the Phase 5 "known limit" that a user could write `posts.status` through the API.
- **Dispatcher** `POST /api/internal/dispatch` (`src/app/api/internal/dispatch/route.ts`, POST only): Bearer `CRON_SECRET` or `INTERNAL_API_SECRET` via the timing-safe `isCronAuthorized`. `runDispatchCycle` (`services/publishing/dispatch-due.ts`): claim -> per user `dispatchToN8n` (the existing path, no second one; signed media URLs are created later at `/jobs` claim time) in parallel -> `sweep_stuck_targets(null)`. Returns `{ ok, claimed, skipped_inactive, users, dispatched, dispatch_failed, swept }`. A failed dispatch fails its queued targets (existing behaviour); a thrown dispatch leaves them `queued` for the sweeper (-> `unknown`, never silently re-sent). The sweeper only touches `publishing`/`queued`, so future `pending` scheduled targets are never swept (tested with a 0-second threshold).
- **Services** `services/publishing/schedule.ts` (`schedulePost`, `unschedulePost`, `cancelScheduledPost`), `drafts.ts` (`saveDraft(..., mode)`, `publishDraft(..., { expectedVersion })` also for scheduled posts, shared `validateInputForPublish` / `validateStoredPost` so Schedule has exactly the Publish validation: platform limits, Instagram image, aspect ratio). Pure logic `lib/validation/schedule.ts` (window 2 minutes to 60 days: the UI requires >= 2 min, the server accepts >= 90 s to absorb latency; the RPC floor is 30 s; local<->UTC conversion; IANA zone sanitising).
- **UI**: composer has a "Schedule for (your local time)" `datetime-local` input and a **Schedule** button next to Save as draft / Publish now (editing a scheduled post shows "Save and keep scheduled"; Save as draft unschedules it). The picker value is converted to a UTC ISO string and the IANA zone attached at submit time. Server actions validate before saving anything, so a rejected Schedule/Publish never leaves invalid content on a scheduled post. Detail page of a scheduled post: "Scheduled for <local time>" with Edit, Reschedule (inline picker), Publish now, Unschedule, Cancel scheduled post (confirm); if part of the post already left `pending` the buttons are replaced by an explanation. Posts list: **Scheduled** filter ("In progress" is now only `processing`), the badge shows "for <local time>". All timestamps in the Posts list/detail use `<LocalTime>` (`components/local-time.tsx`): server and hydration render UTC (`getServerSnapshot`), then the browser's local zone, no hydration mismatch.
- Template unchanged (`TEMPLATE_VERSION` stays 3). Daily Vercel Cron for token refresh unchanged (`vercel.json`). The Posts pages still call the sweeper on load.

### Checks (2026-12-15, Node 22, local Supabase reset from scratch with the new migration)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass (2 pre-existing unused-var warnings in `tests/integration/phase5.test.ts`) |
| `pnpm test` | pass, 89 tests (12 new in `tests/unit/phase6.test.ts`: time window/slack, UTC-only parsing, zone sanitising, local<->UTC round trip, formatting in UTC+7, guards, filters) |
| `pnpm test:rls` | pass, 43 tests (10 new in `tests/rls/phase6.test.ts`: every new RPC and `trigger_dispatch` denied to anon and signed-in users, wrong-owner calls change nothing, users cannot write status/scheduled_at/version or a draft target's `due_at`, Vault not readable) |
| `pnpm test:integration` | pass, 67 tests (17 new in `tests/integration/phase6.test.ts`: route auth, schedule from a draft, window + Publish-equivalent validation with no change on failure, foreign/inactive, edit with version lock + keep/draft modes, reschedule/unschedule/cancel/publish-now, due-only claim with future/draft untouched and one webhook per user through the real `dispatchToN8n`, idempotent second run, 4 concurrent cycles + 2 concurrent RPCs claim each target once, inactive account -> failed, failed dispatch, edit/reschedule/unschedule/cancel/publish-now after claim all fail with no change, `locked`, sweeper ignores future pending, sweeper still marks silent targets unknown, `trigger_dispatch` no-op without Vault secrets) |
| `pnpm build` | pass (`/api/internal/dispatch` listed) |
| Manual, local stack | `db reset` applies the migration (pg_cron, pg_net, vault ship with the CLI image); cron job `dispatch-due-posts` registered; with temporary Vault secrets pointing at `http://host.docker.internal:3999/...` the SQL `select public.trigger_dispatch()` delivered `POST /api/internal/dispatch` with a `Bearer` header and body `{}`, pg_net recorded HTTP 200; the secrets were deleted afterwards |

### Verified vs assumed
- Verified locally: everything in the table, atomic claim under concurrency, the pg_net/Vault delivery path (against a local listener, not the real app), idempotent migration objects.
- Assumed / NOT verified: (1) the browser UI (datetime-local picker, local-time rendering and hydration behaviour of `<LocalTime>`, inline reschedule form, confirm dialog); the unit tests only cover the pure logic, in the runtime's time zone; (2) **hosted** `supabase db push` via the db-migrate CI: the migration runs `create extension pg_cron / pg_net / supabase_vault (if not exists)` and `cron.schedule` as the `postgres` role over the Session pooler. Supabase documents these as enable-able from SQL for `postgres`, but this was not run against hosted. If the CI run fails at that step the whole migration rolls back (nothing is half applied): enable **pg_cron** and **pg_net** in Dashboard > Database > Extensions (Vault is on by default), then re-run the "DB migrations" workflow (`workflow_dispatch`); (3) Vercel reachability from Supabase (pg_net timeout is 20 s; the dispatch route's `maxDuration` is 60 s); (4) real n8n + Meta publishing of a scheduled post (same dispatch path as Publish now, template unchanged).
- Known limits: pg_cron granularity is one minute, so a post publishes 0-60 s after its time (plus n8n time). A scheduled post that stayed pending for a long time (e.g. the app was down) is published late when the dispatcher comes back, not skipped. If the Vault secrets are missing or wrong nothing is dispatched (silently): the Scheduled badge simply never moves; check `select * from cron.job_run_details order by start_time desc limit 5;` and `select status_code, error_msg from net._http_response order by id desc limit 5;`. An overdue scheduled post can still be edited until the moment it is claimed. (The retry-time container check, orphan media cleanup, Sentry and log redaction were done in Phase 7.)
- Deploy ordering: CI applies the migration and Vercel deploys on the same push. The migration keeps every old function, so the old code keeps working until the new code is live; the new code needs the new RPCs (the push triggers both, re-run the migration workflow if it fails first).

### User steps (production https://social.brewthings.dev)
1. `git push`. Check the **DB migrations** workflow is green (it creates the extensions and the cron job). If it fails on `pg_cron`/`pg_net`: Supabase Dashboard > Database > Extensions > enable `pg_cron` and `pg_net`, then re-run the workflow (Actions > DB migrations > Run workflow). Vercel redeploys on its own.
2. **One-time**, in the hosted Supabase SQL editor (replace the placeholder; never commit this):
   ```sql
   select vault.create_secret('https://social.brewthings.dev/api/internal/dispatch', 'dispatch_url');
   select vault.create_secret('<paste the value of CRON_SECRET>', 'dispatch_secret');
   ```
   `dispatch_secret` must equal the Vercel env var **`CRON_SECRET`** (already set in Vercel for the token-refresh cron; `INTERNAL_API_SECRET` would also be accepted). Nothing new to add in Vercel. To rotate later: `select vault.update_secret(id, '<new>') from vault.secrets where name = 'dispatch_secret';` (or delete and recreate) and change `CRON_SECRET` in Vercel too.
3. Check the trigger: in the SQL editor run `select jobname, schedule, active from cron.job;` (expect `dispatch-due-posts`, `* * * * *`, active) and, after a minute, `select status_code, error_msg from net._http_response order by id desc limit 3;` (expect 200; 401 = the secret differs from `CRON_SECRET`; a timeout/DNS error = wrong `dispatch_url`).
4. Posts > New post: write a caption, pick a Facebook Page, set **Schedule for** to about 4 minutes from now (your local time, UTC+7) and press **Schedule**. Expect the detail page "Scheduled." with "Scheduled for <your local time>" and a Scheduled badge; in the list the badge reads "Scheduled for <time>". Check the Scheduled filter.
5. Wait for the time: within about a minute of it the post becomes Processing and then Published with the usual "View on Facebook" link (reload). Compare the displayed time with your clock (it must be local, not UTC).
6. Edit / reschedule: schedule another post ~1 hour ahead. Open it, **Edit** (change the caption and the time, **Save and keep scheduled**), then **Reschedule** inline, then **Unschedule** (back to a draft with an Edit button), schedule it again and **Cancel scheduled post** (status Cancelled, nothing is published at the old time).
7. **Publish now** on a scheduled post: it publishes immediately through the normal path.
8. Race check (optional): open a scheduled post due in ~3 minutes in two tabs; after it was published press **Unschedule** in the stale tab: expect an error message ("no longer scheduled ... already publishing") and no change.
9. Validation: Schedule with a time in the past or less than 2 minutes ahead, or more than 60 days ahead, is refused; Instagram without an image or an over-long Threads caption is refused with the same messages as Publish now.

## Phase 7 (Hardening): done (verified in production 2026-12-11)

### Built
- **Migration** `supabase/migrations/20261216000001_phase7_hardening.sql` (all functions SECURITY DEFINER, `search_path=''`, service role only except the Auth hook):
  - `retry_targets` redefined (same signature): re-queued targets now also get `platform_container_id = null` (a retry always gets a fresh container).
  - `mark_target_published_from_check(user, target)`: `failed|unknown -> published`, `last_error` cleared, `publish_attempts` row "Already published (container check).", post status recomputed; returns boolean. No URL (see below).
  - `list_orphan_media_objects(older_than default 24 h, limit)`: objects in `post-media` with no `post_media` row (reads `storage.objects`; deletion always goes through the Storage API).
  - `trigger_cleanup()` + pg_cron job `cleanup-orphan-media` (`30 3 * * *`, idempotent): same Vault/pg_net pattern as `trigger_dispatch`; the URL is the **origin of the existing `dispatch_url` secret** + `/api/internal/cron/cleanup-media`, the Bearer secret is the existing `dispatch_secret`. Missing secrets = silent no-op.
  - `reject_password_sessions(event jsonb)`: Custom Access Token hook; returns `{error:{http_code:403,...}}` when `authentication_method = 'password'` or any `claims.amr[].method = 'password'`; executable by `supabase_auth_admin` only (revoked from public/anon/authenticated).
- **1. Retry-time container check** (`services/publishing/container-check.ts` pure + `transitions.ts#retryTargets`): before a failed (or, via "Retry anyway", unknown) Instagram/Threads target that has a `platform_container_id` is re-queued, the server decrypts that account's token from `social_account_secrets` (never sent to the client) and calls IG `GET graph.facebook.com/<META_GRAPH_VERSION>/<id>?fields=status_code` or Threads `GET graph.threads.com/v1.0/<id>?fields=status,error_message` (Bearer header, token never in the URL). Applies to Retry, Retry all failed and Retry anyway. Facebook and container-less targets are unchanged.
  - `PUBLISHED` -> `mark_target_published_from_check`, no dispatch. `ERROR` / `EXPIRED` / container not found (HTTP 404 or Graph code 100) -> container cleared, re-queued, n8n creates a fresh one.
  - **FINISHED / IN_PROGRESS decision**: a *failed* target was reported failed by n8n, so no publish is running; a container that is merely FINISHED/IN_PROGRESS was never published -> re-queue with a fresh container. An *unknown* target may still have a publish in flight (we never got an answer), so it is **held** (not re-queued, notice "a publish may be in flight, check again in a few minutes, or Mark as published") until 30 minutes after its last change (`HOLD_UNKNOWN_MINUTES`; the sweeper only creates `unknown` 15 min after the claim, and a Graph publish call is synchronous, so after that nothing can still be running); then it is re-queued. Meta says containers expire after 24 h (-> EXPIRED), so a hold cannot last forever.
  - **Check failure** (network, timeout, token rejected, unexpected body): never blocks. `failed` retries proceed; `unknown` proceeds only because it is the explicit "Retry anyway" action. The result notice says "could not be checked on the platform before retrying; if the earlier attempt did publish, this may create a duplicate".
  - Permalink: neither API exposes the media id or permalink of a PUBLISHED container (only the publish response returns the media id), so a target marked published by the check has an empty link; the notice says "no link available".
  - The notices appear in the existing `?notice=`/`?error=` banner (all texts redacted). Dispatch/other flows untouched; `TEMPLATE_VERSION` unchanged (3).
- **2. Orphaned media cleanup** (`services/media/cleanup.ts`, `GET|POST /api/internal/cron/cleanup-media`, Bearer `CRON_SECRET`/`INTERNAL_API_SECRET` via the timing-safe `isCronAuthorized`): (a) `post_media` rows with `post_id` null older than 24 h are deleted (guarded by `post_id is null`, so media attached meanwhile survives), (b) objects older than 24 h that no row references (upload never finalized, post/user gone) are removed. Max 100 + 100 per run; response includes `more: true` when a bound was hit (the next daily run continues). Media of existing posts is never touched. Verified Phase 5 already removes media on draft/post delete (`delete_post` returns the paths, `deletePost` removes the objects) and on replacing a draft's image (`save_post` removed_paths); the job catches failures of those removals and deleted users.
  - **Trigger choice: second pg_cron job in the migration** (not the Vercel cron route): it reuses the Phase 6 Vault secrets (origin of `dispatch_url`), so there is **no new user step**, whereas the Vercel route would need a new `vercel.json` entry plus Hobby cron limits (one cron already used) and the schedule would live in two places. `vercel.json` is unchanged.
- **3. Passwordless enforcement**: (a) the Custom Access Token hook above, enabled locally in `supabase/config.jsonc` (`auth.hook.custom_access_token` -> `pg-functions://postgres/public/reject_password_sessions`); a password sign-in (and any refresh of a session whose amr has `password`) gets HTTP 403 "Password sign-in is disabled..." and no token. (b) Defence in depth in `lib/supabase/proxy.ts` (used by `src/proxy.ts`): if the validated user's access token `amr` contains `password` (`lib/auth/amr.ts`), the session is signed out and the user is redirected to `/login?error=password_disabled` (message on the login page). A `before_user_created` hook was considered and **not used**: its input does not tell whether a password was supplied (not verified, no clean criterion), and a password sign-up cannot produce a session anyway (email confirmation is required and any password login is refused by the hook); at worst it creates an unconfirmed user row.
  - **Test-auth change**: `tests/rls/helpers.ts#createTestUser` no longer uses a password: the user is created with the admin API (no password) and signed in like the app does, `admin.generateLink({type:'magiclink'})` + `verifyOtp({token_hash})` (new helper `signInWithOtp`). The production hook is unchanged (no test bypass). All existing suites pass on it.
- **4. Redaction** (`src/lib/redact.ts`: `redact()` for strings/Errors/arrays/objects, `redactString`, `safeErrorMessage`; `src/lib/log.ts`: `log.error|warn|info` wrapper). Patterns: `Bearer/Basic ...`, JWTs (Supabase keys, n8n API key), Meta `EAA...`, Threads `TH...` (40+ chars), `sb_secret_/sb_publishable_`, and `key=value` / `"key":"value"` for names containing token, secret, password, authorization, api key, signed_request, appsecret_proof, cookie, credential (object keys by the same rule). Sinks covered: every `console.*` in `src` is now `log.*` (an ESLint `no-console` rule enforces it outside `lib/log.ts`; the CLI scripts print error messages through `safeErrorMessage`), `adminError` messages, `post_targets.last_error` + `publish_attempts.error` (the n8n result path: `normalizeError` redacts string and object errors before storage/matching text), dispatch failure messages, `n8n_workflows.last_reconcile_error` (also redacted when read by `deriveSetupState`), `social_accounts.metadata.status_message`, `tryReconcile` errors, redirect `?notice/?error` texts, and display of `last_error` / attempt errors / `status_message` in the UI (covers legacy rows). n8n template unchanged (redaction happens in our `/api/internal/results`), no TEMPLATE_VERSION bump.
- **5. Sentry** (`@sentry/nextjs` 11.26, peer range includes Next 16): `src/instrumentation.ts` (`register` + `onRequestError`, dynamic import only when `SENTRY_DSN` is set), `src/instrumentation-client.ts` (only when `NEXT_PUBLIC_SENTRY_DSN` is set at build time), `src/lib/sentry-options.ts` (`sendDefaultPii:false`, `tracesSampleRate:0.05`, `beforeSend`/`beforeSendTransaction` run the redactor), `next.config.ts` wraps with `withSentryConfig` (from `@sentry/nextjs/config`) **only when a DSN is set**; source maps upload only when `SENTRY_AUTH_TOKEN` is set. Env schema + `.env.example` gained optional `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`. Fully off by default.
- Backups: `infra/n8n/README.md` already documents the `N8N_ENCRYPTION_KEY` backup and a nightly `pg_dump` cron snippet (no change).

### Checks (2026-12-11, Node 22, local Supabase reset from scratch with the new migration)
| Command | Result |
|---|---|
| `pnpm typecheck` | pass |
| `pnpm lint` | pass (4 unused-var warnings for the `_u/_d` mock params in `tests/integration/phase5|phase7.test.ts`) |
| `pnpm test` | pass, 121 tests in 11 files (32 new in `tests/unit/phase7.test.ts`: redaction samples, n8n error redaction, container check requests/mapping with injected fetch, `decideRetry` matrix, amr helper, cron auth, Sentry env/options) |
| `pnpm test:rls` | pass, 43 tests (unchanged count; now signing in without passwords) |
| `pnpm test:integration` | pass, 86 tests in 8 files (19 new: `phase7.test.ts` 14 = container-check DB transitions for PUBLISHED/ERROR/EXPIRED/not found/FINISHED/IN_PROGRESS-held/check failure/mixed post/RPC permissions, draft delete removes media, cleanup of old rows and stray objects with fresh/attached/other-user data kept, bounded runs, route auth, `trigger_cleanup` no-op + job registered; `phase7-auth.test.ts` 5 = password sign-in and sign-up give no session, OTP works for a user that has a password and its token has no password amr, refresh works) |
| `pnpm build` | pass with no Sentry env, and also with fake `SENTRY_DSN` + `NEXT_PUBLIC_SENTRY_DSN` and no `SENTRY_AUTH_TOKEN` |
| Manual, local stack | with temporary Vault secrets `https://example.invalid/api/internal/dispatch`, `select public.trigger_cleanup()` queued a pg_net request to `https://example.invalid/api/internal/cron/cleanup-media` (secrets deleted); `curl`-equivalent password grant returns 403 with the hook message |

### Verified vs assumed
- Verified in docs (WebFetch 2026-12-11): IG container `status_code` values EXPIRED/ERROR/FINISHED/IN_PROGRESS/PUBLISHED; Threads container `status` values (same five) and `error_message` (ERROR only); Threads host `graph.threads.com/v1.0` (from the docs' example requests); Supabase Custom Access Token hook input (`claims.amr` = array of `{method, timestamp}`) and the `{error:{http_code,message}}` output shape.
- Verified locally: the hook (password grant -> 403, magic link and refresh fine), all DB transitions, cleanup against local Storage, the pg_net URL derivation.
- Assumed / NOT verified: (1) the exact error body Meta returns for a container that no longer exists (we treat HTTP 404 or Graph code 100 as "not found"; any other failure is a "check failed" which also proceeds); (2) that a PUBLISHED container never exposes the media id/permalink (docs only show it on the publish response); (3) no live Meta call was made, the checker is unit-tested with an injected fetch; (4) the hosted Auth hook (step 2 below) and its behaviour with Facebook OAuth (amr `oauth`, expected unaffected, verified only for magic link locally because the local Facebook provider has no credentials); (5) Sentry events were not sent anywhere (no real DSN); the build and the no-op path are verified; (6) the proxy sign-out redirect (`password_disabled`) is covered only by the pure amr tests, not by a browser run; (7) the UI notices after a container check were not seen in a browser.
- Known limits: the hook only protects the hosted project once it is enabled in the Dashboard (until then only the proxy defence applies, and a password session would still be accepted by the Supabase API directly). `redact()` is regex based and deliberately aggressive (may over-redact a word after `token:`), it cannot catch an unknown secret format. Cleanup may remove a never-finalized upload older than 24 h of a user who left a composer open for a day (they just re-upload).

### User steps (production https://social.brewthings.dev)
1. `git push`. Check the **DB migrations** workflow is green (creates the functions and the `cleanup-orphan-media` cron job); Vercel redeploys on its own. No new Vault secret is needed: the cleanup reuses `dispatch_url` / `dispatch_secret`.
2. **Enable the Auth hook** (hosted Supabase): Dashboard > Authentication > Hooks > **Customize Access Token (JWT) Claims** > Add hook > type **Postgres function** > schema `public`, function **`reject_password_sessions`** > Create. Then verify: in a terminal `curl -s -X POST "https://<project-ref>.supabase.co/auth/v1/token?grant_type=password" -H "apikey: <anon key>" -H "Content-Type: application/json" -d '{"email":"you@example.com","password":"anything"}'` must not return an `access_token` (expect an error); signing in with Facebook and with an email link must still work.
3. Check the cleanup job: SQL editor `select jobname, schedule, active from cron.job;` (expect `cleanup-orphan-media`, `30 3 * * *`, active). After 03:30 UTC: `select status_code, error_msg from net._http_response order by id desc limit 3;` (200; the response body JSON has `unattachedRows`, `strayObjects`, `objectsRemoved`). To test now: `select public.trigger_cleanup();`.
4. Retry check (needs a failed Instagram/Threads target that has a container; not easy to produce on demand): on a post with a failed IG or Threads target press **Retry**. Expect one of: "already published ... not posted again" (and the target turns Published with no link), or "Retrying 1 target" (container dead/never published), or a "could not be checked ... may create a duplicate" note if Meta was unreachable.
5. Optional Sentry: create a Sentry project, then in Vercel set `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` (same DSN), optionally `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` (source maps), and redeploy. Leave them unset to keep Sentry off.
6. Optional: confirm no token appears in Vercel runtime logs after a failed publish (Vercel > Logs), and that a failed target's error text shows `[REDACTED]` in place of any token.
