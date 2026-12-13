// Safety net for YouTube: if an ad still starts, mute it, jump to its end and
// press "Skip". Also hides ad slots in the feed and sidebar.
(() => {
  const css = `
    ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer,
    ytd-display-ad-renderer, ytd-banner-promo-renderer, ytd-statement-banner-renderer,
    ytd-player-legacy-desktop-watch-ads-renderer, #player-ads, #masthead-ad, .ytd-merch-shelf-renderer,
    ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer),
    .ytp-ad-overlay-container, .ytp-ad-message-container, ytd-companion-slot-renderer,
    ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]
    { display: none !important; }`;
  const addStyle = () => {
    if (document.getElementById('vantashield-yt')) return;
    const s = document.createElement('style');
    s.id = 'vantashield-yt';
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  };
  addStyle();

  const SKIP = '.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-skip-button-slot button, button[id^="skip-button"]';
  let wasMuted = null;
  const tick = () => {
    addStyle();
    const player = document.querySelector('#movie_player, .html5-video-player');
    const video = player && player.querySelector('video');
    if (!player || !video) return;
    const adShowing = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
    if (adShowing) {
      if (wasMuted === null) wasMuted = video.muted;
      video.muted = true;
      if (isFinite(video.duration) && video.duration > 0) {
        try { video.currentTime = video.duration - 0.1; } catch {}
      }
      try { video.playbackRate = 16; } catch {}
      document.querySelectorAll(SKIP).forEach(b => b.click());
    } else if (wasMuted !== null) {
      video.muted = wasMuted;
      if (video.playbackRate === 16) video.playbackRate = 1;
      wasMuted = null;
    }
  };
  const obs = new MutationObserver(tick);
  const start = () => {
    obs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    setInterval(tick, 500);
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
})();
