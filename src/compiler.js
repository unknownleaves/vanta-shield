// OperaShield filter compiler.
// Turns Adblock Plus / uBlock Origin style filter lists (and hosts files) into
// Chromium declarativeNetRequest rules plus cosmetic (element hiding) data.
// Pure JS with no browser APIs, so it runs in the extension and in Node tests.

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

// Options we can safely ignore (they only narrow or are cosmetic hints).
const IGNORABLE = new Set(['important', 'match-case', 'third-party', '3p', 'first-party', '1p',
  '~third-party', '~3p', '~first-party', '~1p', 'strict1p', 'strict3p', 'all', 'popup',
  'genericblock', 'ehide', 'shide', 'ghide']);

// Options that change behaviour in ways DNR cannot express: drop those filters.
const UNSUPPORTED = new Set(['redirect', 'redirect-rule', 'rewrite', 'csp', 'removeparam',
  'queryprune', 'replace', 'header', 'permissions', 'urltransform', 'uritransform',
  'urlskip', 'denyallow', 'to', 'method', 'badfilter', 'empty', 'mp4', 'inline-script',
  'inline-font', 'cname', 'webrtc', 'jsonprune', 'popunder', 'specifichide', 'elemhide', 'generichide',
  'ipaddress', 'from', 'reason']);

const PROCEDURAL = /:(-abp-|has-text|matches-css|matches-attr|matches-path|matches-prop|min-text-length|others|upward|remove|remove-attr|remove-class|style|xpath|watch-attr|contains|if|if-not|nth-ancestor|matches-media|spath)\b|:-abp-/;

function isAscii(s) { return /^[\x20-\x7e]*$/.test(s); }

function evalIf(expr) {
  // Very small evaluator for !#if: we are a Chromium MV3 blocker.
  const truthy = new Set(['env_chromium', 'env_mv3', 'false_never']);
  const tokens = expr.replace(/[()]/g, ' ').split(/\s+/).filter(Boolean);
  // Handle simple forms: a, !a, a || b, a && b
  let result = null, op = null;
  for (const t of tokens) {
    if (t === '||' || t === '&&') { op = t; continue; }
    const neg = t.startsWith('!');
    const v = truthy.has(neg ? t.slice(1) : t) !== neg;
    result = result === null ? v : (op === '&&' ? result && v : result || v);
  }
  return !!result;
}

