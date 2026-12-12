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

> **Implemented in Phase 6** (`supabase/migrations/20261215000001_phase6_scheduling.sql`, `services/publishing/{schedule,dispatch-due}.ts`, `app/api/internal/dispatch/route.ts`): a scheduled post is `posts.status='scheduled'` + `scheduled_at` + `pending` targets with `due_at` (no new enum value). `claim_due_targets` locks due posts with `FOR UPDATE SKIP LOCKED` (bound = posts per call) and moves their due targets `pending -> queued` under one dispatch id per user, failing targets of inactive accounts; the route then calls the unchanged `dispatchToN8n` per user and runs `sweep_stuck_targets(null)`. Trigger: `pg_cron` (`dispatch-due-posts`, every minute) -> `public.trigger_dispatch()` -> `pg_net` POST with `dispatch_url` / `dispatch_secret` read from Supabase Vault (the secret equals `CRON_SECRET`; missing secrets = `trigger_dispatch()` returns null, raises a WARNING and records the reason on the `dispatcher` heartbeat). Edit / reschedule / unschedule / cancel / publish-now are service-role RPCs (`save_post`, `schedule_post`, `unschedule_post`, `cancel_scheduled_post`, `publish_draft`) that lock the post row and require the expected `version` and every target still `pending`, so they fail cleanly against a claim. The browser picks local time and submits UTC; Posts pages render timestamps in the viewer's local zone. Users lost direct write access to `posts.status/version/scheduled_at` (column grants).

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
- Instagram: use **Instagram API with Facebook Login**. The Instagram account must be linked to a Page, and it's discovered from that Page's `instagram_business_account`. Scopes: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video` (Facebook video), `business_management` (needed for Pages owned by a Business Manager), `instagram_basic`, `instagram_content_publish`. Threads: `threads_basic`, `threads_content_publish`. Check these against the current docs when you build it.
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
- `src/lib/security/crypto.ts`: AES-GCM with key_version. Keyring (`security/keyring.ts`): `TOKEN_ENCRYPTION_KEY` (+ `_VERSION`) encrypts; previous keys are `TOKEN_ENCRYPTION_KEY_V<n>` and are only used to decrypt rows stamped `v<n>`. `scripts/reencrypt-secrets.ts` (`pnpm secrets:reencrypt`, dry run unless `--apply`) migrates `social_account_secrets` and `n8n_workflow_secrets` to the current version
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


## 8. Media: multi-image + video (added 2026-12-11, template v4)

Up to 10 ordered items per post: JPEG images (<= 8 MB, browser converts, as before) and MP4 / MOV videos (<= 50 MB; Supabase free plan = one standard upload per file, no TUS; no transcoding). One `post_media` row per item (`position` = order, `media_type` image|video, `duration_ms` for video).

### Platform facts relied on (Meta docs, fetched 2026-12-11)
| Fact | Source |
|---|---|
| IG carousel: create a child container per item with `is_carousel_item=true`, then `POST /{ig}/media` with `media_type=CAROUSEL`, `children=id1,id2,...`, then `media_publish` with `creation_id`. Images and videos may be mixed. **Docs allow up to 20 items (the request said 10; we cap at 10 for every platform by user decision).** A carousel counts as one post for the publishing limit. | https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing |
| IG Reel: `media_type=REELS` + `video_url`; `share_to_feed` (Reels only) puts it in Feed too. Reels: 3 s min, **15 min max**, **300 MB max**, MOV or MP4 (H264/HEVC, AAC, 23-60 fps, <= 1920 px wide). "Reels cannot appear in carousels." Captions are not supported on carousel children (set on the parent). | https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media |
| IG status polling: `GET /{container}?fields=status_code` -> EXPIRED / ERROR / FINISHED / IN_PROGRESS / PUBLISHED; **docs recommend once a minute for at most 5 minutes** (we poll every 10 s inside the same 5 min). | content-publishing page above |
| IG publishing limit: the rate-limit section says 100 API-published posts / 24 h but the carousel section says 50 (docs disagree; unchanged from before, `content_publishing_limit` is the source of truth). | same |
| **Differs from the request:** the docs give NO carousel-video duration/size. The 3-60 s rule used in `validateMediaSet` for carousel videos comes from the earlier summary / older docs (the current doc lists 60 s max / 100 MB only for Stories). Treated as a safe-side guess, UNVERIFIED. Our 50 MB upload cap is below every known limit. | ig-user/media reference |
| IG: permalink is not in the publish response (only the media id); `GET /{media-id}?fields=permalink` is what the existing template already used. | content-publishing page ("page does not describe permalink retrieval") |
| Threads: single `TEXT` / `IMAGE` / `VIDEO`; `CAROUSEL` = 2..20 items (`is_carousel_item=true`, child `media_type` IMAGE or VIDEO) with optional `text` on the parent; counts as one post (250/24 h). Video: MOV/MP4, **max 300 s**, 1 GB, H264/HEVC, AAC, <= 1920 px. Wait ~30 s after creating a container before publishing. | https://developers.facebook.com/docs/threads/posts |
| Threads status: `GET /{container}?fields=status,error_message` -> EXPIRED/ERROR/FINISHED/IN_PROGRESS/PUBLISHED; **once a minute for at most 5 minutes**. | https://developers.facebook.com/docs/threads/troubleshooting |
| FB multi-photo: `POST /{page}/photos` with `url` + `published=false` (response `id`), then `POST /{page}/feed` with `message` and `attached_media[n]={"media_fbid":"<id>"}` (a JSON array in ONE parameter also works; we send `attached_media=[{"media_fbid":..},..]`). Docs state no max photo count. Unpublished photos are deleted after ~24 h. Docs say each photo file <= 4 MB (our JPEGs are <= 8 MB but normally ~1 MB: unverified for URL fetches). | https://developers.facebook.com/docs/graph-api/reference/page/photos/ |
| FB video: `POST /{page}/videos` with `file_url` (+ `description`, `title`); response `id`. The page states no size/duration limits and does not say whether processing is asynchronous. | https://developers.facebook.com/docs/graph-api/reference/page/videos/ |
| FB permalink: a Page post node has `permalink_url` (full URL); `/feed` returns `id` = `{page}_{post}` and the existing `https://www.facebook.com/{id}` link is kept. For video we use `https://www.facebook.com/watch/?v={video id}` (format NOT confirmed by the docs fetched; the Video node reference does not list `permalink_url`). | https://developers.facebook.com/docs/graph-api/reference/page-post/ |

