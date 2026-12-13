// Procedural cosmetic filtering: hides elements by text, computed style, ancestry, XPath, etc.
// Filters arrive from the background as uBlock-syntax selector strings.
(() => {
  if (window.__operaShieldCosmetic) return;
  window.__operaShieldCosmetic = true;
  if (!/^https?:/.test(location.protocol)) return;

  const token = 'data-os' + Math.random().toString(36).slice(2, 8);
  const OPS = new Set(['has-text', 'contains', '-abp-contains', 'upward', 'nth-ancestor', 'remove', 'style',
    'matches-css', 'matches-css-before', 'matches-css-after', 'min-text-length', 'xpath', 'matches-attr',
    'matches-path', 'matches-media', 'watch-attr', 'remove-attr', 'remove-class', 'others', 'matches-prop',
    '-abp-has', 'if', 'if-not', 'has', 'not']);
  const ALIAS = { contains: 'has-text', '-abp-contains': 'has-text', '-abp-has': 'has', if: 'has', 'if-not': 'not', 'nth-ancestor': 'upward' };
  const PROC_TEST = /:(has-text|contains|-abp-contains|upward|nth-ancestor|remove|style|matches-css(-before|-after)?|min-text-length|xpath|matches-attr|matches-path|matches-media|watch-attr|remove-attr|remove-class|others|matches-prop|-abp-has|if|if-not)\(/;

  // ---------- parsing ----------
  function closeParen(s, i) { // s[i] === '('
    let depth = 0, q = null;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (q) { if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }
  // Find the next top-level procedural operator at or after `from`.
  function nextOp(s, from) {
    let depth = 0, bracket = 0, q = null;
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (q) { if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '[') bracket++;
      else if (c === ']') bracket--;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ':' && depth === 0 && bracket === 0) {
        const m = /^:([-a-z]+)\(/.exec(s.slice(i));
        if (!m || !OPS.has(m[1])) continue;
        const open = i + m[0].length - 1;
        const close = closeParen(s, open);
        if (close < 0) return null;
        const arg = s.slice(open + 1, close);
        if ((m[1] === 'has' || m[1] === 'not') && !PROC_TEST.test(arg)) continue; // native CSS
        return { start: i, end: close + 1, op: ALIAS[m[1]] || m[1], arg };
      }
    }
    return null;
  }
  function compile(s) {
    s = s.trim();
    const first = nextOp(s, 0);
    if (!first) return { base: s, tasks: [] };
    const base = s.slice(0, first.start).trim();
    const tasks = [];
    let cur = first;
    let pos = first.end;
    for (;;) {
      tasks.push(task(cur.op, cur.arg));
      const nx = nextOp(s, pos);
      const between = s.slice(pos, nx ? nx.start : s.length);
      if (between.trim()) tasks.push(['spath', between]);
      if (!nx) break;
      cur = nx; pos = nx.end;
    }
    return { base, tasks };
  }
  function task(op, arg) {
    if (op === 'has' || op === 'not') return [op, compile(arg.trim())];
    return [op, arg];
  }
  function toRegex(arg) {
    const m = /^\/(.+)\/([imsu]*)$/.exec(arg.trim());
    if (m) { try { return new RegExp(m[1], m[2]); } catch { return null; } }
    const lit = arg.replace(/^(["'])(.*)\1$/, '$2');
    return new RegExp(lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }

  // ---------- execution ----------
  const queryFrom = (root, sel) => {
    if (!sel) return [root];
    try {
      if (root === document) return [...document.querySelectorAll(sel)];
      const rel = /^\s*[>~+]/.test(sel) ? `:scope ${sel}` : `:scope ${sel}`;
      return [...root.querySelectorAll(rel)];
    } catch { return []; }
  };
  let watchAttrs = false;
  function run(compiled, root = document) {
    let nodes = compiled.base ? queryFrom(root, compiled.base) : (root === document ? [document.documentElement] : [root]);
    let action = null;
    for (const [op, arg] of compiled.tasks) {
      if (!nodes.length) break;
      switch (op) {
        case 'has-text': { const re = toRegex(arg); nodes = re ? nodes.filter(n => re.test(n.textContent || '')) : []; break; }
        case 'min-text-length': { const n = parseInt(arg, 10); nodes = nodes.filter(x => (x.textContent || '').length >= n); break; }
        case 'upward': {
          const n = parseInt(arg, 10);
          const out = new Set();
          for (const x of nodes) {
            let p = x;
            if (!isNaN(n) && String(n) === arg.trim()) { for (let i = 0; i < n && p; i++) p = p.parentElement; }
            else { try { p = x.parentElement && x.parentElement.closest(arg); } catch { p = null; } }
            if (p && p !== document.documentElement) out.add(p);
          }
          nodes = [...out];
          break;
        }
        case 'matches-css': case 'matches-css-before': case 'matches-css-after': {
          const pseudo = op.endsWith('before') ? '::before' : op.endsWith('after') ? '::after' : null;
          const i = arg.indexOf(':');
          const prop = arg.slice(0, i).trim(), re = toRegex(arg.slice(i + 1).trim());
          nodes = nodes.filter(n => re && re.test(getComputedStyle(n, pseudo).getPropertyValue(prop)));
          break;
        }
        case 'matches-attr': {
          const m = /^\s*("?)(.*?)\1\s*(?:=\s*("?)(.*)\3)?\s*$/.exec(arg);
          if (!m) { nodes = []; break; }
          const nameRe = toRegex(m[2]); const valRe = m[4] !== undefined ? toRegex(m[4]) : null;
          nodes = nodes.filter(n => [...n.attributes].some(a => nameRe.test(a.name) && (!valRe || valRe.test(a.value))));
          break;
        }
        case 'matches-path': { const re = toRegex(arg); if (!re || !re.test(location.pathname + location.search)) nodes = []; break; }
        case 'matches-media': { try { if (!matchMedia(arg).matches) nodes = []; } catch { nodes = []; } break; }
        case 'xpath': {
          const out = [];
          for (const n of nodes) {
            try {
              const r = document.evaluate(arg, n, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
              for (let i = 0; i < r.snapshotLength; i++) { const e = r.snapshotItem(i); if (e.nodeType === 1) out.push(e); }
            } catch {}
          }
          nodes = out;
          break;
        }
        case 'has': nodes = nodes.filter(n => run(arg, n).length > 0); break;
        case 'not': nodes = nodes.filter(n => run(arg, n).length === 0); break;
        case 'spath': nodes = nodes.flatMap(n => queryFrom(n, arg)); break;
        case 'watch-attr': watchAttrs = true; break;
        case 'others': case 'matches-prop': nodes = []; break;
        case 'remove': case 'style': case 'remove-attr': case 'remove-class': action = [op, arg]; break;
      }
    }
    if (root === document) return { nodes, action };
    return nodes;
  }

  let styleId = 0;
  const styled = new Map();
  function apply(nodes, action) {
    for (const n of nodes) {
      if (!action) { if (!n.hasAttribute(token)) { n.setAttribute(token, ''); hiddenCount++; } continue; }
      const [op, arg] = action;
      if (op === 'remove') n.remove();
      else if (op === 'style') {
        let attr = styled.get(arg);
        if (!attr) {
          attr = `${token}-s${styleId++}`;
          styled.set(arg, attr);
          const decl = arg.split(';').map(d => d.trim()).filter(Boolean).map(d => /!important$/.test(d) ? d : d + ' !important').join(';');
          chrome.runtime.sendMessage({ type: 'insertCSS', css: `[${attr}]{${decl}}` });
        }
        n.setAttribute(attr, '');
      } else if (op === 'remove-attr' || op === 'remove-class') {
        const re = toRegex(arg.includes('|') && !arg.startsWith('/') ? `/^(${arg.split('|').map(s => s.replace(/[.*+?^${}()[\]\\]/g, '\\$&')).join('|')})$/` : arg);
        if (!re) continue;
        if (op === 'remove-attr') for (const a of [...n.attributes]) { if (re.test(a.name)) n.removeAttribute(a.name); }
        else for (const c of [...n.classList]) { if (re.test(c)) n.classList.remove(c); }
      }
    }
  }

  let filters = [];
  let hiddenCount = 0;
  function pass() {
    for (const f of filters) {
      try { const { nodes, action } = run(f); if (nodes.length) apply(nodes, action); } catch {}
    }
  }

  let scheduled = false, lastRun = 0;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    const wait = Math.max(0, 80 - (performance.now() - lastRun));
    setTimeout(() => { scheduled = false; lastRun = performance.now(); pass(); }, wait);
  }

  chrome.runtime.sendMessage({ type: 'cosmeticInit', url: location.href, token }, res => {
    if (chrome.runtime.lastError || !res || !res.procedural || !res.procedural.length) return;
    filters = res.procedural.map(s => { try { return compile(s); } catch { return null; } }).filter(Boolean);
    if (!filters.length) return;
    const start = () => {
      pass();
      new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: watchAttrs, characterData: false });
    };
    if (document.documentElement) {
      if (document.readyState === 'loading') { schedule(); document.addEventListener('DOMContentLoaded', start, { once: true }); }
      else start();
    }
  });

  // Exposed for tests.
  window.__operaShieldCompile = compile;
})();
