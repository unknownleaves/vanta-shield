import { Compiler, preprocess, hostSuffixes, entityKeys } from './compiler.js';
import { FNS, SCRIPTLETS } from './scriptlets/lib.js';
import { LISTS, STATIC_FOR_OPTION, TRACKING_PARAMS } from './lists.js';

export const STATIC_ALLOW_ID_BASE = 500000; // static ruleset allow rules use ids >= this

const PAUSE_RULE_ID = 1_000_000;
const USER_RULE_BASE = 900_000;
const UPDATE_EVERY_MIN = 24 * 60;
const DEFAULT_SETTINGS = { cookies: true, annoyances: false, youtube: true, adguard: true, adguardTracking: true, popupGuard: true };

// Browsers differ in how many dynamic rules an extension may add (Chromium 30k, Firefox 5k).
const DNR = chrome.declarativeNetRequest;
const DYN_MAX = DNR.MAX_NUMBER_OF_DYNAMIC_RULES || DNR.MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES || 5000;
const HAS_STATIC_CORE = (chrome.runtime.getManifest().declarative_net_request?.rule_resources || []).some(r => r.id.startsWith('core-'));
// When the dynamic budget is small, core network rules come from the bundled 'core' ruleset instead.
const USE_STATIC_CORE = HAS_STATIC_CORE && DYN_MAX < 20000;
const CORE_BUDGET = Math.max(1000, Math.min(29000, DYN_MAX - 1500));

const get = async (k, d) => (await chrome.storage.local.get(k))[k] ?? d;
const set = (k, v) => chrome.storage.local.set({ [k]: v });

let cosmetic = null, genericCssCache = null, pausedCache = null, userCache = null, redirectMap = null;

function mergeCosmetic(a, b) {
  if (!b) return a;
  if (!a) a = { generic: [], specific: {}, exceptions: {}, css: {}, procedural: {}, scriptlets: {}, scriptletExc: {}, popupDomains: [], genericHideHosts: [] };
  const cat = k => [...(a[k] || []), ...(b[k] || [])];
  const out = { ...a, generic: cat('generic'), popupDomains: cat('popupDomains'), genericHideHosts: cat('genericHideHosts'),
    popupRules: cat('popupRules'), popupAllow: cat('popupAllow'), popupSites: cat('popupSites'), adDomains: cat('adDomains') };
  for (const k of ['specific', 'exceptions', 'css', 'procedural', 'scriptlets', 'scriptletExc']) {
    out[k] = { ...(a[k] || {}) };
    for (const [h, v] of Object.entries(b[k] || {})) out[k][h] = [...(out[k][h] || []), ...v];
  }
  return out;
}

async function loadCosmetic() {
  if (cosmetic) return cosmetic;
  cosmetic = mergeCosmetic(await get('cosmetic', null), await get('userCosmetic', null));
  if (cosmetic) {
    cosmetic.genericHideHostsSet = new Set(cosmetic.genericHideHosts || []);
    cosmetic.popupSet = new Set(cosmetic.popupDomains || []);
  }
  return cosmetic;
}
async function paused() { return pausedCache ??= new Set(await get('paused', [])); }
async function userSelectors() { return userCache ??= await get('userSelectors', {}); }
async function settings() { return { ...DEFAULT_SETTINGS, ...(await get('settings', {})) }; }
const isPausedHost = (s, host) => hostSuffixes(host).some(h => s.has(h) || s.has(h.replace(/^www\./, '')));

// ---------- downloads ----------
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
  const parts = [text];
  for (const inc of preprocess(text).includes) {
    try {
      const incUrl = new URL(inc, url).href;
      if (new URL(incUrl).origin !== new URL(url).origin) continue;
      parts.push((await fetchText([incUrl])).text);
    } catch (e) { console.warn('include failed', inc, e); }
  }
  return parts;
}

// ---------- update pipeline ----------
let updating = null;
export function updateFilters() { return updating ??= doUpdate().finally(() => { updating = null; }); }

