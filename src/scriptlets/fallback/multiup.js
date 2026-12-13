// Generated from uBlock Origin (https://github.com/gorhill/uBlock), GPLv3. Do not edit.
(function(){const scriptletGlobals={};

function multiup() {
    const handler = ev => {
        const target = ev.target;
        if ( target.matches('button[link]') === false ) { return; }
        const ancestor = target.closest('form');
        if ( ancestor === null ) { return; }
        if ( ancestor !== target.parentElement ) { return; }
        const link = (target.getAttribute('link') || '').trim();
        if ( link === '' ) { return; }
        ev.preventDefault();
        ev.stopPropagation();
        document.location.href = link;
    };
    document.addEventListener('click', handler, { capture: true });
}
const k=Symbol.for('operashield.scriptlets');(self[k]||(self[k]={}))["multiup"]=multiup;})();
