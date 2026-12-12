# Product + Technical Audit

**Status update 2026-12-11 (Audit fixes A):** items marked FIXED below were implemented after the audit (see docs/PROGRESS.md, "Audit fixes A"). Items marked FIXED (B) were implemented in **Audit fixes B** (owner-approved: sign-up allowlist, alerts banner + email, 6 h missed-window cutoff, delete my account). Items marked FIXED (C) were implemented in **Audit fixes C** (owner-approved: AI caption assistant, duplicate post, search + filters, per-platform stats, week/day calendar, Facebook video reconnect hint). Everything else is as originally audited.

Note 2026-12-12: the AI caption assistant (FIXED C) no longer uses Anthropic; it was replaced by OpenRouter via the `openai` SDK at owner request (see architecture.md section 11). Mentions of the earlier provider below are historical.

Date: 2026-12-11. Read-only audit (no code, migration or config changed; only this file was created).
Method: code trace UI -> server action/route -> service -> DB/RPC -> n8n template -> callback; local checks run; Meta docs fetched 2026-12-11.
Legend: Status = COMPLETE / PARTIAL / MISSING / BROKEN / NOT APPLICABLE (N/A). Impact H/M/L. Priority P0 (security, data loss, core publishing broken) to P3 (future).
"Unverified" = could not be confirmed from code or tests (no browser, no production access, no real Meta calls).

Ground rules from the owner (audited against, not re-litigated): personal, non-commercial; Meta app in Development mode (Testers, no App Review); passwordless auth; per-user tenancy (no teams); one n8n workflow per user via reconcile; Supabase is the source of truth.

---

## 1. Executive summary

- Overall health: good for a personal tool. Strong foundations: per-user RLS on every table with column-level grants, SECURITY DEFINER RPCs that are service-role only with `search_path=''`, AES-GCM token encryption with AAD, per-user callback secrets, atomic claim (`claim_dispatch`), optimistic locking, retry-time container check against duplicate IG/Threads posts, redaction on every log/error sink. `tsc` clean, lint 0 errors, 156 unit tests and 43 RLS tests pass, `pnpm audit --prod` clean, no `any` in `src/`.
- No P0 found (no secret leakage, no cross-tenant path, no data-loss bug confirmed). `.pem`/deploy key files in the repo root are gitignored and untracked.
- Top risks (P1):
  1. Facebook video posts likely fail: `publish_video` is not requested anywhere (`src/services/meta/graph.ts:19-26`). Meta's Pages posts doc lists it as required for video. Not yet production-verified.
  2. A lost n8n -> app result callback leaves a published post as `unknown` after 15 min; the n8n report nodes have no `retryOnFail`. The user may then press "Retry anyway" and create a duplicate.
  3. 5 of 86 integration tests fail locally (3 files). CI runs them, so the pipeline is probably red or was not re-run after template v4.
  4. Nothing tells the owner when something breaks: no notification (email/in-app), no dead-man check on the pg_cron dispatcher, Sentry off. Scheduled posts can silently never go out.
- Notable gaps vs the brief: no media library/reuse, no duplicate-post, no autosave, no analytics, no account deletion, no AI, no search, no week/day calendar. Several are intentionally out of scope (see section 2).
- Surprises: see the end of this file (hashtags column unused; `business_management` over-requested; open sign-up via magic link; local-vs-CI test drift).

---

## 2. Feature inventory

