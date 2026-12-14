// Vanta Shield filter compiler.
// Turns Adblock Plus / uBlock Origin / AdGuard style filter lists (and hosts files) into
// Chromium declarativeNetRequest rules plus cosmetic data (CSS hiding, procedural
// filters, scriptlets, popup blocking). Pure JS: runs in the extension and in Node.

const ALL_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport',
  'webbundle', 'other'
];
const SUB_TYPES = ALL_TYPES.filter(t => t !== 'main_frame');

const TYPE_MAP = {
  script: ['script'], image: ['image'], stylesheet: ['stylesheet'], css: ['stylesheet'],
  object: ['object'], 'object-subrequest': ['object'], xmlhttprequest: ['xmlhttprequest'],
  xhr: ['xmlhttprequest'], subdocument: ['sub_frame'], frame: ['sub_frame'], ping: ['ping'],
  beacon: ['ping'], media: ['media'], font: ['font'], websocket: ['websocket'],
  other: ['other'], webrtc: [], document: ['main_frame'], doc: ['main_frame']
};

// Procedural operators (handled by the content-script engine, not plain CSS).
export const PROCEDURAL_OPS = ['has-text', 'upward', 'remove', 'style', 'matches-css', 'matches-css-before',
  'matches-css-after', 'min-text-length', 'xpath', 'matches-attr', 'matches-path', 'watch-attr',
  'remove-attr', 'remove-class', 'others', 'matches-prop', 'matches-media', 'nth-ancestor', 'contains',
  '-abp-contains', '-abp-has', 'if', 'if-not', 'spath'];
const PROC_RE = new RegExp(':(' + PROCEDURAL_OPS.map(s => s.replace(/[-]/g, '\\-')).join('|') + ')\\(');

function isAscii(s) { return /^[\x20-\x7e]*$/.test(s); }

function evalIf(expr) {
  const truthy = new Set(['env_chromium', 'env_mv3', 'cap_user_stylesheet', 'env_legacy']);
  const tokens = expr.replace(/[()]/g, ' ').split(/\s+/).filter(Boolean);
  let result = null, op = null;
  for (const t of tokens) {
    if (t === '||' || t === '&&') { op = t; continue; }
    const neg = t.startsWith('!');
    const v = truthy.has(neg ? t.slice(1) : t) !== neg;
    result = result === null ? v : (op === '&&' ? result && v : result || v);
  }
  return !!result;
}

// Strip !#if blocks that do not apply, collect !#include lines.
export function preprocess(text) {
  const out = [], includes = [], stack = [];
  const active = () => stack.every(Boolean);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('!#if ')) { stack.push(evalIf(line.slice(5))); continue; }
    if (line === '!#else') { if (stack.length) stack[stack.length - 1] = !stack[stack.length - 1]; continue; }
    if (line === '!#endif') { stack.pop(); continue; }
    if (!active()) continue;
    if (line.startsWith('!#include ')) { includes.push(line.slice(10).trim()); continue; }
    out.push(line);
  }
  return { lines: out, includes };
}

// Domain lists. Entities like "google.*" are kept for cosmetic/scriptlet use when allowed.
function splitDomains(str, sep, allowEntities = false) {
  const inc = [], exc = [];
  let droppedInc = 0;
  for (let d of str.split(sep)) {
    d = d.trim().toLowerCase();
    if (!d) continue;
    const neg = d.startsWith('~');
    if (neg) d = d.slice(1);
    const entity = /^[a-z0-9.-]+\.\*$/.test(d);
    if (!d || d.includes('/') || !isAscii(d) || (d.includes('*') && !(entity && allowEntities))) { if (!neg) droppedInc++; continue; }
    (neg ? exc : inc).push(d);
  }
  return { inc, exc, invalid: droppedInc > 0 && inc.length === 0 };
}

// "+js(name, a, 'b, c', d\, e)" argument parsing.
export function parseScriptletArgs(body) {
  const args = [];
  let i = 0;
  const n = body.length;
  while (i < n) {
    while (i < n && body[i] === ' ') i++;
    const q = body[i];
    let s = '';
    if (q === '"' || q === "'" || q === '`') {
      i++;
      while (i < n && body[i] !== q) { if (body[i] === '\\' && body[i + 1] === q) { s += q; i += 2; } else s += body[i++]; }
      i++;
      while (i < n && body[i] !== ',') i++;
    } else {
      while (i < n && body[i] !== ',') { if (body[i] === '\\' && body[i + 1] === ',') { s += ','; i += 2; } else s += body[i++]; }
      s = s.trim();
    }
    args.push(s);
    i++;
  }
  if (/,\s*$/.test(body)) args.push('');
  return args;
}

