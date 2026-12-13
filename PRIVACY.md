# Vanta Shield privacy policy

_Last updated: 13 December 2026_

Vanta Shield is an ad, tracker and malware blocker. **It does not collect, store, sell or send any personal data.**

## What happens on your device
- **Filter lists** are downloaded once a day from their public sources (GitHub-hosted mirrors of EasyList, EasyPrivacy, uBlock Origin filters, AdGuard filters and Peter Lowe's list). These are plain requests for public files. No identifiers, browsing data or cookies are sent with them.
- **Blocking happens locally**, through the browser's built-in rule engine. The pages you visit are never sent anywhere.
- **Settings** stay in your browser's local extension storage: sites you paused, elements you hid, your own filters and a running count of blocked items. They never leave your device.

## What we don't do
- No analytics, telemetry, crash reporting, accounts or ads.
- No reading or transmitting of page content, form data, passwords or browsing history.
- No selling or sharing of data with anyone. There is no data to share.

## Permissions, and why they're needed
- **Read and change data on all websites / declarativeNetRequest:** to block ad and tracker requests and hide ad elements on any site you visit.
- **userScripts / scripting:** to run anti-adblock fixes ("scriptlets") and cosmetic filters inside pages.
- **webNavigation / tabs:** to apply the right filters to each page and frame, and to close ad pop-up tabs.
- **storage / unlimitedStorage:** to keep the compiled filter lists and your settings on your device.
- **alarms:** to refresh filter lists daily.

## Contact
Open an issue at https://github.com/unknownleaves/vanta-shield/issues
