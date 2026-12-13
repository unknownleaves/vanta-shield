import { Compiler, preprocess, hostSuffixes } from './compiler.js';

const GH = 'https://raw.githubusercontent.com';
export const LISTS = [
  { id: 'easylist', name: 'EasyList (ads)', core: true,
    urls: [`${GH}/easylist/easylist/gh-pages/easylist.txt`, 'https://easylist.to/easylist/easylist.txt'] },
  { id: 'ubo', name: 'uBlock filters', core: true,
    urls: [`${GH}/uBlockOrigin/uAssets/master/filters/filters.txt`] },
  { id: 'ubo-quick', name: 'uBlock quick fixes', core: true,
    urls: [`${GH}/uBlockOrigin/uAssets/master/filters/quick-fixes.txt`] },
  { id: 'easyprivacy', name: 'EasyPrivacy (trackers)', core: true,
    urls: [`${GH}/easylist/easylist/gh-pages/easyprivacy.txt`, 'https://easylist.to/easylist/easyprivacy.txt'] },
  { id: 'ubo-privacy', name: 'uBlock privacy', core: true,
    urls: [`${GH}/uBlockOrigin/uAssets/master/filters/privacy.txt`] },
  { id: 'ubo-badware', name: 'Malware & scam sites', core: true,
    urls: [`${GH}/uBlockOrigin/uAssets/master/filters/badware.txt`] },
  { id: 'pgl', name: "Peter Lowe's ad servers", core: true,
    urls: [`${GH}/uBlockOrigin/uAssets/master/thirdparties/pgl.yoyo.org/as/serverlist`,
      'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext'] },
  { id: 'cookies', name: 'Cookie notices', option: 'cookies',
    urls: [`${GH}/uBlockOrigin/uAssets/master/filters/annoyances-cookies.txt`] },
  { id: 'annoyances', name: 'Annoyances (popups, social widgets)', option: 'annoyances',
    urls: [`${GH}/easylist/easylist/gh-pages/fanboy-annoyance.txt`, 'https://secure.fanboy.co.nz/fanboy-annoyance.txt'] }
];

const PAUSE_RULE_ID = 1_000_000;
const USER_ALLOW_BASE = 1_000_001;
const UPDATE_EVERY_MIN = 24 * 60;
const DEFAULT_SETTINGS = { cookies: true, annoyances: false, youtube: true };

// ---------- storage helpers ----------
const get = async (k, d) => (await chrome.storage.local.get(k))[k] ?? d;
const set = (k, v) => chrome.storage.local.set({ [k]: v });

let cosmetic = null;      // { generic, specific, exceptions, genericHideHosts }
let genericCssCache = null;
let pausedCache = null;
let userCache = null;

async function loadCosmetic() {
  if (cosmetic) return cosmetic;
  cosmetic = await get('cosmetic', null);
  if (cosmetic) cosmetic.genericHideHostsSet = new Set(cosmetic.genericHideHosts || []);
  return cosmetic;
}
async function paused() { return pausedCache ??= new Set(await get('paused', [])); }
async function userSelectors() { return userCache ??= await get('userSelectors', {}); }
async function settings() { return { ...DEFAULT_SETTINGS, ...(await get('settings', {})) }; }