const HOSTS_RE = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1?|::)\s+([a-z0-9._-]+)/i;
const PURE_DOMAIN_RE = /^\|\|([a-z0-9][a-z0-9.-]*[a-z0-9])\^$/;

const addTo = (map, key, val) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(val); };

export class Compiler {
  constructor({ maxRules = 29000, maxRegex = 900, maxUnsafe = 4500, redirects = {}, scriptlets = null } = {}) {
    Object.assign(this, { maxRules, maxRegex, maxUnsafe, redirects, scriptletRegistry: scriptlets });
    this.rules = [];
    this.ruleRaw = [];
    this.blockDomains = new Set();
    this.blockDomains3p = new Set();
    this.allowDomains = new Set();
    this.popupDomains = new Set();
    this.popupRules = [];   // { p: pattern, i: [initiator domains], x: [excluded], t: 1 if third-party only }
    this.popupAllow = [];
    this.badfilters = new Set();
    this.regexCount = 0;
    this.seen = new Set();
    this.generic = new Set();
    this.specific = new Map();     // host -> Set(selector)
    this.exceptions = new Map();   // host|'*' -> Set(selector)
    this.css = new Map();          // host -> Set("selector{decl}")
    this.procedural = new Map();   // host -> Set(procedural selector)
    this.scriptlets = new Map();   // host|entity -> Set(JSON [name, ...args])
    this.scriptletExc = new Map(); // host -> Set(JSON | '*')
    this.genericHideHosts = new Set();
    this.trusted = false;
    this.stats = { lines: 0, network: 0, cosmetic: 0, scriptlet: 0, procedural: 0, skipped: 0, skippedReasons: {} };
  }

  skip(reason) { this.stats.skipped++; this.stats.skippedReasons[reason] = (this.stats.skippedReasons[reason] || 0) + 1; }

  addList(text, { trusted = false } = {}) {
    this.trusted = trusted;
    const { lines } = preprocess(text);
    for (const line of lines) this.addLine(line);
  }

