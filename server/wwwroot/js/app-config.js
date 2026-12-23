// The values of the page that the scripts read, from the JSON block <script type="application/json" id="app-config">
// that the page writes before this script:
//   tz         window.APP_TZ, the configured display time zone (an IANA id, "" = the viewer's own device zone); the
//              browser is the one place that renders UTC times into it (site.js)
//   canManage  window.canManage, whether the visitor may change stock     \
//   modules    window.modules, the modules that are on, by key             > only for a signed-in visitor
//   currency   window.costCurrency, the currency of the cost module       /
// A value the block does not have is not set.
(function () {
    var block = document.getElementById('app-config');
    var config = block ? JSON.parse(block.textContent) : {};
    var names = { tz: 'APP_TZ', canManage: 'canManage', modules: 'modules', currency: 'costCurrency' };
    Object.keys(names).forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(config, key)) window[names[key]] = config[key];
    });
}());
