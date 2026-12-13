# Store listing — Vanta Shield

## Name
Vanta Shield

## Short description (≤132 chars)
Fast ad, tracker and malware blocker: uBlock-grade filters, AdGuard lists, anti-adblock fixes and YouTube ad removal.

## Category
Chrome Web Store: Privacy & Security (or "Workflow & Planning" > not used). Opera add-ons: Privacy & Security. Edge: Productivity.

## Full description
Vanta Shield blocks ads, trackers and malware sites, quickly and quietly.

WHAT IT BLOCKS
• Ads: banners, video ads, pop-ups and pop-unders, sponsored posts
• Trackers and analytics that follow you across sites
• Known malware, scam and phishing domains
• Tracking tags in links (utm_, fbclid, gclid and 300+ more)
• Cookie-consent nags (optional annoyance filters too)

WHY IT'S DIFFERENT
• Big filter set on by default: EasyList, EasyPrivacy, uBlock Origin filters, AdGuard Base, AdGuard Tracking Protection, AdGuard URL Tracking and Peter Lowe's list. That's about 95,000 network rules and over 100,000 page filters.
• Lists refresh every day, without waiting for an extension update.
• Anti-adblock fixes: runs uBlock Origin-compatible scriptlets and advanced hiding rules (hides posts by text, removes overlays, unlocks scrolling).
• YouTube: strips ads from the player and skips any that slip through.
• Fast: blocking runs in the browser's own engine, not in JavaScript.

YOUR CONTROLS
• One-click pause per site
• "Hide an element" picker for anything left over
• "My filters": write your own rules in uBlock / Adblock Plus syntax
• Count of what was blocked on each page

PRIVACY
No data collection, no analytics, no accounts. Open source (GPLv3): https://github.com/unknownleaves/vanta-shield

TIP: For the strongest anti-adblock protection, switch on "Allow user scripts" for Vanta Shield. The welcome page shows you how.

## Privacy policy URL
https://github.com/unknownleaves/vanta-shield/blob/main/PRIVACY.md

## Homepage / support URL
https://github.com/unknownleaves/vanta-shield

## Single purpose (Chrome Web Store)
Block ads, trackers and malicious sites, and remove ad-related page elements, while the user browses.

## Permission justifications (Chrome Web Store "Privacy practices" tab)
- declarativeNetRequest: Blocks ad, tracker and malware requests using filter lists compiled into the browser's rule engine.
- declarativeNetRequestFeedback: Counts how many requests were blocked on the current page, shown in the popup and badge.
- host permissions (<all_urls>): Ads and trackers appear on every site, so filtering, element hiding and redirection of blocked ad scripts to harmless stand-ins must work on all sites.
- scripting: Injects element-hiding CSS and the element picker into pages.
- userScripts: Runs anti-adblock scriptlets (bundled with the extension, uBlock Origin-compatible) at document start on the specific sites that filter lists target. No remote code is executed: all script code ships in the package; filter lists only supply the site names and arguments.
- webNavigation: Applies the right cosmetic filters to each page and frame as it loads, and detects ad pop-up tabs to close them.
- tabs: Reads the current tab's address for the popup (site name, pause toggle) and closes ad pop-up tabs.
- storage / unlimitedStorage: Stores compiled filter lists (several MB) and user settings locally.
- alarms: Refreshes filter lists once a day.
- Remote code: No. Filter lists downloaded at runtime are data (text rules), not executable code.

## Data usage disclosures
Collects none of: personally identifiable info, health, financial, authentication, personal communications, location, web history, user activity, website content. Certify: not sold to third parties, not used for unrelated purposes, not used for creditworthiness.