const COSMETIC_LINE = /^[^\s\/|@^$#]*?(#@?#|#@?\?#|#@?\$#|#@?\$\?#|#@?%#|\$@?\$)/;

async function doUpdate() {
  await set('status', { state: 'updating', at: Date.now() });
  const opts = await settings();
  redirectMap ??= await (await fetch(chrome.runtime.getURL('war/map.json'))).json();
  const core = new Compiler({ maxRules: CORE_BUDGET, maxRegex: Math.min(900, Math.floor(CORE_BUDGET / 10)), maxUnsafe: Math.min(4500, Math.floor(CORE_BUDGET / 2)), redirects: redirectMap, scriptlets: SCRIPTLETS });
  if (!USE_STATIC_CORE) core.addList(TRACKING_PARAMS.map(p => `$removeparam=${p}`).join('\n'));
  const loaded = [], failed = [];
  for (const list of LISTS) {
    if (list.option && !opts[list.option]) continue;
    try {
      const parts = await fetchWithIncludes(list.urls);
      core.trusted = !!list.trusted;
      for (const t of parts) {
        if (list.role === 'static' || (USE_STATIC_CORE && list.role === 'core')) {
          for (const line of preprocess(t).lines) if (COSMETIC_LINE.test(line)) core.addLine(line);
        } else core.addList(t, { trusted: !!list.trusted });
      }
      loaded.push(list.name);
    } catch (e) { failed.push(list.name); console.warn('list failed', list.id, e); }
  }
  if (!loaded.length) {
    await set('status', { state: 'error', at: Date.now(), message: 'Could not download any filter list. Check your connection.' });
    return;
  }
  let rules = core.buildRules(1);
  rules = await dropUnsupportedRegex(rules);
  const installed = await installRules(rules);
  const prevIds = await get('allowIds', []);
  await set('allowIds', [...rules.filter(r => r.action.type !== 'block').map(r => r.id), ...prevIds.filter(i => i >= USER_RULE_BASE)]);
  allowIds = null;
  await set('cosmetic', core.buildCosmetic());
  cosmetic = null; genericCssCache = null; popupIndex = null;
  await loadCosmetic();
  await applyStaticRulesets();
  const scriptletMode = await installScriptlets();
  const meta = {
    updatedAt: Date.now(), rules: installed, staticRules: await staticRuleCount(),
    networkFilters: core.stats.network, cosmeticFilters: core.stats.cosmetic,
    scriptletFilters: core.stats.scriptlet, proceduralFilters: core.stats.procedural,
    skipped: core.stats.skipped, lists: loaded, failed, scriptletMode
  };
  await set('meta', meta);
  await set('status', { state: 'ok', at: Date.now() });
  return meta;
}

async function dropUnsupportedRegex(rules) {
  const out = [];
  for (const r of rules) {
    if (r.condition.regexFilter) {
      if (typeof DNR.isRegexSupported === 'function') {
        try {
          const res = await DNR.isRegexSupported({ regex: r.condition.regexFilter, isCaseSensitive: !!r.condition.isUrlFilterCaseSensitive });
          if (!res.isSupported) continue;
        } catch { continue; }
      }
    }
    out.push(r);
  }
  return out;
}

async function installRules(rules) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.filter(r => r.id < USER_RULE_BASE).map(r => r.id);
  let addRules = rules;
  for (let attempt = 0; attempt < 300; attempt++) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
      return addRules.length;
    } catch (e) {
      const msg = String(e && e.message || e);
      const m = /rule with id (\d+)/i.exec(msg);
      if (m) { const bad = +m[1]; addRules = addRules.filter(r => r.id !== bad); continue; }
      if (/limit|exceed|maximum/i.test(msg)) { addRules = addRules.slice(0, Math.floor(addRules.length * 0.95)); continue; }
      throw e;
    }
  }
  throw new Error('Could not install rules');
}

// ---------- user filters ("My filters") ----------
async function compileUserFilters() {
  redirectMap ??= await (await fetch(chrome.runtime.getURL('war/map.json'))).json();
  const text = await get('userFilters', '');
  const c = new Compiler({ maxRules: 5000, maxRegex: 50, redirects: redirectMap, scriptlets: SCRIPTLETS });
  c.addList(text, { trusted: true });
  let rules = await dropUnsupportedRegex(c.buildRules(USER_RULE_BASE));
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.filter(r => r.id >= USER_RULE_BASE && r.id < PAUSE_RULE_ID).map(r => r.id);
  try { await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules: rules }); }
  catch (e) { await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds }); console.warn('user rules', e); }
  const ids = await get('allowIds', []);
  await set('allowIds', [...ids.filter(i => i < USER_RULE_BASE), ...rules.filter(r => r.action.type !== 'block').map(r => r.id)]);
  allowIds = null;
  await set('userCosmetic', c.buildCosmetic());
  cosmetic = null; genericCssCache = null; popupIndex = null;
  await installScriptlets();
  return { rules: rules.length, cosmetic: c.stats.cosmetic, scriptlets: c.stats.scriptlet, procedural: c.stats.procedural, skipped: c.stats.skipped };
}

