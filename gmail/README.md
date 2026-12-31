# Gmail Liquid Glass & Inbox Automation (Ardia 2)

Custom Gmail Web styling, wallpaper sync, label schema, and permanent filter definitions for the isolated `ardia2` build.

> **Never commit credentials:** OAuth client secrets and tokens stay strictly outside this repo (`~/.config/gws/`).

## Files

- `sync-gmail-wallpaper` — Generates a screen-aligned blurred crop of `~/.config/quickshell/theme.json`'s wallpaper (matching `config/niri-blur.kdl` and Ardia's `#0b0c0e40` tint) and installs the ultra-light `gmail-liquid-glass.user.js` userscript (v2.2.0, ~23 KB) into `~/.config/ardia2`.
- `install.sh` — Installs `sync-gmail-wallpaper` into `~/.local/bin/` and runs it.
- `clean-otps.py` — Optional one-shot script to move strictly expired OTP/verification-code emails (`older_than:1d`, subject-matched, excluding `Finanzas`/`Pedidos`/`ESPOL` and non-OTP security alerts) to Trash via `gws` OAuth. Not installed as a background service; use the cloud **Google Apps Script** snippet below if you want zero local PC usage.
- `labels.json` — Minimal 6-label schema (`ESPOL`, `Finanzas`, `Pedidos`, `Dev` + hidden `Dev/CI`, `Cuentas`, `Lectura`) with official Gmail palette colors.
- `filters.json` — Permanent Gmail filter rules (CI/deploy archiving, promo auto-trash with receipt/security protection, ESPOL/finance/order/dev/security auto-labeling).

## Userscript Design (v2.2.0)

- **Seamless glass over Ardia sidebar** — transparent chrome, single downscaled blurred wallpaper JPEG (~11 KB, total userscript ~23 KB) for instant parse & GPU decode.
- **Performance-first CSS** — `backdrop-filter` restricted only to the expanded hover sidebar and search pill; zero `:has()` selectors; zero universal `*` scrollbar selectors; zero `MutationObserver` overhead; zero layout transitions on row label dots.
- **Dark-mode fixes** — dark translucent OTP/smart summary cards (`.DC5CAd`, `.rilGhd`, `.Padco`), transparent Reply/Forward strip (`.nr.wR`), crisp search highlights (`.il`), readable Settings sheets, and fixed hover action icons (`.bqX` never uses `background` shorthand).
- **Compact split-pane layout** — tight columns and 10px label dots that expand on row hover.

## Gmail Web Settings

- Dark theme, Comfortable density, Right reading pane
- Single Inbox view (no `Social` / `Updates` / `Promotions` tabs), no importance markers
- Keyboard shortcuts ON, Undo Send 30s, Send & Archive ON
- Hidden sidebar clutter: `Starred`, `Snoozed`, `All Mail`, `Trash`, `Important`, `Dev/CI` (`Drafts` and `Spam` set to show only if unread)

## Usage

```bash
# Install / regenerate after changing wallpaper
./gmail/install.sh
# Or directly once installed:
sync-gmail-wallpaper
```

## Auto-expire OTPs (Optional Google Apps Script)

Create a time-driven trigger (every 4h) at [script.google.com](https://script.google.com) to automatically trash expired verification codes:

```javascript
function cleanExpiredOtps() {
  const q = 'subject:("verification code" OR "código de verificación" OR "código de inicio de sesión" OR "security code" OR "login code" OR "temporary" "code" OR "one-time password" OR "one-time code" OR "OTP" OR "2FA code" OR "código de un solo uso") -label:Finanzas -label:Pedidos -label:ESPOL older_than:1d';
  const threads = GmailApp.search(q, 0, 100);
  if (threads.length) GmailApp.moveThreadsToTrash(threads);
}
```
