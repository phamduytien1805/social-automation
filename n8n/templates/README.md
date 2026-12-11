# n8n workflow templates

## phase2-facebook-text.json (Phase 2, hand-wired)

Webhook -> Load job -> Split Targets -> Is this Page? -> Post to Page -> Report result
(and a "Report no credential" branch when the target's Page is not the one wired here).
Phase 3 replaces this by rendering workflows from code; this file is only for the walking skeleton.
Supports ONE Facebook Page per workflow copy. Each target whose Page id differs from the one in
"Is this Page?" is reported as failed (no wrong token is ever used).

### Prerequisites
1. The user has connected the Page in the app (Social Accounts > Connect Facebook Pages).
2. The operator ran `pnpm n8n:register -- --email <user> --workflow-id <id>` (see below) against the
   SAME Supabase project the deployed app uses. This creates the credentials in n8n and prints their names.

### Steps
1. In n8n create an empty workflow (note its id from the URL: `/workflow/<id>`), then
   Workflow menu > Import from file > `phase2-facebook-text.json` (replaces the empty canvas; id stays).
   Run `pnpm n8n:register` with that id (it needs the id; re-run it any time, it is idempotent).
2. Edit placeholders:
   - **Webhook** node: Path = the `webhook path` printed by the script. Authentication = Header Auth,
     credential `sp-<uid8>-webhook`.
   - **Load job**, **Report result**, **Report no credential**: replace `APP_BASE_URL` in the URL with your
     app origin (production: `https://social.brewthings.dev`, so e.g. `https://social.brewthings.dev/api/internal/results`) and pick Header Auth credential `sp-<uid8>-callback`.
   - **Is this Page?**: replace `REPLACE_WITH_PAGE_ID` with the Facebook Page id.
   - **Post to Page**: Header Auth credential `sp-<uid8>-fb-<PAGE_ID>`. The Graph version in the URL (v25.0)
     should match `META_GRAPH_VERSION`.
3. Save, then toggle **Active** (the production URL `/webhook/<path>` only works for active workflows;
   do not use the "test" URL).
4. In the app: Posts > Quick text post > Publish now.

### Notes
- Credentials are of type Header Auth: name `Authorization`, value `Bearer <secret or page token>`.
- Re-running the register script REPLACES the per-Page credentials (new ids): re-select them in "Post to Page".
  `--rotate` additionally regenerates the webhook/callback secrets and their credentials.
- Webhook responds immediately (`responseMode: onReceived`); results come back via "Report result".
- The Graph error body is passed through, so an invalid token (OAuth code 190) marks the account
  `needs_reconnect`.
