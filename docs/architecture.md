# Architecture Review: Social Publishing Platform PRD

## Context
This reviews the PRD for a Next.js + Supabase + self-hosted n8n app that publishes to Facebook Pages, Instagram and Threads. The user decided:
- Keep **one n8n workflow per user**, because each user may get different configuration later.
- The app is for **personal, non-commercial use**. That removes the n8n license concern and the need for Meta App Review (see §2).

Goal: keep the PRD's shape but fix the parts that would break in practice, and cut what a personal-scale app doesn't need.

---

## 1. Is self-hosting n8n valid?
**Yes.** It's the normal setup, and the license allows personal or internal use. What to do:
- **Stack:** Docker Compose on a small VPS (2 GB RAM is enough) running `n8n` + `postgres` + `caddy` (Caddy handles automatic HTTPS). Queue mode and Redis aren't needed at this scale.
- **Pin the n8n version** (e.g. `n8nio/n8n:1.x.y`). The public API and workflow JSON change between versions, and the provisioning code depends on both.
- **Back up `N8N_ENCRYPTION_KEY` separately from the database.** If you lose it, every stored credential becomes unreadable. Run a nightly `pg_dump` too.
- **Exposure:** `/webhook/*` must be public. Lock the editor and `/api/v1` with a Caddy IP allowlist or basic auth; Vercel calls the API with `X-N8N-API-KEY`. Turn on owner-only and disable sign-ups.
- **Env:** set `WEBHOOK_URL`, `N8N_HOST`, `N8N_PROTOCOL=https`, `DB_TYPE=postgresdb`, `EXECUTIONS_DATA_PRUNE=true`, `EXECUTIONS_DATA_MAX_AGE=336`, and `GENERIC_TIMEZONE=UTC`.

---

## 2. Corrections to the PRD

### C1. Provisioning should be a reconcile step, not a clone (biggest fix)
The PRD says to clone a static template and "assign credential IDs to the corresponding nodes". That breaks down quickly:
- One node holds **one** credential. The PRD allows several Facebook Pages per user, so a fixed template with one FB node can't serve two Pages.
- Updating the template after launch would mean patching N workflows by hand.
- Steps like "create, then check, then clone" leave half-finished state behind when something fails.

**Fix:** build each user's workflow from data on every change, and push it with `PUT`.

> **Implemented in Phase 3** (`src/services/n8n/reconcile-core.ts`, `reconcile.ts`, `template/`; operator CLI `pnpm n8n:reconcile`). Differences from the sketch below: per-user serialization is a lease lock (`acquire_n8n_reconcile_lock` RPC, lock columns on `n8n_workflows`) because an advisory lock cannot span the HTTP calls; credential changes use the C2 create-new / PUT / delete-old fallback with the old ids persisted in `n8n_workflows.retired_credential_ids`; a token change is detected via `n8n_credentials.token_fingerprint` (sha256). Verified live on n8n 1.123.106: `PUT` on an ACTIVE workflow keeps it active and re-registers the webhook, no deactivate/activate needed. The Phase 2 manual steps (register script, template import, hand wiring) are **superseded** and removed.
```
reconcileWorkflow(userId):
  accounts = active social_accounts + their n8n credential ids
  config   = user_config (per-user settings, jsonb)
  json     = renderWorkflow(templateVersion, accounts, config)
             -> one publish branch per connected account; route on target.social_account_id
  if no workflow row: POST /workflows, then activate, then save id
  else:               PUT /workflows/:id (deactivate/reactivate if the API requires it)
  save template_version + a hash of the rendered JSON
```
- Run it on connect, disconnect, reconnect, config change, and template upgrade (a "reconcile all users" admin command).
- It's idempotent by construction: running it twice gives the same result. This replaces the `provisioning_jobs` step tracking; keep only a `last_reconcile_error` / `last_reconciled_at` on the workflow row.
- Store the template as **TypeScript fragments** (one node group per platform) in `src/services/n8n/template/`, not one big exported JSON file. Develop a fragment by exporting it from the n8n UI, then turning it into a parameterized function.
- Per-user config: put values that only change **data** (caption suffix, default hashtags, retry counts) in the job payload. Put only **structural** differences (extra steps, different branches) into the rendered workflow.