### A. Auth and users

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Login (Facebook + magic link) | COMPLETE | `src/app/(auth)/login/actions.ts`, `src/app/auth/callback/route.ts`, `src/app/auth/confirm/route.ts` (token_hash verifyOtp, `safeNextPath`) | Verified in production per PROGRESS | - | - | - | - |
| Logout | COMPLETE | `src/app/auth/logout/route.ts` (POST) | No CSRF token; SameSite=Lax cookies make cross-site logout POST ineffective | L | P3 | none | - |
| Session + protected routes | COMPLETE | `src/proxy.ts`, `src/lib/supabase/proxy.ts:35-48` (getUser, not getSession; gate on `/dashboard`), `dashboard/layout.tsx` re-checks | Proxy gates only `/dashboard`; every `/api/*` handler does its own auth (verified: media, social, internal) | L | - | Keep the rule "every route authenticates itself" | - |
| Password rejection | COMPLETE | `reject_password_sessions` (migration 20261216), `src/lib/auth/amr.ts`, proxy signOut | Hook enabled in prod per PROGRESS (not verifiable here). `supabase/config.jsonc` has no hook entry for local (local relies on proxy defence) | L | P3 | Add the hook to config.jsonc so local/CI matches prod | one config block |
| Registration | COMPLETE (by design) | first login creates user; `handle_new_user` trigger | `enable_signup: true` + magic link means ANY email can create an account and make the app send mail through the Gmail SMTP. Harm is capped (connecting Meta needs Tester status) but it is an open door | M | P2 | OWNER DECISION: restrict sign-up (before-user-created hook with an email allowlist) **FIXED (B)**: `allowed_emails` + `ALLOWED_EMAILS` env, enforced in the login action and both auth callbacks, plus the `public.allowlist_signup` Auth hook (owner enables it on hosted) | pg function + hook config, S |
| Password reset | N/A | passwordless by design | - | - | - | - | - |
| Profile | PARTIAL | `settings/actions.ts`, `profile-form.tsx`; column grant only `full_name` | `profiles.email` is never re-synced when the auth email changes (no email-change UI anyway) | L | P3 | ignore | - |
| Account deletion | MISSING | no code path; grep for deleteUser = none | Deleting an auth user cascades rows but leaves: the user's active n8n workflow + credentials holding live page tokens, and storage objects (the 24 h orphan cleanup eventually removes objects) | M | P2 | Add "Delete account": reconcile to zero accounts, delete n8n workflow + credentials, `auth.admin.deleteUser`, purge storage prefix **FIXED (B)**: Settings > Delete account (type DELETE) | service fn + settings danger zone, M |
| RLS / tenant isolation | COMPLETE | migrations 02, 06 (grant narrowing); `tests/rls/*` (43 pass) | Residual: `post_media` insert/update policy does not constrain `storage_path` to the caller's prefix (a user could point a row at another user's object path; needs a guessable UUID path, so low). `posts.status` no longer user-writable (good) | L | P2 | `check (storage_path like user_id::text || '/%')` on post_media | 1 migration, S |

### B. Social accounts

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Facebook connect + Page selection | COMPLETE | `api/social/facebook/{connect,callback}`, `connect/facebook/page.tsx`, `social/connect-sessions.ts` (encrypted, 15 min, AAD) | - | - | - | - | - |
| OAuth state / CSRF | COMPLETE | `services/meta/oauth-state.ts` (random 24 B, httpOnly, bound to user id, timingSafeEqual, 10 min), same for Threads | - | - | - | - | - |
| Scopes | PARTIAL | `graph.ts:19-26` | **FIXED (72d9d8f):** `publish_video` added. `business_management` is KEPT on purpose (owner decision: Pages owned by a Business Manager need it); the earlier suggestion to drop it is withdrawn. `pages_read_user_engagement` listed in Meta doc for Page posting is also absent. If `META_CONNECT_CONFIG_ID` is used, the scopes live in the Meta config, so change BOTH | H | P1 | Add `publish_video` (done); keep `business_management`; update the Login Configuration (owner, Meta dashboard) | edit constant + Meta dashboard, S, external setup |
| Instagram discovery | COMPLETE | `listPages` field `instagram_business_account`, `getInstagramProfile` | Profile fields call is from "prior knowledge" (docs 404 in an earlier session); degrades to nulls | L | P3 | - | - |
| Threads OAuth | COMPLETE | `threads/threads.ts`, `api/social/threads/*`; state cookie; short -> long-lived exchange | - | - | - | - | - |
| Token encryption | COMPLETE | `lib/security/secret-box.ts` (AES-256-GCM, versioned, AAD `social-account:<id>`), `crypto.ts` | Key rotation is supported by the format but `crypto.ts` loads only the CURRENT key, so rotating would break decryption of old rows until a re-encrypt script exists | M | P2 | Allow `TOKEN_ENCRYPTION_KEYS_PREV` + a re-encrypt script | S |
| Threads refresh cron | COMPLETE (unverified in prod) | `threads/refresh.ts`, `vercel.json` (daily 03:00 UTC), `cron/refresh-tokens/route.ts` | First real refresh is ~53 days after connect. Cron failing for >7 days = silent expiry | M | P2 | Alert (see I) | - |
| Expiry / revocation detection | PARTIAL | Graph 190 -> `needs_reconnect` in `results.ts:55-58`; Threads expiry in refresh | Facebook/IG Page tokens are never proactively checked (`token_expires_at` is null for them; no `debug_token` job). Revocation is found only when a publish fails, which for a scheduled post means a missed post | M | P2 | Daily job: `GET /me?fields=id` (or debug_token) per FB account; mark needs_reconnect + notify | reuse refresh cron pattern, M |
| Disconnect / reconnect | COMPLETE | `social/accounts.ts` (drops secret, status disconnected, linked IG too, reconcile removes branch/credential) | Disconnect does not revoke the grant at Meta (only local) | L | P3 | optional `DELETE /me/permissions` | - |
| Meta data-deletion callback for the Page app | N/A (Dev mode) | Threads has uninstall/delete callbacks (`signed-request.ts`, HMAC verified, timingSafeEqual); the Facebook/IG app has none | Required only to go live | - | - | Owner decision if the app ever leaves Dev mode | - |
| Multiple accounts | COMPLETE | unique (user, platform, platform_account_id); Switch branch per account in template | - | - | - | - | - |
| Permission validation | PARTIAL | `tasks` stored in metadata but never checked | A Page where the user lacks `CREATE_CONTENT` connects fine and fails at publish | L | P3 | Warn at selection if `tasks` lacks CREATE_CONTENT | S |

