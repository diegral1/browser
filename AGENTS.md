# AGENTS.md

Concise engineering guide for working on `browser` (custom Linux Ardia + T3 Code build).

## Layout & Protected Paths

- **This repo:** `/home/diegral/Projects/browser` — source of truth for patches, T3 Code plugin, launcher, and Niri snippet.
- **Local build workspace:** `/home/diegral/Datos/ardia2/`
  - `ardia-src/` — Ardia Rust/GPUI checkout (`CARGO_TARGET_DIR=/home/diegral/Datos/ardia2/target`)
  - `t3code-src/` — T3 Code checkout (only `apps/web/src/ardia/*` is patched)
  - `t3code-web/` — built `@t3tools/web` static bundle served by `server.mjs`
  - `dist/` — installed runtime (`libardia_app.so` + precompiled `ArdiaCore` binary)
  - `plugins/t3code/` — synced to `~/.config/ardia2/Plugins/t3code/`
- **Never touch official installations:** `/usr/bin/ardia`, `/usr/lib/ardia`, `~/.config/ardia`, `~/.local/share/ardia-gpui`, `/opt/t3code-nightly-bin`, `~/.t3`.

## Hard Rules

- **No comments in Rust files** inside `ardia-src` (upstream repo convention).
- **Atomic `.so` installs only** (running browser maps `libardia_app.so`):
  ```bash
  cp .../libardia_app_host.so /home/diegral/Datos/ardia2/dist/libardia_app.so.new && \
  chmod 755 /home/diegral/Datos/ardia2/dist/libardia_app.so.new && \
  mv -f /home/diegral/Datos/ardia2/dist/libardia_app.so.new /home/diegral/Datos/ardia2/dist/libardia_app.so
  ```
- **Linux `ArdiaCore` caveat:** `crates/ardia-engine/src/page_script.js` is macOS/WebKit-only. On Linux, `ArdiaCore` is a precompiled C++ binary; page automation (e.g. Spotify Web volume) must go through `TabCommand::ExecuteJavaScript` in `crates/ardia-app/src/media.rs`.
- **Wayland blur caveat:** Niri cannot blur a sibling Chromium `wl_subsurface` from inside Ardia's main `wl_surface`. Floating blurred overlays (like `Ctrl+T` / `Ctrl+L` in `crates/ardia-ui/src/omnibox/layer_bar.rs`) must use `WindowKind::LayerShell` with a matching `layer-rule` in `~/.config/niri/config.kdl`.

## Fast Iteration Commands

```bash
# Incremental Rust build (~1m15s with warm target cache)
cd /home/diegral/Datos/ardia2/ardia-src && \
CARGO_TARGET_DIR=/home/diegral/Datos/ardia2/target \
  cargo build --profile ci-package --target x86_64-unknown-linux-gnu -p ardia-app-host

# Sync helper changes
node --check /home/diegral/Datos/ardia2/plugins/t3code/helper/server.mjs && \
  cp /home/diegral/Datos/ardia2/plugins/t3code/helper/server.mjs ~/.config/ardia2/Plugins/t3code/helper/server.mjs

# Export updated patches & plugin back into this repo before committing
/home/diegral/Projects/browser/scripts/sync-patches.sh
```
