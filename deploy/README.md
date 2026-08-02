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
SCRAPE_DAYS_AHEAD=30
CRON_DATA_REFRESH=*/10 * * * *
CACHE_MAX_SIZE=250
DB_CACHE_SIZE_KB=32768
DB_MMAP_SIZE_BYTES=67108864
```

For a pre-cutover test, set `APP_HOST` to the temporary HTTPS hostname and `APP_ALT_HOST` to the production hostname. Keep exactly one app replica while sessions use SQLite.

## Deploy or update

Copy the repository to `/opt/comedy-cellar`, then run:

```bash
cd /opt/comedy-cellar
sudo docker compose -f deploy/compose.yml build --pull app
sudo docker compose -f deploy/compose.yml up -d --remove-orphans
sudo docker compose -f deploy/compose.yml ps
```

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
