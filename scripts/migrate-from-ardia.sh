#!/usr/bin/env bash
set -euo pipefail

SRC_CHROMIUM="$HOME/.config/ardia"
SRC_GPUI="$HOME/.local/share/ardia-gpui"
SRC_SHARE="$HOME/.local/share/ardia"
DST_DATA="${ARDIA2_DATA_DIR:-$HOME/.config/ardia2}"
DST_CFG="${ARDIA2_CONFIG_HOME:-$HOME/.config/ardia2-config}"
DST_CHROMIUM="$DST_DATA/Chromium"

if pgrep -f "/home/diegral/Datos/ardia2/dist/ardia" >/dev/null 2>&1; then
  echo "ERROR: Ardia 2 está abierto. Cierra Ardia 2 antes de migrar para no sobrescribir session.json/Cookies." >&2
  exit 1
fi

echo "==> Respaldando plugins y grants actuales de Ardia 2..."
BACKUP_TMP="$(mktemp -d /tmp/ardia2-migrate-keep.XXXXXX)"
trap 'rm -rf "$BACKUP_TMP"' EXIT
for keep in Plugins PluginsV3 PluginStorage; do
  if [ -d "$DST_DATA/$keep" ]; then
    cp -a "$DST_DATA/$keep" "$BACKUP_TMP/"
  fi
done

echo "==> Copiando configuración GPUI desde $SRC_GPUI (solo lectura en Ardia oficial)..."
mkdir -p "$DST_DATA" "$DST_CFG/ardia" "$DST_CHROMIUM"

for item in \
  session.json \
  bookmarks-cache.json \
  air-traffic.json \
  app-icon.json \
  downloads.json \
  imported-bookmarks.json \
  linux-webui-imported.json \
  live.canonical.json \
  omnibox-redirects.json \
  onboarding.json \
  password-app-pairing.json \
  pins-backup.json \
  Favicons \
  Scripts \
  sync; do
  if [ -e "$SRC_GPUI/$item" ]; then
    rm -rf "${DST_DATA:?}/$item"
    cp -a "$SRC_GPUI/$item" "$DST_DATA/$item"
  fi
done

if [ -d "$SRC_CHROMIUM/config" ]; then
  echo "==> Copiando config/ y themes/ de Ardia oficial..."
  mkdir -p "$DST_DATA/config" "$DST_CFG/ardia"
  for cfgfile in config.json themes; do
    if [ -e "$SRC_CHROMIUM/config/$cfgfile" ]; then
      rm -rf "${DST_DATA:?}/config/$cfgfile" "${DST_CFG:?}/ardia/$cfgfile"
      cp -a "$SRC_CHROMIUM/config/$cfgfile" "$DST_DATA/config/$cfgfile"
      cp -a "$SRC_CHROMIUM/config/$cfgfile" "$DST_CFG/ardia/$cfgfile"
    fi
  done
fi

if [ -d "$SRC_CHROMIUM/Notes" ]; then
  rm -rf "${DST_DATA:?}/Notes"
  cp -a "$SRC_CHROMIUM/Notes" "$DST_DATA/Notes"
fi

if [ -d "$SRC_SHARE/userscripts" ]; then
  mkdir -p "$DST_DATA/Scripts"
  cp -an "$SRC_SHARE/userscripts/." "$DST_DATA/Scripts/" 2>/dev/null || true
fi

echo "==> Copiando perfil Chromium (logins, cookies, extensiones, historial, marcadores, sesiones)..."
rm -rf "${DST_CHROMIUM:?}"
mkdir -p "$DST_CHROMIUM"
tar -C "$SRC_CHROMIUM" \
  --exclude='Singleton*' \
  --exclude='*.lock' \
  --exclude='ArdiaControl.*' \
  --exclude='Ardia Crash Reports' \
  --exclude='Crash Reports' \
  --exclude='Cache' \
  --exclude='Code Cache' \
  --exclude='GPUCache' \
  --exclude='GPUPersistentCache' \
  --exclude='GrShaderCache' \
  --exclude='GraphiteDawnCache' \
  --exclude='DawnGraphiteCache' \
  --exclude='DawnWebGPUCache' \
  --exclude='ShaderCache' \
  --exclude='Service Worker/CacheStorage' \
  --exclude='Service Worker/ScriptCache' \
  --exclude='BrowserMetrics*' \
  --exclude='config' \
  --exclude='plugins' \
  --warning=no-file-changed \
  -cf - . | tar -C "$DST_CHROMIUM" -xf - || true

echo "==> Haciendo backup atómico de bases SQLite (Cookies, Login Data, History, Web Data)..."
for db in \
  "Default/Cookies" \
  "Default/Login Data" \
  "Default/Login Data For Account" \
  "Default/History" \
  "Default/Web Data" \
  "Default/Account Web Data" \
  "Default/Favicons" \
  "Default/Top Sites" \
  "Default/Shortcuts" \
  "Default/Network Action Predictor"; do
  if [ -f "$SRC_CHROMIUM/$db" ]; then
    rm -f "$DST_CHROMIUM/$db" "$DST_CHROMIUM/${db}-journal" "$DST_CHROMIUM/${db}-wal" "$DST_CHROMIUM/${db}-shm"
    if ! sqlite3 "$SRC_CHROMIUM/$db" ".backup '$DST_CHROMIUM/$db'" 2>/dev/null; then
      cp -a "$SRC_CHROMIUM/$db" "$DST_CHROMIUM/$db"
    fi
  fi
done

echo "==> Restaurando plugins de Ardia 2 (linux-glass + t3code) y grants..."
for keep in Plugins PluginsV3 PluginStorage; do
  if [ -d "$BACKUP_TMP/$keep" ]; then
    rm -rf "${DST_DATA:?}/$keep"
    cp -a "$BACKUP_TMP/$keep" "$DST_DATA/$keep"
  fi
done

# Asegura que los plugins v1.3.0 estén sincronizados desde /home/diegral/Datos/ardia2/plugins
cp -a /home/diegral/Datos/ardia2/plugins/linux-glass "$DST_DATA/Plugins/"
cp -a /home/diegral/Datos/ardia2/plugins/t3code "$DST_DATA/Plugins/"

echo "==> Ajustando session.json (minimalismMode: false, conservando todos tus perfiles/tabs/settings)..."
node -e '
const fs = require("fs");
const p = process.env.DST_DATA + "/session.json";
if (fs.existsSync(p)) {
  const s = JSON.parse(fs.readFileSync(p, "utf8"));
  if (s.settings && typeof s.settings === "object") {
    s.settings.minimalismMode = false;
  }
  fs.writeFileSync(p, JSON.stringify(s, null, 2));
}
' DST_DATA="$DST_DATA"

echo "✅ Migración completa hacia $DST_DATA. Ardia oficial (~/.config/ardia y ~/.local/share/ardia-gpui) quedó 100% intacto."