Not verified live (no real publish was made): that Graph accepts the JSON request bodies we use for carousel children (the rest of the template keeps form-urlencoded); that Facebook fetches a 50 MB `file_url` video from a signed Supabase URL; that Instagram accepts `share_to_feed=true` together with `media_type=REELS` + `video_url` exactly as sent.

### Storage
- Path `{user_id}/{uuid}.{jpg|mp4|mov}` (server-chosen). Bucket `post-media`: private, 50 MB (52428800) limit (phase 4a had lowered it to 8 MB; this migration restores it), MIME `image/jpeg`, `video/mp4`, `video/quicktime`.
- Migration `supabase/migrations/20261217000001_media_video.sql`: `post_media.media_type`, `post_media.duration_ms`, RPC `set_post_media(user, post, ordered ids[])` (max 10, no duplicates, owner-checked, sets `position`, deletes media not in the list and returns its paths), `save_post(..., p_media_ids uuid[], ...)` (the old `p_media_id uuid` signature stays as a wrapper so an older deployed app keeps working during the push -> deploy window). All SECURITY DEFINER, `search_path = ''`, service-role only.
- Orphan cleanup (`list_orphan_media_objects`, `cleanupOrphanedMedia`) works on object names / rows and is extension agnostic: no change was needed.

### Contract for the composer UI

