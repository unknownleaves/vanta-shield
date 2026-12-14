// Builds bundled static DNR rulesets for the big AdGuard lists, minus anything the
// core (dynamic) lists already cover. Run daily by GitHub Actions, or locally:
//   node tools/build-static.mjs            (downloads lists)
//   node tools/build-static.mjs ./lists    (reads <id>.txt / core files from a folder)
import fs from 'fs';
import path from 'path';
import { Compiler, preprocess } from '../src/compiler.js';
import { SCRIPTLETS } from '../src/scriptlets/lib.js';
import { TRACKING_PARAMS } from '../src/lists.js';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const src = path.join(root, 'src');
const localDir = process.argv[2] ? path.resolve(process.argv[2]) : null;
const redirects = JSON.parse(fs.readFileSync(path.join(src, 'war/map.json'), 'utf8'));
const { LISTS } = await import(path.join(src, 'lists.js'));

async function fetchList(list) {
  try { return await fetchListStrict(list); }
  catch (e) { console.warn('skipping list', list.id, String(e.message || e)); return []; }
}
async function fetchListStrict(list) {
  if (localDir && fs.existsSync(path.join(localDir, list.id + '.txt'))) return [fs.readFileSync(path.join(localDir, (list.id === 'ubo' ? 'ubo-full' : list.id) + '.txt'), 'utf8')];
  const r = await fetch(list.urls[0]);
  if (!r.ok) throw new Error(`${r.status} ${list.urls[0]}`);
  const text = await r.text();
  const parts = [text];
  for (const inc of preprocess(text).includes) {
    const u = new URL(inc, list.urls[0]).href;
    const ri = await fetch(u);
    if (ri.ok) parts.push(await ri.text());
  }
  return parts;
}

const NETWORK_ONLY = /^[^\s\/|@^$#]*?(#@?#|#@?\?#|#@?\$#|#@?\$\?#|#@?%#|\$@?\$)/;
function compileNetwork(parts, trusted) {
  const c = new Compiler({ maxRules: 1e7, maxRegex: 0, maxUnsafe: 1e7, redirects, scriptlets: SCRIPTLETS });
  c.trusted = trusted;
  for (const t of parts) for (const line of preprocess(t).lines) if (!NETWORK_ONLY.test(line)) c.addLine(line);
  return c;
}

// 1. Core coverage, so static rulesets don't repeat it.
const core = new Compiler({ maxRules: 1e7, redirects, scriptlets: SCRIPTLETS });
for (const list of LISTS.filter(l => l.role === 'core' && !l.option)) {
  for (const t of await fetchList(list)) core.addList(t, { trusted: !!list.trusted });
  console.log('core', list.id);
}
const coreKeys = new Set(core.rules.map(r => JSON.stringify(r)));
// 'core' ruleset: used by browsers with a small dynamic-rule budget (Firefox).
{
  const c = new Compiler({ maxRules: 30000, maxRegex: 900, maxUnsafe: 4500, redirects, scriptlets: SCRIPTLETS });
  c.addList(TRACKING_PARAMS.map(p => `$removeparam=${p}`).join('\n'));
  for (const list of LISTS.filter(l => l.role === 'core' && !l.option)) for (const t of await fetchList(list)) {
    c.trusted = !!list.trusted;
    for (const line of preprocess(t).lines) if (!NETWORK_ONLY.test(line)) c.addLine(line);
  }
  var coreRules = c.buildRules(1);
  let nb = 1, na = 500000;
  for (const r of coreRules) r.id = (r.action.type === 'allow' || r.action.type === 'allowAllRequests') ? na++ : nb++;
}
const coreDomains = new Set([...core.blockDomains]);
const covered = d => { let p = d; for (;;) { if (coreDomains.has(p)) return true; const i = p.indexOf('.'); if (i < 0) return false; p = p.slice(i + 1); } };

// 2. Static lists.
const CAPS = { 'ag-base': 60000, 'ag-url': 5000, 'ag-tracking': 60000 };
const outDir = path.join(src, 'rulesets');
fs.mkdirSync(outDir, { recursive: true });
const counts = {};
// Keep every ruleset file small enough for store validators (Firefox's linter rejects big files).
const CHUNK = 12000;
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.json')) fs.rmSync(path.join(outDir, f));
function writeChunks(id, rules) {
  for (let i = 0, n = 1; i < rules.length; i += CHUNK, n++) {
    const part = rules.slice(i, i + CHUNK);
    fs.writeFileSync(path.join(outDir, `${id}-${n}.json`), JSON.stringify(part));
    counts[`${id}-${n}`] = part.length;
  }
}
for (const list of LISTS.filter(l => l.role === 'static')) {
  const c = compileNetwork(await fetchList(list), !!list.trusted);
  for (const d of [...c.blockDomains]) if (covered(d)) c.blockDomains.delete(d);
  // Query-transform rules must live in the dynamic set (Chromium applies one per request).
  c.rules.forEach((r, i) => { if (r.action.type === 'redirect' && r.action.redirect.transform) c.ruleRaw[i] = null; });
  c.rules = c.rules.filter((r, i) => {
    const keep = c.ruleRaw[i] !== null && !coreKeys.has(JSON.stringify(r));
    if (!keep) c.ruleRaw[i] = null;
    return keep;
  });
  c.ruleRaw = c.ruleRaw.filter(x => x !== null);
  c.maxRules = CAPS[list.id] || 30000;
  const rules = c.buildRules(1);
  let nb = 1, na = 500000;
  for (const r of rules) r.id = (r.action.type === 'allow' || r.action.type === 'allowAllRequests') ? na++ : nb++;
  writeChunks(list.id, rules);
  console.log(list.id, rules.length, 'rules', c.stats.droppedForBudget ? `(${c.stats.droppedForBudget} over cap)` : '');
}
writeChunks('core', coreRules);
console.log('core', coreRules.length, 'rules');
fs.writeFileSync(path.join(outDir, 'counts.json'), JSON.stringify(counts, null, 1));

// 3. Manifest rule_resources.
const mf = path.join(src, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
manifest.declarative_net_request.rule_resources = [
  ...Object.keys(counts).filter(id => !id.startsWith('core-')).map(id => ({ id, enabled: false, path: `rulesets/${id}.json` }))
];
fs.writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
