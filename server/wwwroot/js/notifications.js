// Settings > Notifications (admins only): the two buttons of the push form.
function testNtfy() {
    var btn = document.getElementById('btn-test-ntfy');
    var res = document.getElementById('ntfy-test-result');
    btn.disabled = true;
    res.textContent = t('Sending…');
    fetch('/api/ntfy/test', { method: 'POST', headers: { 'RequestVerificationToken': document.getElementById('af-token').value } })
        .then(function (r) { return r.json(); })
        .then(function (d) {
            res.textContent = d.ok ? t('✓ Sent (HTTP {0})', d.code) : t('✗ Failed (HTTP {0})', d.code);
            res.className = 'ms-1 small ' + (d.ok ? 'text-success' : 'text-danger');
        })
        .catch(function () { res.textContent = t('✗ Network error'); res.className = 'ms-1 small text-danger'; })
        .finally(function () { btn.disabled = false; });
}

function clearToken() {
    if (!confirm(t('Clear the stored ntfy auth token?'))) return;
    var form = document.createElement('form');
    form.method = 'post';
    form.action = '/Settings?handler=ClearNtfyToken';
    var tok = document.createElement('input');
    tok.type = 'hidden';
    tok.name = '__RequestVerificationToken';
    tok.value = document.getElementById('af-token').value;
    form.appendChild(tok);
    document.body.appendChild(form);
    form.submit();
}
