const $ = id => document.getElementById(id);
const send = msg => chrome.runtime.sendMessage(msg);
const fmt = n => n.toLocaleString();

const params = new URLSearchParams(location.search);
let tabId;
async function currentTab() {
  if (params.has('tab')) return +params.get('tab'); // used by tests
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab && tab.id;
}

function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

async function render() {
  const s = await send({ type: 'getState', tabId });
  if (!s || s.error) { $('filters').textContent = 'Error: ' + (s && s.error); return; }
  $('site').textContent = s.host || 'This page can’t be filtered';
  $('tabCount').textContent = fmt(s.tabCount);
  $('total').textContent = fmt(s.total);
  $('enabled').checked = !s.paused;
  $('enabled').disabled = !s.host;
  $('pick').disabled = !s.host || s.paused;
  $('siteLabel').textContent = s.paused ? 'Paused on this site' : 'Protection on this site';
  document.body.classList.toggle('off', s.paused);
  for (const el of document.querySelectorAll('[data-key]')) el.checked = !!s.settings[el.dataset.key];
  if (s.status && s.status.state === 'updating') $('filters').textContent = 'Updating filter lists…';
  else if (s.status && s.status.state === 'error') $('filters').textContent = s.status.message;
  else if (s.meta) $('filters').textContent = `${fmt((s.meta.rules || 0) + (s.meta.staticRules || 0))} network rules · ${fmt((s.meta.cosmeticFilters || 0) + (s.meta.scriptletFilters || 0) + (s.meta.proceduralFilters || 0))} page filters · updated ${ago(s.meta.updatedAt)}`;
  else $('filters').textContent = 'Filters not downloaded yet';
  $('usWarn').hidden = !!s.userScripts;
  $('userRow').hidden = !s.userCount;
  $('userCount').textContent = `${s.userCount} element${s.userCount === 1 ? '' : 's'} you hid here`;
  return s;
}

$('enabled').addEventListener('change', async e => {
  const s = await send({ type: 'getState', tabId });
  await send({ type: 'setPaused', host: s.host, paused: !e.target.checked });
  await render();
  chrome.tabs.reload(tabId);
});

$('pick').addEventListener('click', async () => {
  await send({ type: 'startPicker', tabId });
  window.close();
});

$('update').addEventListener('click', async () => {
  $('update').disabled = true;
  $('update').textContent = 'Updating…';
  $('filters').textContent = 'Downloading filter lists…';
  await send({ type: 'updateNow' });
  $('update').disabled = false;
  $('update').textContent = 'Update filters';
  render();
});

for (const el of document.querySelectorAll('[data-key]')) {
  el.addEventListener('change', async () => {
    await send({ type: 'setSetting', key: el.dataset.key, value: el.checked });
    setTimeout(render, 300);
  });
}

$('myFilters').addEventListener('click', () => chrome.runtime.openOptionsPage());

const OPTIONAL_US = (chrome.runtime.getManifest().optional_permissions || []).includes('userScripts');
if (OPTIONAL_US) $('openDetails').textContent = 'Allow anti-adblock scripts';
$('openDetails').addEventListener('click', async () => {
  if (OPTIONAL_US) { try { await chrome.permissions.request({ permissions: ['userScripts'] }); } catch {} render(); return; }
  chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
});

$('resetUser').addEventListener('click', async () => {
  const s = await send({ type: 'getState', tabId });
  await send({ type: 'resetUserSelectors', host: s.host });
  chrome.tabs.reload(tabId);
  render();
});

(async () => {
  tabId = await currentTab();
  await render();
  setInterval(render, 1500);
})();