### C. Posts

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Create / edit / delete / draft | COMPLETE | `posts/actions.ts`, `services/publishing/drafts.ts`, RPC `save_post`, `delete_post` | Posts in `failed/published/cancelled` cannot be edited (by design) | - | - | - | - |
| Duplicate post / reuse as new | MISSING | no action | A failed or old post must be retyped | M | P2 | "Duplicate" action creating a draft with same caption, overrides, accounts, media copy/reference | service fn + button, S-M |
| Media upload images + video | COMPLETE (not browser-verified) | `api/media/*`, `services/media/media.ts`, `lib/validation/media.ts`; JPEG/MP4/MOV, 8/50 MB; browser conversion `lib/media/client-image.ts` | Mimetype checked is the storage metadata (client-declared Content-Type), no magic-byte check; no per-user quota/rate limit | L | P2 | Sniff first bytes server-side at finalize; cap rows/bytes per user | S |
| Multiple media (order) | COMPLETE | `set_post_media` RPC (max 10, owner-checked), composer `media-manager.tsx` | App cap 10 vs platform 20 (deliberate) | - | - | - | - |
| Per-platform captions | COMPLETE | `caption_override` + `effectiveCaption`; mirrors `claim_dispatch` coalesce | - | - | - | - | - |
| Per-platform media config | MISSING | one media set per post | Cannot send different media to IG vs FB | L | P3 | skip | - |
| Char limits / hashtags | COMPLETE | `lib/validation/caption.ts` (IG 2200, 30 tags; Threads 500 with emoji byte length per Meta doc; generic 5000) | FB's real limit (63,206) not modeled; fine | - | - | - | - |
| `posts.hashtags` column | BROKEN (dead) | `types/database.ts`, grant `(title, hashtags)`; never written/read by the UI | Dead schema surface | L | P3 | drop column or use it | - |
| Links | PARTIAL | plain text in caption; no link-preview or `link` param | OK for personal use | L | P3 | - | - |
| Preview | COMPLETE | `composer-preview.tsx` | - | - | - | - | - |
| Draft autosave | MISSING | explicit "Save draft" only | Browser crash loses a long caption | L | P3 | debounce save via the existing optimistic lock | M |
| Validation before schedule | COMPLETE | `validateInputForPublish` runs before save; `validateStoredPost` before publish/schedule; media-set rules | IG Reel aspect/codec/size not validated; FB video container/codec not validated | M | P2 | Add 9:16..1.91:1 warnings; check H.264/AAC via browser metadata is not possible, so surface platform error text | S |

### D. Platform publishing: see section 3 for the matrix.

### E. Scheduling and calendar

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Timezone handling | COMPLETE | browser local datetime -> UTC ISO (`lib/validation/schedule.ts`); `posts.timezone` informational; `LocalTime` client rendering | DST: local-time constructor rejects non-existent times via round-trip check; ambiguous fall-back hour resolves to the first occurrence. Acceptable | L | P3 | - | - |
| Date validation | COMPLETE | UI 2 min..60 days; server 30 s slack; RPC re-checks (`past`, `too_far`) | - | - | - | - | - |
| Month view | COMPLETE | `dashboard/calendar/*`, `lib/calendar.ts` (UTC grid, widened query window, 500 row cap) | "Current month" is computed in UTC on the server, so around month end it can differ from the browser's | L | P3 | pass month from client | - |
| Week/day views, drag-reschedule | MISSING | month grid + agenda only | - | L | P3 | optional | - |
| Reschedule / unschedule / cancel / publish now | COMPLETE | `reschedule-form.tsx`, RPCs `schedule_post`, `unschedule_post`, `cancel_scheduled_post`, `publish_draft`; all re-check `locked` against the dispatcher | - | - | - | - | - |
| Missed windows | PARTIAL | `claim_due_targets` claims every `due_at <= now()` with no upper bound | After an outage a post from days ago publishes late with no warning | M | P2 | Cutoff (e.g. >6 h late -> mark failed "missed window", user retries) **FIXED (B)** in `claim_due_targets` (migration 20261219000003) | add condition + message in RPC, S |
| Dispatcher health | PARTIAL | pg_cron every minute -> `trigger_dispatch()` (returns null silently when Vault secrets are missing) | No heartbeat: if pg_net/Vault/Vercel is down, nothing alerts | H | P1 | Record last successful cycle in a table; show on Activity; email if >10 min stale with due posts | S-M |

