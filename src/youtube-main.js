// Runs in YouTube's own page context. Removes ad data from player responses
// before the player sees it, so most ads never load at all.
(() => {
  if (window.__vantaShieldYT) return;
  window.__vantaShieldYT = true;
  const AD_KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];

  const prune = (o, depth = 0) => {
    if (!o || typeof o !== 'object' || depth > 4) return o;
    for (const k of AD_KEYS) if (k in o) { try { delete o[k]; } catch {} }
    if (o.playerResponse) prune(o.playerResponse, depth + 1);
    if (Array.isArray(o)) for (const x of o) prune(x, depth + 1);
    else if (o.response) prune(o.response, depth + 1);
    return o;
  };

  const origParse = JSON.parse;
  JSON.parse = function (...args) {
    const r = origParse.apply(this, args);
    try { prune(r); } catch {}
    return r;
  };

  const origJson = Response.prototype.json;
  Response.prototype.json = function (...args) {
    return origJson.apply(this, args).then(r => { try { prune(r); } catch {} return r; });
  };

  // Initial player response embedded in the page.
  for (const name of ['ytInitialPlayerResponse', 'playerResponse']) {
    let value;
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get() { return value; },
        set(v) { value = prune(v); }
      });
    } catch {}
  }
})();