### C2. One credential type and one source of truth for tokens
- n8n has no native Threads node, and the Facebook Graph node doesn't cover the Instagram container flow well. Use **HTTP Request nodes with the generic `httpHeaderAuth` credential** (`Authorization: Bearer <token>`) for all three platforms. Graph API and Threads both accept Bearer headers. That gives one credential shape and one code path.
- **Supabase holds the source of truth** (encrypted). The n8n credential is a copy that the reconcile step pushes.
- **Token refresh:** Facebook Page tokens taken from a long-lived user token effectively don't expire. **Threads tokens last 60 days** and need refreshing with `th_refresh_token`. Run a daily job that refreshes tokens expiring within 7 days and then updates the n8n credential. If the installed n8n version can't update a credential through the API, create a new one, reconcile the workflow onto it, then delete the old one. Design for that fallback from the start.

### C3. Tenant-scoped secrets, so callbacks can prove who is calling
With one shared `INTERNAL_API_SECRET`, the backend can't check that "this job belongs to the workflow calling me". The PRD asks for that check but gives no way to do it.
**Fix:** give each workflow a **per-user callback secret**, stored as its own n8n `httpHeaderAuth` credential and used by the "load job" and "report result" nodes. The backend hashes the incoming secret, looks up the user, and rejects any job whose `user_id` doesn't match. Also use a per-user inbound webhook secret (backend → n8n).

### C4. Jobs belong to each target, not each post
"Retry only the failed platform" and "partial success" can't be modeled cleanly when there's one job per post plus a separate results table.
**Fix:** the unit of work is a **post target** (one post × one social account).
- `post_targets`: post_id, social_account_id, platform, caption_override, `status` (`pending|queued|publishing|published|failed|unknown|cancelled`), platform_container_id, platform_post_id, platform_post_url, last_error, attempt_count, published_at.
- `publish_attempts`: append-only history, one row per try (target_id, n8n_execution_id, started_at, finished_at, outcome, error). This gives the traceability the PRD asks for.
- `posts.status` is **computed** from its targets (a view or a function called after each update), not written by n8n.
- Retrying a failed target = re-queue only that target.

### C5. Idempotency has to be realistic
The Meta and Threads APIs **don't accept idempotency keys**, so a key column alone doesn't stop duplicate posts. What actually works:
1. **Claim before you act:** the n8n "load job" call goes through a backend RPC that atomically moves targets `queued → publishing` (`UPDATE … WHERE status='queued' RETURNING`). If a webhook fires twice, the second call gets nothing back.
2. **Use the two-phase container APIs (Instagram, Threads):** save `platform_container_id` before calling publish. Before retrying, check the container's status; if it's already `PUBLISHED`, record success instead of publishing again.
3. **Ambiguous failures become `unknown`:** a timeout *after* the publish request was sent is never retried automatically. The user sees "check the platform, then mark done or retry". Retry automatically only on errors that clearly happened before the request (DNS, 429 before the call, container still processing).
4. A stale lease (`publishing` for more than 15 minutes) gets moved to `unknown` by the sweeper, not back to `queued`.
   - **Phase 5 (interim sweeper):** `sweep_stuck_targets(user|null, interval)` implements this (also for `queued` targets that were never claimed) and is called lazily when the Posts list/detail page loads; Phase 6 calls it from pg_cron with `null`. `unknown` targets are never retried automatically: the user chooses "Mark as published" (`mark_target_published`) or "Retry anyway" (`retry_targets` with `include_unknown`, behind a duplicate-risk confirm). A late real result from n8n is still accepted for an `unknown` target (`applyResults`).
   - **Implemented in Phase 7** (`services/publishing/container-check.ts`, `retryTargets`): before a failed/unknown IG or Threads target with a stored container id is re-queued, the server checks the container with that account's decrypted token (IG `?fields=status_code`, Threads `?fields=status,error_message`). `PUBLISHED` -> `mark_target_published_from_check` (no re-publish; no permalink, the API does not expose it); `ERROR`/`EXPIRED`/not found -> container cleared and re-queued; `FINISHED`/`IN_PROGRESS` -> re-queued for a `failed` target (n8n already reported the end of that attempt) but **held for 30 min** for an `unknown` one (a publish may be in flight); a failed check never blocks (a notice warns about a possible duplicate). `retry_targets` clears `platform_container_id`.
   - All user-triggered transitions (`save_draft`, `publish_draft`, `retry_targets`, `mark_target_published`, `cancel_target`, `delete_post`) are service-role-only RPCs that filter on owner and expected status atomically and recompute the post status.