  addLine(line) {
    if (!line || line.startsWith('!') || line.startsWith('[')) return;
    this.stats.lines++;
    const hm = HOSTS_RE.exec(line);
    if (hm) {
      const d = hm[1].toLowerCase();
      if (d !== 'localhost' && d.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(d)) { this.blockDomains.add(d); this.stats.network++; }
      return;
    }
    const cm = /^([^\s\/|@^$#]*?)(#@?#|#@?\?#|#@?\$#|#@?\$\?#|#@?%#|\$@?\$)(.*)$/.exec(line);
    if (cm) return this.addCosmetic(cm[1], cm[2], cm[3]);
    if (line.startsWith('#')) return; // hosts-file comment
    this.addNetwork(line);
  }

  // ---------------- cosmetic ----------------
  addCosmetic(domainsStr, sep, body) {
    const isException = sep.includes('@');
    const kind = sep.replace('@', '');
    let sel = body.trim();
    if (kind === '%#' || kind === '$$' || kind === '$?#') return this.skip('adguard-js/html');
    const { inc, exc, invalid } = splitDomains(domainsStr, ',', true);
    if (invalid) return this.skip('domains');

    if (sel.startsWith('+js(') && sel.endsWith(')')) {
      if (kind !== '##') return this.skip('scriptlet-sep');
      return this.addScriptlet(inc, exc, sel.slice(4, -1), isException);
    }
    if (sel === '+js()' ) return this.addScriptlet(inc, exc, '', isException);
    if (sel.startsWith('^') || sel.startsWith('+')) return this.skip('html-filter');
    if (!sel || !isAscii(sel)) return this.skip('selector');

    if (kind === '$#') {
      const m = /^(.+?)\s*\{\s*(.+?)\s*\}$/.exec(sel);
      if (!m || isException || !inc.length) return this.skip('adguard-css');
      if (/remove\s*:\s*true/.test(m[2])) sel = `${m[1]}:remove()`;
      else { for (const h of inc) addTo(this.css, h, `${m[1]}{${m[2]}}`); this.stats.cosmetic++; return; }
    } else if (sel.includes('{') || sel.includes('}')) return this.skip('braces');

    const isProc = kind === '?#' || PROC_RE.test(sel);
    if (isProc) {
      const st = /^(.*?):style\((.+)\)$/.exec(sel);
      if (st && st[1] && !PROC_RE.test(st[1])) {
        if (isException || !inc.length) return this.skip('style');
        for (const h of inc) addTo(this.css, h, `${st[1]}{${st[2]}}`);
        this.stats.cosmetic++;
        return;
      }
      if (isException) { for (const h of (inc.length ? inc : ['*'])) addTo(this.exceptions, h, sel); return; }
      if (!inc.length) return this.skip('generic-procedural');
      for (const h of inc) addTo(this.procedural, h, sel);
      for (const h of exc) addTo(this.exceptions, h, sel);
      this.stats.procedural++;
      return;
    }

    this.stats.cosmetic++;
    if (isException) { for (const h of (inc.length ? inc : ['*'])) addTo(this.exceptions, h, sel); return; }
    if (!inc.length) {
      for (const h of exc) addTo(this.exceptions, h, sel);
      this.generic.add(sel);
      return;
    }
    for (const h of inc) addTo(this.specific, h, sel);
    for (const h of exc) addTo(this.exceptions, h, sel);
  }

  addScriptlet(inc, exc, body, isException) {
    const args = body.trim() === '' ? [] : parseScriptletArgs(body);
    if (isException) {
      const key = args.length ? JSON.stringify([normName(args[0]), ...args.slice(1)]) : '*';
      for (const h of (inc.length ? inc : ['*'])) addTo(this.scriptletExc, h, key);
      return;
    }
    if (!args.length || !inc.length) return this.skip('scriptlet-generic');
    const name = normName(args[0]);
    if (this.scriptletRegistry) {
      const info = this.scriptletRegistry[name];
      if (!info) return this.skip('scriptlet-unknown');
      if (info.trusted && !this.trusted) return this.skip('scriptlet-untrusted');
    }
    const key = JSON.stringify([name, ...args.slice(1)]);
    for (const h of inc) addTo(this.scriptlets, h, key);
    for (const h of exc) addTo(this.scriptletExc, h, key);
    this.stats.scriptlet++;
  }

  // ---------------- network ----------------
  addNetwork(line) {
    let allow = false;
    let f = line;
    if (f.startsWith('@@')) { allow = true; f = f.slice(2); }
    let opts = '';
    // A regex filter is /.../ (optionally followed by $options); "/path/file.js$script" is a plain path filter.
    const isRegex = f.length > 2 && f.startsWith('/') && /\/(\$[^/]*)?$/.test(f) && !/^\/[^/]*$/.test(f.replace(/\$[^/]*$/, ''));
    let dollar = -1;
    if (isRegex) {
      const m = /\/\$([^/]*)$/.exec(f);
      if (m) dollar = f.length - m[1].length - 1;
    } else {
      dollar = f.lastIndexOf('$');
      if (dollar !== -1 && !/^~?[a-z0-9_-]+(=|,|$)/i.test(f.slice(dollar + 1))) dollar = -1;
    }
    if (dollar !== -1) { opts = f.slice(dollar + 1); f = f.slice(0, dollar); }

    const cond = {};
    let types = null, negTypes = [];
    let domainType = null, important = false, matchCase = false, documentOnly = false;
    let ghide = false, ehide = false, popup = false, badfilter = false;
    let redirect = null, removeparam = null, csp = null;
    if (opts) {
      for (let o of splitOptions(opts)) {
        o = o.trim();
        if (!o) continue;
        const eq = o.indexOf('=');
        const name = (eq === -1 ? o : o.slice(0, eq)).toLowerCase();
        const val = eq === -1 ? '' : o.slice(eq + 1);
        const bare = name.replace(/^~/, '');
        switch (name) {
          case 'domain': case 'from': {
            const { inc, exc, invalid } = splitDomains(val, '|');
            if (invalid) return this.skip('domain-opt');
            if (inc.length) cond.initiatorDomains = inc;
            if (exc.length) cond.excludedInitiatorDomains = exc;
            if (!inc.length && !exc.length) return this.skip('domain-opt');
            continue;
          }
          case 'to': {
            const { inc, exc, invalid } = splitDomains(val, '|');
            if (invalid || (!inc.length && !exc.length)) return this.skip('to-opt');
            if (inc.length) cond.requestDomains = inc;
            if (exc.length) cond.excludedRequestDomains = exc;
            continue;
          }
          case 'denyallow': {
            const { inc } = splitDomains(val, '|');
            if (!inc.length) return this.skip('denyallow');
            cond.excludedRequestDomains = inc;
            continue;
          }
          case 'method': {
            const inc = [], exc = [];
            for (const m of val.toLowerCase().split('|')) { if (m.startsWith('~')) exc.push(m.slice(1)); else if (m) inc.push(m); }
            if (inc.length) cond.requestMethods = inc;
            if (exc.length) cond.excludedRequestMethods = exc;
            continue;
          }
          case 'third-party': case '3p': case '~first-party': case '~1p': case 'strict3p': domainType = 'thirdParty'; continue;
          case '~third-party': case '~3p': case 'first-party': case '1p': case 'strict1p': domainType = 'firstParty'; continue;
          case 'important': important = true; continue;
          case 'match-case': matchCase = true; continue;
          case 'all': types = ALL_TYPES.slice(); continue;
          case 'generichide': case 'ghide': ghide = true; continue;
          case 'elemhide': case 'ehide': ehide = true; continue;
          case 'document': case 'doc': documentOnly = true; continue;
          case 'popup': popup = true; continue;
          case 'badfilter': badfilter = true; continue;
          case 'redirect': redirect = val; continue;
          case 'removeparam': case 'queryprune': removeparam = val; continue;
          case 'csp': csp = val; continue;
          case 'genericblock': case 'shide': case 'specifichide': case 'stealth': case 'content': case 'urlblock': case 'jsinject':
            if (allow) return this.skip('exception-kind');
            continue;
        }
        if (TYPE_MAP[bare] !== undefined) {
          if (name.startsWith('~')) negTypes.push(...TYPE_MAP[bare]);
          else { types = types || []; types.push(...TYPE_MAP[bare]); }
          continue;
        }
        return this.skip('opt:' + bare);
      }
    }

    if (badfilter) { this.badfilters.add(line.replace(/[$,]badfilter\b/, '').replace(/\$$/, '')); return; }

    if (popup && (types || documentOnly)) {
      // e.g. "$document,popup": record the pop-up part, then build the network rule as usual.
      const r = { p: f, raw: line };
      if (cond.initiatorDomains) r.i = cond.initiatorDomains;
      if (cond.excludedInitiatorDomains) r.x = cond.excludedInitiatorDomains;
      if (domainType === 'thirdParty') r.t = 1;
      if (!allow && this.popupRules.length < 8000) this.popupRules.push(r);
      popup = false;
    }
    if (popup && !types) {
      // Popup-only filter: handled by the extension's popup engine, not DNR.
      const pm = PURE_DOMAIN_RE.exec(f.toLowerCase());
      if (!allow && pm && !cond.initiatorDomains && !cond.excludedInitiatorDomains && !domainType) { this.popupDomains.add(pm[1]); this.stats.network++; return; }
      const r = { p: f, raw: line };
      if (cond.initiatorDomains) r.i = cond.initiatorDomains;
      if (cond.excludedInitiatorDomains) r.x = cond.excludedInitiatorDomains;
      if (domainType === 'thirdParty') r.t = 1;
      const list = allow ? this.popupAllow : this.popupRules;
      if (list.length < 8000) { list.push(r); this.stats.network++; }
      return;
    }

    if (allow && (ghide || ehide)) {
      const host = /^\|\|([a-z0-9.-]+)\^?$/i.exec(f);
      if (host) { this.genericHideHosts.add(host[1].toLowerCase()); this.stats.network++; }
      if (!documentOnly) return;
    } else if (ghide || ehide) return this.skip('hide-opt');

    if (allow && (redirect !== null || removeparam !== null || csp !== null)) return this.skip('exception-modifier');

    const pm = PURE_DOMAIN_RE.exec(f.toLowerCase());
    const plain = !types && !negTypes.length && !Object.keys(cond).length && !important && !documentOnly && !matchCase && redirect === null && removeparam === null && csp === null;
    if (pm && plain) {
      const d = pm[1];
      if (allow && domainType === null) { this.allowDomains.add(d); this.stats.network++; return; }
      if (!allow && domainType === null) { this.blockDomains.add(d); this.stats.network++; return; }
      if (!allow && domainType === 'thirdParty') { this.blockDomains3p.add(d); this.stats.network++; return; }
    }

    if (f === '' || f === '*') {
      if (!cond.initiatorDomains && !cond.requestDomains && !types && removeparam === null && csp === null) return this.skip('too-broad');
    } else if (isRegex && f.endsWith('/')) {
      if (this.regexCount >= this.maxRegex) return this.skip('regex-cap');
      const re = f.slice(1, -1);
      if (/\(\?[=!<]|\\[1-9]/.test(re) || !isAscii(re) || re.length > 400) return this.skip('regex');
      cond.regexFilter = re;
      this.regexCount++;
    } else {
      if (!isAscii(f)) return this.skip('non-ascii');
      let u = f;
      if (u.startsWith('||*')) u = u.slice(3);
      const core = u.replace(/[|*^]/g, '');
      if (core.length < 3 && !cond.initiatorDomains && !cond.requestDomains) return this.skip('short');
      if (core.length) cond.urlFilter = matchCase ? u : u.toLowerCase();
    }
    if (matchCase) cond.isUrlFilterCaseSensitive = true;
    if (domainType) cond.domainType = domainType;

    let resourceTypes;
    if (documentOnly && allow) resourceTypes = ['main_frame', 'sub_frame'];
    else if (documentOnly) resourceTypes = ['main_frame'];
    else if (types) resourceTypes = [...new Set(types)];
    if (negTypes.length) {
      cond.resourceTypes = (resourceTypes || SUB_TYPES).filter(t => !negTypes.includes(t));
      if (!cond.resourceTypes.length) return this.skip('types');
    } else if (resourceTypes) {
      if (!resourceTypes.length) return this.skip('types');
      cond.resourceTypes = resourceTypes;
    }

    let action, priority;
    if (removeparam !== null) {
      if (!removeparam || removeparam.startsWith('/') || removeparam.startsWith('~') || removeparam.includes('|')) return this.skip('removeparam');
      action = { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: [removeparam] } } } };
      cond.resourceTypes ??= ['main_frame', 'sub_frame', 'xmlhttprequest'];
      priority = 2;
    } else if (csp !== null) {
      if (!csp) return this.skip('csp');
      action = { type: 'modifyHeaders', responseHeaders: [{ header: 'content-security-policy', operation: 'append', value: csp }] };
      cond.resourceTypes ??= ['main_frame', 'sub_frame'];
      priority = 2;
    } else if (redirect !== null) {
      const name = redirect.replace(/:\d+$/, '');
      const target = this.redirects[name];
      if (target === undefined) return this.skip('redirect-unknown');
      action = target === null ? { type: 'block' } : { type: 'redirect', redirect: { extensionPath: target } };
      priority = important ? 6 : 2;
    } else if (allow && documentOnly) {
      action = { type: 'allowAllRequests' };
      cond.resourceTypes ??= ['main_frame', 'sub_frame'];
      priority = important ? 4 : 3;
    } else {
      action = { type: allow ? 'allow' : 'block' };
      priority = allow ? (important ? 4 : 3) : (important ? 5 : 1);
    }
    const rule = { priority, action, condition: cond };
    const key = JSON.stringify(rule);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.rules.push(rule);
    this.ruleRaw.push(line);
    this.stats.network++;
  }