### F. Publishing engine and n8n

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Job persistence | COMPLETE | `post_targets` state machine; `publish_attempts` | - | - | - | - | - |
| Webhook auth (app -> n8n) | COMPLETE | n8n Webhook headerAuth credential per user, random 32 B, `dispatch.ts:call()` | Webhook is public through Caddy by design; no replay protection needed (body is only dispatch_id, claim is atomic) | L | - | - | - |
| Callback auth (n8n -> app) | COMPLETE | `internal-auth.ts` (bearer -> sha256 -> `n8n_workflow_secrets`), user id never from the body | A DB error in the lookup is swallowed (`adminError` not thrown) so n8n sees 401 instead of 5xx | L | P3 | throw so n8n sees 500 | XS |
| Payload validation | COMPLETE | zod `internal.ts` (uuid, enums, url, max sizes, <=100 results) | - | - | - | - | - |
| Claim idempotency | COMPLETE | `claim_dispatch` (`queued -> publishing`, repeat returns []); integration tests assert it | - | - | - | - | - |
| Results validation / transitions | COMPLETE | `results.ts` accepts only `publishing`/`unknown` for caller's own targets; replay ignored | Not transactional across target update + attempt insert + recompute (crash between leaves stale post status; next recompute heals) | L | P3 | wrap in one RPC | M |
| Duplicate webhook deliveries | COMPLETE | second claim empty; results replay `applied:false` | - | - | - | - | - |
| Result-callback reliability | BROKEN (gap) | `template/base.ts` reportResultNode, `kit.ts` report: only `onError: continueRegularOutput`; grep `retryOnFail` = none | One transient 5xx/timeout from Vercel loses the result; target becomes `unknown` after 15 min although published; "Retry anyway" can duplicate (FB has no container check) | H | P1 | Set `retryOnFail: true, maxTries: 5, waitBetweenTries: 5000` on both report nodes and all "report failed" nodes; bump TEMPLATE_VERSION to 5 | edit kit.report/base.ts, S |
| Credentials rotated during in-flight runs | PARTIAL | `reconcile-core.ts` deletes retired credentials right after the PUT | An execution waiting (up to ~5 min) when a token refresh/reconnect happens may fail to resolve its deleted credential and never report | L | P2 | Delete retired credentials only after N minutes (next reconcile). **FIXED (2fc2a7e)**, 15 min default | S |
| Recovery | COMPLETE | `sweep_stuck_targets` (15 min, called by dispatcher and on posts page load), retry/mark published/cancel | Page-view side effect: the posts list/detail issue a write on load | L | P3 | drop now that cron sweeps | XS |
| Self-heal / versioning | COMPLETE | `dispatchToN8n` reconciles on stale template, last error, 404 | Reconcile runs inline in the user's request (can be slow) | L | P3 | - | - |
| Logs / secrets in logs | COMPLETE | `lib/log.ts` + `redact.ts`; Sentry redaction; no `console.*` in `src/` outside the wrapper | n8n execution data (14 days) contains signed media URLs (1 h validity) and captions | L | P3 | accept | - |
| Dead-letter | PARTIAL | failed/unknown + manual retry | No automatic backoff retry (IG quota, rate limit) | M | P2 | Auto-retry once after N min for rate-limit errors | M |

### G. History and monitoring

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Posts list + status filter + pagination | COMPLETE | `posts/page.tsx` | No search, no date or platform filter | M | P2 | `ilike` on caption + platform/date params | S |
| Publishing history | COMPLETE | `history/page.tsx` (outcome + platform filters, 50/page) | No date filter or search; no index on `publish_attempts(user_id, started_at desc)` | L | P2 | add filters + index | S |
| External URLs | PARTIAL | `platform_post_url` shown (`posts/[id]/page.tsx:124`) | IG/Threads permalink fetched; FB uses constructed `facebook.com/<post_id>`; container-check path leaves URL empty | L | P3 | - | - |
| Retry actions | COMPLETE | `transitions.ts`; container check; hold window | - | - | - | - | - |
| Activity page | COMPLETE | workflow status, account health | - | - | - | - | - |

