#!/usr/bin/env bash
# Install or update a pinned MagicMirror² + third-party modules, and link this repo's
# config, CSS and custom modules into it. Idempotent; used by install.sh, update.sh and dev.
#   usage: scripts/setup-magicmirror.sh [MM_DIR]   (default: ~/MagicMirror)
#   env:   SKIP_ELECTRON=1  -> server-only install (no Electron download; dev/CI)
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MM_DIR="${1:-$HOME/MagicMirror}"
# shellcheck source=../versions.env
source "$REPO_DIR/versions.env"

log() { printf '\033[1;36m[setup-mm]\033[0m %s\n' "$*"; }

clone_or_checkout() { # url dir tag
  local url="$1" dir="$2" tag="$3"
  if [ -d "$dir/.git" ]; then
    if [ "$(git -C "$dir" describe --tags --exact-match 2>/dev/null || true)" != "$tag" ]; then
      log "Updating $(basename "$dir") -> $tag"
      git -C "$dir" fetch --depth 1 origin "refs/tags/$tag:refs/tags/$tag"
      git -C "$dir" checkout -q --force "$tag"
    else
      log "$(basename "$dir") already at $tag"
    fi
  else
    log "Cloning $(basename "$dir") $tag"
    git clone -q --depth 1 --branch "$tag" "$url" "$dir"
  fi
}

clone_or_checkout https://github.com/MagicMirrorOrg/MagicMirror.git "$MM_DIR" "$MM_VERSION"

log "Installing MagicMirror dependencies"
if [ "${SKIP_ELECTRON:-0}" = "1" ]; then
  (cd "$MM_DIR" && ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install --no-audit --no-fund --no-update-notifier --omit=dev --omit=optional)
else
  (cd "$MM_DIR" && npm install --no-audit --no-fund --no-update-notifier --omit=dev)
fi

# Config + CSS: symlinks so a `git pull` in the repo is all a config change needs.
ln -sfn "$REPO_DIR/config/config.js" "$MM_DIR/config/config.js"
ln -sfn "$REPO_DIR/config/custom.css" "$MM_DIR/config/custom.css"

# This repo's own modules.
for m in "$REPO_DIR"/modules/MMM-*; do
  [ -d "$m" ] || continue
  name="$(basename "$m")"
  ln -sfn "$m" "$MM_DIR/modules/$name"
  if [ -f "$m/package.json" ] && grep -q '"dependencies"' "$m/package.json"; then
    (cd "$m" && npm install --no-audit --no-fund --omit=dev)
  fi
  log "Linked module $name"
done

# Third-party modules (pinned).
RC_DIR="$MM_DIR/modules/MMM-Remote-Control"
clone_or_checkout https://github.com/Jopyth/MMM-Remote-Control.git "$RC_DIR" "$REMOTE_CONTROL_VERSION"
(cd "$RC_DIR" && npm install --no-audit --no-fund --omit=dev)

log "Done. MagicMirror $MM_VERSION at $MM_DIR"
