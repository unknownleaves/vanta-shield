const $ = id => document.getElementById(id);
chrome.runtime.sendMessage({ type: 'getUserFilters' }, r => { $('text').value = (r && r.text) || ''; });
$('save').addEventListener('click', () => {
  $('msg').textContent = 'Applying…';
  chrome.runtime.sendMessage({ type: 'setUserFilters', text: $('text').value }, r => {
    if (!r || r.error) { $('msg').textContent = 'Error: ' + (r && r.error); return; }
    const x = r.result;
    $('msg').textContent = `Applied: ${x.rules} network, ${x.cosmetic + x.procedural} hiding, ${x.scriptlets} scriptlet filters` + (x.skipped ? ` (${x.skipped} not supported)` : '');
  });
});
