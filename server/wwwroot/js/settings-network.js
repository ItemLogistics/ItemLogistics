// Settings (admins only): removes the certificate and restarts the service. Loaded on the tab Network, and on the tab App Info
// while only a restart is missing for updates in the browser: there the page has the restart button, but nothing else of Network.
function clearHttpsCert() {
    if (!confirm(t('Remove the uploaded certificate? HTTPS will be disabled.'))) return;
    var form = document.createElement('form');
    form.method = 'post';
    form.action = '/Settings?handler=ClearHttpsCert';
    var tok = document.createElement('input');
    tok.type = 'hidden'; tok.name = '__RequestVerificationToken';
    tok.value = document.getElementById('af-token').value;
    form.appendChild(tok);
    document.body.appendChild(form);
    form.submit();
}

function restartService() {
    var btn   = document.querySelector('[onclick="restartService()"]');
    var label = document.getElementById('restart-status');
    btn.disabled = true;
    label.textContent = t('Restarting...');
    label.className = 'small text-muted';
    fetch('/api/admin/restart', {
        method: 'POST',
        headers: { 'RequestVerificationToken': document.getElementById('af-token').value }
    })
    .then(function(r) {
        if (!r.ok) throw r;
        label.textContent = t('Service stopping - page will reload shortly...');
        // The page comes back once the service answers again; after a minute without, it says so
        var until = Date.now() + 60000;
        setTimeout(function wait() {
            fetch('/health', { cache: 'no-store' }).then(function(h) { if (h.ok) location.reload(); else throw h; })
                .catch(function() {
                    if (Date.now() < until) { setTimeout(wait, 1000); return; }
                    label.textContent = t('The service did not start again. Start it by hand.');
                    label.className = 'small text-danger';
                });
        }, 3000);
    })
    .catch(function(r) {
        label.textContent = r && r.status === 409 ? t('Nothing would start the program again. Restart it by hand.') : t('Restart failed.');
        label.className = 'small text-danger';
        btn.disabled = false;
    });
}