// ---------- filter download & compile ----------
async function fetchText(urls) {
  let lastErr;
  for (const url of urls) {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      const t = await r.text();
      if (t.length < 100) throw new Error(`empty ${url}`);
      return { text: t, url };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function fetchWithIncludes(urls) {
  const { text, url } = await fetchText(urls);
  const { includes } = preprocess(text);
  const parts = [text];
  for (const inc of includes) {
    try {
      const incUrl = new URL(inc, url).href;
      if (new URL(incUrl).origin !== new URL(url).origin) continue; // same-origin includes only
      parts.push((await fetchText([incUrl])).text);
    } catch (e) { console.warn('include failed', inc, e); }
  }
  return parts;
}

let updating = null;
export function updateFilters() {
  return updating ??= doUpdate().finally(() => { updating = null; });
}

async function doUpdate() {
  await set('status', { state: 'updating', at: Date.now() });
  const opts = await settings();
  const compiler = new Compiler({ maxRules: 29000, maxRegex: 900 });
  const loaded = [], failed = [];
  for (const list of LISTS) {
    if (list.option && !opts[list.option]) continue;
    try {
      for (const t of await fetchWithIncludes(list.urls)) compiler.addList(t);
      loaded.push(list.name);
    } catch (e) { failed.push(list.name); console.warn('list failed', list.id, e); }
  }
  if (!loaded.length) {
    await set('status', { state: 'error', at: Date.now(), message: 'Could not download any filter list. Check your connection.' });
    return;
  }
  let rules = compiler.buildRules(1);
  rules = await dropUnsupportedRegex(rules);
  const installed = await installRules(rules);
  await set('allowIds', rules.filter(r => r.action.type !== 'block').map(r => r.id));
  allowIds = null;
  const cos = compiler.buildCosmetic();
  await set('cosmetic', cos);
  cosmetic = null; genericCssCache = null;
  await loadCosmetic();
  const meta = {
    updatedAt: Date.now(), rules: installed, networkFilters: compiler.stats.network,
    cosmeticFilters: compiler.stats.cosmetic, lists: loaded, failed
  };
  await set('meta', meta);
  await set('status', { state: 'ok', at: Date.now() });
  return meta;
}

async function dropUnsupportedRegex(rules) {
  const out = [];
  for (const r of rules) {
    if (r.condition.regexFilter) {
      try {
        const res = await chrome.declarativeNetRequest.isRegexSupported({ regex: r.condition.regexFilter, isCaseSensitive: !!r.condition.isUrlFilterCaseSensitive });
        if (!res.isSupported) continue;
      } catch { continue; }
    }
    out.push(r);
  }
  return out;
}

// Replace all list rules atomically; if Chromium rejects a rule, drop it and retry.
async function installRules(rules) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.filter(r => r.id < PAUSE_RULE_ID).map(r => r.id);
  let addRules = rules;
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
      return addRules.length;
    } catch (e) {
      const msg = String(e && e.message || e);
      const m = /rule with id (\d+)/i.exec(msg);
      if (m) { const bad = +m[1]; addRules = addRules.filter(r => r.id !== bad); continue; }
      if (/limit|exceed/i.test(msg)) { addRules = addRules.slice(0, Math.floor(addRules.length * 0.9)); continue; }
      throw e;
    }
  }
  throw new Error('Could not install rules');
}

// ---------- pause (allowlist) ----------
async function applyPauseRules() {
  const list = [...(await paused())];
  const removeRuleIds = [PAUSE_RULE_ID];
  const addRules = list.length ? [{
    id: PAUSE_RULE_ID, priority: 100, action: { type: 'allowAllRequests' },
    condition: { requestDomains: list, resourceTypes: ['main_frame', 'sub_frame'] }
  }] : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  await registerYouTube();
}

function isPausedHost(set, host) {
  return hostSuffixes(host).some(h => set.has(h));
}

// ---------- YouTube ----------
async function registerYouTube() {
  const opts = await settings();
  const p = await paused();
  const ids = ['yt-main', 'yt-skip'];
  try { await chrome.scripting.unregisterContentScripts({ ids }); } catch {}
  if (!opts.youtube || p.has('youtube.com') || p.has('www.youtube.com')) return;
  await chrome.scripting.registerContentScripts([
    { id: 'yt-main', js: ['youtube-main.js'], matches: ['*://*.youtube.com/*'], runAt: 'document_start', world: 'MAIN', allFrames: true },
    { id: 'yt-skip', js: ['youtube-skip.js'], matches: ['*://*.youtube.com/*'], runAt: 'document_start', allFrames: false }
  ]);
}

// ---------- cosmetic injection ----------
async function cssForFrame(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname;
  if (isPausedHost(await paused(), host)) return null;
  const cos = await loadCosmetic();
  const user = await userSelectors();
  const userSels = hostSuffixes(host).flatMap(h => user[h] || []);
  if (!cos) return userSels.map(s => `${s}{display:none!important}`).join('\n') || null;
  const sfx = hostSuffixes(host);
  const exc = new Set(cos.exceptions['*'] || []);
  let noGeneric = false;
  for (const h of sfx) {
    for (const s of cos.exceptions[h] || []) exc.add(s);
    if (cos.genericHideHostsSet.has(h)) noGeneric = true;
  }
  const sels = [];
  for (const h of sfx) for (const s of cos.specific[h] || []) if (!exc.has(s)) sels.push(s);
  sels.push(...userSels);
  let css = sels.map(s => `${s}{display:none!important}`).join('\n');
  if (!noGeneric) {
    const globalExc = new Set(cos.exceptions['*'] || []);
    const hostOnly = [...exc].filter(s => !globalExc.has(s));
    genericCssCache ??= cos.generic.filter(s => !globalExc.has(s)).map(s => `${s}{display:none!important}`).join('\n');
    if (!hostOnly.length) css += '\n' + genericCssCache;
    else css += '\n' + cos.generic.filter(s => !exc.has(s)).map(s => `${s}{display:none!important}`).join('\n');
  }
  return css;
}

