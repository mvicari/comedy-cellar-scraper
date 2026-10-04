#!/usr/bin/env bash
#
# Deploy one release of comedy-cellar-scraper on the Droplet, with rollback.
#
#   sudo deploy/deploy.sh <release-dir> <git-sha>
#
# <release-dir> is an unpacked copy of the repository at <git-sha>. Normally this
# script is invoked by scripts/deploy-droplet.sh (from a laptop or GitHub Actions),
# which ships the tree over SSH and then runs the *release's own* copy of this file.
#
# Steps: SQLite backup -> keep the running image as :prev -> swap the tree into
# /opt/comedy-cellar (previous tree kept in /opt/comedy-cellar.prev) -> build ->
# up -> wait for the container health check. Any failure after the swap restores
# the previous tree and image and brings that back up.
set -euo pipefail

release_dir="${1:?usage: deploy.sh <release-dir> <git-sha>}"
sha="${2:?usage: deploy.sh <release-dir> <git-sha>}"
app_dir="${COMEDY_CELLAR_DIR:-/opt/comedy-cellar}"
prev_dir="${app_dir}.prev"
data_dir="${COMEDY_CELLAR_DATA:-/var/lib/comedy-cellar}"
env_file="${COMEDY_CELLAR_ENV:-/etc/comedy-cellar.env}"
image="comedy-cellar-scraper:local"
prev_image="comedy-cellar-scraper:prev"
health_timeout="${HEALTH_TIMEOUT:-240}"
compose=(docker compose -f deploy/compose.yml)

log() { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

[[ $EUID -eq 0 ]] || { echo "deploy.sh must run as root (sudo)" >&2; exit 1; }
[[ -f "$release_dir/deploy/compose.yml" ]] || { echo "$release_dir is not a release tree" >&2; exit 1; }
[[ -f "$env_file" ]] || { echo "$env_file is missing" >&2; exit 1; }

cd "$app_dir"
current_sha="$(cat .release-sha 2>/dev/null || echo unknown)"
log "deploying ${sha:0:7} over ${current_sha:0:7}"

app_container() { "${compose[@]}" ps -q app 2>/dev/null || true; }
app_health() {
    local id; id="$(app_container)"
    [[ -n "$id" ]] && docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo none
}

rollback() {
    log "FAILED — rolling back to ${current_sha:0:7}"
    if [[ -d "$prev_dir" ]]; then
        rsync -a --delete --checksum "$prev_dir"/ "$app_dir"/
        chown -R deploy:deploy "$app_dir"
    fi
    if docker image inspect "$prev_image" >/dev/null 2>&1; then
        docker tag "$prev_image" "$image"
    fi
    "${compose[@]}" up -d --no-build --remove-orphans || true
    log "rollback finished; app health: $(app_health)"
    exit 1
}

# 1. Backups. The SQLite backup runs inside the live container, so it needs the app up.
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
if [[ "$(app_health)" == "healthy" ]]; then
    log "backing up SQLite via deploy/backup.sh"
    bash deploy/backup.sh
else
    log "WARNING: app is not healthy; skipping the SQLite backup"
fi
if [[ -f "$data_dir/lineup-cache.json" ]]; then
    install -d -m 0700 -o 1000 -g 1000 "$data_dir/backups"
    cp -a "$data_dir/lineup-cache.json" "$data_dir/backups/lineup-cache-$stamp.json"
    find "$data_dir/backups" -name 'lineup-cache-*.json' -mtime +14 -delete
fi

# 2. Keep the running image for rollback.
if docker image inspect "$image" >/dev/null 2>&1; then
    docker tag "$image" "$prev_image"
fi

# 3. Swap the tree in. --checksum leaves untouched files (and their inodes) alone,
#    which matters for the Caddyfile bind mount.
rm -rf "$prev_dir"
cp -a "$app_dir" "$prev_dir"
caddyfile_before="$(sha256sum deploy/Caddyfile | cut -d' ' -f1)"
rsync -a --delete --checksum --exclude .release-sha "$release_dir"/ "$app_dir"/
chown -R deploy:deploy "$app_dir"
chmod 700 "$app_dir"
caddyfile_after="$(sha256sum deploy/Caddyfile | cut -d' ' -f1)"

# 4. Build and start.
log "building image"
"${compose[@]}" build --pull app || rollback
log "starting"
"${compose[@]}" up -d --remove-orphans || rollback
if [[ "$caddyfile_before" != "$caddyfile_after" ]]; then
    log "Caddyfile changed; recreating caddy"
    "${compose[@]}" up -d --force-recreate caddy || rollback
fi

# 5. Wait for the container health check (startup also runs a full scrape).
log "waiting up to ${health_timeout}s for the app to report healthy"
status=none
for ((waited = 0; waited < health_timeout; waited += 5)); do
    status="$(app_health)"
    [[ "$status" == "healthy" ]] && break
    sleep 5
done
if [[ "$status" != "healthy" ]]; then
    log "app health is '$status' after ${health_timeout}s"
    "${compose[@]}" logs --tail=60 app || true
    rollback
fi

echo "$sha" > .release-sha
docker image prune -f >/dev/null 2>&1 || true

# 6. Release check through Caddy, using the configured hostnames.
for var in APP_ALT_HOST APP_HOST; do
    host="$(grep -E "^${var}=" "$env_file" | head -1 | cut -d= -f2- | tr -d '"'"'"' ')"
    [[ -n "$host" ]] || continue
    if curl --fail --silent --show-error --max-time 15 "https://$host/health" >/dev/null; then
        log "https://$host/health OK"
    else
        log "WARNING: https://$host/health did not answer (certificate or DNS?)"
    fi
done

log "deployed ${sha:0:7}; previous tree in $prev_dir, previous image tagged $prev_image"
