// Builds store-ready packages:
//   dist/chromium/  + dist/vanta-shield-chromium-<version>.zip   (Chrome, Edge, Opera, Brave, Vivaldi)
//   dist/firefox/   + dist/vanta-shield-firefox-<version>.zip    (Firefox 140+)
// Usage: node tools/build.mjs [version]
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import * as esbuild from 'esbuild';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
const version = process.argv[2] || manifest.version;

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const copy = (to, skip = () => false) => fs.cpSync(src, to, {
  recursive: true,
  filter: p => !p.includes(`${path.sep}_metadata`) && !skip(path.relative(src, p))
});
const zip = (dir, name) => {
  const out = path.join(dist, name);
  execFileSync('zip', ['-qr9X', out, '.'], { cwd: dir });
  return out;
};

// ---------- Chromium ----------
{
  const dir = path.join(dist, 'chromium');
  copy(dir, rel => rel.startsWith(path.join('rulesets', 'core-')));
  const m = structuredClone(manifest);
  m.version = version;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  console.log('chromium:', zip(dir, `vanta-shield-chromium-${version}.zip`));
}

// ---------- Firefox ----------
{
  const dir = path.join(dist, 'firefox');
  copy(dir);
  // Firefox runs MV3 backgrounds as event pages: bundle the module graph into one classic script.
  await esbuild.build({
    entryPoints: [path.join(src, 'background.js')], bundle: true, format: 'iife',
    outfile: path.join(dir, 'background.js'), target: 'firefox140', minify: false, legalComments: 'inline'
  });
  const m = structuredClone(manifest);
  m.version = version;
  delete m.minimum_chrome_version;
  m.background = { scripts: ['background.js'] };
  m.permissions = m.permissions.filter(p => p !== 'userScripts');
  m.optional_permissions = ['userScripts'];
  m.options_ui = { page: m.options_page, open_in_tab: true };
  delete m.options_page;
  m.web_accessible_resources = m.web_accessible_resources.map(({ use_dynamic_url, ...w }) => w);
  const counts = JSON.parse(fs.readFileSync(path.join(src, 'rulesets', 'counts.json'), 'utf8'));
  m.declarative_net_request.rule_resources = [
    ...Object.keys(counts).filter(id => id.startsWith('core-')).map(id => ({ id, enabled: false, path: `rulesets/${id}.json` })),
    ...m.declarative_net_request.rule_resources
  ];
  m.browser_specific_settings = {
    gecko: {
      id: 'vantashield@unknownleaves.github.io',
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['none'] }
    }
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  console.log('firefox:', zip(dir, `vanta-shield-firefox-${version}.zip`));
}
