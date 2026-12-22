// Settings > About: asks the server whether there is a newer version. Loaded by the Settings page on that tab only.
function checkForUpdates() {
    var btn    = document.getElementById('btn-check-updates');
    var result = document.getElementById('update-check-result');
    if (!btn) return;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> ' + t('Checking…');
    result.textContent = '';
    result.className = 'ms-2 small';
    fetch('/api/updates/check', { method: 'POST', credentials: 'include' })
        .then(function (r) {
            // Turned off in the meantime. The page then comes without this button.
            if (r.status === 403) { location.reload(); return new Promise(function () { }); }
            if (!r.ok) throw new Error();
            return r.json();
        })
        .then(function (d) {
            btn.disabled = false;
            btn.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i> ' + t('Check for Updates');
            if (d.hasUpdate) {
                result.innerHTML = '<a href="' + escHtml(d.releaseUrl) + '" target="_blank" class="badge bg-info text-decoration-none">' + t('v{0} available', escHtml(d.latestVersion)) + '</a>';
            } else {
                result.textContent = t('v{0} is up to date.', d.currentVersion);
                result.className = 'ms-2 small text-muted';
            }
        })
        .catch(function () {
            btn.disabled = false;
            btn.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i> ' + t('Check for Updates');
            result.textContent = t('Check failed — ensure internet access is available.');
            result.className = 'ms-2 small text-danger';
        });
}
