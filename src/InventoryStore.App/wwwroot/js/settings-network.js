// Settings > Network (admins only): starts and stops a tunnel and shows its address with a QR code (lib/qrcode/qrcode.js),
// makes the SSH key for Serveo, removes the certificate and restarts the service. Loaded by the Settings page on that tab
// only. What is saved and how the tunnel stands comes in the data attributes of #tunnel-controls, which is missing while
// tunnels are switched off.
(function () {
    var pollTimer  = null;
    var lastUrl    = null;
    var controls   = document.getElementById('tunnel-controls');
    var ltSub      = controls ? controls.dataset.ltSubdomain    : '';
    var namedToken = controls ? controls.dataset.namedToken     : '';
    var savedToken = controls ? controls.dataset.savedToken     : '';
    var namedUrl   = controls ? controls.dataset.namedUrl       : '';
    var serveoSub  = controls ? controls.dataset.serveoSubdomain: '';
    var stateTexts = {
        Stopped: t('Stopped'), Downloading: t('Downloading'), Starting: t('Starting'),
        Running: t('Running'), Stopping: t('Stopping'), Error: t('Error')
    };

    // ── Public API called by inline onclick attributes ────────────────
    window.startTunnel = function (mode) {
        var apiUrl, body, headers = {};
        if (mode === 'named') {
            apiUrl = '/api/tunnel/start-named';
            body   = JSON.stringify({ token: savedToken, publicUrl: namedUrl });
            headers['Content-Type'] = 'application/json';
        } else if (mode === 'localtunnel') {
            apiUrl = '/api/tunnel/start-localtunnel';
            body   = JSON.stringify({ subdomain: ltSub });
            headers['Content-Type'] = 'application/json';
        } else if (mode === 'serveo') {
            apiUrl = '/api/tunnel/start-serveo';
            body   = JSON.stringify({ subdomain: serveoSub });
            headers['Content-Type'] = 'application/json';
        } else {
            apiUrl = '/api/tunnel/start-quick';
        }
        renderControls('Starting');
        fetch(apiUrl, { method: 'POST', headers: headers, body: body || null, credentials: 'include' })
            .then(function (r) { if (r.status === 403) location.reload(); else startPolling(); });
    };

    window.generateServeoKey = function (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> ' + t('Generating...');
        var status = document.getElementById('key-gen-status');
        fetch('/api/tunnel/generate-serveo-key', { method: 'POST', credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (data.publicKey) {
                    if (status) status.innerHTML = '<i class="bi bi-check-circle-fill text-success me-1"></i>' + t('Key generated — reload the page to see it.');
                    setTimeout(function () { location.reload(); }, 1200);
                } else {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="bi bi-key me-1"></i> ' + t('Generate SSH Key');
                    if (status) status.textContent = t('Generation failed. Check that OpenSSH Client is installed.');
                }
            })
            .catch(function () {
                btn.disabled = false;
                btn.innerHTML = '<i class="bi bi-key me-1"></i> ' + t('Generate SSH Key');
                if (status) status.textContent = t('Request failed.');
            });
    };

    window.regenerateServeoKey = function (btn) {
        if (!confirm(t('This will generate a new SSH key. You will need to remove the old key from your Serveo account and add the new one. Continue?'))) return;
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
        fetch('/api/tunnel/regenerate-serveo-key', { method: 'POST', credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function () { location.reload(); })
            .catch(function () { btn.disabled = false; btn.innerHTML = '<i class="bi bi-arrow-clockwise"></i>'; });
    };

    window.copyServeoKey = function (btn) {
        var input = document.getElementById('serveo-pubkey');
        if (input) {
            navigator.clipboard.writeText(input.value).then(function () {
                btn.innerHTML = '<i class="bi bi-check"></i> ' + t('Copied');
                setTimeout(function () { btn.innerHTML = '<i class="bi bi-clipboard"></i>'; }, 2000);
            });
        }
    };

    window.stopTunnel = function () {
        renderControls('Stopping');
        fetch('/api/tunnel/stop', { method: 'POST', credentials: 'include' })
            .then(function () { startPolling(); });
    };

    function startPolling() {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(pollStatus, 1200);
        pollStatus();
    }

    function pollStatus() {
        fetch('/api/tunnel/status', { credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                updateUI(data);
                if (data.state === 'Running' || data.state === 'Stopped' || data.state === 'Error') {
                    clearInterval(pollTimer);
                    pollTimer = null;
                }
            });
    }

    function updateUI(data) {
        // Badge
        var badge = document.getElementById('tunnel-badge');
        if (badge) {
            badge.textContent = stateTexts[data.state] || data.state;
            badge.className   = 'badge ' + (data.state === 'Running' ? 'bg-success' : data.state === 'Error' ? 'bg-danger' : 'bg-secondary');
        }

        // Error message
        var errEl = document.getElementById('tunnel-error');
        if (errEl) {
            errEl.textContent = data.error || '';
            errEl.classList.toggle('d-none', data.state !== 'Error');
        }

        // URL + QR
        var urlSection  = document.getElementById('tunnel-url-section');
        var urlLink     = document.getElementById('tunnel-url-link');
        var qrContainer = document.getElementById('qr-container');
        if (data.state === 'Running' && data.url) {
            if (urlSection) urlSection.classList.remove('d-none');
            if (urlLink)    { urlLink.href = data.url; urlLink.textContent = data.url; }
            if (qrContainer && data.url !== lastUrl && typeof QRCode !== 'undefined') {
                lastUrl = data.url;
                qrContainer.innerHTML = '';
                var canvas = document.createElement('canvas');
                qrContainer.appendChild(canvas);
                QRCode.toCanvas(canvas, data.url, { width: 180, margin: 1 });
            }
        } else {
            if (urlSection) urlSection.classList.add('d-none');
        }

        // Buttons
        renderControls(data.state);
    }

    function renderControls(state) {
        if (!controls) return;
        var html = '';
        if (state === 'Stopped' || state === 'Error') {
            html += '<div class="d-grid gap-2">';
            html += '<button class="btn btn-sm btn-primary" onclick="startTunnel(\'quick\')">'
                  + '<i class="bi bi-lightning me-1"></i> ' + t('Quick Tunnel') + ' '
                  + '<span class="text-white-50 small">' + t('random URL') + '</span></button>';
            if (serveoSub) {
                html += '<button class="btn btn-sm btn-success" onclick="startTunnel(\'serveo\')">'
                      + '<i class="bi bi-shield-lock me-1"></i> ' + escHtml(serveoSub) + '.serveousercontent.com</button>';
            }
            if (ltSub) {
                html += '<button class="btn btn-sm btn-outline-success" onclick="startTunnel(\'localtunnel\')">'
                      + '<i class="bi bi-link-45deg me-1"></i> ' + escHtml(ltSub) + '.loca.lt</button>';
            }
            html += '</div>';
        } else if (state === 'Running') {
            html = '<button class="btn btn-sm btn-danger w-100" onclick="stopTunnel()">'
                 + '<i class="bi bi-stop-fill me-1"></i> ' + t('Stop Tunnel') + '</button>';
        } else {
            html = '<button class="btn btn-sm btn-secondary w-100" disabled>'
                 + '<span class="spinner-border spinner-border-sm me-1"></span>'
                 + (stateTexts[state] || state) + '…</button>';
        }
        controls.innerHTML = html;
    }

    // On page load: if mid-transition or already running, sync state
    var initialState = controls ? controls.dataset.state : 'Stopped';
    var initialUrl   = controls ? controls.dataset.publicUrl : '';
    if (initialState === 'Downloading' || initialState === 'Starting') {
        startPolling();
    } else if (initialState === 'Running' && initialUrl && typeof QRCode !== 'undefined') {
        var c = document.createElement('canvas');
        var qrc = document.getElementById('qr-container');
        if (qrc) { qrc.appendChild(c); QRCode.toCanvas(c, initialUrl, { width: 180, margin: 1 }); }
    }
})();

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