  buildRules(startId = 1, chunk = 1500) {
    const bad = this.badfilters;
    for (const raw of bad) {
      const pm = PURE_DOMAIN_RE.exec(raw.toLowerCase());
      if (pm) this.blockDomains.delete(pm[1]);
      const m = /^\|\|([a-z0-9.-]+)\^\$third-party$/.exec(raw);
      if (m) this.blockDomains3p.delete(m[1]);
    }
    const out = [];
    const pushDomains = (set, action, priority, extra = {}) => {
      const arr = [...set].filter(d => {
        let p = d;
        for (;;) {
          const i = p.indexOf('.');
          if (i === -1) return true;
          p = p.slice(i + 1);
          if (set.has(p)) return false;
        }
      }).sort();
      for (let i = 0; i < arr.length; i += chunk) {
        out.push({ priority, action: { type: action }, condition: { requestDomains: arr.slice(i, i + chunk), ...extra } });
      }
    };
    pushDomains(this.allowDomains, 'allow', 3);
    pushDomains(this.blockDomains, 'block', 1);
    for (const d of this.blockDomains) this.blockDomains3p.delete(d);
    pushDomains(this.blockDomains3p, 'block', 1, { domainType: 'thirdParty' });
    let kept = this.rules.filter((r, i) => !bad.has(this.ruleRaw[i]));
    kept = mergeRemoveParams(kept);
    const order = r => r.action.type === 'block' ? 2 : (r.action.type === 'allow' || r.action.type === 'allowAllRequests') ? 0 : 1;
    kept.sort((a, b) => order(a) - order(b));
    let unsafe = 0, dropped = 0;
    for (const r of kept) {
      if (out.length >= this.maxRules) { dropped++; continue; }
      if (r.action.type === 'redirect' || r.action.type === 'modifyHeaders') {
        if (unsafe >= this.maxUnsafe) { dropped++; continue; }
        unsafe++;
      }
      out.push(r);
    }
    this.stats.droppedForBudget = dropped;
    out.forEach((r, i) => { r.id = startId + i; });
    return out;
  }

