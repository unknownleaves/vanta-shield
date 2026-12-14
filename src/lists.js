// Filter lists used by Vanta Shield.
const GH = 'https://raw.githubusercontent.com';
const UA = `${GH}/uBlockOrigin/uAssets/master/filters`;
const AG = `${GH}/AdguardTeam/FiltersRegistry/master/platforms/extension/ublock/filters`;
// role 'core':   network rules become dynamic rules (refreshed daily)
// role 'static': network rules ship as bundled static rulesets (rebuilt daily on GitHub);
//                cosmetic + scriptlet filters are still refreshed daily here
export const LISTS = [
  { id: 'vanta', name: 'Vanta Shield filters', role: 'core', trusted: true, urls: [`${GH}/unknownleaves/vanta-shield/main/filters/vanta-filters.txt`] },
  { id: 'easylist', name: 'EasyList', role: 'core', urls: [`${GH}/easylist/easylist/gh-pages/easylist.txt`, 'https://easylist.to/easylist/easylist.txt'] },
  { id: 'ubo', name: 'uBlock filters', role: 'core', trusted: true, urls: [`${UA}/filters.txt`] },
  { id: 'ubo-quick', name: 'uBlock quick fixes', role: 'core', trusted: true, urls: [`${UA}/quick-fixes.txt`] },
  { id: 'ubo-unbreak', name: 'uBlock unbreak', role: 'core', trusted: true, urls: [`${UA}/unbreak.txt`] },
  { id: 'easyprivacy', name: 'EasyPrivacy', role: 'core', urls: [`${GH}/easylist/easylist/gh-pages/easyprivacy.txt`, 'https://easylist.to/easylist/easyprivacy.txt'] },
  { id: 'ubo-privacy', name: 'uBlock privacy', role: 'core', trusted: true, urls: [`${UA}/privacy.txt`] },
  { id: 'ubo-badware', name: 'Malware & scam sites', role: 'core', trusted: true, urls: [`${UA}/badware.txt`] },
  { id: 'pgl', name: "Peter Lowe's list", role: 'core', urls: [`${GH}/uBlockOrigin/uAssets/master/thirdparties/pgl.yoyo.org/as/serverlist`] },
  { id: 'cookies', name: 'Cookie notices', role: 'core', trusted: true, option: 'cookies', urls: [`${UA}/annoyances-cookies.txt`] },
  { id: 'annoyances', name: 'Annoyances', role: 'core', option: 'annoyances', urls: [`${GH}/easylist/easylist/gh-pages/fanboy-annoyance.txt`] },
  { id: 'ag-base', name: 'AdGuard Base', role: 'static', option: 'adguard', urls: [`${AG}/2.txt`] },
  { id: 'ag-url', name: 'AdGuard URL tracking', role: 'core', option: 'adguard', urls: [`${AG}/17.txt`] },
  { id: 'ag-tracking', name: 'AdGuard Tracking Protection', role: 'static', option: 'adguardTracking', urls: [`${AG}/3.txt`] }
];
export const STATIC_FOR_OPTION = { adguard: ['ag-base'], adguardTracking: ['ag-tracking'] };

// Always-on tracking parameters (merged with list removeparam rules; Chromium applies one per request).
export const TRACKING_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name',
  'utm_cid', 'utm_reader', 'utm_referrer', 'utm_social', 'utm_brand', 'utm_pubreferrer', 'utm_swu', 'utm_viz_id', 'fbclid',
  'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'mc_eid', 'mc_cid', 'igshid', 'igsh', 'yclid', '_hsenc', '_hsmi',
  'mkt_tok', 'twclid', 'ttclid', 'li_fat_id', 'oly_enc_id', 'oly_anon_id', 'vero_id', 'vero_conv', 'rb_clickid', 's_cid',
  '_openstat', 'wickedid', 'ss_email_id'];
