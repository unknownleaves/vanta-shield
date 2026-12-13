// Renders store images (1280x800 screenshots, 440x280 promo tile) with Playwright.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'fs';
const SRC = '/home/claude/operashield/src';
const OUT = '/home/claude/operashield/store';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--allow-file-access-from-files'] });

// 1. Real popup with a stubbed browser API.
const stub = ({ host, tab, total, paused }) => `
  window.chrome = {
    runtime: { getManifest: () => ({ optional_permissions: [] }), id: 'x', openOptionsPage(){},
      sendMessage: (m, cb) => { const r = m.type === 'getState' ? { host: '${host}', paused: ${paused}, tabCount: ${tab}, total: ${total},
        meta: { rules: 26286, staticRules: 69291, cosmeticFilters: 83335, scriptletFilters: 17283, proceduralFilters: 2325, updatedAt: Date.now() - 3*3600e3 },
        status: { state: 'ok' }, settings: { cookies: true, annoyances: false, youtube: true, adguard: true, adguardTracking: true }, userScripts: true, userCount: 0 } : {};
        if (cb) cb(r); return Promise.resolve(r); } },
    tabs: { query: async () => [{ id: 1 }], create(){}, reload(){} }, permissions: { request: async () => true } };`;
async function popupShot(file, opts, open = false) {
  const p = await b.newPage({ viewport: { width: 320, height: open ? 560 : 400 }, deviceScaleFactor: 2 });
  await p.addInitScript(stub(opts));
  await p.goto('file://' + SRC + '/popup.html');
  if (open) await p.evaluate(() => document.querySelector('details').open = true);
  await p.waitForTimeout(300);
  const h = await p.evaluate(() => document.body.scrollHeight);
  await p.screenshot({ path: file, clip: { x: 0, y: 0, width: 320, height: h } });
  await p.close();
}
await popupShot('/tmp/popup-a.png', { host: 'dailynews.example', tab: 47, total: 18342, paused: false });
await popupShot('/tmp/popup-b.png', { host: 'videohub.example', tab: 112, total: 18454, paused: false }, true);

const b64 = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
const icon = b64(SRC + '/icons/128.png');
const css = `*{box-sizing:border-box}body{margin:0;width:1280px;height:800px;overflow:hidden;font-family:system-ui,"Segoe UI",sans-serif;color:#eef0f3;
  background:radial-gradient(1200px 700px at 85% 15%,#3a1418 0%,#14161b 55%,#0c0d10 100%)}
  .brand{position:absolute;left:72px;top:64px;display:flex;align-items:center;gap:14px;font-weight:700;font-size:26px}
  .brand img{width:44px}
  h1{position:absolute;left:72px;top:170px;width:560px;font-size:58px;line-height:1.05;margin:0;letter-spacing:-1.5px}
  h1 em{font-style:normal;color:#ff5a5f}
  p.sub{position:absolute;left:72px;top:330px;width:540px;font-size:22px;line-height:1.45;color:#a9b0bd;margin:0}
  .pop{position:absolute;right:110px;top:70px;width:400px;border-radius:18px;box-shadow:0 40px 90px rgba(0,0,0,.6),0 0 0 1px #2a2e36}
  ul{position:absolute;left:72px;top:520px;margin:0;padding:0;list-style:none;font-size:19px;color:#d6dae2;columns:2;width:620px}
  li{margin:0 0 12px;break-inside:avoid}li:before{content:"✓  ";color:#30a46c;font-weight:700}`;
async function frame(file, html, w = 1280, h = 800) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.setContent(`<html><head><style>${css}</style></head><body style="width:${w}px;height:${h}px">${html}</body></html>`);
  await p.screenshot({ path: file });
  await p.close();
}
await frame(OUT + '/screenshot-1.png', `<div class="brand"><img src="${icon}">Vanta Shield</div>
  <h1>Ads, trackers and malware: <em>gone.</em></h1>
  <p class="sub">Around 95,000 network rules and 100,000 page filters from EasyList, uBlock Origin and AdGuard, refreshed every day.</p>
  <ul><li>Blocks ads &amp; pop-ups</li><li>Stops trackers</li><li>Blocks scam &amp; malware sites</li><li>Cleans tracking tags from links</li></ul>
  <img class="pop" src="${b64('/tmp/popup-a.png')}">`);
await frame(OUT + '/screenshot-2.png', `<div class="brand"><img src="${icon}">Vanta Shield</div>
  <h1>Beats <em>anti-adblock</em> walls.</h1>
  <p class="sub">Runs uBlock Origin-compatible scriptlets and advanced hiding rules: hides "Sponsored" posts, removes overlays, unlocks scrolling, and strips YouTube ads.</p>
  <ul><li>YouTube ad removal</li><li>Cookie-notice hiding</li><li>Hide-an-element picker</li><li>Your own filters</li></ul>
  <img class="pop" src="${b64('/tmp/popup-b.png')}" style="width:330px;top:40px;right:140px">`);
await frame(OUT + '/screenshot-3.png', `<div class="brand"><img src="${icon}">Vanta Shield</div>
  <h1>Private by <em>design.</em></h1>
  <p class="sub">Blocking runs inside your browser's own engine. No accounts, no analytics, no data collection. Open source under GPLv3.</p>
  <ul><li>Zero data collected</li><li>Pause on any site in one click</li><li>Works in Chrome, Edge, Opera, Brave, Firefox</li><li>Daily filter updates</li></ul>
  <img class="pop" src="${b64('/tmp/popup-a.png')}">`);
await frame(OUT + '/promo-440x280.png', `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px">
  <img src="${icon}" style="width:96px"><div style="font-size:34px;font-weight:800;letter-spacing:-.5px">Vanta Shield</div>
  <div style="font-size:16px;color:#a9b0bd">Ads, trackers &amp; malware: gone.</div></div>`, 440, 280);
await frame(OUT + '/marquee-1400x560.png', `<div class="brand" style="top:80px"><img src="${icon}">Vanta Shield</div>
  <h1 style="top:170px;width:700px">Ads, trackers and malware: <em>gone.</em></h1>
  <p class="sub" style="top:330px;width:620px">uBlock-grade filtering, AdGuard lists, anti-adblock fixes and YouTube ad removal.</p>
  <img class="pop" src="${b64('/tmp/popup-a.png')}" style="top:60px;right:120px;width:360px">`, 1400, 560);
await b.close();
console.log('done');