// ---------- static rulesets ----------
async function applyStaticRulesets() {
  const opts = await settings();
  const manifestIds = (chrome.runtime.getManifest().declarative_net_request?.rule_resources || []).map(r => r.id);
  const prefixes = USE_STATIC_CORE ? ['core'] : [];
  for (const [opt, ids] of Object.entries(STATIC_FOR_OPTION)) if (opts[opt]) prefixes.push(...ids);
  const wanted = id => prefixes.some(p => id === p || id.startsWith(p + '-'));
  const enable = manifestIds.filter(wanted);
  const disable = manifestIds.filter(id => !wanted(id));
  try { await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: enable, disableRulesetIds: disable }); }
  catch {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: disable }).catch(() => {});
    for (const id of enable) await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [id] }).catch(() => {});
  }
}
async function staticRuleCount() {
  let counts = {};
  try { counts = await (await fetch(chrome.runtime.getURL('rulesets/counts.json'))).json(); } catch {}
  const enabled = await chrome.declarativeNetRequest.getEnabledRulesets();
  return enabled.reduce((n, id) => n + (counts[id] || 0), 0);
}

// ---------- scriptlets ----------
async function userScriptsOK() {
  try { if (!chrome.userScripts) return false; await chrome.userScripts.getScripts(); return true; } catch { return false; }
}

function groupScriptlets(cos) {
  const groups = new Map();
  for (const [host, keys] of Object.entries(cos.scriptlets || {})) {
    for (const key of keys) {
      const [name, ...args] = JSON.parse(key);
      const info = SCRIPTLETS[name];
      if (!info) continue;
      if (!groups.has(info.fn)) groups.set(info.fn, { info, map: {}, exc: {}, hosts: new Set(), entities: new Set() });
      const g = groups.get(info.fn);
      (g.map[host] ||= []).push(args);
      (host.endsWith('.*') ? g.entities : g.hosts).add(host);
    }
  }
  const excAll = [];
  for (const [host, keys] of Object.entries(cos.scriptletExc || {})) {
    for (const key of keys) {
      if (key === '*') { if (host !== '*') excAll.push(host); continue; }
      const [name, ...args] = JSON.parse(key);
      const info = SCRIPTLETS[name];
      if (!info || !groups.has(info.fn)) continue;
      (groups.get(info.fn).exc[host] ||= []).push(args);
    }
  }
  return { groups, excAll };
}

function scriptletCode(g, excAll) {
  const { info } = g;
  return `(function(){try{
const scriptletGlobals={};
${info.deps.map(d => FNS[d]).join('\n')}
${FNS[info.fn]}
const M=${JSON.stringify(g.map)},X=${JSON.stringify(g.exc)},XA=${JSON.stringify(excAll)};
const keys=[];let h=location.hostname;while(h){keys.push(h);const i=h.indexOf('.');if(i<0)break;h=h.slice(i+1);}
for(const s of keys.slice()){const l=s.split('.');for(let k=1;k<=2&&k<l.length;k++)keys.push(l.slice(0,l.length-k).join('.')+'.*');}
if(keys.some(k=>XA.includes(k)))return;
const ex=new Set();for(const k of keys)for(const a of X[k]||[])ex.add(JSON.stringify(a));
const done=new Set();
for(const k of keys)for(const a of M[k]||[]){const j=JSON.stringify(a);if(ex.has(j)||done.has(j))continue;done.add(j);try{${info.fn}(...a);}catch(e){}}
}catch(e){}})();`;
}