### H. Media library

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Storage / signed URLs | COMPLETE | private bucket `post-media`, `{uid}/` policies, signed URLs 1 h at claim time (`media.ts`), thumbnails 10 min | - | - | - | - | - |
| Library / reuse / organize | MISSING | media is bound to one post (`post_id`) | Cannot reuse an asset | M | P2 | Library page listing `post_media`, "attach existing" copies the object or allows many-to-many (needs schema change) | M-L |
| Delete / orphan cleanup | COMPLETE | `deleteMedia`, `delete_post`, daily `cleanup-orphan-media` (03:30) | Published posts keep media forever (no retention); no quota | L | P3 | optional retention | - |

### I. Notifications

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Email / in-app | MISSING | no sender, no table (grep notification/sendMail = none) | Failed or missed scheduled posts, needs_reconnect and Threads expiry are visible only if the owner opens the app | H | P1 | Minimum: dashboard banner for failed/unknown/needs_reconnect; then email via the existing Gmail SMTP (nodemailer, or n8n Send Email) on failure and on expiry < 7 days **FIXED (B)**: layout banner + sidebar badges + `notification_outbox` digest e-mails (SMTP env) | banner S; email M |

### J. Analytics

| Feature | Status | Evidence | Problem | Impact | Pri | Recommendation | Sketch |
|---|---|---|---|---|---|---|---|
| Counts / success rate | PARTIAL | dashboard KPI tiles (total, published, scheduled, failed, accounts) from `posts` | No per-platform split, no success rate, no time series; all derivable from existing tables | L | P2 | SQL view/grouped queries by platform + week | S |
| Engagement insights | MISSING, but AVAILABLE from Meta (not implemented) | - | Instagram: `GET /{ig-media-id}/insights`, `GET /{ig-user-id}/insights` need `instagram_manage_insights` (+ `instagram_basic`, `pages_read_engagement`) under Facebook Login. Threads: `GET /{media-id}/insights` (views, likes, replies, reposts, quotes, shares) and `/{user-id}/threads_insights` need `threads_manage_insights`. Facebook Page insights need `read_insights` (+ `pages_read_engagement`). Platform post ids are already stored (`platform_post_id`). In Development mode the permissions work for Testers without review | M | P3 | OWNER DECISION: add scopes (forces reconnect), nightly fetch job writing a `post_metrics` table | M-L, external Meta config |

Sources: https://developers.facebook.com/docs/instagram-platform/insights ; https://developers.facebook.com/docs/threads/insights (fetched 2026-12-11). Facebook `read_insights` from prior knowledge, not re-fetched.

### K. AI assistant: MISSING (no code, no PRD requirement found). P3, owner decision.
### L. Team collaboration (workspaces, roles, approvals): MISSING. Requires owner decision (architecture); not prioritised.
### M. Billing: N/A (personal, non-commercial).

---

## 3. Platform publishing matrix

Docs fetched 2026-12-11: IG https://developers.facebook.com/docs/instagram-platform/content-publishing ; Threads https://developers.facebook.com/docs/threads/posts ; Pages https://developers.facebook.com/docs/pages-api/posts . Template code: `src/services/n8n/template/{facebook,instagram,threads,kit}.ts`.

