#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="${ARDIA2_DIR:-$HOME/Datos/ardia2}"

git -C "$WORK_DIR/ardia-src" add -N \
  crates/app/src/media/in_window_pip_js.rs \
  crates/ui/src/content/in_window_pip.rs \
  crates/ui/src/omnibox/layer_bar.rs \
  crates/ui/src/omnibox/t3_palette.rs \
  crates/ui/src/sidebar/group_list/branches.rs \
  crates/ui/src/sidebar/group_list/meeting_label.rs 2>/dev/null || true

git -C "$WORK_DIR/ardia-src" diff HEAD -- ':!crates/engine/src/page_script.js' \
  > "$REPO_DIR/patches/ardia.patch"
git -C "$WORK_DIR/ardia-src" reset -q

git -C "$WORK_DIR/t3code-src" diff HEAD -- apps/web/src/ardia/ \
  > "$REPO_DIR/patches/t3code-web.patch"

rm -rf "$REPO_DIR/plugins/t3code"
cp -a "$WORK_DIR/plugins/t3code" "$REPO_DIR/plugins/t3code"
cp "$HOME/.local/bin/ardia2" "$REPO_DIR/scripts/ardia2"
chmod +x "$REPO_DIR/scripts/ardia2"

if [ -f "$HOME/.local/bin/sync-gmail-wallpaper" ]; then
  mkdir -p "$REPO_DIR/gmail"
  cp "$HOME/.local/bin/sync-gmail-wallpaper" "$REPO_DIR/gmail/sync-gmail-wallpaper"
  chmod +x "$REPO_DIR/gmail/sync-gmail-wallpaper"
fi

if git -C "$WORK_DIR/ardia-src" merge-base --is-ancestor v0.2.54-nightly.1 HEAD 2>/dev/null; then
  git -C "$WORK_DIR/ardia-src" diff v0.2.54-nightly.1..HEAD \
    > "$REPO_DIR/patches/pr-18928-window-materials.patch"
  ARDIA_REV="$(git -C "$WORK_DIR/ardia-src" rev-parse v0.2.54-nightly.1)"
else
  ARDIA_REV="$(git -C "$WORK_DIR/ardia-src" rev-parse HEAD)"
fi
T3CODE_REV="$(git -C "$WORK_DIR/t3code-src" rev-parse HEAD)"
cat > "$REPO_DIR/versions.env" <<EOF
ARDIA_REPO="https://github.com/ardia-browser/ardia.git"
ARDIA_REV="$ARDIA_REV"

T3CODE_REPO="https://github.com/mantrakp04/t3code.git"
T3CODE_REV="$T3CODE_REV"
EOF

echo "Synced patches, plugin, launcher, and versions.env into $REPO_DIR"
git -C "$REPO_DIR" status -s