const VALID_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
async function installScriptlets() {
  if (!(await userScriptsOK())) return 'fallback';
  const existing = await chrome.userScripts.getScripts();
  if (existing.length) await chrome.userScripts.unregister({ ids: existing.map(s => s.id) });
  const cos = await loadCosmetic();
  if (!cos) return 'userScripts';
  const p = [...(await paused())];
  const excludeMatches = p.flatMap(h => [`*://${h}/*`, `*://*.${h}/*`]);
  const { groups, excAll } = groupScriptlets(cos);
  const regs = [];
  for (const [fn, g] of groups) {
    const code = scriptletCode(g, excAll);
    const world = g.info.world === 'ISOLATED' ? 'USER_SCRIPT' : 'MAIN';
    const hosts = [...g.hosts].filter(h => VALID_HOST.test(h));
    if (hosts.length) regs.push({ id: `os-${fn}`, matches: hosts.map(h => `*://*.${h}/*`), excludeMatches, js: [{ code }], runAt: 'document_start', allFrames: true, world });
    const ents = [...g.entities].filter(e => /^[a-z0-9.-]+\.\*$/.test(e));
    if (ents.length) regs.push({ id: `os-e-${fn}`, matches: ['*://*/*'], includeGlobs: ents.flatMap(e => [`*://*.${e}/*`, `*://${e}/*`]), excludeMatches, js: [{ code }], runAt: 'document_start', allFrames: true, world });
  }
  try { await chrome.userScripts.register(regs); }
  catch (e) {
    console.warn('userScripts.register failed, registering one by one', e);
    for (const r of regs) await chrome.userScripts.register([r]).catch(err => console.warn('skip', r.id, err));
  }
  return 'userScripts';
}

// Fallback when chrome.userScripts is off: inject per frame as it commits.
async function injectScriptletsFallback(tabId, frameId, url) {
  let host;
  try { host = new URL(url).hostname; } catch { return; }
  if (!host || isPausedHost(await paused(), host)) return;
  const cos = await loadCosmetic();
  if (!cos || !cos.scriptlets) return;
  const keys = [...hostSuffixes(host), ...entityKeys(host)];
  const exc = new Set();
  for (const k of keys) for (const e of cos.scriptletExc[k] || []) exc.add(e);
  if (keys.some(k => (cos.scriptletExc[k] || []).includes('*'))) return;
  const calls = new Map();
  for (const k of keys) for (const key of cos.scriptlets[k] || []) {
    if (exc.has(key)) continue;
    const [name, ...args] = JSON.parse(key);
    const info = SCRIPTLETS[name];
    if (!info) continue;
    if (!calls.has(info.fn)) calls.set(info.fn, { info, list: [] });
    calls.get(info.fn).list.push(args);
  }
  if (!calls.size || await userScriptsOK()) return;
  for (const [fn, { info, list }] of calls) {
    const world = info.world === 'ISOLATED' ? 'ISOLATED' : 'MAIN';
    const target = { tabId, frameIds: [frameId] };
    try {
      await chrome.scripting.executeScript({ target, files: [`scriptlets/fallback/${fn}.js`], world, injectImmediately: true });
      await chrome.scripting.executeScript({
        target, world, injectImmediately: true, args: [fn, list],
        func: (name, argLists) => {
          const k = Symbol.for('vantashield.scriptlets');
          const f = self[k] && self[k][name];
          if (!f) return;
          for (const a of argLists) { try { f(...a); } catch {} }
        }
      });
    } catch { /* restricted frame */ }
  }
}

// ---------- pause (allowlist) ----------
async function applyPauseRules() {
  const list = [...(await paused())];
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [PAUSE_RULE_ID],
    addRules: list.length ? [{ id: PAUSE_RULE_ID, priority: 100, action: { type: 'allowAllRequests' }, condition: { requestDomains: list, resourceTypes: ['main_frame', 'sub_frame'] } }] : []
  });
  await registerYouTube();
  await installScriptlets();
}

// ---------- YouTube ----------
async function registerYouTube() {
  const opts = await settings();
  const p = await paused();
  try { await chrome.scripting.unregisterContentScripts({ ids: ['yt-main', 'yt-skip', 'popup-guard'] }); } catch {}
  const scripts = [];
  if (opts.youtube && !p.has('youtube.com') && !p.has('www.youtube.com')) scripts.push(
    { id: 'yt-main', js: ['youtube-main.js'], matches: ['*://*.youtube.com/*'], runAt: 'document_start', world: 'MAIN', allFrames: true },
    { id: 'yt-skip', js: ['youtube-skip.js'], matches: ['*://*.youtube.com/*'], runAt: 'document_start', allFrames: false });
  if (opts.popupGuard) {
    const excludeMatches = [...p].flatMap(h => [`*://${h}/*`, `*://*.${h}/*`]);
    scripts.push({ id: 'popup-guard', js: ['popup-guard.js'], matches: ['http://*/*', 'https://*/*'], ...(excludeMatches.length ? { excludeMatches } : {}), runAt: 'document_start', world: 'MAIN', allFrames: true, matchOriginAsFallback: true });
  }
  if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
}