  buildCosmetic() {
    const obj = m => Object.fromEntries([...m].map(([k, v]) => [k, [...v]]));
    return {
      generic: [...this.generic],
      specific: obj(this.specific),
      exceptions: obj(this.exceptions),
      css: obj(this.css),
      procedural: obj(this.procedural),
      scriptlets: obj(this.scriptlets),
      scriptletExc: obj(this.scriptletExc),
      popupDomains: [...this.popupDomains],
      popupRules: this.popupRules.filter(r => !this.badfilters.has(r.raw)).map(({ raw, ...r }) => r),
      popupAllow: this.popupAllow.map(({ raw, ...r }) => r),
      popupSites: [...this.popupSites()],
      adDomains: [...this.blockDomains],
      genericHideHosts: [...this.genericHideHosts]
    };
  }
}

// Chromium applies only ONE query-transform redirect per request, so removeparam rules
// must be merged: identical conditions share one rule, and every site-specific rule also
// carries the generic parameters (and outranks the generic rule).
function mergeRemoveParams(rules) {
  const isRP = r => r.action.type === 'redirect' && r.action.redirect.transform;
  const groups = new Map();
  const rest = [];
  for (const r of rules) {
    if (!isRP(r)) { rest.push(r); continue; }
    const key = JSON.stringify(r.condition);
    if (!groups.has(key)) groups.set(key, { condition: r.condition, params: new Set() });
    for (const p of r.action.redirect.transform.queryTransform.removeParams) groups.get(key).params.add(p);
  }
  const isGeneric = c => !c.urlFilter && !c.regexFilter && !c.initiatorDomains && !c.requestDomains;
  const generic = new Set();
  for (const g of groups.values()) if (isGeneric(g.condition)) g.params.forEach(p => generic.add(p));
  const out = [];
  for (const g of groups.values()) {
    const gen = isGeneric(g.condition);
    // Every group carries all generic parameters, so whichever rule Chromium picks strips them all.
    const params = [...new Set([...g.params, ...generic])];
    out.push({ priority: gen ? 1 : 2, action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: params } } } }, condition: g.condition });
  }
  return [...rest, ...out];
}