**Upload** (browser -> Storage directly, per file):
1. `POST /api/media/upload-url` body (optional, default image): `{ "kind": "image" | "video", "ext"?: "jpg" | "mp4" | "mov" }` (image -> jpg only; video -> mp4 default, or mov). Response `200 { path, token, signedUrl, kind, contentType, maxBytes }`. Errors: `{error}` with 400 / 401 / 500.
2. Upload the bytes: `createClient().storage.from("post-media").uploadToSignedUrl(path, token, file, { contentType })` using the returned `contentType` (`image/jpeg`, `video/mp4`, `video/quicktime`). One standard upload (<= 50 MB; check `file.size <= maxBytes` first).
3. `POST /api/media/finalize` body `{ path, width, height, durationMs? }` (`width`/`height` integers 1..20000; `durationMs` integer milliseconds, **required for video**, measured in the browser from a `<video>` element's `duration` x 1000, rounded). Response `200 { id, path, type: "image" | "video" }` (idempotent per path). Errors: 400 invalid / wrong mimetype / too big (the object is deleted), 403 other user's path, 404 upload not found.
4. `DELETE /api/media/{id}` (unchanged) removes an unattached or draft/failed post's item.
Image handling is unchanged (convert to JPEG <= 1440 px long side in the browser, <= 8 MB).

**Saving** (server actions): `composerAction` reads **one hidden `media_id` form field per item, in display order** (`formData.getAll("media_id")`; a single field still works). Programmatic callers (`createDraft`, `saveDraft`, `createAndPublishPost`) take `mediaIds: string[]` (ordered, max 10); the legacy `mediaId: string | null` is still accepted when `mediaIds` is absent. Reordering / removing / adding = send the new full ordered list (`save_post` -> `set_post_media` attaches new ids, re-numbers `position`, deletes dropped items and removes their objects). Drafts may be saved with any media set (only shape/ownership is checked); **publish and schedule are blocked** by `validateMediaSet` (server, before anything is saved) with the first error as the message.

**Shared pure rules** (`src/lib/validation/media-set.ts`, importable from client components):
```ts
type MediaSetItem = { type: "image" | "video"; width?: number | null; height?: number | null; durationMs?: number | null };
type MediaSetIssue = { platform: "facebook" | "instagram" | "threads" | "all"; message: string; itemIndex?: number };
validateMediaSet(items: MediaSetItem[], platforms: MediaPlatform[]): MediaSetIssue[]   // [] = valid, items in display order
mediaIssueMessages(issues): string[]            // flat, deduplicated, "Instagram: ..." prefixed where needed
facebookMixViolation(items): boolean            // any video together with another item
FB_MIX_MESSAGE = "Facebook posts can have photos or a single video, not both."
MEDIA_LIMITS = { maxItems: 10, igReelMinMs: 3000, igReelMaxMs: 900000, igCarouselVideoMinMs: 3000, igCarouselVideoMaxMs: 60000, threadsVideoMaxMs: 300000 }
```
`validateCaption` / `validateComposer` / `validateDraft` keep their `hasImage` flag, now meaning "has at least one image or video" (Instagram message: "Instagram needs at least one image or video."). `publishErrors({caption, overrides, platforms, media: MediaSetItem[]})` combines caption and media rules (server).

**Limits per platform**
| Shape | Facebook | Instagram | Threads |
|---|---|---|---|
| none | text post (`/feed`) | not allowed | TEXT |
| 1 image | photo | feed image, aspect 4:5 to 1.91:1 | IMAGE |
| 1 video | single video (`/videos`) | REELS, 3 s to 15 min | VIDEO, <= 5 min |
| 2-10 items | photos only (video present -> error) | CAROUSEL, images and/or videos, each video 3-60 s, images 4:5..1.91:1 | CAROUSEL, videos <= 5 min each |
Always: <= 10 items, image <= 8 MB JPEG, video <= 50 MB MP4/MOV.

**Dispatch payload** (`GET /api/internal/jobs/:id`, per target): `media: { url, type: "image" | "video" }[]` in `position` order (signed URLs, ~1 h, created at claim time). `dispatchToN8n` still fails an Instagram target with no media ("Instagram needs at least one image or video.").

### n8n design (template v4)
Native nodes only (IF, HTTP Request, Wait, Split Out, Set, Summarize); `kit.ts` holds the shared builders. Each platform branch starts with IFs on `$json.media`:
- **Single shapes** are one HTTP call (form-urlencoded, as before) into the shared `container ok` -> `started` -> wait -> status -> finished/processing -> publish -> permalink -> report chain. IG/Threads parent polling is **time based** (`started_ms` stamp per target, stop after ~290 s) instead of `$runIndex`, because targets of different shapes enter the loop in different runs and would share one counter. IG: Wait 10 s per check. Threads: Wait 30 s, then 10 s waits.
- **Carousel (IG/Threads)**: Split Out `media` (keeps target_id/caption) -> ONE HTTP node creating the child (JSON body; image or video chosen by expression) -> Set tags every response (target_id, caption, child_id or `FAILED`, type, error) -> Summarize (append, grouped by `target_id,caption` so two posts for the same account never mix) -> IF no `FAILED` -> Wait 10 s -> Split Out the child ids -> GET status per child -> Set -> Summarize -> IF all FINISHED (else IF some IN_PROGRESS, none ERROR/EXPIRED and `$runIndex` < 30 -> back to the Wait; else report failed) -> POST the CAROUSEL parent -> the common chain. Children are polled up to 30 x 10 s; plus the parent budget the worst case is ~10.5 min, under the 15 min stale-lease sweeper.
- **Facebook**: none -> `/feed`; 1 photo -> `/photos`; 1 video -> `/videos` (+ Set adding the `watch/?v=` permalink); 2+ photos -> Split Out -> `/photos published=false` per item -> Set -> Summarize -> `/feed` with `attached_media`; mixed -> Set with the mix error -> Report result.
- The reported `platform_container_id` is always the PARENT container (carousel / reel / Threads video), so `container-check.ts` (IG `status_code`, Threads `status`) works unchanged for retries. Failure reporting never throws when a node was not executed (`try/catch` expression helper).
- **Why one child node, not an IF + two nodes**: two branches feeding one Set make n8n run the Set (and the Summarize) once per branch, splitting a carousel into a "video group" and an "image group" and breaking order. Found with the live smoke test.
- Verified on the real n8n (1.123.x) with `scripts/n8n-template-smoke.ts` (all shapes, two carousels of the same account in one dispatch, failed child, ERROR status): the rendered JSON is accepted and activated by the API; expressions, item pairing (`$('Split targets').item` survives fan-out/fan-in), per-target grouping and ordering behave. Graph/Threads HTTP nodes and report nodes are replaced by canned Set nodes in that test, so nothing is published and no credential is used.


## 9. Audit fixes A (2026-12-11): behaviour changes

- **Template v5:** every node that POSTs to `/api/internal/results` (shared report + no-credential nodes, IG/Threads report ok/failed) has `retryOnFail`, `maxTries: 5`, `waitBetweenTries: 5000`. Graph call nodes are deliberately NOT retried (a retried publish could post twice). Reconcile re-renders existing workflows on the next dispatch (version 4 -> 5).
- **Results idempotency:** `applyResults` skips a result when a `publish_attempts` row already exists for the same `(target, n8n_execution_id)`, and the update is only applied to targets in `publishing`/`unknown`. A duplicate delivery (n8n retry) is therefore a no-op, `published` never regresses, and a late duplicate of an old execution cannot fail a retried attempt.
- **Callback auth:** `authenticateCallback` throws on DB errors; `/api/internal/{jobs,results}` answer 503 (n8n retries) instead of 401.
- **Scheduler heartbeat:** table `system_heartbeats` (service role only), RPC `record_heartbeat`. `/api/internal/dispatch` records OK after each completed cycle and the error when it throws. `trigger_dispatch()` records "Vault secrets missing" (and raises a WARNING). `getSchedulerHealth()` (`services/publishing/scheduler-health.ts`) = stale when no OK cycle for more than 5 minutes; shown on the Activity page.
- **Facebook video permission:** `publish_video` is requested; at connect `/me/permissions` is read and `social_accounts.metadata.can_publish_video` is stored (true/false, null = unknown or connected before this change). Existing accounts need a reconnect to gain the permission.
- **Retired credentials:** replaced/removed n8n credentials are stored in `retired_credential_ids` as `<id>@<epoch ms>` and deleted by the first reconcile after `N8N_RETIRED_CREDENTIAL_GRACE_SECONDS` (default 900; the longest publish execution polls ~5 min). They are not deleted on a timer: the next connect/disconnect/refresh/self-heal reconcile does it.
- **Uploads:** `finalizeMedia` reads the first 16 bytes through a 60 s signed URL with a Range request and checks JPEG `FF D8 FF` / MP4-MOV `ftyp` at offset 4 (mismatch: object removed, 400). Per-user quota `USER_STORAGE_QUOTA_BYTES` = 2 GiB over `post_media.size_bytes` (413 at upload-url and finalize).
- **post_media paths:** CHECK `post_media_storage_path_prefix` (`starts_with(storage_path, user_id || '/')`, created NOT VALID then validated when no legacy row violates it) plus the same condition in the insert/update RLS `WITH CHECK`.

## 10. Audit fixes B (2026-12-11): allowlist, alerts, missed window, account deletion

- **REMOVED 2026-12-12 (owner decision: anyone may sign up).** Migration `20261223000001_remove_signup_allowlist.sql` drops `allowed_emails` and `is_email_allowed`; `allowlist_signup` remains as an allow-all no-op so a still-enabled hosted hook cannot block sign-ups (disable the hook, then a later migration may drop it). The app checks, `ALLOWED_EMAILS`, `/login?error=not_invited` and the local hook config are gone. The paragraph below is historical.

- **Sign-up allowlist.** An email may sign in when it is in env `ALLOWED_EMAILS` (comma list) or in table `allowed_emails` (lower-case primary key, service role only, seeded empty, RPC `is_email_allowed`). Enforced (1) in the login action BEFORE `signInWithOtp` (error shown, no mail sent), (2) in `/auth/callback` (Facebook) and `/auth/confirm` (email) right after the session is created: `enforceAllowlist` signs out and redirects to `/login?error=not_invited`; nothing is deleted. A Facebook account without an email can never match. The check fails closed on a DB error (the env list still works). Defence in depth: Auth hook `public.allowlist_signup` (`before_user_created`, SECURITY DEFINER, executable by `supabase_auth_admin` only) refuses to CREATE users whose email is not in the TABLE (Postgres cannot read the app env, so when the hook is enabled add invited emails to the table too). The hook runs only on creation; users that already exist and are not allowlisted keep their current session and cannot sign in again through the app. Enabled locally in `supabase/config.jsonc`; admin-created users (tests) bypass it. Hosted: Dashboard > Authentication > Hooks > Before User Created > Postgres function `public.allowlist_signup`.
- **Alerts banner.** `getAlerts` inputs (user client, RLS): failed/unknown targets updated within 7 days, accounts in `needs_reconnect`, active Threads tokens expiring within 7 days, plus the scheduler heartbeat (`getSchedulerHealth`, service role). Pure evaluation in `src/lib/alerts.ts`; shown by `dashboard/alerts-banner.tsx` in the dashboard layout; sidebar badges on Posts and Accounts. "Dismiss" sets `profiles.alerts_ack_at = now()` (column grant + own-row RLS); an item is hidden when it became relevant at or before that time (token expiry: 7 days before it expires; scheduler: after the last OK cycle + 5 min).
- **E-mail alerts.** Events are recorded by triggers in the same transaction as the state change: `post_targets` -> failed/unknown and `social_accounts` -> needs_reconnect (which also covers a Threads refresh refused by the platform, an expired token and an invalid-token publish result) insert into `notification_outbox` (service role only; payload = whitelisted display fields, never tokens). Senders run at the end of `/api/internal/dispatch` (every minute) and `/api/internal/cron/refresh-tokens`: `claim_notification_batches` drops events older than 24 h, with 8 failed attempts, or of users with `profiles.email_alerts = false`, then leases (5 min, SKIP LOCKED) the pending rows of users that did not get a digest in the last 15 minutes; one digest mail per user (recipient = auth email); `finish_notifications` marks sent or backs off 1, 2, 4 ... 60 min. Transport: `nodemailer` over SMTP (`SMTP_HOST/PORT/USER/PASS/FROM`); when unset nothing is claimed or sent and one info line is logged per process. Toggle in Settings (default on).
- **Missed window.** `claim_due_targets` (migration 20261219000003) fails pending targets whose `due_at` is more than 6 hours in the past (message "Missed its scheduled time by more than 6 hours (scheduler was unavailable). Retry to publish now.", a `publish_attempts` failed row, post status recomputed in the same transaction, outcome `missed`; the cycle summary has `missed`). Retry (`retry_targets`) sets `due_at = now()`, so a retry publishes immediately. The failed transition raises the normal alert.
- **Delete my account.** Settings > Delete account (AlertDialog, type DELETE). `deleteAccountWith`: (1) n8n: deactivate + delete the user's workflow and every credential id recorded in the user's own `n8n_workflows` / `n8n_credentials` / `retired_credential_ids` rows (404 = already gone); a failure aborts before anything else is deleted, so a re-run finishes; if the user has n8n resources but n8n is not configured nothing is deleted; (2) storage objects under `{user_id}/` in `post-media`; (3) RPC `delete_user_data` (service role only; order respects the NO ACTION FK post_targets -> social_accounts); (4) Auth `deleteUser`; then the cookie is cleared and the user lands on `/login?deleted=1`. Meta grants are not revoked by the app (the user can remove the app in Facebook settings). The long-lived Facebook user token kept only for place search (`meta_user_tokens`, section 12) is deleted by `delete_user_data`.

## 11. Audit fixes C (2026-12-11): AI assistant, duplicate, search, stats, calendar views

- **AI caption assistant.** An AI (Sparkles) icon button sits inside the top-right corner of every caption box (base caption and each per-platform override). It opens one popover anchored to that button (below md: the same panel in a bottom sheet) containing the options and the suggestions: Improve, Shorter, Casual, Professional, Adapt (per-platform boxes, or the base box when exactly one platform is selected), Hashtags, Translate (Tiếng Việt / English quick picks and a free language input), Write from brief (brief textarea), then the results. One-click options run immediately. Each suggestion shows caption/hashtags/note, character counts against the platform limits (`charStat`, `validateCaption`) and buttons "Use this" (replaces the box; for hashtags "Add hashtags" appends, skipping tags already present) and "Copy". Applying closes the popover, returns focus to the textarea and shows "Applied · Undo" under the box (one-step undo, hidden once the text is edited further). Results are kept per box while the popover is reopened until a new action or until the caption changes significantly (`isStale`); only one popover is open at a time; results are announced in an `aria-live` region inside the popover. The right column is the preview only. State: `AssistProvider`/`useAssist` (`posts/assist-context.tsx`) over a pure reducer and helpers in `src/lib/ai/assist-ui.ts` (unit-tested); component `assist-field.tsx` (`AssistField`, `AppliedBar`); `ui/popover.tsx`. Server action `assistAction` (`posts/ai-actions.ts`) resolves the session user, then `assistForUser` (`services/ai/assist.server.ts`) -> `runAssist` (`services/ai/assist.ts`, dependency-injected client + usage store, unit-tested with a mocked SDK). Pure parts (zod input schema with length caps, prompts, limits, messages) are in `src/lib/ai/assist.ts`.
  - **Provider (changed 2026-12-12 at owner request; Anthropic was replaced):** OpenRouter through the official `openai` npm SDK (OpenAI-compatible API, `baseURL https://openrouter.ai/api/v1`, 30 s timeout, 1 SDK retry, headers `X-Title: Social Publisher` and `HTTP-Referer: APP_BASE_URL`). No Vercel AI Gateway / AI SDK. Server-only.
  - **Models:** default `google/gemini-2.5-flash-lite` (about $0.10 / $0.40 per 1M input/output tokens, roughly $0.0002 per request: cheapest model that reliably follows strict JSON schemas and handles multilingual captions). OpenRouter fallback routing (`models: [primary, ...fallbacks]`) with defaults `qwen/qwen3.5-flash-02-23` and `openai/gpt-5-nano`. Env `AI_MODEL` and `AI_FALLBACK_MODELS` (comma list) override. `max_tokens` 1200.
  - **Request:** `client.chat.completions.create({ model, messages: [system, user], response_format: { type: "json_schema", json_schema: { name: "caption_suggestions", strict: true, schema } }, max_tokens })` plus OpenRouter-only fields `models` and `provider: { require_parameters: true, data_collection: "deny" }` (typed `OpenRouterExtras`, spread into the params so no cast or `any` is needed). The JSON Schema is generated from the zod output schema with `z.toJSONSchema` (draft-7, `minItems`/`maxItems` removed because strict mode providers reject them; the server validates with zod and slices to 3).
  - **Output handling:** `choices[0].message.content` is parsed as JSON and validated with zod; invalid JSON or schema -> "The AI returned an unexpected answer. Try again." `message.refusal` or `finish_reason: content_filter` -> refusal message; `finish_reason: length` -> "ran out of room".
  - **Errors:** typed chain (APIConnectionTimeoutError, RateLimitError, AuthenticationError/PermissionDeniedError, BadRequestError, status 402 -> "AI credits exhausted", 502/503/529 busy, other) -> friendly text; the raw error is logged redacted (status, class, model; never the key).
  - **Prompt:** stable system prompt first, then the owner's optional brand voice (Settings, `user_config.config.brand_voice`, max 1000 chars) last; the user message states the task first and puts caption/brief text in `<caption_text>` / `<brief>` blocks that the system prompt declares untrusted data (delimiter tags inside user text are stripped).
  - **Output language (2026-12-12):** the owner writes Vietnamese, so the language is explicit. Setting `user_config.config.ai_language` = `auto` (default, key absent) | `vi` | `en` (Settings > AI output language). Resolution (`resolveOutputLanguage`, `src/lib/ai/language.ts`): vi/en wins; `auto` -> `detectLanguage(text)` (the brief for generate) -> if unknown, Vietnamese. `detectLanguage` is a pure, dependency-free heuristic: Vietnamese when the text (URLs and @mentions removed, hashtags only if the prose says nothing) has at least 2 Vietnamese-only letters (ă ơ ư đ, Latin Extended Additional such as ạ ả ế ộ) or 1 plus 2 shared accented letters; English when Latin-only, at least 20 letters and 5 words with at least 3 distinct English stop words and a 20% stop-word ratio; otherwise null (short text, no-diacritic Vietnamese, other scripts). Every `<task>` block ends with an explicit language line ("Write every suggestion (caption, hashtags and note) in Vietnamese (tiếng Việt)..."); translate ends with its own target language (also for the note); the system prompt repeats the rule. **Verification + retry:** after parsing (not for translate), if most non-empty captions (hashtag words for the hashtags action) detect as the opposite language, `runAssist` retries once with a firm "your previous answer was not in X" line, taking its own `ai_usage_reserve` slot and usage row (tokens of both calls are logged and summed in the result). If the retry is still wrong, or no slot is left, the suggestions are returned with `notice` (`AI_MESSAGES.wrongLanguage`). Null detections never trigger a retry. Cost: at most 2 requests per click, both counted against the 30/hour limit.
  - **Key and rate limit:** env `OPENROUTER_API_KEY` (server only, optional). Unset -> the panel says "AI assistant is not configured" and no request is made. Table `ai_usage(id, user_id, created_at, action, input_tokens, output_tokens, model)` (`model` added by migration 20261221000001), RLS on, no policies, service role only; RPC `ai_usage_reserve(user, action, limit)` takes a per-user advisory lock, prunes rows older than 90 days, counts the last hour and inserts or returns null (30 per hour, `AI_HOURLY_LIMIT`). Prompt/completion tokens and the model that actually answered are written after the call and logged (`[ai] action ok model= in= out=`). Failed calls still count.
  - **Data sent to OpenRouter (and the routed model provider):** the system prompt, the brand voice (if set), and for generate the brief, for the other actions the caption text in the box (the base caption when a per-platform box is empty), the chosen platform/tone/language. `provider.data_collection: "deny"` restricts routing to providers that do not store or train on prompts. No media, account names, tokens, emails or other posts. Nothing is stored by the app except action + token counts + model.
- **Duplicate post** (`services/publishing/duplicate.ts`, `duplicatePostAction`): new draft with caption, title, per-platform overrides, still-active accounts (others are skipped and reported) and media. Each storage object is copied to a new `{user_id}/{uuid}.ext` path and gets its own unattached `post_media` row, which `createDraft` attaches; failures roll back copied objects/rows; the storage quota is checked first. Offered on the post detail page and in the Posts row menu.
- **Search + filters.** Posts: `q` (title/caption), status tabs, platform tabs (aliased inner embed `platform_match:post_targets!inner`, so the listed targets are not trimmed), `field=created|scheduled` with `from`/`to`. History: `q` on the post title/caption (`or` on `post_targets.posts` with `posts!inner`), outcome/platform tabs, `from`/`to` on `started_at`. Text is escaped (`escapeLike`) and double-quoted for PostgREST `or=` (`src/lib/search.ts`), so `%`, `_`, commas, quotes and parentheses match literally. **Time zones:** `from`/`to` are calendar days in the browser's zone; the filter form adds the IANA zone as `tz` and the server converts the inclusive range to a half-open UTC range (`dateRangeToUtc`, DST-safe). Without JS or `tz` it is UTC. Pagination and tabs keep all params. Indexes (migration 20261220000001): `publish_attempts(user_id, started_at desc)`, `posts(user_id, scheduled_at desc) where not null`. No pg_trgm: ilike with a 50-row page over one user's rows is enough.
- **Per-platform stats** (Overview "By platform"): last 30 days of `publish_attempts` joined to `post_targets.platform` through the RLS client (limit 5000), counted per attempt: published = outcome success, failed, unknown shown beside failed, success rate = published / (published + failed), "No data" when 0; plus an overall row. CSS-width bar, no chart library.
- **Calendar views:** `/dashboard/calendar?view=month|week|day&date=YYYY-MM-DD` (month keeps `?month=`). Week = 7 columns sorted by time (agenda list below md), Day = time-ordered list. Helpers `parseView/parseDay/shiftDay/weekStart/weekDays/daysQueryRange` in `src/lib/calendar.ts`. Entries are bucketed in the browser zone; "today" in the nav is computed on the server in UTC.
- **Facebook video hint:** `src/lib/accounts.ts` + Notice in the composer and a line on the Accounts page; server action results append a non-blocking warning (`videoPublishWarning`).

## 12. Location tagging (2026-12-12, template v6)

A post can carry one Facebook "location page" (id + display name) shown as "is at <place>" on Facebook and as the place under the account name on Instagram.

### Platform facts relied on (Meta docs, checked 2026-12-12 by the owner; the URLs below were NOT re-fetched while implementing, verify them if a call misbehaves)
| Fact | Source |
|---|---|
| Place search: `GET https://graph.facebook.com/<ver>/pages/search?q=<text>&fields=id,name,location,link` needs a **user** access token (a logged-in app user); an app token would need "Page Public Metadata Access", which this app does not have. Only results that have `location` data are location pages and are kept. `/search?type=place` is deprecated. | https://developers.facebook.com/docs/graph-api/reference/pages-search/ |
| Facebook: `place=<location page id>` on `POST /{page-id}/feed` (text, and the multi-photo feed with `attached_media`) and on `POST /{page-id}/photos`. | https://developers.facebook.com/docs/graph-api/reference/page/feed/ , https://developers.facebook.com/docs/graph-api/reference/page/photos/ |
| Instagram: `location_id=<location page id>` on `POST /{ig-user-id}/media` for a single image, a REELS container and the CAROUSEL parent container; **not** on carousel children. An invalid id fails with `INSTAGRAM_PLATFORM_API__INVALID_LOCATION_ID`. | https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing |
| Threads: location tagging needs the `threads_location_tagging` permission; with standard access the search returns "Menlo Park" whatever the query. **Not supported in this app**: Threads targets always publish without a location and the composer says so. | https://developers.facebook.com/docs/threads/posts |

**Facebook video limitation:** `place` on `POST /{page-id}/videos` is NOT verified in the docs, so it is never sent. A single Facebook video publishes without the location and the composer shows "not on Facebook videos". Instagram videos (Reels, carousel videos) are tagged.

### Storage
Migration `20261222000001_location_tagging.sql`:
- `posts.location_id text` (CHECK `^[0-9]{1,24}$`) and `posts.location_name text` (CHECK 1..200 chars; it holds the chip label, e.g. `Thành phố Hồ Chí Minh · Ho Chi Minh City, Vietnam`); both or neither (`posts_location_pair`).
- `save_post` gets two trailing optional parameters `p_location_id`, `p_location_name`. The old 10-argument `uuid[]` signature is dropped (an overload that only adds defaulted parameters would make calls ambiguous); the legacy single-media wrapper keeps working and an older deployed app simply never sets a location. A half-filled pair is stored as no location. SECURITY DEFINER, `search_path = ''`, service role only, optimistic lock unchanged. Duplicate copies the location; schedule/reschedule do not touch it.
- `meta_user_tokens(user_id pk, token_enc, key_version, expires_at, updated_at)`: RLS on, **no policies, no grants to anon/authenticated** (service role only). `delete_user_data` removes it; `reencryptAll` / `pnpm secrets:reencrypt` re-encrypts it (aad `meta-user-token:<user_id>`).

### Search and token fallback
- Route `GET /api/places/search?q=&account=<facebook account id>` (signed-in users; `q` 2..80 chars via zod) -> `{ places: [{id, name, city, country, street}] }` (max 8) or `{ error: "reconnect" | "unavailable" | "rate_limited" | "not_configured" }` (409 / 502 / 429 / 503). Per-user limit 60/min and a 5 min per-query cache, both in memory (per serverless instance, best effort). Code: `services/meta/places.server.ts`, pure logic in `services/meta/place-search.ts`, Graph call `createGraphClient().searchPlaces`.
- **Token order:** the selected Facebook Page's Page token first; when Meta rejects it for permission/OAuth reasons (codes 190, 10, 100, 200-299, or 401/403) the stored long-lived Facebook **user** token is tried. The kind that worked last is remembered per user in memory (`lastWorked`) so the next call starts with it. Rate limits, 5xx and network errors do not trigger the fallback ("unavailable"). When no token works or none exists the API answers `reconnect` and the UI says "Reconnect Facebook to enable location search".
- The user token is stored at Facebook connect (`/api/social/facebook/callback`, from the `fb_exchange_token` response; `expires_in` kept as `expires_at`; a storage failure never blocks connecting), encrypted with the keyring (`key_version`). It is used ONLY here: never in dispatch payloads, never logged. The token travels in the `Authorization` header of the search request, not in the URL.
- Which path works in production (Page token vs user token) is not known until the owner tries it; see PROGRESS.md.

### Dispatch payload and n8n template v6
- `claimDispatch` adds `location_id` per target through `locationIdForTarget` (`src/lib/location.ts`): Facebook (all shapes except a single video) and Instagram (all shapes) get the post's `location_id`; Threads and Facebook videos get `null`.
- The template adds the parameter **to the URL, only when present**: `=https://graph.facebook.com/<ver>/<id>/feed{{ $('Split targets').item.json.location_id ? '?place=' + encodeURIComponent(...) : '' }}`. Reason: verified live on n8n 1.123.x that the HTTP node's key/value body ALWAYS sends the parameter (`place=` with an empty value, or an empty name), so it cannot be made optional there; an expression in the URL leaves it out completely (verified with a real HTTP node against an echo service: `?place=<id>` present when set, absent when empty, form body unchanged). Graph reads query-string parameters on POST. The id comes from the "Split targets" item (Summarize/Split Out drop the field).
- Nodes with `place`: Facebook "Post to ..." (`/feed`), "Photo to ..." (`/photos`), "FB feed ..." (multi-photo `/feed`). With `location_id`: "IG container image / reel / carousel". Never: FB `/videos`, the unpublished photo uploads, IG carousel children, any Threads node, status/publish nodes.
- Errors: `normalizeError` maps invalid-location responses (`INVALID_LOCATION_ID`, "invalid ... place/location", with `error_user_msg` considered) to "Instagram rejected the location. Pick another place or remove it." (Facebook: "Facebook rejected the location. ..."). Facebook's exact error text for a bad `place` is not documented, so that match is a heuristic.
- Verified with `scripts/n8n-template-smoke.ts` (zz-test resources only, deleted afterwards): the real render is accepted and activated, and URLs/params per shape are asserted with and without a location.

## 13. Internationalisation (2026-12-12)
`next-intl` without URL routing. Locale = `NEXT_LOCALE` cookie, else `Accept-Language`, else `en` (`src/i18n/config.ts`); `src/i18n/request.ts` loads `messages/{en,vi}.json`. The switcher (`components/language-switcher.tsx`) calls the `setLocale` server action and refreshes. English service messages are translated at the boundary by `src/i18n/server-messages.ts` (rules table); stored/DB text, n8n payloads and emails stay English. Formatting helpers in `src/i18n/format.ts`. See PROGRESS.md for how to add a string.

## 14. Caption writing helpers (2026-12-12)
- **Snippets table** `public.caption_snippets` (migration `20261224000001`): per-user, owner-only RLS through the user's own client (no service role). `kind` is `snippet` or `hashtags`; names are unique per (user, kind, lower(name)); a BEFORE INSERT trigger caps a user at 100 rows (advisory lock so concurrent inserts cannot overshoot). `delete_user_data` removes the rows (the FK also cascades).
- **Server actions** (`posts/snippet-actions.ts`): list / create / update / delete / mark used (read-then-increment of the user's own row) and `getTagSuggestionsAction` (top 200 hashtags and 100 @mentions with counts from `posts.caption`, `post_targets.caption_override` and hashtag-group bodies; RLS limits every read to the caller). Errors are codes (`notSignedIn`, `invalid`, `duplicate`, `limit`, `notFound`, `failed`) translated in the UI.
- **Tag helpers** (`src/lib/tags.ts`, pure): Unicode-aware `#hashtag` regex (letters, marks, digits, underscore; NFC first so decomposed Vietnamese matches), `@[A-Za-z0-9._]+` mentions (not e-mail addresses), `foldForMatch` (NFD, strip marks, d-bar to d, lower-case; used for matching only, the original spelling is inserted), `tokenAtCaret`, `highlightSegments`, `planSnippetInsert` (hashtag-group de-duplication and separators).
- **Caption box** (`posts/caption-textarea.tsx`): a mirror div (same font, padding, wrapping, `scrollbar-gutter: stable`) sits in normal flow and sizes the box (min 5 lines, max 60vh); the real textarea is absolutely positioned over it with transparent text, so auto-grow, caret, selection and scroll stay aligned (scroll is copied on `scroll`). Suggestions appear below the box (caret coordinates are not computed). IME: nothing writes the value during composition; inserts use `execCommand("insertText")` (`src/lib/dom-text.ts`) so undo and React's `onChange` see a normal edit.
- **Composer behaviour:** Ctrl/Cmd+Enter calls `form.requestSubmit(<Save draft button>)`; dirty tracking compares a snapshot of the editable state with the snapshot at load / last saved version; `useUnsavedGuard` adds `beforeunload` and a capture-phase document click listener (the App Router has no route-change events; `Link.onNavigate` only covers one link) that opens an AlertDialog for internal links. Browser Back/Forward cannot be intercepted.
- **Line breaks:** the form posts CRLF; `normalizeNewlines` converts to LF in `composerAction` (caption and overrides). Only leading/trailing whitespace is trimmed (existing behaviour); inner blank lines are stored, returned by `claim_dispatch` and passed to Graph by n8n expressions that reference `$json.caption` unchanged.