### C6. Scheduling: Vercel Cron alone isn't enough
- Vercel **Hobby** cron runs at most once a day, so it's no use for minute-level scheduling.
- **Fix:** Supabase `pg_cron` runs every minute and uses `pg_net` to `POST` to `/api/internal/dispatch` with a secret kept in Supabase Vault. The dispatch route:
  1. Claims due targets with `FOR UPDATE SKIP LOCKED` (or a single atomic `UPDATE … RETURNING`).
  2. Groups them by user, creates signed media URLs **at dispatch time**, and calls that user's webhook.
  3. Sweeps stale leases (C5.4).
- Editing or cancelling: allowed only while the targets are `pending`. Use a `posts.version` column for optimistic locking, so an edit that races with dispatch fails cleanly.
  - **Phase 5:** drafts are posts with `status='draft'` and `pending` targets (no dispatch). `save_draft` requires the expected `version` (stale -> `conflict`, nothing written) and bumps it; `publish_draft` queues the pending targets and the app then uses the normal `dispatchToN8n` path. Drafts may be saved incomplete; platform limits are enforced at publish time. Per-platform captions live in `post_targets.caption_override` (blank = none).
- Publish Now uses the same path (it marks targets due now and calls dispatch inline).

> **Implemented in Phase 6** (`supabase/migrations/20261215000001_phase6_scheduling.sql`, `services/publishing/{schedule,dispatch-due}.ts`, `app/api/internal/dispatch/route.ts`): a scheduled post is `posts.status='scheduled'` + `scheduled_at` + `pending` targets with `due_at` (no new enum value). `claim_due_targets` locks due posts with `FOR UPDATE SKIP LOCKED` (bound = posts per call) and moves their due targets `pending -> queued` under one dispatch id per user, failing targets of inactive accounts; the route then calls the unchanged `dispatchToN8n` per user and runs `sweep_stuck_targets(null)`. Trigger: `pg_cron` (`dispatch-due-posts`, every minute) -> `public.trigger_dispatch()` -> `pg_net` POST with `dispatch_url` / `dispatch_secret` read from Supabase Vault (the secret equals `CRON_SECRET`; missing secrets = no-op). Edit / reschedule / unschedule / cancel / publish-now are service-role RPCs (`save_post`, `schedule_post`, `unschedule_post`, `cancel_scheduled_post`, `publish_draft`) that lock the post row and require the expected `version` and every target still `pending`, so they fail cleanly against a claim. The browser picks local time and submits UTC; Posts pages render timestamps in the viewer's local zone. Users lost direct write access to `posts.status/version/scheduled_at` (column grants).

