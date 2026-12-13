// Element picker: hover to highlight, click to hide permanently on this site, Esc to cancel.
(() => {
  if (window.__vantaShieldPicker) return;
  window.__vantaShieldPicker = true;

  const root = document.createElement('div');
  root.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      .box{position:fixed;background:rgba(229,72,77,.25);outline:2px solid #e5484d;pointer-events:none;transition:all .05s}
      .bar{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#16181d;color:#fff;
        font:13px system-ui,sans-serif;padding:10px 14px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.4);
        pointer-events:auto;display:flex;gap:10px;align-items:center;max-width:90vw}
      code{color:#ff9b9e;max-width:50vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;vertical-align:middle}
      button{font:inherit;border:0;border-radius:6px;padding:5px 10px;cursor:pointer}
      .hide{background:#e5484d;color:#fff}.cancel{background:#2b2f37;color:#ddd}
    </style>
    <div class="box"></div>
    <div class="bar"><span>Click an ad to hide it · <b>Enter</b> confirms · <b>Esc</b> cancels</span></div>`;
  const box = shadow.querySelector('.box');
  const bar = shadow.querySelector('.bar');
  document.documentElement.appendChild(root);

  let target = null, locked = false, confirmHide = null;

  const cssEsc = s => CSS.escape(s);
  const goodClass = c => c && !/\d{3,}|^[a-z0-9]{8,}$|^(css|sc|jsx)-/i.test(c);
  function selectorFor(el) {
    if (el.id && !/\d{3,}/.test(el.id)) {
      const s = '#' + cssEsc(el.id);
      if (document.querySelectorAll(s).length === 1) return s;
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
      let p = cur.localName;
      if (cur.id && !/\d{3,}/.test(cur.id)) { parts.unshift(p + '#' + cssEsc(cur.id)); break; }
      const classes = [...cur.classList].filter(goodClass).slice(0, 2);
      if (classes.length) p += '.' + classes.map(cssEsc).join('.');
      const parent = cur.parentElement;
      if (parent) {
        const same = [...parent.children].filter(c => c.localName === cur.localName);
        if (same.length > 1 && !classes.length) p += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(p);
      const sel = parts.join(' > ');
      try { if (document.querySelectorAll(sel).length === 1) return sel; } catch {}
      cur = parent;
    }
    return parts.join(' > ');
  }

  function draw(el) {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }
  function pick(e) {
    root.style.display = 'none';
    const el = document.elementFromPoint(e.clientX, e.clientY);
    root.style.display = '';
    return el && el !== document.documentElement && el !== document.body ? el : null;
  }
  const onMove = e => { if (locked) return; const el = pick(e); if (el) { target = el; draw(el); } };
  const onClick = e => {
    if (e.composedPath().includes(root)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (!target) return;
    locked = true;
    const sel = selectorFor(target);
    bar.innerHTML = '';
    const label = document.createElement('span'); label.textContent = 'Hide ';
    const code = document.createElement('code'); code.textContent = sel;
    const up = Object.assign(document.createElement('button'), { className: 'cancel', textContent: 'Bigger' });
    const hide = Object.assign(document.createElement('button'), { className: 'hide', textContent: 'Hide it' });
    const cancel = Object.assign(document.createElement('button'), { className: 'cancel', textContent: 'Cancel' });
    bar.append(label, code, up, hide, cancel);
    let current = sel;
    up.onclick = () => {
      if (target.parentElement && target.parentElement !== document.body) {
        target = target.parentElement; draw(target); current = selectorFor(target); code.textContent = current;
      }
    };
    confirmHide = () => hide.onclick();
    hide.onclick = () => {
      const st = document.createElement('style');
      st.textContent = `${current}{display:none!important}`;
      document.documentElement.appendChild(st);
      chrome.runtime.sendMessage({ type: 'addUserSelector', host: location.hostname, selector: current });
      stop();
    };
    cancel.onclick = () => { locked = false; confirmHide = null; bar.innerHTML = '<span>Click an ad to hide it · <b>Esc</b> to cancel</span>'; };
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); stop(); }
    else if (e.key === 'Enter' && locked && confirmHide) { e.preventDefault(); confirmHide(); }
  };
  function stop() {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    root.remove();
    window.__vantaShieldPicker = false;
  }
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
})();