// Sites whose filters disable window.open are known pop-up abusers: treat any third-party
// pop-up they open as an ad too (covers links/forms that window.open blocking can't).
Compiler.prototype.popupSites = function () {
  const names = new Set(['no-window-open-if.js', 'nowoif.js', 'prevent-window-open.js', 'window.open-defuser.js']);
  const out = new Set();
  for (const [host, keys] of this.scriptlets) {
    for (const k of keys) { if (names.has(JSON.parse(k)[0])) { out.add(host); break; } }
  }
  return out;
};

function normName(n) {
  n = n.trim();
  return n.endsWith('.js') ? n : n + '.js';
}

// Split network options on commas, except inside /regex/ values.
function splitOptions(s) {
  const out = [];
  let cur = '', inRe = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) { cur += c + s[++i]; continue; }
    if (c === ',' && !inRe) { out.push(cur); cur = ''; continue; }
    if (c === '/' && (inRe || cur.endsWith('='))) inRe = !inRe;
    cur += c;
  }
  out.push(cur);
  return out;
}

export function hostSuffixes(hostname) {
  const out = [];
  let h = (hostname || '').toLowerCase();
  while (h) {
    out.push(h);
    const i = h.indexOf('.');
    if (i === -1) break;
    h = h.slice(i + 1);
  }
  return out;
}

// "www.google.co.uk" -> entity keys like "google.co.*", "google.*".
export function entityKeys(hostname) {
  const out = [];
  for (const s of hostSuffixes(hostname)) {
    const labels = s.split('.');
    for (let k = 1; k <= 2 && k < labels.length; k++) out.push(labels.slice(0, labels.length - k).join('.') + '.*');
  }
  return out;
}
