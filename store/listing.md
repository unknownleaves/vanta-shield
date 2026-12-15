# Store listing — Vanta Shield

## Name
Vanta Shield

## Short description (≤132 chars)
Fast ad, tracker and malware blocker with anti-adblock fixes, pop-up blocking and YouTube ad removal.

## Category
Privacy & Security (or Tools)

## Full description (no third-party product names: Chrome rejects lists of names as keyword spam)
Vanta Shield blocks ads, trackers, pop-ups and dangerous sites, so pages load faster and cleaner.

WHAT IT BLOCKS
• Banner, video and sponsored ads
• Pop-ups, pop-unders and pages that redirect you to ads
• Trackers and analytics that follow you from site to site
• Known malware, scam and phishing sites, including fake "click Allow" notification scams
• Tracking tags added to links you open
• Cookie-consent banners (optional extra filters for other annoyances)

WHY IT'S DIFFERENT
• Around 95,000 network rules and 100,000 page filters, on by default
• Filters refresh every day, without waiting for an extension update
• Anti-adblock fixes: gets past "please disable your adblocker" walls on many sites
• Strict pop-up protection on every site: a new tab only opens when it matches what you clicked
• YouTube: removes ads from the player and skips any that slip through
• Fast: blocking runs inside the browser's own engine

YOUR CONTROLS
• Pause protection on any site with one click
• "Hide an element" picker for anything left over
• "My filters" for writing your own rules
• See how much was blocked on each page

PRIVACY
No data collection, no analytics, no accounts. Open source.

TIP: For the strongest protection, switch on "Allow user scripts" for Vanta Shield. The welcome page shows you how.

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
