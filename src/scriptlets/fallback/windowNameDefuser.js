// Generated from uBlock Origin (https://github.com/gorhill/uBlock), GPLv3. Do not edit.
(function(){const scriptletGlobals={};

function windowNameDefuser() {
    if ( window === window.top ) {
        window.name = '';
    }
}
const k=Symbol.for('vantashield.scriptlets');(self[k]||(self[k]={}))["windowNameDefuser"]=windowNameDefuser;})();
