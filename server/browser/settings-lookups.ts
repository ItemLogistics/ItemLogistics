// Settings > Modules, the button "Clear saved lookups" of the online product lookup and of the safety data sheets (admins
// only). Loaded while the module is on. Each asks the route of its own module, as the other one may be off.
function clearSavedLookups(module: 'lookup' | 'sds') {
    var url = module === 'sds' ? '/api/sds/cache/clear' : '/api/lookup/cache/clear';
    var button = document.getElementById('saved-lookups-clear') as HTMLButtonElement;
    var alert = document.getElementById('saved-lookups-alert')!;
    function show(kind: 'success' | 'danger', message: string) {
        alert.className = 'alert alert-' + kind + ' mt-3 mb-0';
        fillAlert(alert, message);
        button.disabled = false;
    }
    button.disabled = true;
    apiSend(url, {}).then(function (r) { return r.json() as Promise<{ removed: number }>; }).then(function (d) {
        show('success', t('Saved lookups cleared: {0}.', d.removed));
    }).catch(function (message) {
        show('danger', String(message));
    });
}