// ---------- cosmetic injection ----------
const hideRule = s => `${s}{display:none!important}`;
// User-origin CSS only beats page CSS when !important.
const importantRule = r => {
  const i = r.lastIndexOf('{');
  const sel = r.slice(0, i), body = r.slice(i + 1, -1);
  return `${sel}{${body.split(';').map(d => d.trim()).filter(Boolean).map(d => /!important$/i.test(d) ? d : d + ' !important').join(';')}}`;
};

async function cssForFrame(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname;
  if (isPausedHost(await paused(), host)) return null;
  const cos = await loadCosmetic();
  const user = await userSelectors();
  const sfx = hostSuffixes(host);
  const keys = [...sfx, ...entityKeys(host)];
  const userSels = sfx.flatMap(h => user[h] || []);
  if (!cos) return userSels.map(hideRule).join('\n') || null;
  const globalExc = new Set(cos.exceptions['*'] || []);
  const exc = new Set(globalExc);
  let noGeneric = false;
  for (const h of keys) {
    for (const s of cos.exceptions[h] || []) exc.add(s);
    if (cos.genericHideHostsSet.has(h)) noGeneric = true;
  }
  const parts = [];
  for (const h of keys) for (const s of cos.specific[h] || []) if (!exc.has(s)) parts.push(hideRule(s));
  for (const h of keys) for (const r of (cos.css || {})[h] || []) parts.push(importantRule(r));
  for (const s of userSels) parts.push(hideRule(s));
  let css = parts.join('\n');
  if (!noGeneric) {
    const hostOnly = [...exc].some(s => !globalExc.has(s));
    genericCssCache ??= cos.generic.filter(s => !globalExc.has(s)).map(hideRule).join('\n');
    css += '\n' + (hostOnly ? cos.generic.filter(s => !exc.has(s)).map(hideRule).join('\n') : genericCssCache);
  }
  return css;
}

async function proceduralFor(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return []; }
  if (!host || isPausedHost(await paused(), host)) return [];
  const cos = await loadCosmetic();
  if (!cos || !cos.procedural) return [];
  const keys = [...hostSuffixes(host), ...entityKeys(host)];
  const exc = new Set(cos.exceptions['*'] || []);
  for (const k of keys) for (const s of cos.exceptions[k] || []) exc.add(s);
  const out = new Set();
  for (const k of keys) for (const s of cos.procedural[k] || []) if (!exc.has(s)) out.add(s);
  return [...out];
}

chrome.webNavigation.onCommitted.addListener(async d => {
  injectScriptletsFallback(d.tabId, d.frameId, d.url);
  const css = await cssForFrame(d.url);
  if (!css) return;
  try { await chrome.scripting.insertCSS({ target: { tabId: d.tabId, frameIds: [d.frameId] }, css, origin: 'USER' }); } catch {}
});

