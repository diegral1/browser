#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="${ARDIA2_DIR:-$HOME/Datos/ardia2}"
DATA_DIR="${ARDIA2_DATA_DIR:-$HOME/.config/ardia2}"
source "$REPO_DIR/versions.env"

mkdir -p "$WORK_DIR/dist" "$DATA_DIR/Plugins"

if [ ! -d "$WORK_DIR/ardia-src/.git" ]; then
  git clone "$ARDIA_REPO" "$WORK_DIR/ardia-src"
  git -C "$WORK_DIR/ardia-src" checkout "$ARDIA_REV"
  if [ -f "$REPO_DIR/patches/pr-18928-window-materials.patch" ]; then
    git -C "$WORK_DIR/ardia-src" apply "$REPO_DIR/patches/pr-18928-window-materials.patch"
  fi
  git -C "$WORK_DIR/ardia-src" apply "$REPO_DIR/patches/ardia.patch"
fi

echo "==> Building app-host (ci-package)..."
(
  cd "$WORK_DIR/ardia-src"
  CARGO_TARGET_DIR="$WORK_DIR/target" \
    cargo build --profile ci-package --target x86_64-unknown-linux-gnu -p app-host
)

echo "==> Installing libardia_app.so atomically..."
cp "$WORK_DIR/target/x86_64-unknown-linux-gnu/ci-package/libardia_app_host.so" "$WORK_DIR/dist/libardia_app.so.new"
chmod 755 "$WORK_DIR/dist/libardia_app.so.new"
mv -f "$WORK_DIR/dist/libardia_app.so.new" "$WORK_DIR/dist/libardia_app.so"

if [ "${BUILD_T3WEB:-0}" = "1" ] || [ ! -d "$WORK_DIR/t3code-web" ]; then
  if [ ! -d "$WORK_DIR/t3code-src/.git" ]; then
    git clone "$T3CODE_REPO" "$WORK_DIR/t3code-src"
    git -C "$WORK_DIR/t3code-src" checkout "$T3CODE_REV"
    git -C "$WORK_DIR/t3code-src" apply "$REPO_DIR/patches/t3code-web.patch"
  fi
  echo "==> Building @t3tools/web..."
  (
    cd "$WORK_DIR/t3code-src"
    CI=true COREPACK_ENABLE_STRICT=0 pnpm_config_manage_package_manager_versions=false pnpm_config_engine_strict=false \
      pnpm install --filter @t3tools/web... --frozen-lockfile
    CI=true COREPACK_ENABLE_STRICT=0 pnpm_config_manage_package_manager_versions=false pnpm_config_engine_strict=false \
      pnpm --filter @t3tools/web build
  )
  rm -rf "$WORK_DIR/t3code-web"
  cp -a "$WORK_DIR/t3code-src/apps/web/dist" "$WORK_DIR/t3code-web"
fi

echo "==> Syncing T3 Code plugin and launcher..."
mkdir -p "$WORK_DIR/plugins" "$HOME/.local/bin"
rm -rf "$WORK_DIR/plugins/t3code" "$DATA_DIR/Plugins/t3code"
cp -a "$REPO_DIR/plugins/t3code" "$WORK_DIR/plugins/t3code"
cp -a "$REPO_DIR/plugins/t3code" "$DATA_DIR/Plugins/t3code"
node --check "$DATA_DIR/Plugins/t3code/helper/server.mjs"
install -m 755 "$REPO_DIR/scripts/ardia2" "$HOME/.local/bin/ardia2"

echo "==> Done! Launch with: ardia2"