async function injectCosmetic(tabId, frameId, url) {
  const css = await cssForFrame(url);
  if (!css) return;
  try {
    await chrome.scripting.insertCSS({ target: { tabId, frameIds: [frameId] }, css, origin: 'USER' });
  } catch { /* restricted page, closed tab, etc. */ }
}

chrome.webNavigation.onCommitted.addListener(d => { injectCosmetic(d.tabId, d.frameId, d.url); });

// ---------- counters ----------
const tabCounts = new Map();
let total = null, totalDirty = false, allowIds = null;
chrome.webNavigation.onBeforeNavigate.addListener(d => { if (d.frameId === 0) tabCounts.set(d.tabId, 0); });
chrome.tabs.onRemoved.addListener(id => tabCounts.delete(id));
if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async info => {
    if (info.rule.ruleId >= PAUSE_RULE_ID) return;
    if (info.rule.rulesetId === 'tracking_params') return;
    allowIds ??= new Set(await get('allowIds', []));
    if (allowIds.has(info.rule.ruleId)) return; // only count blocks
    if (info.request.tabId >= 0) tabCounts.set(info.request.tabId, (tabCounts.get(info.request.tabId) || 0) + 1);
    if (total === null) total = await get('total', 0);
    total++; totalDirty = true;
  });
}
setInterval(() => { if (totalDirty) { totalDirty = false; set('total', total); } }, 5000);

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(reply, e => reply({ error: String(e && e.message || e) }));
  return true;
});

async function handle(msg, sender) {
  switch (msg.type) {
    case 'getState': {
      const tab = msg.tabId != null ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
      let host = '';
      try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) host = u.hostname.replace(/^www\./, ''); } catch {}
      let tabCount = tabCounts.get(msg.tabId);
      if (tabCount == null && msg.tabId != null) {
        try { tabCount = (await chrome.declarativeNetRequest.getMatchedRules({ tabId: msg.tabId })).rulesMatchedInfo.length; } catch { tabCount = 0; }
      }
      const p = await paused();
      const user = await userSelectors();
      return {
        host, paused: host ? isPausedHost(p, host) : false, tabCount: tabCount || 0,
        total: total ?? await get('total', 0), meta: await get('meta', null), status: await get('status', null),
        settings: await settings(), userCount: host ? hostSuffixes(host).reduce((n, h) => n + (user[h] || []).length, 0) : 0
      };
    }
    case 'setPaused': {
      const p = await paused();
      const host = msg.host.toLowerCase();
      if (msg.paused) p.add(host); else for (const h of hostSuffixes(host)) { p.delete(h); p.delete('www.' + h); }
      await set('paused', [...p]);
      await applyPauseRules();
      return { ok: true };
    }
    case 'updateNow': return { meta: await updateFilters() };
    case 'setSetting': {
      const s = await settings();
      s[msg.key] = msg.value;
      await set('settings', s);
      if (msg.key === 'youtube') await registerYouTube();
      else updateFilters();
      return { ok: true };
    }
    case 'addUserSelector': {
      const host = msg.host.toLowerCase().replace(/^www\./, '');
      const u = await userSelectors();
      (u[host] ||= []).includes(msg.selector) || u[host].push(msg.selector);
      await set('userSelectors', u);
      return { ok: true };
    }
    case 'resetUserSelectors': {
      const u = await userSelectors();
      for (const h of hostSuffixes(msg.host)) delete u[h];
      await set('userSelectors', u);
      return { ok: true };
    }
    case 'startPicker': {
      await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, files: ['picker.js'] });
      return { ok: true };
    }
    case 'cssForUrl': return { css: await cssForFrame(msg.url) }; // used by tests
  }
}

// ---------- lifecycle ----------
async function ensureFresh() {
  const meta = await get('meta', null);
  if (!meta || Date.now() - meta.updatedAt > UPDATE_EVERY_MIN * 60_000) await updateFilters();
}

chrome.runtime.onInstalled.addListener(async () => {
  chrome.alarms.create('update', { periodInMinutes: UPDATE_EVERY_MIN });
  await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
  chrome.action.setBadgeBackgroundColor({ color: '#e5484d' });
  await applyPauseRules();
  await ensureFresh();
});
chrome.runtime.onStartup.addListener(async () => {
  await registerYouTube();
  await ensureFresh();
});
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'update') updateFilters(); });