| Item | Facebook Page | Instagram (Facebook Login) | Threads |
|---|---|---|---|
| Endpoints used | `POST /{page}/feed`, `/photos` (url, caption), `/videos` (file_url, description), multi-photo: `/photos published=false` then `/feed` with `attached_media` | `POST /{ig}/media` (image_url / REELS video_url / carousel children), `GET /{container}?fields=status_code`, `POST /{ig}/media_publish`, `GET /{media}?fields=permalink` | `POST /{id}/threads` (TEXT/IMAGE/VIDEO/CAROUSEL), `GET /{container}?fields=status,error_message`, `POST /{id}/threads_publish`, `GET /{media}?fields=permalink` on `graph.threads.com/v1.0` |
| Scopes requested | `pages_show_list, pages_read_engagement, pages_manage_posts, business_management, instagram_*` | `instagram_basic, instagram_content_publish` + `pages_read_engagement` (doc-matching) | `threads_basic, threads_content_publish` (doc-matching) |
| Mismatch vs docs | `publish_video` required for video (now added, 72d9d8f). `pages_read_user_engagement` listed by doc, missing. `business_management` kept deliberately (Business-Manager-owned Pages) | Matches doc. Page token is correct for Facebook Login | Matches. Dev mode: Testers only, as doc states |
| Format / media validation | Photos OR one video, mixing blocked in UI and template (`FB_MIX_MESSAGE`); no video codec/size/processing checks | JPEG only; aspect 4:5..1.91:1 checked; Reel 3 s-15 min, carousel video 3-60 s (rule values from earlier docs, doc page now states no Reel limits); caption 2200, 30 tags; carousel cap 10 (platform 20) | Text 500 (emoji = UTF-8 bytes, matches doc); video <= 300 s (doc), but doc also requires MP4/MOV, H264/HEVC, AAC, <=1920 px, <=1 GB: only duration and 50 MB cap are enforced |
| Container + polling | none for FB. Video `/videos` returns an id immediately; processing/failure not polled | children polled (10 s x30), parent polled every 10 s up to 290 s (doc: once a minute up to 5 min; faster polling is allowed but not documented) | 30 s first wait (doc), then 10 s polls to 290 s, children polled |
| Error handling | `neverError` + report; Graph 190 -> needs_reconnect; friendly messages `error.ts` | same; 2207xxx subcode text is from prior knowledge, flagged in code | same; code 4/17/613 -> "250 per 24 h" message |
| Rate limits | not tracked | Doc: 100 API posts/24 h (carousel = 1; doc contradicts itself with 50 in the carousel section). `GET /{ig}/content_publishing_limit` NOT used; only reactive error mapping | Doc: 250 posts/24 h; no quota endpoint mentioned in the fetched page; reactive mapping only |
| Post id + URL stored | `platform_post_id`, URL `facebook.com/{post_id}` (video: `/watch/?v=`) | id + `permalink` | id + `permalink` |
| Retry | manual retry; no container, so duplicate risk if a success report was lost | container check: PUBLISHED -> mark published (no URL), ERROR/EXPIRED -> new container, hold unknown 30 min | same |
| Duplicate prevention | claim atomicity only; no pre-check | container status check (`container-check.ts`) | same |
| Missing | scheduled-publish via Graph is unused (we schedule on our side; fine) | `content_publishing_limit` pre-check | quota pre-check |

Facebook video via `file_url` is async on Meta's side: a 200 with an id does not mean the video is playable. Treat as unverified until a real test (PROGRESS lists it as pending).

---

## 4. Technical quality findings

| # | Sev | Finding | Evidence | Fix |
|---|---|---|---|---|
| T1 | High | **FIXED (dc63f18, template v5)** Callback results can be lost (no retry on n8n report nodes) | `kit.ts`, `base.ts` | retryOnFail on report nodes, template v5 |
| T2 | High | **FIXED (063560a)** Cause of the fetch TypeError: the test seeds used `template_version: 3`, so `dispatchToN8n` self-healed by reconciling against the fake host `n8n.fake.test` (real DNS lookup, `fetch failed`); seeds now use `TEMPLATE_VERSION`. The reconcile assertion was stale. All 96 integration tests pass. (Original finding:) Integration suite red: 5 failures (phase2 x2, phase6 x2: `n8n request failed: POST /credentials (TypeError)` against the fake n8n; reconcile x1: expects node `IG container <id>` which template v4 renamed). Cause of the fetch TypeError not determined (env/harness vs code); one is clearly a stale assertion | `tests/integration/{phase2,phase6,reconcile}.test.ts` | investigate, update stale test; ensure CI runs green |
| T3 | High | **FIXED for the dispatcher (b85b888); alerting/banners FIXED (B)**. No operational alerting / dispatcher heartbeat | `trigger_dispatch()` returns null silently; Sentry off | see E/I |
| T4 | Medium | **FIXED (72d9d8f)** Missing FB scope `publish_video` | `graph.ts:19` | add |
| T5 | Medium | **FIXED (1768ac2: per-user 2 GB quota + magic-byte check; B: sign-up allowlist)** No rate limiting on authenticated upload endpoints or magic-link triggering beyond Supabase defaults; open sign-up | `api/media/upload-url`, `config.jsonc enable_signup` | per-user quota; signup allowlist |
| T6 | Medium | Secret-bearing GET cron routes accept GET (`cleanup-media`, `refresh-tokens`) | route files | acceptable (Bearer secret), but prefer POST only except Vercel cron |
| T7 | Medium | **FIXED (0ac4326)** Key rotation unusable (current key only) | `crypto.ts:13-19`, `reconcile.ts` | multi-key keyring env |
| T8 | Medium | Reads on page load perform writes (`sweepStuckTargets`) | `posts/page.tsx` | remove; cron sweeps |
| T9 | Low | **FIXED (b85b888)** `post_media` RLS lacks path-prefix check | migration 02 | add check constraint |
| T10 | Low | Index gaps: `publish_attempts(user_id, started_at desc)`, `posts(status, scheduled_at)` for `claim_due_targets`, calendar range scan | migration 01 | add when data grows; irrelevant at personal scale |
| T11 | Low | N+1 / heavy joins: posts list nests media and targets (one query, fine); `signedMediaForPosts` is batched; history joins 3 levels | pages | none needed |
| T12 | Low | Posts list thumbnails use signed URLs but original JPEG (<=1440 px, 8 MB cap); no `next/image` (eslint-disabled `<img>`) | `posts/page.tsx` | generate thumbs or accept |
| T13 | Low | Meta Graph version pinned via env (default v25.0); IG/FB URLs embed it in each workflow | env.ts | schedule periodic bump |
| T14 | Low | Caddy `ADMIN_ALLOWED_CIDRS` defaults to everyone; protection is basic auth + API key only | `infra/n8n/docker-compose.yml` | set owner CIDR if possible |
| T15 | Low | CI: no `pnpm audit`, no Dependabot/Renovate, no coverage; SSH key written via `${{ secrets }}` in a shell string (not user-controlled, acceptable). RLS + integration jobs run on every push | `.github/workflows/*` | add audit step + Renovate |
| T16 | Info | Secrets: `NEXT_PUBLIC_*` limited to Supabase URL/anon key and optional Sentry DSN (`env.ts`); service role only in `server-only` modules; `.env*` gitignored (only examples tracked); `.pem`/`deploykey` untracked. | - | - |
| T17 | Info | SECURITY DEFINER inventory: every function `set search_path = ''`, revoked from public/anon/authenticated, granted to service_role (or `supabase_auth_admin` for the hook). `list_orphan_media_objects` reads `storage.objects` (service-only). Verified by reading migrations; the RLS tests cover a subset | - | - |
| T18 | Info | Server actions rely on Next's built-in Origin check; route handlers rely on SameSite=Lax + auth; OAuth callbacks verify bound state | - | - |