// Preprocess a list: strip !#if blocks that do not apply, collect !#include lines.
export function preprocess(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  const includes = [];
  const stack = []; // each entry: active?
  const active = () => stack.every(Boolean);
  for (const raw of lines) {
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

function splitDomains(str, sep) {
  const inc = [], exc = [];
  let droppedInc = 0;
  for (let d of str.split(sep)) {
    d = d.trim().toLowerCase();
    if (!d) continue;
    const neg = d.startsWith('~');
    if (neg) d = d.slice(1);
    if (!d || d.includes('*') || d.includes('/') || !isAscii(d)) { if (!neg) droppedInc++; continue; } // entity / regex domains unsupported
    (neg ? exc : inc).push(d);
  }
  // If every positive domain was unsupported, the filter must not become global.
  return { inc, exc, invalid: droppedInc > 0 && inc.length === 0 };
}

const HOSTS_RE = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1?|::)\s+([a-z0-9._-]+)/i;
const PURE_DOMAIN_RE = /^\|\|([a-z0-9][a-z0-9.-]*[a-z0-9])\^$/;

export class Compiler {
  constructor({ maxRules = 29000, maxRegex = 900 } = {}) {
    this.maxRules = maxRules;
    this.maxRegex = maxRegex;
    this.rules = [];          // complex rules (without id)
    this.blockDomains = new Set();       // ||domain^ (any party)
    this.blockDomains3p = new Set();     // ||domain^$third-party
    this.allowDomains = new Set();       // @@||domain^
    this.regexCount = 0;
    this.seen = new Set();
    this.generic = new Set();
    this.specific = new Map();   // host -> Set(selectors)
    this.exceptions = new Map(); // host -> Set(selectors)
    this.genericHideHosts = new Set();
    this.stats = { lines: 0, network: 0, cosmetic: 0, skipped: 0 };
  }

  addList(text) {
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
    // Cosmetic filter: optional domain list, then a separator.
    const cm = /^([^\s\/|@^$#]*?)(#@?#|#@?\?#|#@?\$#|#@?%#|\$@?\$)(.+)$/.exec(line);
    if (cm) return this.addCosmetic(cm[1], cm[2], cm[3]);
    if (line.startsWith('#')) return; // hosts-file comment
    this.addNetwork(line);
  }

  addCosmetic(domainsStr, sep, body) {
    if (sep !== '##' && sep !== '#@#') { this.stats.skipped++; return; }
    let sel = body.trim();
    if (!sel || sel.startsWith('+js(') || sel.startsWith('^') || PROCEDURAL.test(sel) || !isAscii(sel)) { this.stats.skipped++; return; }
    if (sel.includes('{') || sel.includes('}')) { this.stats.skipped++; return; }
    const { inc, exc, invalid } = splitDomains(domainsStr, ',');
    if (invalid) { this.stats.skipped++; return; }
    this.stats.cosmetic++;
    if (sep === '#@#') {
      const hosts = inc.length ? inc : ['*'];
      for (const h of hosts) {
        if (!this.exceptions.has(h)) this.exceptions.set(h, new Set());
        this.exceptions.get(h).add(sel);
      }
      return;
    }
    if (!inc.length) {
      if (exc.length) { // generic with exclusions -> generic + exceptions on those hosts
        for (const h of exc) {
          if (!this.exceptions.has(h)) this.exceptions.set(h, new Set());
          this.exceptions.get(h).add(sel);
        }
      }
      this.generic.add(sel);
      return;
    }
    for (const h of inc) {
      if (!this.specific.has(h)) this.specific.set(h, new Set());
      this.specific.get(h).add(sel);
    }
    for (const h of exc) {
      if (!this.exceptions.has(h)) this.exceptions.set(h, new Set());
      this.exceptions.get(h).add(sel);
    }
  }

  addNetwork(line) {
    let allow = false;
    let f = line;
    if (f.startsWith('@@')) { allow = true; f = f.slice(2); }
    let opts = '';
    // Options start at the last '$' that is not part of a regex body.
    const isRegex = f.startsWith('/') && /\/(\$[^/]*)?$/.test(f) && f.length > 2;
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
    let domainType = null, important = false, matchCase = false;
    let documentOnly = false;
    let ghide = false, ehide = false;
    if (opts) {
      for (let o of opts.split(',')) {
        o = o.trim();
        if (!o) continue;
        const eq = o.indexOf('=');
        const name = (eq === -1 ? o : o.slice(0, eq)).toLowerCase();
        const val = eq === -1 ? '' : o.slice(eq + 1);
        const bare = name.replace(/^~/, '');
        if (name === 'domain' || name === 'from') {
          const { inc, exc, invalid } = splitDomains(val, '|');
          if (invalid) { this.stats.skipped++; return; }
          if (inc.length) cond.initiatorDomains = inc;
          if (exc.length) cond.excludedInitiatorDomains = exc;
          if (!inc.length && !exc.length) { this.stats.skipped++; return; }
          continue;
        }
        if (name === 'third-party' || name === '3p' || name === '~first-party' || name === '~1p' || name === 'strict3p') { domainType = 'thirdParty'; continue; }
        if (name === '~third-party' || name === '~3p' || name === 'first-party' || name === '1p' || name === 'strict1p') { domainType = 'firstParty'; continue; }
        if (name === 'important') { important = true; continue; }
        if (name === 'match-case') { matchCase = true; continue; }
        if (name === 'all') { types = ALL_TYPES.slice(); continue; }
        if (name === 'generichide' || name === 'ghide') { ghide = true; continue; }
        if (name === 'elemhide' || name === 'ehide') { ehide = true; continue; }
        if (name === 'document' || name === 'doc') { documentOnly = true; continue; }
        if (name === 'popup' || name === 'genericblock' || name === 'shide' || name === 'specifichide') { this.stats.skipped++; return; }
        if (TYPE_MAP[bare] !== undefined) {
          if (name.startsWith('~')) negTypes.push(...TYPE_MAP[bare]);
          else { types = types || []; types.push(...TYPE_MAP[bare]); }
          continue;
        }
        if (UNSUPPORTED.has(bare) || !IGNORABLE.has(name)) { this.stats.skipped++; return; }
      }
    }

    // Cosmetic exceptions expressed as network options.
    if (allow && (ghide || ehide)) {
      const host = /^\|\|([a-z0-9.-]+)\^?$/i.exec(f);
      if (host) { this.genericHideHosts.add(host[1].toLowerCase()); this.stats.network++; }
      if (!documentOnly) return;
    } else if (ghide || ehide) { this.stats.skipped++; return; }

    // Fast path: plain domain filters grouped into requestDomains rules.
    const pm = PURE_DOMAIN_RE.exec(f.toLowerCase());
    if (pm && !types && !negTypes.length && !cond.initiatorDomains && !cond.excludedInitiatorDomains && !important && !documentOnly && !matchCase) {
      const d = pm[1];
      if (allow) { if (domainType === null) { this.allowDomains.add(d); this.stats.network++; return; } }
      else if (domainType === null) { this.blockDomains.add(d); this.stats.network++; return; }
      else if (domainType === 'thirdParty') { this.blockDomains3p.add(d); this.stats.network++; return; }
    }

    if (f === '' || f === '*') {
      if (!cond.initiatorDomains && !types) { this.stats.skipped++; return; } // too broad
    } else if (f.startsWith('/') && f.endsWith('/') && f.length > 2) {
      if (this.regexCount >= this.maxRegex) { this.stats.skipped++; return; }
      const re = f.slice(1, -1);
      // RE2 (used by DNR) has no lookaround / backrefs.
      if (/\(\?[=!<]|\\[1-9]/.test(re) || !isAscii(re) || re.length > 400) { this.stats.skipped++; return; }
      cond.regexFilter = re;
      this.regexCount++;
    } else {
      if (!isAscii(f)) { this.stats.skipped++; return; }
      let u = f;
      if (u.startsWith('||*')) u = u.slice(3);
      if (u.replace(/[|*^]/g, '').length < 3) { this.stats.skipped++; return; }
      cond.urlFilter = matchCase ? u : u.toLowerCase();
    }
    if (matchCase) cond.isUrlFilterCaseSensitive = true;
    if (domainType) cond.domainType = domainType;

    let resourceTypes;
    if (documentOnly && allow) resourceTypes = ['main_frame', 'sub_frame'];
    else if (documentOnly) resourceTypes = ['main_frame'];
    else if (types) resourceTypes = [...new Set(types)];
    if (negTypes.length) {
      const base = resourceTypes || SUB_TYPES;
      cond.resourceTypes = base.filter(t => !negTypes.includes(t));
      if (!cond.resourceTypes.length) { this.stats.skipped++; return; }
    } else if (resourceTypes) {
      if (!resourceTypes.length) { this.stats.skipped++; return; }
      cond.resourceTypes = resourceTypes;
    }

    let action;
    if (allow && documentOnly) action = { type: 'allowAllRequests' };
    else action = { type: allow ? 'allow' : 'block' };
    if (action.type === 'allowAllRequests' && !cond.resourceTypes) cond.resourceTypes = ['main_frame', 'sub_frame'];

    const priority = allow ? (important ? 4 : 3) : (important ? 5 : 1);
    const rule = { priority, action, condition: cond };
    const key = JSON.stringify(rule);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.rules.push(rule);
    this.stats.network++;
  }

  // Produce the final DNR rule list with ids, respecting the budget.
  buildRules(startId = 1, chunk = 1500) {
    const out = [];
    const pushDomains = (set, action, priority, extra = {}) => {
      // Drop subdomains already covered by a parent domain in the same set.
      const arr = [...set].filter(d => {
        let p = d;
        while (true) {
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
    // Exceptions first so they survive trimming, then blocks.
    const allows = this.rules.filter(r => r.action.type !== 'block');
    const blocks = this.rules.filter(r => r.action.type === 'block');
    for (const r of [...allows, ...blocks]) {
      if (out.length >= this.maxRules) break;
      out.push(r);
    }
    out.forEach((r, i) => { r.id = startId + i; });
    return out;
  }

  buildCosmetic() {
    const obj = m => Object.fromEntries([...m].map(([k, v]) => [k, [...v]]));
    return {
      generic: [...this.generic],
      specific: obj(this.specific),
      exceptions: obj(this.exceptions),
      genericHideHosts: [...this.genericHideHosts]
    };
  }
}

export function hostSuffixes(hostname) {
  const out = [];
  let h = (hostname || '').toLowerCase().replace(/^www\./, 'www.');
  while (h) {
    out.push(h);
    const i = h.indexOf('.');
    if (i === -1) break;
    h = h.slice(i + 1);
  }
  return out;
}

