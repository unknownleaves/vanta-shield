// Generated from uBlock Origin (https://github.com/gorhill/uBlock), GPLv3. Do not edit.
(function(){const scriptletGlobals={};

function proxyApplyConfig(config = '') {
    try {
        if ( typeof proxyApplyFn !== 'function' ) { return; }
        config = JSON.parse(config);
        if ( typeof config !== 'object' ) { return; }
        Object.assign(proxyApplyFn, config);
    } catch {
    }
}
const k=Symbol.for('operashield.scriptlets');(self[k]||(self[k]={}))["proxyApplyConfig"]=proxyApplyConfig;})();
