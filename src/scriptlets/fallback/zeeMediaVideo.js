// Generated from uBlock Origin (https://github.com/gorhill/uBlock), GPLv3. Do not edit.
(function(){const scriptletGlobals={};

function zeeMediaVideo() {
    const checkNow = ( ) => {
        if ( self.KalturaPlayer?.setup && typeof self.invokeVideoPlayer === 'function' ) {
            return self.invokeVideoPlayer(self.adTagUrlValue || '');
        }
        checkLater();
    };
    const checkLater = self.setTimeout.bind(null, checkNow, 150);
    checkLater();
}
const k=Symbol.for('vantashield.scriptlets');(self[k]||(self[k]={}))["zeeMediaVideo"]=zeeMediaVideo;})();
