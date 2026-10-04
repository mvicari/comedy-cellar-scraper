# DigitalOcean Droplet deployment

This deployment targets one DigitalOcean Basic Droplet with 1 vCPU and 1 GB RAM. The application and Caddy run in Docker Compose, SQLite is stored on the host, and Caddy obtains and renews the HTTPS certificate.

## Host resources

- Ubuntu 24.04 LTS
- 1 GB swap with low swappiness
- inbound TCP 22, 80, and 443 plus UDP 443
- Docker Engine with the Compose plugin
- `/var/lib/comedy-cellar` owned by UID/GID 1000
- `/etc/comedy-cellar.env` owned by root with mode `0600`

Install `99-comedy-cellar-hardening.conf` under `/etc/ssh/sshd_config.d/` only after the `deploy` user's public-key login and passwordless deployment commands have been tested. Validate with `sudo sshd -t`, reload SSH, and confirm a fresh connection before closing the original session.

The app is capped at 700 MB and 0.85 CPU. Caddy is capped at 128 MB and 0.15 CPU. `NODE_OPTIONS=--max-old-space-size=256`, a 32 MB SQLite cache, and a 64 MB SQLite mmap limit keep the service within the 1 GB Droplet.

## Production environment

Generate `ADMIN_API_KEY` and `SESSION_SECRETS` independently with `openssl rand -hex 32`. Never store either value in Git.

```dotenv
APP_HOST=ccscraper.littlebrain.one
APP_ALT_HOST=167-71-99-49.sslip.io
NODE_ENV=production
PORT=3000
NODE_OPTIONS=--max-old-space-size=256
DATABASE_URL=/app/data/comedy-cellar.db
LOG_FILE=/app/data/logs/app.log

ADMIN_API_KEY=<independent-random-secret>
SESSION_SECRETS=<independent-random-secret>
ADMIN_ALLOWED_ORIGINS=https://ccscraper.littlebrain.one
CORS_ALLOWED_ORIGINS=https://ccscraper.littlebrain.one,https://mvicari.github.io

SESSION_MAX_AGE_MS=1200000
SCRAPE_DAYS_AHEAD=60
CRON_DATA_REFRESH=*/10 * * * *
CACHE_MAX_SIZE=250
DB_CACHE_SIZE_KB=32768
DB_MMAP_SIZE_BYTES=67108864
```

For a pre-cutover test, set `APP_HOST` to the temporary HTTPS hostname and `APP_ALT_HOST` to the production hostname. Keep exactly one app replica while sessions use SQLite.

## Deploy or update

From a machine whose key is in `deploy`'s `authorized_keys`:

```bash
npm run deploy            # deploys the committed HEAD
npm run deploy -- <ref>   # any commit, tag or branch
```

`scripts/deploy-droplet.sh` ships `git archive <ref>` over SSH to `~/releases/<sha>` and
runs that release's `deploy/deploy.sh` with sudo, which:

1. backs up SQLite (`deploy/backup.sh`) and copies `lineup-cache.json` aside,
2. tags the running image `comedy-cellar-scraper:prev`,
3. copies the current tree to `/opt/comedy-cellar.prev` and syncs the release into `/opt/comedy-cellar`,
4. builds and starts the app, recreating Caddy only if the Caddyfile changed,
5. waits for the container health check — on any failure it restores the previous tree and image and starts them again,
6. records the SHA in `/opt/comedy-cellar/.release-sha` and probes `/health` through Caddy.

Pushes to `main` run the same script from GitHub Actions (`deploy-droplet` job) once the
repository variable `DROPLET_DEPLOY` is `true` and the secrets `DROPLET_SSH_KEY`,
`DROPLET_HOST` and `DROPLET_KNOWN_HOSTS` exist. The Actions key is a separate key in
`deploy`'s `authorized_keys`; remove that line to revoke it.

Manual rollback, if ever needed:

```bash
cd /opt/comedy-cellar
sudo rsync -a --delete --checksum /opt/comedy-cellar.prev/ /opt/comedy-cellar/
sudo docker tag comedy-cellar-scraper:prev comedy-cellar-scraper:local
sudo docker compose -f deploy/compose.yml up -d --no-build --remove-orphans
```

The old by-hand sequence still works (`sudo docker compose -f deploy/compose.yml build --pull app && sudo docker compose -f deploy/compose.yml up -d --remove-orphans` inside `/opt/comedy-cellar`), it just has no backup, health gate or rollback.

The application port is only exposed to the Compose network. Caddy is the sole public HTTP entry point and preserves the HTTPS proxy headers required by the secure admin cookie.

## Backups

Install the included systemd timer:

```bash
sudo install -m 0755 deploy/backup.sh /opt/comedy-cellar/deploy/backup.sh
sudo install -m 0644 deploy/comedy-cellar-backup.service /etc/systemd/system/
sudo install -m 0644 deploy/comedy-cellar-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now comedy-cellar-backup.timer
sudo systemctl start comedy-cellar-backup.service
```

The backup uses SQLite's online backup API, checks the resulting database, and keeps 14 days under `/var/lib/comedy-cellar/backups`. These local snapshots protect against application mistakes and database corruption, but not total Droplet loss. Add provider backups or periodically copy snapshots off the Droplet if that risk justifies the added cost.

## Release checks

```bash
curl --fail --silent --show-error "https://${APP_HOST}/health"
curl --fail --silent --show-error "https://${APP_HOST}/api/lineup"
sudo docker compose -f deploy/compose.yml ps
sudo docker compose -f deploy/compose.yml logs --tail=100 app caddy
sudo systemctl list-timers comedy-cellar-backup.timer
```

Before DNS cutover, also test the admin login, cookie flags, CSRF-protected mutation, logout, and session persistence across an app-container restart. After cutover, change `APP_HOST`, `ADMIN_ALLOWED_ORIGINS`, and `CORS_ALLOWED_ORIGINS` together, restart Caddy and the app, wait for the production certificate, then repeat the checks.
