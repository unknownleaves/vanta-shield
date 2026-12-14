// Generated from uBlock Origin (https://github.com/gorhill/uBlock), GPLv3. Do not edit.
(function(){const scriptletGlobals={};

function zeeMediaVideo() {
    const check = ( ) => {
        if ( self.KalturaPlayer?.setup && typeof self.invokeVideoPlayer === 'function' ) {
            self.invokeVideoPlayer(self.adTagUrlValue || '');
        } else {
            setTimeout(check, 150);
        }
    };
    setTimeout(check, 150);
}
const k=Symbol.for('vantashield.scriptlets');(self[k]||(self[k]={}))["zeeMediaVideo"]=zeeMediaVideo;})();
