# n8n infrastructure

Self-hosted n8n (pinned `1.123.106`) + Postgres + Caddy (auto-HTTPS) on one small VPS (2 GB RAM is enough).
Phase 1 only provides the files; nothing is deployed yet. Phase 2 needs it running.

Exposure model:
- `/webhook/*` is public (each workflow's webhook is protected by a header-auth secret).
- Everything else (editor, `/rest`, `/api/v1`, `/webhook-test/*`) requires basic auth and, optionally, an IP allowlist.
  The Next.js backend calls `/api/v1` with `Authorization: Basic ...` **and** `X-N8N-API-KEY`.

## Deploy

1. VPS with Docker + compose plugin; DNS `A`/`AAAA` record for your host (e.g. `n8n.example.com`) pointing at it; ports 80/443 open.
2. `git clone` this repo (or copy `infra/n8n/`) and `cd infra/n8n`.
3. `cp .env.example .env && chmod 600 .env`, then fill in:
   - `N8N_ENCRYPTION_KEY=$(openssl rand -hex 32)`
   - `DB_POSTGRESDB_PASSWORD=$(openssl rand -hex 24)`
   - `N8N_HOST`, `WEBHOOK_URL`, `N8N_EDITOR_BASE_URL`, `ACME_EMAIL`
   - basic auth hash: `docker run --rm caddy:2-alpine caddy hash-password --plaintext '<password>'` (escape `$` as `$$` in `.env`)
4. **Back up `N8N_ENCRYPTION_KEY` now** (password manager). See Backups.
5. `docker compose up -d` and `docker compose logs -f n8n caddy` until Caddy has a certificate.
6. Open `https://<host>/`, pass basic auth, create the **owner account** immediately (sign-ups after that are invite-only).
7. Create an API key: Settings > n8n API. Put it in the web app env as `N8N_API_KEY`; set `N8N_BASE_URL=https://<host>`.
8. Smoke test: `curl -u admin:<pw> -H "X-N8N-API-KEY: <key>" https://<host>/api/v1/workflows` returns JSON; `curl -i https://<host>/rest/settings` without credentials returns 401; `curl -i https://<host>/webhook/nope` returns 404 from n8n (reachable without auth).

## Upgrading n8n
Change the pinned tag in `docker-compose.yml`, read the release notes, `docker compose pull && docker compose up -d`.
Then re-run the reconcile tests (workflow JSON and public API may change between versions).

## Backups
Two things must be backed up, **separately**:

1. **`N8N_ENCRYPTION_KEY`** (in `.env`). It encrypts all stored credentials in the database. Without it a restored
   database is useless for credentials. Store it in a password manager, NOT only on the VPS and NOT next to the dumps.
2. **The Postgres database** (workflows, credentials (encrypted), execution metadata). Nightly `pg_dump`:

```sh
# /etc/cron.d/n8n-backup  (runs 03:15 UTC daily, keeps 14 days)
15 3 * * * root cd /opt/social-automation/infra/n8n && \
  docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > /var/backups/n8n/n8n-$(date +\%F).dump && \
  find /var/backups/n8n -name 'n8n-*.dump' -mtime +14 -delete
```

Create `/var/backups/n8n` first (`chmod 700`), and copy the dumps off the box (rclone/S3/another host).
Restore: start only postgres, `docker compose exec -T postgres pg_restore -U <user> -d <db> --clean --if-exists < dump`,
then start n8n with the **same** `N8N_ENCRYPTION_KEY`.
The `n8n_data` volume mainly holds config; the DB is the source of truth. Credentials are also re-creatable from Supabase
(the app's source of truth for tokens) via reconcile.

## CI/CD (GitHub Actions)
After the one-time manual bootstrap above (Docker, `/opt/n8n/.env`, owner account), changes to
`infra/n8n/docker-compose.yml` or `infra/n8n/Caddyfile` on `main` are deployed by `.github/workflows/deploy-n8n.yml`
(copy files → `docker compose pull && up -d` → `caddy reload` → smoke test). `.env` never leaves the VPS.
Manual run: Actions → "Deploy n8n" → Run workflow.

One-time setup:
1. Dedicated deploy key (don't reuse your personal .pem):
   ```sh
   ssh-keygen -t ed25519 -N "" -C github-deploy -f ./n8n_deploy
   ssh-copy-id -i ./n8n_deploy.pub -p <port> <user>@<host>       # or append the .pub to ~/.ssh/authorized_keys on the VPS
   ssh-keyscan -p <port> <host>                                    # output = VPS_KNOWN_HOSTS
   ```
2. GitHub repo → Settings → Environments → create `production` (optionally add yourself as required reviewer).
3. In the `production` environment add **secrets**: `VPS_HOST`, `VPS_PORT`, `VPS_USER`, `VPS_SSH_KEY` (contents of
   `./n8n_deploy`), `VPS_KNOWN_HOSTS`; and **variable** `N8N_HOST` (e.g. `n8n.example.com`). Then delete the local
   `./n8n_deploy` private key file.
