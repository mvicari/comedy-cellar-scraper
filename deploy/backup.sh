#!/usr/bin/env bash

set -euo pipefail

app_dir="${COMEDY_CELLAR_DIR:-/opt/comedy-cellar}"
backup_dir="/var/lib/comedy-cellar/backups"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
temporary_path="/app/data/backups/comedy-cellar-${stamp}.db.tmp"
final_path="/app/data/backups/comedy-cellar-${stamp}.db"

install -d -m 0700 -o 1000 -g 1000 "$backup_dir"

cd "$app_dir"
docker compose -f deploy/compose.yml exec -T app \
    node - "$temporary_path" "$final_path" <<'NODE'
const fs = require('node:fs');
const Database = require('better-sqlite3');

const [temporaryPath, finalPath] = process.argv.slice(2);

(async () => {
    const source = new Database('/app/data/comedy-cellar.db', { readonly: true });
    await source.backup(temporaryPath);
    source.close();

    const snapshot = new Database(temporaryPath, { readonly: true });
    const integrity = snapshot.pragma('integrity_check', { simple: true });
    snapshot.close();

    if (integrity !== 'ok') {
        fs.rmSync(temporaryPath, { force: true });
        throw new Error(`SQLite snapshot integrity check failed: ${integrity}`);
    }

    for (const suffix of ['-wal', '-shm']) {
        fs.rmSync(`${temporaryPath}${suffix}`, { force: true });
    }
    fs.renameSync(temporaryPath, finalPath);
    console.log(`Created verified SQLite snapshot: ${finalPath}`);
})().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
NODE

# Local snapshots protect against application mistakes and database corruption.
# Retain two weeks while keeping this low-volume service comfortably within disk limits.
find "$backup_dir" -type f -name 'comedy-cellar-*.db' -mtime +14 -delete
find "$backup_dir" -maxdepth 1 -type f \( -name 'comedy-cellar-*.db-wal' -o -name 'comedy-cellar-*.db-shm' -o -name 'comedy-cellar-*.db.tmp-wal' -o -name 'comedy-cellar-*.db.tmp-shm' \) -delete
