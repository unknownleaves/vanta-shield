// Vanta Shield pop-up guard (runs in the page's own context on every site).
// Pop-under scripts open an ad tab when you click anywhere (often the video player).
// Rule: a new window/tab to a DIFFERENT site is only allowed when it matches what you
// actually clicked: a real link to that address, or a button.
(() => {
  if (window.__vantaPopGuard) return;
  window.__vantaPopGuard = true;

  const site = h => h.split('.').slice(-2).join('.');
  const here = site(location.hostname || '');
  const toURL = u => { try { return new URL(String(u), location.href); } catch { return null; } };
  const isThirdParty = u => {
    const x = toURL(u);
    return !!x && /^https?:$/.test(x.protocol) && site(x.hostname) !== here;
  };

  let last = null; // the most recent real (trusted) click
  window.addEventListener('pointerdown', note, true);
  window.addEventListener('click', note, true);
  function note(e) {
    if (!e.isTrusted) return;
    const path = e.composedPath ? e.composedPath() : [];
    const a = path.find(n => n && n.tagName === 'A' && n.href);
    const button = path.some(n => n && n.nodeType === 1 && (n.tagName === 'BUTTON' || (n.tagName === 'INPUT' && /^(button|submit)$/i.test(n.type)) || n.getAttribute('role') === 'button'));
    last = { t: performance.now(), href: a ? a.href : null, button };
  }
  const recent = () => last && performance.now() - last.t < 1000;
  const sameTarget = (u, href) => {
    const x = toURL(u), y = toURL(href);
    return !!x && !!y && (x.href === y.href || site(x.hostname) === site(y.hostname));
  };
  const allowed = url => {
    const blank = !url || url === 'about:blank';
    if (!blank && !isThirdParty(url)) return true;                 // same-site: always fine
    if (!recent()) return false;                                   // no real click: pop-up
    if (last.button) return true;                                  // sign-in, share, payment buttons
    if (last.href && !blank && sameTarget(url, last.href)) return true; // the link you clicked
    return false;
  };

  // 1. window.open
  const realOpen = window.open;
  const fakeWindow = () => {
    const noop = () => {};
    return { closed: true, close: noop, focus: noop, blur: noop, postMessage: noop, location: { href: '', assign: noop, replace: noop }, document: { write: noop, writeln: noop, open: noop, close: noop } };
  };
  window.open = new Proxy(realOpen, {
    apply(target, thisArg, args) {
      if (allowed(args[0])) return Reflect.apply(target, thisArg, args);
      return fakeWindow();
    }
  });

  // Fake "click Allow to prove you're not a robot" pages: refuse their notification request.
  const scamText = () => {
    const t = ((document.title || '') + ' ' + (document.body ? document.body.innerText : '')).slice(0, 5000);
    return /\b(press|click|tap|hit)\s+(the\s+)?["'\u201c\u2018]?allow\b/i.test(t) &&
      /(robot|captcha|verify|verification|human|18\s*\+|age|adult|download|video|continue|access)/i.test(t);
  };
  if (window.Notification && Notification.requestPermission) {
    const realReq = Notification.requestPermission;
    Notification.requestPermission = new Proxy(realReq, {
      apply(target, thisArg, args) {
        if (scamText()) { const cb = args[0]; if (typeof cb === 'function') try { cb('denied'); } catch {} return Promise.resolve('denied'); }
        return Reflect.apply(target, thisArg, args);
      }
    });
  }
  if (window.PushManager && PushManager.prototype.subscribe) {
    const realSub = PushManager.prototype.subscribe;
    PushManager.prototype.subscribe = new Proxy(realSub, {
      apply(target, thisArg, args) {
        if (scamText()) return Promise.reject(new DOMException('Registration failed - permission denied', 'NotAllowedError'));
        return Reflect.apply(target, thisArg, args);
      }
    });
  }

  // 2. Script-made link clicks (a hidden <a target="_blank"> clicked by code)
  const realClick = HTMLElement.prototype.click;
  HTMLElement.prototype.click = new Proxy(realClick, {
    apply(target, el, args) {
      if (el && el.tagName === 'A' && /^_blank$/i.test(el.target || '') && isThirdParty(el.href)) {
        if (!(recent() && last.href && sameTarget(el.href, last.href))) return;
      }
      return Reflect.apply(target, el, args);
    }
  });
  // Synthetic click events dispatched at such links
  window.addEventListener('click', e => {
    if (e.isTrusted) return;
    const a = e.composedPath ? e.composedPath().find(n => n && n.tagName === 'A') : null;
    if (a && /^_blank$/i.test(a.target || '') && isThirdParty(a.href)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

})();
