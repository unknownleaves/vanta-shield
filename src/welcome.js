const $ = id => document.getElementById(id);
// Firefox grants user scripts as an optional permission; Chromium browsers use a toggle on the extension's details page.
const OPTIONAL_US = (chrome.runtime.getManifest().optional_permissions || []).includes('userScripts');
if (OPTIONAL_US) {
  $('openDetails').textContent = 'Allow anti-adblock scripts';
  document.querySelector('#s1 p').innerHTML = 'Give Vanta Shield permission to run its anti-adblock fixes before a page\'s own scripts. Without it, sites that nag "please disable your adblocker" are more likely to get through.';
}
$('openDetails').addEventListener('click', async () => {
  if (OPTIONAL_US) { try { await chrome.permissions.request({ permissions: ['userScripts'] }); } catch {} refresh(); }
  else chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
});
async function refresh() {
  let on = false;
  try { if (chrome.userScripts) { await chrome.userScripts.getScripts(); on = true; } } catch {}
  $('s1').classList.toggle('done', on);
  $('usStatus').className = 'status ' + (on ? 'ok' : 'wait');
  $('usStatus').textContent = on ? '✓ Full power is on.' : (OPTIONAL_US ? 'Click the button and approve the request.' : 'Find "Allow user scripts" on the page that opens and switch it on. This page updates by itself.');
  chrome.runtime.sendMessage({ type: 'getState' }, s => {
    if (!s) return;
    const st = s.status, m = s.meta;
    $('filters').className = 'status ' + (m ? 'ok' : 'wait');
    $('filters').textContent = st && st.state === 'updating' ? 'Downloading filter lists…'
      : m ? `✓ ${((m.rules || 0) + (m.staticRules || 0)).toLocaleString()} network rules and ${((m.cosmeticFilters || 0) + (m.scriptletFilters || 0) + (m.proceduralFilters || 0)).toLocaleString()} page filters active.`
      : 'Preparing filters…';
  });
}
refresh();
setInterval(refresh, 2000);
