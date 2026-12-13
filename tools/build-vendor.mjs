// Builds vendored pieces from a uBlock Origin checkout (GPLv3):
//   src/scriptlets/lib.js        scriptlet functions + registry, used to assemble injected code
//   src/scriptlets/fallback/*.js one file per scriptlet, used when chrome.userScripts is unavailable
//   src/war/*  + src/war/map.json   neutered stand-in resources for $redirect= filters
// Usage: node tools/build-vendor.mjs /path/to/uBlock
import fs from 'fs';
import path from 'path';
const ubo = path.resolve(process.argv[2]);
const out = path.resolve(new URL('..', import.meta.url).pathname, 'src');
const { builtinScriptlets } = await import(path.join(ubo, 'src/js/resources/scriptlets.js'));
const redirectable = (await import(path.join(ubo, 'src/js/redirect-resources.js'))).default;

const byName = new Map(builtinScriptlets.map(e => [e.name, e]));
const fns = {};
const registry = {};
const closure = (name, acc = new Set()) => {
  const e = byName.get(name);
  if (!e) throw new Error('missing dep ' + name);
  for (const d of e.dependencies || []) if (!acc.has(d)) { acc.add(d); closure(d, acc); }
  return acc;
};
for (const e of builtinScriptlets) fns[e.fn.name] = e.fn.toString();
for (const e of builtinScriptlets) {
  if (e.name.endsWith('.fn')) continue;
  if (!e.name.endsWith('.js')) continue;
  const deps = [...closure(e.name)].map(d => byName.get(d).fn.name);
  const info = { fn: e.fn.name, deps, world: e.world || 'MAIN', trusted: !!e.requiresTrust };
  const names = [e.name, ...(e.aliases || [])];
  for (const n of names) {
    registry[n] = info;
    if (n.endsWith('.js')) registry[n.slice(0, -3)] = info; // "+js(set-constant, ...)" form
  }
}
fs.mkdirSync(path.join(out, 'scriptlets/fallback'), { recursive: true });
const header = '// Generated from uBlock Origin (https://github.com/gorhill/uBlock), GPLv3. Do not edit.\n';
fs.writeFileSync(path.join(out, 'scriptlets/lib.js'),
  header + `export const FNS = ${JSON.stringify(fns)};\nexport const SCRIPTLETS = ${JSON.stringify(registry)};\n`);
// Fallback files: register functions on a hidden global for executeScript-based injection.
const files = {};
for (const e of builtinScriptlets) {
  if (e.name.endsWith('.fn') || !e.name.endsWith('.js')) continue;
  const id = e.fn.name;
  const deps = [...closure(e.name)].map(d => byName.get(d).fn.name);
  const code = `${header}(function(){const scriptletGlobals={};\n${deps.map(d => fns[d]).join('\n')}\n${fns[id]}\n` +
    `const k=Symbol.for('operashield.scriptlets');(self[k]||(self[k]={}))[${JSON.stringify(id)}]=${id};})();\n`;
  fs.writeFileSync(path.join(out, `scriptlets/fallback/${id}.js`), code);
  files[id] = `scriptlets/fallback/${id}.js`;
}
// Redirect resources.
fs.mkdirSync(path.join(out, 'war'), { recursive: true });
const map = {};
for (const [name, info] of redirectable) {
  let src = path.join(ubo, 'src/web_accessible_resources', name);
  let fileName = name;
  if (!fs.existsSync(src)) {
    // Some redirect resources are scriptlets (e.g. noop-style JS built from resources).
    const sc = byName.get(name);
    if (!sc) { console.warn('skip resource', name); continue; }
    const deps = [...closure(name)].map(d => byName.get(d).fn.name);
    fs.writeFileSync(path.join(out, 'war', name), `${header}(function(){const scriptletGlobals={};${deps.map(d => fns[d]).join('\n')}\n${fns[sc.fn.name]}\n${sc.fn.name}();})();`);
  } else fs.copyFileSync(src, path.join(out, 'war', fileName));
  const aliases = info.alias ? [].concat(info.alias) : [];
  for (const n of [name, ...aliases]) map[n] = `/war/${fileName}`;
}
for (const n of ['noopjs', 'noop.js']) map[n] ??= '/war/noop.js';
map['none'] = null; map['empty'] = '/war/noop.txt';
fs.writeFileSync(path.join(out, 'war/map.json'), JSON.stringify(map, null, 1));
console.log('scriptlets', Object.keys(registry).length, 'fns', Object.keys(fns).length, 'resources', Object.keys(map).length);
