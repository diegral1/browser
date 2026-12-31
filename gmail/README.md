# Gmail Liquid Glass & Inbox Automation (Ardia 2)

Custom Gmail Web styling, wallpaper sync, label schema, and permanent filter definitions for the isolated `ardia2` build.

> **Never commit credentials:** OAuth client secrets and tokens stay strictly outside this repo (`~/.config/gws/`).

## Files

- `sync-gmail-wallpaper` — Generates a screen-aligned blurred crop of `~/.config/quickshell/theme.json`'s wallpaper (matching `config/niri-blur.kdl` and Ardia's `#0b0c0e40` tint) and installs the fast, minimal `gmail-liquid-glass.user.js` userscript (v2.1.0) into `~/.config/ardia2`.
- `install.sh` — Installs `sync-gmail-wallpaper` into `~/.local/bin/` and runs it.
- `labels.json` — Minimal 6-label schema (`ESPOL`, `Finanzas`, `Pedidos`, `Dev` + hidden `Dev/CI`, `Cuentas`, `Lectura`) with official Gmail palette colors.
- `filters.json` — Permanent Gmail filter rules (CI/deploy archiving, promo auto-trash with receipt/security protection, ESPOL/finance/order/dev/security auto-labeling).

## Userscript Design (v2.1.0)

- **Seamless glass over Ardia sidebar** — transparent chrome, single blurred wallpaper image embedded once as base64 JPEG (`quality=88`, ~78 KB total).
- **Performance-first CSS** — `backdrop-filter` restricted only to the expanded hover sidebar and search pill; zero layout transitions on row label dots; single `<style>` injection.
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
  const queries = [
    'label:Cuentas subject:("verification code" OR "código de verificación" OR "two-factor" OR "OTP") older_than:1d',
  ];
  for (const q of queries) {
    const threads = GmailApp.search(q, 0, 100);
    if (threads.length) GmailApp.moveThreadsToTrash(threads);
  }
}
```