### C7. Media rules the PRD leaves out
- Instagram feed images must be **JPEG**. Convert at upload with `sharp`, and check the aspect ratio (4:5 to 1.91:1).
- Signed URLs: create them when dispatching, with about 1 hour expiry, never when scheduling. A scheduled post's URL would expire before it runs.
- Threads: after creating a container, wait about 30 s before publishing (Meta's recommendation). Instagram: poll the container `status_code` until it's `FINISHED`. Short n8n Wait nodes (under 65 s) are fine.
- Caption limits to validate: Threads 500 chars, Instagram 2,200 chars and 30 hashtags, Instagram ~100 API posts per 24 h per account (check `content_publishing_limit`).

> **Implemented in Phase 4a:** browser-side JPEG conversion (canvas, not `sharp`; Vercel body limits avoided via signed upload URLs), ratio check, signed URLs created at claim time (`/api/internal/jobs/:id` returns `media`), Instagram container polling in the rendered workflow (Wait 5 s, up to 6 status checks). The retry-time container check was added in Phase 7 (see C5).

> **Implemented in Phase 7 (orphan cleanup):** `services/media/cleanup.ts` + `GET|POST /api/internal/cron/cleanup-media` (Bearer `CRON_SECRET`/`INTERNAL_API_SECRET`), triggered daily at 03:30 UTC by a second pg_cron job (`cleanup-orphan-media` -> `trigger_cleanup()` -> pg_net) that derives its URL from the origin of the Phase 6 Vault secret `dispatch_url` (no new operator step). It deletes unattached `post_media` rows and never-finalized/orphan objects older than 24 h (max 100 + 100 per run). Deleting a post/draft removes its media immediately (`delete_post`).

### C8. Keep tokens out of rows the user can read
RLS works per row, not per column. If `access_token_encrypted` sits on `social_accounts`, which users can `SELECT`, they can read the ciphertext.
**Fix:** move secrets to `social_account_secrets` (social_account_id, access_token_enc, refresh_token_enc, key_version) with RLS turned on and **no policies**, so only the service role can read it. Same for workflow and callback secrets. Encrypt with AES-256-GCM in the app, including a `key_version` so keys can be rotated.

> **Implemented in Phase 7 (redaction):** `src/lib/redact.ts` (`redact`, `redactString`, `safeErrorMessage`) and `src/lib/log.ts` (all server logging; ESLint `no-console` enforces it). Applied to every log, to errors stored in `post_targets.last_error`, `publish_attempts.error`, `n8n_workflows.last_reconcile_error`, `social_accounts.metadata.status_message` (also when rendered), to errors returned to the client, and to errors n8n reports through `/api/internal/results` (Graph error bodies are redacted before storage). Optional Sentry (`@sentry/nextjs`, off unless a DSN is set) runs the same redactor in `beforeSend`.

### C9. Meta setup is simpler for personal use
- Keep the Meta app in **Development mode** and add every user of the app (you and the people you create) as **Testers** in both the Meta app and the Threads app. Standard access covers them, so you need **no App Review and no Business Verification**. That's normally the longest wait in a project like this.
- Instagram: use **Instagram API with Facebook Login**. The Instagram account must be linked to a Page, and it's discovered from that Page's `instagram_business_account`. Scopes: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` (needed for Pages owned by a Business Manager), `instagram_basic`, `instagram_content_publish`. Threads: `threads_basic`, `threads_content_publish`. Check these against the current docs when you build it.
- You can skip the Meta deauthorize and data-deletion callbacks while the app stays in Development mode.

### C10. Smaller fixes
- Internal routes go under `/api/internal/*`. Next.js App Router API routes live under `app/api`, and a top-level `/internal` would be a page route.
- The n8n webhook should use `responseMode: onReceived`, so the backend never waits. n8n sends `$execution.id` in the result callback.
- Lost callbacks: the stale-lease sweeper (C5.4) covers them, so you don't need `/internal/n8n/workflow-events`.
- Drop the `n8n_credentials.credential_type` variants. There's one type (C2).
- Drop `post_media.public_url`. Always use signed URLs.

---

## 3. Revised schema (all tables have `user_id` + RLS)
| Table | Notes |
|---|---|
| profiles | as in PRD |
| user_config | user_id PK, config jsonb — per-user workflow settings |
| social_accounts | no token columns; status (`active|needs_reconnect|disconnected`), token_expires_at, last_checked_at; unique(user_id, platform, platform_account_id) |
| social_account_secrets | service role only (C8) |
| n8n_workflows | one per user (unique user_id), n8n_workflow_id, webhook_path, template_version, rendered_hash, last_reconciled_at, last_reconcile_error |
| n8n_workflow_secrets | webhook + callback secret hashes/encrypted values, service role only |
| n8n_credentials | social_account_id → n8n_credential_id (plus one row for the callback credential) |
| posts | + version int; status computed from targets |
| post_media | as in PRD, minus public_url |
| post_targets | replaces post_platforms + publishing_results + publishing_jobs (C4) |
| publish_attempts | append-only history (C4) |

Users can't write to these through RLS: `n8n_*`, `*_secrets`, `post_targets.status`, `publish_attempts`. Those writes go through route handlers using the service role.

## 4. Request flow (corrected)
```
UI ─► POST /api/posts/:id/publish|schedule ─► post_targets(pending, due_at)
pg_cron (1 min) ─► pg_net ─► /api/internal/dispatch
   claim due targets ─► per user: sign media URLs ─► POST user webhook (webhook secret)
n8n user workflow
   ─► GET /api/internal/jobs/:dispatchId (callback secret)  // atomic queued→publishing
   ─► branch per target.social_account_id (HTTP Request + that account's credential)
   ─► POST /api/internal/results (callback secret, execution id, per target)
backend ─► update target, append attempt, recompute post status
daily cron ─► refresh Threads tokens ─► update n8n credential ─► reconcile if needed
```

## 5. Revised phases (build one thin end-to-end path first)
1. **Foundation:** Next.js, Supabase auth, migrations and RLS for the schema above, the n8n Docker stack on the VPS.
2. **Walking skeleton:** connect one FB Page by OAuth, then **hand-build** a workflow in n8n and publish a text post through the real backend → webhook → callback path. This proves auth, callbacks and claiming before any provisioning code exists.
3. **Provisioning:** the `renderWorkflow` fragments, `reconcileWorkflow`, credential create/update/delete. Run integration tests against a staging n8n.
4. **Instagram + Threads:** OAuth, discovery, container flows, JPEG conversion.
5. **Composer + media + Publish Now:** UI, validation, partial success, per-target retry, the `unknown` state UI.
6. **Scheduling:** pg_cron dispatch, edit/cancel with versioning, the sweeper, token refresh job.
7. **Hardening:** Sentry, log redaction of tokens, backups (DB + n8n key), RLS tests. (Done: see C5, C7, C8 and section 6 "Auth"; backups are documented in `infra/n8n/README.md`.)

## 6. Key files
- **Auth (decision 2026-12-10):** passwordless. Supabase Auth `facebook` provider (scopes `public_profile email`, identity only, provider_token never stored) plus magic link. Facebook OAuth returns to `src/app/auth/callback/route.ts` (PKCE code exchange); email links go to `src/app/auth/confirm/route.ts` (`token_hash` + `verifyOtp`, works across browsers/devices; email templates in `supabase/templates/`). This is separate from the Page/Instagram/Threads publishing OAuth (custom flow, Phase 2). **Passwordless is enforced (Phase 7):** a Postgres Custom Access Token hook `public.reject_password_sessions` (enabled in `supabase/config.jsonc` locally, in Dashboard > Authentication > Hooks on the hosted project) refuses any token whose `amr` contains `password` (HTTP 403), and `src/lib/supabase/proxy.ts` signs out and redirects to `/login?error=password_disabled` if such a session is ever seen.
- **UI (decision 2026-12-10):** shadcn/ui (`src/components/ui/`, `src/lib/utils.ts`), dark/light via `next-themes`. Design system: `docs/design-system.md`. Routes (step 2): `/dashboard/calendar` (server page + `calendar-view.tsx` client grid, `lib/calendar.ts`), `/dashboard/history` (publish_attempts joined to targets/posts/accounts, RLS client), `/dashboard/activity` (RLS client plus one service-role read of `n8n_workflows` in `activity/load-workflow.ts`, non-secret columns only, filtered by the authenticated user id), composer previews in `posts/composer-preview.tsx` (`lib/preview.ts`).
- Next.js 16: request interception is `src/proxy.ts` (formerly middleware).
- `src/services/n8n/n8n-client.ts`: a typed wrapper over the pinned n8n public API
- `src/services/n8n/template/{base,facebook,ids,index}.ts`: workflow fragments + `renderWorkflow` (Facebook text/photo + Instagram implemented in Phase 4a; Threads implemented in Phase 4b: `template/threads.ts`, template v3)
- `src/services/n8n/reconcile-core.ts` (pure, dependency-injected) + `reconcile.ts` (env-wired `reconcileWorkflow`): reconcile
- `src/services/publishing/{dispatch,claim,results}.ts`
- `src/lib/security/crypto.ts`: AES-GCM with key_version
- `app/api/internal/{dispatch,jobs/[id],results}/route.ts`
- `supabase/migrations/*`: schema, RLS, the claim RPC, pg_cron job
- `infra/n8n/docker-compose.yml`, `infra/n8n/Caddyfile`

## 7. Verification
- **RLS tests:** two test users, run with the anon key, assert reads and writes across users fail and `*_secrets` returns zero rows.
- **Reconcile tests (staging n8n):** connect 2 Pages → workflow has 2 FB branches; run reconcile twice → same hash, no duplicate workflow; disconnect → branch and credential removed.
- **Idempotency:** fire the same dispatch webhook twice → only one claim succeeds and one platform post exists.
- **Partial success:** use a revoked Instagram token → FB and Threads `published`, Instagram `failed`, post `partially_published`; retry only Instagram.
- **Scheduling:** schedule 2 minutes ahead → published within about 1 minute of due time; cancel before then → never dispatched.
- **End-to-end:** a real tester account publishes text and image posts to all three platforms in Development mode.

> **Implemented in Phase 4b:** Threads connect (`/api/social/threads/*`, host `graph.threads.com/v1.0` per current docs), 60-day token refresh (`services/threads/refresh.ts`, daily Vercel Cron -> `POST|GET /api/internal/cron/refresh-tokens`, auth `INTERNAL_API_SECRET` or `CRON_SECRET`; refresh -> reconcile -> credential rotation), Threads branch in template v3 (container -> Wait 30 s -> status -> publish -> permalink), uninstall/delete `signed_request` callbacks.