// ---------- popup blocking ----------
// Checks every new tab a page opens (and the first redirects inside it) against $popup filters,
// known ad-server domains, and sites known for pop-up abuse.
const patternCache = new Map();
function patternToRegex(p) {
  if (patternCache.has(p)) return patternCache.get(p);
  let re = null;
  if (p && p !== '*') {
    if (p.length > 2 && p.startsWith('/') && p.endsWith('/')) { try { re = new RegExp(p.slice(1, -1), 'i'); } catch { re = /$^/; } }
    else {
      let body = p, pre = '', post = '';
      if (body.startsWith('||')) { pre = '^[a-z-]+://(?:[^/?#]*\\.)?'; body = body.slice(2); }
      else if (body.startsWith('|')) { pre = '^'; body = body.slice(1); }
      if (body.endsWith('|')) { post = '$'; body = body.slice(0, -1); }
      body = body.replace(/[.+?${}()[\]\\|]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^\\w.%-]|$)');
      try { re = new RegExp(pre + body + post, 'i'); } catch { re = /$^/; }
    }
  }
  patternCache.set(p, re);
  return re;
}
const siteKeys = host => [...hostSuffixes(host), ...entityKeys(host)];
const baseDomain = h => h.split('.').slice(-2).join('.');
function ruleMatches(r, url, targetHost, srcHost) {
  if (r.t && baseDomain(targetHost) === baseDomain(srcHost)) return false;
  const keys = siteKeys(srcHost);
  if (r.i && !r.i.some(d => keys.includes(d))) return false;
  if (r.x && r.x.some(d => keys.includes(d))) return false;
  const re = patternToRegex(r.p);
  return !re || re.test(url);
}
let popupIndex = null;
async function popupData() {
  if (popupIndex) return popupIndex;
  const cos = await loadCosmetic();
  if (!cos) return null;
  return popupIndex = {
    domains: new Set([...(cos.popupDomains || []), ...(cos.adDomains || [])]),
    rules: cos.popupRules || [], allow: cos.popupAllow || [], sites: new Set(cos.popupSites || [])
  };
}
async function isAdPopup(url, srcUrl) {
  let target, src;
  try { target = new URL(url); src = new URL(srcUrl); } catch { return false; }
  if (!/^https?:$/.test(target.protocol) || !/^https?:$/.test(src.protocol)) return false;
  if (isPausedHost(await paused(), src.hostname)) return false;
  const P = await popupData();
  if (!P) return false;
  const th = target.hostname, sh = src.hostname;
  if (P.allow.some(r => ruleMatches(r, url, th, sh))) return false;
  if (hostSuffixes(th).some(h => P.domains.has(h))) return true;
  if (P.rules.some(r => ruleMatches(r, url, th, sh))) return true;
  if (baseDomain(th) !== baseDomain(sh) && siteKeys(sh).some(k => P.sites.has(k))) return true;
  return false;
}
const popupWatch = new Map(); // new tabId -> { src, until }
async function checkPopup(tabId, url) {
  const w = popupWatch.get(tabId);
  if (!w || Date.now() > w.until) { popupWatch.delete(tabId); return; }
  if (await isAdPopup(url, w.src)) {
    popupWatch.delete(tabId);
    chrome.tabs.remove(tabId).catch(() => {});
    if (total === null) total = await get('total', 0);
    bump(w.srcTab);
  }
}
// "Tab-under": the site opens the real page in a new tab and sends the ORIGINAL tab to an ad.
const spawned = new Map(); // source tabId -> { src, at, child, childUrl }
async function isTabUnder(url, s) {
  let t, o;
  try { t = new URL(url); o = new URL(s.src); } catch { return false; }
  if (!/^https?:$/.test(t.protocol) || baseDomain(t.hostname) === baseDomain(o.hostname)) return false;
  if (isPausedHost(await paused(), o.hostname)) return false;
  const P = await popupData();
  if (P && hostSuffixes(t.hostname).some(h => P.domains.has(h))) return true;   // known ad server
  if (P && siteKeys(o.hostname).some(k => P.sites.has(k))) return true;         // known pop-up site
  // Any site: it just opened one of its OWN pages in a new tab and is now sending you elsewhere.
  let childUrl = s.childUrl;
  try { const c = await chrome.tabs.get(s.child); childUrl = c.pendingUrl || c.url || childUrl; } catch {}
  try { return baseDomain(new URL(childUrl).hostname) === baseDomain(o.hostname); } catch { return false; }
}
chrome.webNavigation.onCreatedNavigationTarget.addListener(async d => {
  let src = '';
  try { src = (await chrome.tabs.get(d.sourceTabId)).url; } catch {}
  if (!src) return;
  spawned.set(d.sourceTabId, { src, at: Date.now(), child: d.tabId, childUrl: d.url });
  popupWatch.set(d.tabId, { src, srcTab: d.sourceTabId, until: Date.now() + 8000 });
  checkPopup(d.tabId, d.url);
});
const handledTabs = new Map(); // tabId -> time until which the blocked-page handler leaves it alone
// The page the site opened in the new tab, once it's known (new tabs often start as about:blank).
async function childPage(s) {
  let src;
  try { src = new URL(s.src); } catch { return null; }
  for (let i = 0; i < 8; i++) {
    let u = s.childUrl;
    try { const c = await chrome.tabs.get(s.child); u = c.pendingUrl || c.url || u; } catch { return null; }
    try {
      const x = new URL(u);
      if (/^https?:$/.test(x.protocol)) return baseDomain(x.hostname) === baseDomain(src.hostname) ? x.href : null;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  return null;
}
chrome.webNavigation.onBeforeNavigate.addListener(async d => {
  if (d.frameId !== 0) return;
  const s = spawned.get(d.tabId);
  if (!s || Date.now() - s.at > 4000) return;
  if (await isTabUnder(d.url, s)) {
    spawned.delete(d.tabId);
    handledTabs.set(d.tabId, Date.now() + 5000);   // stop the blocked-page handler undoing this
    // Keep everything in ONE tab: load the page the site opened (e.g. the next chapter) right here
    // and close the extra tab. If that page isn't known/same-site, just put the original page back.
    const target = await childPage(s);
    if (target) {
      chrome.tabs.update(d.tabId, { url: target }).catch(() => {});
      chrome.tabs.remove(s.child).catch(() => {});
      popupWatch.delete(s.child);
    } else {
      chrome.tabs.update(d.tabId, { url: s.src }).catch(() => {});
    }
    if (total === null) total = await get('total', 0);
    bump(d.tabId);
  }
});
// Pop-ups often open as about:blank or a harmless URL, then redirect to the ad.
chrome.webNavigation.onBeforeNavigate.addListener(d => { if (d.frameId === 0 && popupWatch.has(d.tabId)) checkPopup(d.tabId, d.url); });
chrome.webNavigation.onCommitted.addListener(d => { if (d.frameId === 0 && popupWatch.has(d.tabId)) checkPopup(d.tabId, d.url); });

// ---------- blocked ad pages: don't leave the user staring at an error ----------
// When a page sends a tab (or a pop-up) to an ad that gets blocked, go back / close instead.
const lastPage = new Map(); // tabId -> last committed http(s) page
chrome.webNavigation.onCommitted.addListener(d => {
  if (d.frameId === 0 && /^https?:/.test(d.url)) lastPage.set(d.tabId, d.url);
});
chrome.tabs.onRemoved.addListener(id => { lastPage.delete(id); spawned.delete(id); popupWatch.delete(id); });
chrome.webNavigation.onErrorOccurred.addListener(async d => {
  if (d.frameId !== 0 || !/ERR_BLOCKED_BY_CLIENT/.test(d.error || '')) return;
  if ((handledTabs.get(d.tabId) || 0) > Date.now()) return;
  const w = popupWatch.get(d.tabId);
  if (w && Date.now() - w.until < 30000) {        // a pop-up/new tab whose ad was blocked: close it
    popupWatch.delete(d.tabId);
    chrome.tabs.remove(d.tabId).catch(() => {});
    return;
  }
  const prev = lastPage.get(d.tabId);
  if (!prev) return;                                // typed into a fresh tab: show the block page
  try { if (baseDomain(new URL(prev).hostname) === baseDomain(new URL(d.url).hostname)) return; } catch { return; }
  chrome.tabs.update(d.tabId, { url: prev }).catch(() => {});   // redirected to a blocked ad: go back
});

// ---------- counters ----------
// Unpacked installs get a live hook (onRuleMatchedDebug). Store installs don't, so there we
// read matched rules per tab when a page is left or the popup asks.
const DEBUG_HOOK = !!chrome.declarativeNetRequest.onRuleMatchedDebug;
const tabCounts = new Map();
const navStart = new Map();
let total = null, totalDirty = false, allowIds = null;
async function isBlockRule(ruleId, rulesetId) {
  if (ruleId >= PAUSE_RULE_ID) return false;
  if (rulesetId === '_dynamic') { allowIds ??= new Set(await get('allowIds', [])); return !allowIds.has(ruleId); }
  return ruleId < STATIC_ALLOW_ID_BASE;
}
async function matchedCount(tabId) {
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId, minTimeStamp: navStart.get(tabId) || 0 });
    let n = 0;
    for (const m of rulesMatchedInfo) if (await isBlockRule(m.rule.ruleId, m.rule.rulesetId)) n++;
    return n;
  } catch { return null; }
}
function bump(tabId, n = 1) {
  if (tabId >= 0) tabCounts.set(tabId, (tabCounts.get(tabId) || 0) + n);
  total += n; totalDirty = true;
}
async function flushTab(tabId) {
  if (DEBUG_HOOK) return;
  const n = await matchedCount(tabId);
  if (n) { if (total === null) total = await get('total', 0); total += n; totalDirty = true; }
}
chrome.webNavigation.onBeforeNavigate.addListener(async d => {
  if (d.frameId !== 0) return;
  await flushTab(d.tabId);
  tabCounts.set(d.tabId, 0);
  navStart.set(d.tabId, Date.now());
});
chrome.tabs.onRemoved.addListener(async id => { await flushTab(id); tabCounts.delete(id); navStart.delete(id); });
if (DEBUG_HOOK) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async info => {
    if (!(await isBlockRule(info.rule.ruleId, info.rule.rulesetId))) return;
    if (total === null) total = await get('total', 0);
    bump(info.request.tabId);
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
    case 'cosmeticInit': {
      const procedural = await proceduralFor(msg.url);
      if (procedural.length && sender.tab && msg.token) {
        await chrome.scripting.insertCSS({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, css: `[${msg.token}]{display:none!important}`, origin: 'USER' }).catch(() => {});
      }
      return { procedural };
    }
    case 'insertCSS':
      if (sender.tab) await chrome.scripting.insertCSS({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, css: msg.css, origin: 'USER' }).catch(() => {});
      return { ok: true };
    case 'getState': {
      const tab = msg.tabId != null ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
      let host = '';
      try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) host = u.hostname.replace(/^www\./, ''); } catch {}
      let tabCount = tabCounts.get(msg.tabId) || 0;
      if (!DEBUG_HOOK && msg.tabId != null) tabCount += (await matchedCount(msg.tabId)) || 0;
      const pageTotal = (total ?? await get('total', 0)) + (!DEBUG_HOOK ? tabCount : 0);
      const user = await userSelectors();
      return {
        host, paused: host ? isPausedHost(await paused(), host) : false, tabCount: tabCount || 0,
        total: pageTotal, meta: await get('meta', null), status: await get('status', null),
        settings: await settings(), userScripts: await userScriptsOK(), extId: chrome.runtime.id,
        userCount: host ? hostSuffixes(host).reduce((n, h) => n + (user[h] || []).length, 0) : 0
      };
    }
    case 'setPaused': {
      const p = await paused();
      const host = msg.host.toLowerCase().replace(/^www\./, '');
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
      if (msg.key === 'youtube' || msg.key === 'popupGuard') await registerYouTube();
      else updateFilters();
      return { ok: true };
    }
    case 'addUserSelector': {
      const host = msg.host.toLowerCase().replace(/^www\./, '');
      const u = await userSelectors();
      if (!(u[host] ||= []).includes(msg.selector)) u[host].push(msg.selector);
      await set('userSelectors', u);
      return { ok: true };
    }
    case 'resetUserSelectors': {
      const u = await userSelectors();
      for (const h of hostSuffixes(msg.host)) delete u[h];
      await set('userSelectors', u);
      return { ok: true };
    }
    case 'startPicker':
      await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, files: ['picker.js'] });
      return { ok: true };
    case 'getUserFilters': return { text: await get('userFilters', '') };
    case 'setUserFilters': await set('userFilters', msg.text); return { result: await compileUserFilters() };
    case 'reinstallScriptlets': return { mode: await installScriptlets() };
  }
}

