#!/usr/bin/env bash
# Dev only: run MagicMirror headless (server-only) from the local ./MagicMirror copy.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR/MagicMirror"
# NODE_USE_ENV_PROXY lets Node's fetch use an HTTPS proxy if one is configured (harmless otherwise).
exec env NODE_USE_ENV_PROXY=1 node ./serveronly
