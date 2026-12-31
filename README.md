# browser

Personal Linux build of [Ardia](https://github.com/ardia-browser/ardia) tailored for **Niri (Wayland)** and **[T3 Code](https://github.com/mantrakp04/t3code)** — isolated from the official installation (`ardia2` / `~/.config/ardia2`), built around native GPU Liquid Glass blur and an agent-first sidebar workflow.

![Browsing with Liquid Glass sidebar, T3 branches, and unified bottom island](assets/showcase-browser.png)

![Embedded T3 Code workspace with screen-aligned live wallpaper blur](assets/showcase-t3code.png)

![Gmail Web with Liquid Glass v2.2.0 and sidebar-aligned blurred wallpaper](assets/showcase-gmail.png)

## What's Inside

- **Liquid Glass on Linux/Wayland** — translucent sidebar and native `zwlr_layer_shell_v1` Command Bar (`Ctrl+T` / `Ctrl+L`) composited directly over Niri's 3-pass GPU blur, with zero footer clutter and pre-warmed 0ms suggestions.
- **Native T3 Code Workspace** — nested project tree (`Active` → project monograms, `Settled`, `Working`), minimalist translucent status washes, one-click settle (with automatic return to your last active tab), `t3 <prompt>` directly from the Command Bar, and hidden `Not Secure` badge exclusively for T3 Code Web.
- **Gmail Liquid Glass (`gmail/`)** — ultra-light (~23 KB) userscript aligned with the Ardia sidebar wallpaper, dark translucent OTP/smart summary cards, transparent Reply/Forward bar, compact split-pane layout with label dots, and minimal 6-label/10-filter definitions.
- **Unified Bottom Glass Island** — Downloads and Media Player merged into a single horizontal translucent island with hover expansion, dynamic tab clearance, 2.8s track-transition grace cache, and working **Spotify Web** volume control via `ExecuteJavaScript`.
- **Clean Chrome & Custom Zoom** — root-level removal of Top Apps brand color tints, hidden `+ New Tab` placeholder, removed hover `Copy Link` button from the URL bar, custom integer zoom input (`50%–200%` via double-click in `Settings → Default page zoom`, and `25%–500%` via `Site Controls → … → Zoom → Custom Zoom…` or clicking the `Zoom: XX%` label), clean `"T3 Code"` URL label, and full profile isolation from official Ardia.

## Blur & T3 Code Architecture

### Real GPU Blur on Wayland (Niri)
- **Sidebar & Chrome:** Ardia's GPUI window runs with `WindowBackgroundAppearance::Blurred` and scaled `FallbackBackdrop` opacity, letting Niri's 3-pass GPU blur (`config/niri-blur.kdl`) shine cleanly through the sidebar.
- **Command Bar (`layer_bar.rs`):** On Wayland, Niri cannot blur a Chromium `wl_subsurface` from inside the same window surface. Opening `Ctrl+T` / `Ctrl+L` as a dedicated `WindowKind::LayerShell` overlay (`namespace: "ardia-command-bar"`, dynamic resize, cached `WarmCaches`) lets Niri apply real 3-pass GPU blur over any webpage, video, or app underneath.

### Embedded T3 Code Integration
- **Local Bridge (`plugins/t3code/helper/server.mjs`):** Serves the compiled `@t3tools/web` bundle on `127.0.0.1:38002`, proxies to the live T3 Code backend, syncs live thread/project states over `ArdiaControl.sock`, and exposes `/__ardia/settle`, `/__ardia/geometry` (via `niri msg -j`), and `/__ardia/wallpaper` (with `mtime`/`size` watching for instant wallpaper swaps).
- **Screen-Aligned Backdrop (`patches/t3code-web.patch`):** Because Chromium's subsurface is opaque (`XRGB8888`), T3 Code Web renders the live desktop wallpaper aligned to exact Niri window coordinates with matching blur and dark gradient scrim, plus Liquid Glass message bubbles matching the composer.

## Structure

```text
patches/
  ardia.patch          # Rust/GPUI patches against upstream Ardia
  t3code-web.patch     # 4-file Ardia integration patch for T3 Code web
plugins/t3code/        # Ardia plugin + Node helper bridge
gmail/                 # Gmail Liquid Glass userscript generator, labels & filters
config/niri-blur.kdl   # Niri blur + ardia-command-bar layer-rule
scripts/
  build.sh             # Apply patches, compile libardia_app.so + t3code-web, install
  sync-patches.sh      # Export local edits from ~/Datos/ardia2 back into this repo
  ardia2               # Isolated launcher (~/.config/ardia2)
  migrate-from-ardia.sh# Optional one-time profile copy from official Ardia
```

## Quick Start

```bash
# Add config/niri-blur.kdl rules to ~/.config/niri/config.kdl, then build & install:
./scripts/build.sh

# Launch isolated build:
ardia2

# After editing local sources in ~/Datos/ardia2, export clean patches back here:
./scripts/sync-patches.sh
```
