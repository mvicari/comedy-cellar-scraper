#!/usr/bin/env bash
#
# Ship a git revision to the production Droplet and deploy it there.
#
#   npm run deploy            # deploys HEAD
#   npm run deploy -- v1.2.3  # any git ref
#
# Only committed content is deployed (git archive), never the working tree.
# The tree is unpacked under ~/releases/<sha> on the Droplet, and the release's
# own deploy/deploy.sh does the backup / build / health-check / rollback.
#
# Environment:
#   DEPLOY_HOST          Droplet address      (default 167.71.99.49)
#   DEPLOY_USER          SSH user             (default deploy)
#   DEPLOY_SSH_KEY_FILE  private key to use   (default ~/.ssh/id_ed25519_comedy_cellar if present)
set -euo pipefail

ref="${1:-HEAD}"
host="${DEPLOY_HOST:-167.71.99.49}"
user="${DEPLOY_USER:-deploy}"
key_file="${DEPLOY_SSH_KEY_FILE:-$HOME/.ssh/id_ed25519_comedy_cellar}"

sha="$(git rev-parse --verify "${ref}^{commit}")"
ssh_opts=(-o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30)
if [[ -f "$key_file" ]]; then
    ssh_opts+=(-o IdentitiesOnly=yes -i "$key_file")
fi

if [[ "$ref" == "HEAD" && -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "note: uncommitted changes are not deployed; deploying committed HEAD ${sha:0:7}" >&2
fi

echo "Deploying ${sha:0:7} to ${user}@${host}"
# shellcheck disable=SC2029  # $sha is expanded locally on purpose
git archive --format=tar.gz "$sha" | ssh "${ssh_opts[@]}" "${user}@${host}" "
    set -euo pipefail
    release=\"\$HOME/releases/$sha\"
    rm -rf \"\$release\" && mkdir -p \"\$release\"
    tar -xzf - -C \"\$release\"
    sudo -n bash \"\$release/deploy/deploy.sh\" \"\$release\" \"$sha\"
    rm -rf \"\$release\"
"
