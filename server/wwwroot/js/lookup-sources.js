// The switches of the online lookup services in the card "Connections to the internet" (Settings > General, admins
// only; #65 step 7f). Each service is one switch; the host it is asked at and the domain a redirect may lead to are
// named beside it, so the card lists every host a lookup can reach. Save writes all four at once and loads the page
// again, so the card's badges follow, with its own message at the top as the page's forms show theirs (?success=; an
// older ?error= or ?success= of the address is dropped); "Clear saved lookups" deletes what the lookups saved (the
// misses of a day and the PubChem sheets of 30 days). The server is Node (modules/lookup/switches.ts) behind the .NET app's sign-in and token check
// (site.js adds the token).
(function () {
    var box = document.getElementById('lookup-sources');
    if (!box) return;
    var SERVICES = [
        ['openlibrary', 'Open Library', 'openlibrary.org', '*.openlibrary.org'],
        ['upcitemdb', 'UPC Item DB', 'api.upcitemdb.com', '*.upcitemdb.com'],
        ['openfoodfacts', 'Open Food Facts', 'world.openfoodfacts.org', '*.openfoodfacts.org'],
        ['pubchem', 'PubChem', 'pubchem.ncbi.nlm.nih.gov', '*.ncbi.nlm.nih.gov'],
    ];
    var BARCODE = ['openlibrary', 'upcitemdb', 'openfoodfacts'];

    function el(tag, className, text) {
        var e = document.createElement(tag);
        if (className) e.className = className;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    function show(alert, kind, message) {
        alert.className = 'alert alert-' + kind + ' py-2 small mt-2 mb-0';
        fillAlert(alert, message);
    }

    function draw(on) {
        box.textContent = '';
        box.appendChild(el('div', 'fw-semibold mb-1', t('Lookup services')));
        box.appendChild(el('div', 'form-text mt-0 mb-2', t('Each service gets the barcode or chemical name that is looked up. The server never contacts a service that is off; product pictures saved earlier still load in the browser while the lookup module is on.')));
        SERVICES.forEach(function (s) {
            var row = el('div', 'form-check form-switch mb-2');
            var input = el('input', 'form-check-input');
            input.type = 'checkbox';
            input.id = 'lookup-source-' + s[0];
            input.checked = on[s[0]] === true;
            input.addEventListener('change', notice);
            var label = el('label', 'form-check-label', s[1]);
            label.htmlFor = input.id;
            row.appendChild(input);
            row.appendChild(label);
            row.appendChild(el('div', 'form-text mt-0', s[2] + ', ' + s[3]));
            box.appendChild(row);
        });
        var allOff = el('div', 'alert alert-warning py-2 small d-none', t('Every product lookup service is off; switch the module off to hide the buttons.'));
        allOff.id = 'lookup-sources-all-off';
        box.appendChild(allOff);
        var buttons = el('div', 'd-flex flex-wrap gap-2');
        var save = el('button', 'btn btn-primary', t('Save'));
        save.type = 'button';
        save.id = 'lookup-sources-save';
        var clear = el('button', 'btn btn-outline-secondary', t('Clear saved lookups'));
        clear.type = 'button';
        clear.id = 'lookup-sources-clear';
        buttons.appendChild(save);
        buttons.appendChild(clear);
        box.appendChild(buttons);
        var alert = el('div', 'd-none');
        alert.id = 'lookup-sources-alert';
        alert.setAttribute('role', 'status');
        box.appendChild(alert);
        notice();

        save.addEventListener('click', function () {
            var body = {};
            SERVICES.forEach(function (s) { body[s[0]] = document.getElementById('lookup-source-' + s[0]).checked; });
            save.disabled = true;
            apiSend('/api/lookup/sources', body).then(function () {
                var next = new URL(location.href);
                next.searchParams.delete('error');
                next.searchParams.set('tab', 'general');
                next.searchParams.set('success', t('Lookup services saved.'));
                location.replace(next.toString());
            }, function (message) {
                save.disabled = false;
                show(alert, 'danger', String(message));
            });
        });
        clear.addEventListener('click', function () {
            clear.disabled = true;
            apiSend('/api/lookup/cache/clear', {}).then(function (r) { return r.json(); }).then(function (d) {
                clear.disabled = false;
                show(alert, 'success', t('Saved lookups cleared: {0}.', d.removed));
            }, function (message) {
                clear.disabled = false;
                show(alert, 'danger', String(message));
            });
        });
    }

    // The notice while every barcode service is off: the module's buttons would only ever find nothing
    function notice() {
        var off = BARCODE.every(function (key) { return !document.getElementById('lookup-source-' + key).checked; });
        document.getElementById('lookup-sources-all-off').classList.toggle('d-none', !off);
    }

    // site.js (apiGet, apiSend, fillAlert) comes after the page's body
    function start() {
        apiGet('/api/lookup/sources').then(draw, function (message) {
            var alert = el('div', '');
            box.appendChild(alert);
            show(alert, 'danger', String(message));
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
}());