Code quality: `any` in `src/` = 0 (only in tests/scripts: `tests/rls/phase5.test.ts:47`, `phase6.test.ts:41,85`, `scripts/n8n-template-smoke.ts`). TODO/FIXME/XXX = 0. `console.*` in `src/` only inside `lib/log.ts`; scripts use console legitimately. Duplication: IG/Threads template branches share `kit.ts` but are near-copies (acceptable). Error handling: consistent `adminError` wrapper; a few call sites call it without `throw` (intentional logging, but `internal-auth.ts` should throw).

Test coverage (files -> what they cover):
- unit (14 files, 156 tests): `crypto`, `env`, `auth-validation`, `phase2` (OAuth state, bearer, zod, Graph error mapping), `phase3-render`/`phase3-misc` (template render, determinism), `phase4a`/`media-video`/`media-items` (media rules, set validation), `phase4b` (Threads client, refresh, signed_request), `phase5` (composer validation, container-check decisions), `phase6` (schedule helpers, calendar), `phase7` (redaction, cleanup, amr), `ui-helpers`.
- RLS (3 files, 43 tests): `rls.test.ts`, `phase5`, `phase6` (isolation, grants, RPC not callable by users, vault not readable).
- integration (8 files, 86 tests): claim idempotency, callback auth/tenancy, dispatch, reconcile with fake n8n, scheduling dispatcher, hardening.
- Not covered: UI components and server actions (no browser/e2e tests), the real n8n execution of template v4 (only `scripts/n8n-template-smoke.ts` / `n8n-live-verify.ts`, manual), real Meta calls, the `/auth/*` routes end to end, composer media manager.

---

## 5. Gap analysis (priority order)

Size: S < half day, M ~1-2 days, L > 2 days.

P0
- None found.

P1
1. **FIXED in code (72d9d8f)**: `publish_video` added to `PAGE_SCOPES` (`business_management` kept, owner decision). STILL OWNER ACTION: add `publish_video` to the Meta Login Configuration if `META_CONNECT_CONFIG_ID` is used, reconnect Pages, test a real FB video.
2. **FIXED (dc63f18)**: `retryOnFail` (5 tries, 5 s) on all report nodes, template v5; results endpoint verified/made idempotent; reconcile auto-upgrades on next dispatch.
3. **FIXED (063560a)**: see T2. CI (`ci.yml` rls job) already runs `test:rls` and `test:integration`.
4. **FIXED (B)** Failure/expiry visibility: dashboard banner (failed, unknown, needs_reconnect, expiring) then email. Size S (banner) / M (email, uses existing Gmail SMTP). Owner decision on channel.
5. **FIXED (b85b888)**: `system_heartbeats`, `getSchedulerHealth()`, Activity page row + stale Notice, `trigger_dispatch()` records the missing-Vault reason. (Email/banner alerting remains item 4.)
6. Run the production verifications still pending per PROGRESS: multi-image/video template v4 (FB, IG, Threads), retry-time container check, first cleanup run, migration 20261217 applied. Size S, owner action.

