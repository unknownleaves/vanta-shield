# OperaShield

A fast ad, tracker and malware blocker for Opera (works in any Chromium browser).

## What it does

- **Network blocking** with the same lists uBlock Origin uses: EasyList, EasyPrivacy, uBlock filters, uBlock privacy, uBlock quick fixes, uBlock badware (malware and scam sites) and Peter Lowe's ad servers. That's about 150,000 filters compiled into the browser's built-in blocking engine (declarativeNetRequest). Plain domain filters are packed into shared rules, so the whole set fits inside Chromium's rule limit.
- **Auto-updating lists:** they download on install and refresh every 24 hours, with no need to update the extension itself.
- **Cosmetic hiding** of leftover ad boxes (about 30,000 element-hiding filters, injected as user-level CSS).
- **YouTube:** strips ad data from player responses before the player sees it. If an ad still slips through, it is muted, fast-forwarded and skipped, and feed ads are hidden.
- **Tracking parameters** (utm_*, fbclid, gclid, msclkid and others) are removed from links you open.
- **Optional extras:** cookie-notice hiding (on by default) and annoyances (pop-ups, social widgets).
- **Popup:** shows blocked counts, a per-site pause switch, an element picker ("Hide an element") and manual filter updates.

## Install (Windows)

Paste into PowerShell:

```powershell
irm https://raw.githubusercontent.com/unknownleaves/operashield/main/install.ps1 | iex
```

Then in Opera: Developer mode → **Load unpacked** → paste the path the script copied. Run the same command again to update.

## Layout

- `src/`: the extension (load this folder unpacked)
  - `compiler.js`: converts ABP/uBO filter syntax and hosts files into DNR rules and cosmetic data
  - `background.js`: downloads lists, installs rules, injects CSS, counts blocks, handles the popup
  - `youtube-main.js`, `youtube-skip.js`: YouTube ad handling
  - `picker.js`: element picker
  - `rules/tracking-params.json`: static rules that strip tracking parameters
- `install.ps1`: Windows installer and updater

## Limits

Chromium extensions can't run uBlock's scriptlets or procedural filters (`:has-text`, `+js(...)`), so those filters are skipped.