// ---------- lifecycle ----------
async function ensureFresh() {
  const meta = await get('meta', null);
  if (!meta || Date.now() - meta.updatedAt > UPDATE_EVERY_MIN * 60_000) await updateFilters();
  else { await applyStaticRulesets(); await installScriptlets(); }
}
chrome.runtime.onInstalled.addListener(async details => {
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  chrome.alarms.create('update', { periodInMinutes: UPDATE_EVERY_MIN });
  await chrome.declarativeNetRequest.setExtensionActionOptions({ displayActionCountAsBadgeText: true });
  chrome.action.setBadgeBackgroundColor({ color: '#e5484d' });
  await applyPauseRules();
  await ensureFresh();
});
chrome.runtime.onStartup.addListener(async () => { await registerYouTube(); await ensureFresh(); });
// Folder installs (not store installs): when the installer drops newer files in place,
// reload so they take effect without the user clicking anything.
async function checkDiskVersion() {
  try {
    const m = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    if (m.version && m.version !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  } catch {}
}
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name === 'update') updateFilters();
  if (a.name === 'usercheck') checkDiskVersion();
  // Pick up "Allow user scripts" being switched on without needing a restart.
  if (a.name === 'usercheck' && await userScriptsOK()) {
    const regs = await chrome.userScripts.getScripts();
    const cos = await loadCosmetic();
    if (!regs.length && cos && Object.keys(cos.scriptlets || {}).length) installScriptlets();
  }
});
chrome.alarms.create('usercheck', { periodInMinutes: 1 });
chrome.permissions?.onAdded?.addListener(p => { if ((p.permissions || []).includes('userScripts')) installScriptlets(); });