P2
7. Proactive FB/IG token health check + notify. M.
8. **FIXED (B)** Missed-window cutoff in `claim_due_targets`. S. Owner decision on the threshold.
9. **FIXED (C)** Duplicate-post action. S-M.
10. **FIXED (C)** Search + date filters on posts/history; index on `publish_attempts`. S.
11. **FIXED (C)** Per-platform success stats on the dashboard. S.
12. IG `content_publishing_limit` pre-check. S-M.
13. Auto-retry (once, delayed) for rate-limit failures. M.
14. **FIXED (B)** Account deletion (including n8n workflow/credentials cleanup). M. Owner decision.
15. **FIXED (B), then REVERTED 2026-12-12** Restrict sign-up (allowlist). Owner later decided anyone may sign up; allowlist removed (migration 20261223000001).
16. **FIXED (0ac4326)**.
17. **FIXED (2fc2a7e)**.
18. **FIXED (1768ac2)**.
19. **FIXED (b85b888)**.
20. Reel/Threads video technical validation hints (aspect, codec) and FB video status polling. M.
21. Media library (reuse). M-L; schema change.
22. CI: `pnpm audit`, Renovate. S.

P3
23. Engagement analytics via Meta insights (`instagram_manage_insights`, `threads_manage_insights`, `read_insights`). L; owner decision + reconnect; external Meta config.
24. **FIXED (C)** (week/day views; drag-to-reschedule not done) Week/day calendar, drag-to-reschedule. M.
25. Draft autosave. M.
26. Drop dead `posts.hashtags`; remove page-load sweeper; make `authenticateCallback` throw on DB error (**FIXED dc63f18**); transactional results RPC. S each.
27. Revoke Meta grant on disconnect; Page `tasks` warning. S.
28. **FIXED (C)** AI assistant. L, owner decision.
29. Teams/workspaces/approvals. Requires owner decision (architecture); NOT recommended for the stated scope.

Owner-decision items: sign-up restriction; notification channel; missed-window threshold; account deletion scope; analytics permissions; AI assistant; Workspace/Team/Approval (architecture); Meta data-deletion callback if ever leaving Dev mode.
Needs external setup: P1-1 (Meta Login Configuration), P1-6 (production tests), P3-23 (Meta permissions).

---

## 6. Test results (run 2026-12-11, Node via `nvm use`)

| Command | Result |
|---|---|
| `pnpm exec tsc --noEmit` | pass, 0 errors |
| `pnpm lint` | 0 errors, 4 warnings (unused `_u`, `_d` in `tests/integration/phase5.test.ts:29`, `phase7.test.ts:42`) |
| `pnpm test` (unit) | 14 files, 156 tests passed |
| `pnpm test:rls` (local Supabase was already running; API health 200) | 3 files, 43 tests passed |
| `pnpm test:integration` (same local stack) | 8 files: 5 passed, 3 failed; 81 passed, 5 failed (details in T2) |
| `pnpm audit --prod` | no known vulnerabilities |
| Not run | `pnpm build`, any browser/e2e, real Meta/n8n calls, hosted Supabase checks (Auth hook, Vault secrets, pg_cron jobs, Vercel env) |

Unverifiable from here: that the Auth hook and Vault secrets are active on hosted Supabase; production state of migration 20261217; real behavior of FB video, IG Reels, Threads video and carousels; Sentry (off); Vercel cron history.

---

## Audit fixes C notes

- Facebook video: the Accounts page and the composer now show "Reconnect this Page to allow video publishing" when `metadata.can_publish_video !== true` (FIXED (C)); the server only appends a warning to the success notice and never blocks.
- Not done: drag-to-reschedule, pg_trgm search index (ilike with page limit is enough at personal scale).

## Surprises

- `posts.hashtags` is a granted, typed column that nothing reads or writes.
- `publish_video`, the one scope video needs, was missing (now added). `business_management` stays: the owner needs it for Business-Manager-owned Pages.
- Magic link + `enable_signup: true` makes registration open to any email, even though publishing is gated by Tester status.
- The integration suite fails locally and one failure is a stale assertion from template v4, yet PROGRESS reports all checks green.
- Local `supabase/config.jsonc` does not configure the password-rejecting hook that prod relies on (proxy covers it).
- The Instagram doc contradicts itself on the daily limit (100 vs 50 for carousels); code uses 100 in messages.
