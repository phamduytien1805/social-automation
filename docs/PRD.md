# Original PRD (as provided by user, 2026-12-10)

> NOTE: This is the ORIGINAL requirement. Where it conflicts with `docs/architecture.md`
> (the reviewed/corrected architecture), **architecture.md wins**. Key overrides:
> provisioning = declarative reconcile (not clone), jobs are per post-target, tokens in
> service-role-only secrets tables, per-user callback secrets, pg_cron+pg_net scheduler,
> internal routes under /api/internal/*, Meta app in Development mode (personal use).

## 1. Objective
Multi-tenant app: users connect Facebook Pages, Instagram Professional accounts, Threads; create posts, upload media, publish now or schedule to multiple platforms. Website is the only UI; n8n is the publishing engine; users never see n8n.

Core journey: register/login → connect FB Page → connect IG Professional → connect Threads → system provisions n8n credentials + workflow → create post, upload media, caption, select platforms → Publish Now or Schedule → backend triggers user's n8n workflow → n8n publishes → n8n reports results to backend → website shows status + post URLs.

Principles: isolated credentials per customer; post metadata in Supabase; media in Supabase Storage; n8n owns publishing execution; backend owns business logic + account management; retries + no duplicate posts; every publish traceable.

## 2. Stack
Next.js + React + TypeScript (frontend + Route Handlers), Vercel hosting, Supabase Postgres/Auth/Storage/RLS, n8n self-hosted on Docker (persistent host, HTTPS, Postgres), Meta Graph API, Threads API, Zod, REST, Sentry.

## 5. UI requirements
- 5.1 Auth (Supabase) [CHANGED 2026-12-10, see PROGRESS.md]: passwordless only. Login page offers "Continue with Facebook" (Supabase `facebook` provider, scopes `public_profile email`, identity only, NOT the publishing connection) and "Email me a sign-in link" (magic link/OTP). Sign-up is implicit on first login; no register/password/reset pages. Logout, protected dashboard routes. Each user isolated workspace. UI built with shadcn/ui.
- 5.2 Dashboard: total/published/scheduled/failed posts, connected accounts, recent publishing activity, upcoming scheduled posts.
- 5.3 Social Accounts page: cards with platform icon, account name, account ID, connection status, token status, last successful connection check, Reconnect, Disconnect. Multiple FB Pages allowed; MVP ≥1 IG and ≥1 Threads per user, DB designed for many.
- 5.4 Post Composer: internal title, caption, hashtags, media upload + preview, platform + account selection, publish now, schedule date/time/timezone. MVP: shared caption with per-platform validation (per-platform caption override later).
- 5.5 Publishing History: title, thumbnail, caption, platforms, scheduled time, status, created, published date. Actions: view details, edit scheduled, cancel scheduled, retry failed, view per-platform results.

## 6. OAuth
- Meta: redirect, permissions, callback, code→token, list Pages, discover IG Professional accounts, user selects accounts, store tokens encrypted, provision n8n credentials, update status.
- Threads: separate OAuth (do not assume Meta login covers Threads); refresh where supported; disconnect.
- Tokens: encrypted at rest, never to frontend, never in logs, track expiry, refresh, notify user to reconnect, revoke/delete n8n credentials on disconnect.

## 9. Publishing workflow (per-user n8n workflow)
Webhook (POST, unique per-user path, header auth, payload {post_id, job_id, action}) → load job from backend → validate → route per platform → FB (MVP: text, single image) / IG (MVP: single image feed) / Threads (MVP: text, single image) → report per-platform results to backend → independent per-platform error handling (partial success = `partially_published`).

## 10. Scheduling
Backend-controlled (no long n8n Wait). UTC storage + IANA timezone preserved; edit/cancel; atomic claim; retries; no duplicates; record actual execution time. Publish Now: validate → create job → processing → trigger webhook → 202 → async results.

## 11. API routes (paths adjusted: internal → /api/internal)
Social: GET /api/social-accounts, POST /api/social/facebook/connect, GET /api/social/facebook/callback, POST /api/social/threads/connect, GET /api/social/threads/callback, DELETE /api/social-accounts/:id, POST /api/social-accounts/:id/reconnect.
Posts: GET/POST /api/posts, GET/PATCH/DELETE /api/posts/:id. Media: POST /api/media/upload, DELETE /api/media/:id.
Publishing: POST /api/posts/:id/{publish,schedule,cancel,retry}, GET /api/posts/:id/results, GET /api/publishing-jobs.
Internal: see architecture.md §4.

## 13. Reliability
Idempotency; retry policy (network → backoff; rate limit → respect provider; invalid token → needs_reconnect; invalid media → fail target; permission error → actionable message; duplicate → never blind retry); partial success with per-platform retry; execution tracking (workflow id, execution id, attempt, start/end, errors).

## 14. Media
Private bucket; validate type/MIME/size; unique paths; owner association; multiple files per post; signed URLs long enough for provider fetch; cleanup unused media.

## 15. Env vars
Web: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, TOKEN_ENCRYPTION_KEY, META_APP_ID, META_APP_SECRET, THREADS_APP_ID, THREADS_APP_SECRET, N8N_BASE_URL, N8N_API_KEY, INTERNAL_API_SECRET, APP_BASE_URL. Never NEXT_PUBLIC_ for secrets.
n8n: N8N_ENCRYPTION_KEY, DB_TYPE, DB_POSTGRESDB_HOST/DATABASE/USER/PASSWORD, WEBHOOK_URL, N8N_HOST, N8N_PROTOCOL, N8N_EDITOR_BASE_URL.

## 17. Phases (see architecture.md §5 for the revised order)

## 18. Acceptance criteria
User mgmt: register/login; user A cannot access B's data; all tables RLS.
Social: connect FB/IG/Threads; n8n credentials auto-created and attached to the right user's workflow; disconnect removes/disables credentials.
Provisioning: one workflow per user; reconnect never duplicates; failed provisioning retryable; no cross-user credential access.
Publishing: FB text, FB image, IG image, Threads text, Threads image; multi-platform; results stored; partial failure supported.
Scheduling: schedule; correct UTC time; edit; cancel; no duplicate posts.
Security: no secrets in frontend; no tokens in logs; n8n API backend-only; webhook auth; RLS tested; internal callbacks authenticated; data isolated.

## 19. Agent rules
Inspect repo first; TypeScript; Zod for all external input; Supabase migrations; never disable RLS; never expose service-role/provider secrets; business logic in services; official APIs only; verify API versions/permissions against current docs; automated tests per phase; no mock publishing in prod; don't claim a phase done until its criteria pass; maintain README + deployment docs; report missing credentials instead of inventing config; commit in logical increments.
