# Vanta Shield

An ad, tracker and malware blocker for Chrome, Edge, Opera, Brave, Vivaldi and Firefox. It uses uBlock Origin's filtering features and blocks more by default.

## Install

Store links will appear here once the listings are approved. Until then, packages for every browser are on the [Releases](../../releases) page.

### Direct install for Opera on Windows

Paste into PowerShell:

```powershell
irm https://raw.githubusercontent.com/unknownleaves/vanta-shield/main/install.ps1 | iex
```

The script downloads the extension, loads it into Opera (Developer mode → Load unpacked) and switches on **Allow user scripts**. Run the same line again to update.

## What's inside

| | Vanta Shield |
|---|---|
| Network rules | ~26,000 dynamic (refreshed daily) + ~69,000 static (AdGuard, rebuilt daily on GitHub) |
| Page filters | ~83,000 element-hiding, ~17,000 scriptlet and ~2,300 procedural filters |
| Lists on by default | EasyList, EasyPrivacy, uBlock filters (+quick fixes, unbreak, privacy, badware), Peter Lowe, uBlock cookie notices, AdGuard Base, AdGuard URL Tracking, AdGuard Tracking Protection |
| Optional | Fanboy Annoyances |
| Scriptlets (`##+js(...)`) | all 153 uBlock Origin scriptlets, injected before page scripts through `chrome.userScripts` |
| Procedural filters | `:has-text` `:upward` `:remove` `:style` `:matches-css(-before/-after)` `:min-text-length` `:xpath` `:matches-attr` `:matches-path` `:matches-media` `:watch-attr` `:remove-attr` `:remove-class`, nested `:has()`/`:not()` |
| Network options | `$redirect` (uBlock's stand-in resources), `$removeparam`, `$csp`, `$popup`, `$denyallow`, `$to`, `$method`, `$badfilter`, `$important`, party/type/domain options, `$document`/`$generichide`/`$elemhide` exceptions |
| Extras | YouTube ad stripping and skipping, tracking-parameter removal, element picker, per-site pause, "My filters" page |

### Filter coverage, measured

Results from compiling uBlock Origin's **own default lists** (EasyList, EasyPrivacy, uBlock filters with all includes, privacy, quick fixes, badware, unbreak, Peter Lowe):

- 177,097 filters, of which **175,398 are supported (99.0%)**
- Unsupported (1,699): `$redirect-rule` (464), `$urlskip` (229), some generic popup filters, HTML filters (`##^`), `$replace`, `$header`, CNAME and IP options. These need APIs that Chromium extensions no longer get.

### Compared with uBlock Origin

Vanta Shield is ahead of uBlock Origin's default setup on:
- **More blocking out of the box:** the AdGuard Base, URL Tracking and Tracking Protection lists plus cookie notices are on by default, adding ~69,000 network rules beyond uBlock's default set.
- **Daily list updates** for every list. uBlock Origin Lite only gets new lists when the extension itself updates.
- **YouTube handling and tracking-parameter stripping built in.**

uBlock Origin (full, Manifest V2) still does better at:
- Regex `$removeparam`, `$redirect-rule`, `$urlskip`, HTML filtering, the logger, and dynamic filtering (the "firewall" grid). These need the blocking webRequest API, which Chromium removed for new extensions.

## Browsers

| Package | Browsers |
|---|---|
| `vanta-shield-chromium-*.zip` | Chrome, Edge, Opera, Brave, Vivaldi (Chromium 121+) |
| `vanta-shield-firefox-*.zip` | Firefox 140+ (uses bundled core rulesets because Firefox allows fewer dynamic rules) |

Safari would need a Mac build through Xcode and an Apple Developer account. It isn't included yet.

## Development

- `node tools/build.mjs [version]`: builds `dist/` packages for all browsers
- `.github/workflows/publish.yml`: weekly build, GitHub Release and store uploads (once store API keys are added as repository secrets)
- `store/`: listing text, permission justifications, screenshots and promo images

- `src/`: the extension (load this folder unpacked)
  - `compiler.js`: turns ABP/uBO/AdGuard syntax into declarativeNetRequest rules and cosmetic data
  - `background.js`: downloads lists, installs rules, injects CSS and scriptlets, blocks popups, handles the popup
  - `cosmetic.js`: procedural filter engine
  - `lists.js`: the filter lists
  - `scriptlets/`, `war/`: generated from uBlock Origin (`node tools/build-vendor.mjs /path/to/uBlock`)
  - `rulesets/`: static AdGuard rulesets (`node tools/build-static.mjs`)
- `.github/workflows/rebuild.yml`: daily rebuild of the scriptlets and static rulesets

Licence: GPLv3. See NOTICE.md for credits.
