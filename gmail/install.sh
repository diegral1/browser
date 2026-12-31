#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$HOME/.local/bin"
install -m 755 "$SCRIPT_DIR/sync-gmail-wallpaper" "$HOME/.local/bin/sync-gmail-wallpaper"
"$HOME/.local/bin/sync-gmail-wallpaper"
