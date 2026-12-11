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
| 2. Walking skeleton (FB text via hand-built workflow) | done (pending e2e: no real Facebook/n8n round trip yet; see Phase 2 section) |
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
- Record here (non-secret): Vercel domain = https://social.brewthings.dev, n8n domain = n8n.brewthings.dev, Threads separate app = no (same app as Page+IG)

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


---

## Phase 2 (Walking skeleton: FB Page text post via n8n): done (pending e2e)

### Built
- **Env**: `META_CONNECT_CONFIG_ID`, `META_GRAPH_VERSION` (default `v25.0`), `N8N_BASIC_AUTH_USER/PASSWORD` (all optional in the schema; services throw clear errors when missing).
- **Migrations** `20261211000001_phase2.sql` (`social_connect_sessions`: RLS on, no policies, no grants; RPC `claim_dispatch(p_user_id, p_dispatch_id)`, security definer, service role only, atomic `queued -> publishing`, returns target_id/post_id/platform/social_account_id/platform_account_id/caption/attempt_count) and `20261211000002_n8n_webhook_credential_kind.sql` (adds kind `webhook` to `n8n_credentials`, one per user). Types regenerated.
- **n8n client** `src/services/n8n/n8n-client.ts` (pure factory; Zod; basic auth + API key; no secrets in errors): create httpHeaderAuth credential, delete credential (404 = ok), get workflow. `get-client.ts` wires env.
- **Facebook connect** (`src/services/meta/{graph,graph.server,oauth-state}.ts`, `src/app/api/social/facebook/{connect,callback}`): CSRF state in httpOnly/Lax/10 min cookie `<userId>.<state>` scoped to `/api/social/facebook`; dialog with `config_id` (or `scope` fallback) + `response_type=code`; code -> user token -> long-lived (`fb_exchange_token`) -> `/me/accounts?fields=id,name,access_token,tasks,instagram_business_account` (follows paging) -> encrypted payload in `social_connect_sessions` (15 min, AAD-bound to the session id) -> `/dashboard/social-accounts/connect/facebook?session=`. Selection page + server actions upsert `social_accounts` (+ encrypted page token in `social_account_secrets`, AAD `social-account:<id>`), delete the session. Instagram business account ids are only stored in `social_accounts.metadata` / the session (not connected). Disconnect = `disconnected`, secret deleted, n8n credential deleted (failure only produces a warning).
- **Internal API**: `GET /api/internal/jobs/[dispatchId]` (claim), `POST /api/internal/results`; auth = `Authorization: Bearer <callback secret>` -> sha256 -> `n8n_workflow_secrets` (user id never taken from the body). Results update only the caller's `publishing` targets, insert `publish_attempts`, call `recompute_post_status`; Graph code 190 -> account `needs_reconnect`. `src/services/publishing/{dispatch,claim,results,error,internal-auth,auth-header}.ts`. Dispatch POSTs `N8N_BASE_URL/webhook/<path>` with `Authorization: Bearer <webhook secret>`, body `{dispatch_id}`, 10 s timeout; no workflow or webhook failure => still-queued targets become `failed` with a clear error ("Workflow not provisioned..." / "Dispatch to n8n failed: ...").
- **Register script** `scripts/n8n-register-user.ts` (`pnpm n8n:register`, uses `tsx`, added as devDependency). Idempotent: keeps webhook path and secrets, replaces per-Page credentials every run (create new -> switch DB row -> delete old), `--rotate` regenerates secrets; prints only credential ids/names, webhook path and wiring steps. Webhook secret stored encrypted (AAD `webhook-secret:<uid>`), callback secret as sha256 hash + encrypted copy (AAD `callback-secret:<uid>`). Credential value format: header `Authorization`, value `Bearer <secret|page token>`.
- **Template** `n8n/templates/phase2-facebook-text.json` + `n8n/templates/README.md`: Webhook(headerAuth, onReceived) -> Load job -> Split Targets -> Is this Page? -> Post to Page (HTTP POST `/{page}/feed`, `neverError` so Graph's error body is passed on, onError continue) -> Report result; false branch -> Report no credential. One Page per workflow copy.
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
