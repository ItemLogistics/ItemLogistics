// The Clients page: the window of a client with its checkouts, the windows to add, change and delete one. The page writes
// before this script <script type="application/json" id="clients-page">:
//   mapLinks   whether an address links to a map site (Settings, "Connections to the internet")
//   open       the Id of the client whose window opens with the page (?open=), or null
var _clientsPage = JSON.parse(document.getElementById('clients-page').textContent);

// The messages of an import are in the address and shown once: a reload, or the address kept, does not show them again
(function() {
    var address = new URL(location.href);
    if (!address.searchParams.has('imported') && !address.searchParams.has('problem')) return;
    address.searchParams.delete('imported');
    address.searchParams.delete('problem');
    history.replaceState(history.state, '', address.pathname + address.search + address.hash);
})();

var _editClientId = null;
var _deleteClientId = null;
var _clientViewModal = null;
var _clientEditModal = null;
var _clientDeleteModal = null;
var _ownClientNumber = null;  // number templates module

var _avatarPalette = ['#0d6efd','#6610f2','#6f42c1','#d63384','#dc3545','#fd7e14','#198754','#0dcaf0','#20c997'];

function avatarColor(name) {
    var h = 0;
    for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return _avatarPalette[h % _avatarPalette.length];
}

function mkInitials(name) {
    var parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0][0].toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

document.querySelectorAll('.client-list-avatar').forEach(function(el) {
    var name = el.dataset.name || '';
    el.style.background = avatarColor(name);
    el.textContent = mkInitials(name);
});

function getViewModal()   { return _clientViewModal   || (_clientViewModal   = new bootstrap.Modal(document.getElementById('clientViewModal'))); }
function getEditModal()   { return _clientEditModal   || (_clientEditModal   = new bootstrap.Modal(document.getElementById('clientEditModal'))); }
function getDeleteModal() { return _clientDeleteModal || (_clientDeleteModal = new bootstrap.Modal(document.getElementById('clientDeleteModal'))); }

function contactField(icon, label, value, isHtml) {
    if (!value) return '';
    return '<div class="contact-field">' +
        '<div class="contact-field-icon"><i class="bi bi-' + icon + '"></i></div>' +
        '<div><div class="contact-field-label">' + label + '</div>' +
        '<div class="contact-field-value">' + (isHtml ? value : escHtml(value)) + '</div></div>' +
        '</div>';
}

var _closeRow = '<div class="d-flex justify-content-end p-2"><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="' + escHtml(t('Close')) + '"></button></div>';

// The checkouts of a client: one button for each state with its number, the export takes the same list.
function showClientHistory(id, history, show) {
    var states = [['All', t('Everything')], ['Out', t('Checked out')], ['Returned', t('Returned')], ['Lost', t('Lost')], ['WrittenOff', t('Written off')], ['Used', t('Used')]];
    var standing = { Out: 'Checked out', Returned: 'Returned', Lost: 'Lost', WrittenOff: 'Written off', Used: 'Used' };
    var badge = { 'Checked out': 'success', 'Returned': 'secondary', 'Lost': 'danger', 'Written off': 'dark', 'Used': 'primary' };
    var rowsOf = function(state) { return history.filter(function(r) { return state === 'All' || r.standing === standing[state]; }); };

    var buttons = states.filter(function(s) { return (s[0] !== 'WrittenOff' && s[0] !== 'Used') || rowsOf(s[0]).length; }).map(function(s) {
        return '<button type="button" class="btn btn-sm ' + (s[0] === show ? 'btn-primary' : 'btn-outline-secondary') + '" data-show="' + s[0] +
               '" aria-pressed="' + (s[0] === show) + '">' + escHtml(s[1]) + ' ' + rowsOf(s[0]).length + '</button>';
    }).join('');
    var rows = rowsOf(show).map(function(r) {
        var details = [r.jobNumber && t('Job {0}', r.jobNumber), r.kitName && t('Kit: {0}', r.kitName)].filter(Boolean).join(', ');
        var ended   = r.endedAt && r.standing !== 'Used' ? window.fmtUtc(r.endedAt, 'date') + (r.writtenOffBy ? ', ' + r.writtenOffBy : '') : '';
        return '<tr><td class="small"><span class="fw-semibold">' + escHtml(r.itemName) + '</span>' +
                    (details ? '<div class="text-muted">' + escHtml(details) + '</div>' : '') + '</td>' +
               '<td class="small text-end">' + r.quantity + '</td>' +
               '<td class="small text-muted">' + escHtml(window.fmtUtc(r.checkedOutAt, 'date')) + '</td>' +
               '<td class="small"><span class="badge bg-' + badge[r.standing] + '">' + escHtml(t(r.standing)) + '</span>' +
                    (ended ? '<div class="text-muted">' + escHtml(ended) + '</div>' : '') + '</td></tr>';
    }).join('');

    var box = document.getElementById('client-history');
    box.innerHTML =
        '<div class="d-flex justify-content-between align-items-center mb-2">' +
            '<div class="small fw-semibold text-muted text-uppercase" style="letter-spacing:.05em">' + t('Checkout History') + '</div>' +
            '<a class="btn btn-sm btn-outline-success" href="/api/clients/' + id + '/history.csv?show=' + show + '"><i class="bi bi-download me-1"></i>' + t('Export CSV') + '</a>' +
        '</div>' +
        '<div class="d-flex flex-wrap gap-1 mb-2">' + buttons + '</div>' +
        (rows ? '<div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th class="small">' + t('Item') + '</th><th class="small text-end">' + t('Qty') +
                '</th><th class="small">' + t('Checked out') + '</th><th class="small">' + t('Status') + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
              : '<p class="text-muted small mb-1">' + t('Nothing here.') + '</p>');
    box.querySelectorAll('[data-show]').forEach(function(button) {
        button.addEventListener('click', function() {
            showClientHistory(id, history, button.dataset.show);
            box.querySelector('[data-show="' + button.dataset.show + '"]').focus();
        });
    });
}

window.openClientView = function(id) {
    document.getElementById('view-modal-body').innerHTML =
        _closeRow + '<div class="text-center pb-5"><span class="spinner-border spinner-border-sm text-muted"></span></div>';
    var editBtn = document.getElementById('view-edit-btn');
    if (editBtn) editBtn.onclick = function() { getViewModal().hide(); openClientEdit(id); };
    getViewModal().show();

    Promise.all([
        fetch('/api/clients/' + id, { credentials: 'include' }).then(r => r.json()),
        fetch('/api/clients/' + id + '/history', { credentials: 'include' }).then(r => r.json()).catch(() => [])
    ]).then(function(results) {
            var c       = results[0];
            var history = results[1] || [];
            var name  = c.displayName || (c.firstName + (c.lastName ? ' ' + c.lastName : ''));
            var ini   = mkInitials(name);
            var color = avatarColor(name);
            var dob   = c.dateOfBirth
                ? new Date(c.dateOfBirth + 'T00:00:00').toLocaleDateString(APP_LOCALE, {year:'numeric',month:'long',day:'numeric'})
                : null;
            var emailHtml = c.email
                ? '<a href="mailto:' + escHtml(c.email) + '">' + escHtml(c.email) + '</a>'
                : null;
            var mapsHtml = !c.address ? null : !_clientsPage.mapLinks ? escHtml(c.address)
                : '<a href="https://maps.google.com/?q=' + encodeURIComponent(c.address) + '" target="_blank" rel="noopener">' + escHtml(c.address) + '</a>';

            document.getElementById('view-modal-body').innerHTML =
                '<div class="contact-card-hero" style="--cc-accent:' + color + '">' +
                    '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="' + escHtml(t('Close')) + '"></button>' +
                    '<div class="contact-card-hero-avatar">' + escHtml(ini) + '</div>' +
                    '<div class="contact-card-hero-name">' + escHtml(name) + '</div>' +
                '</div>' +
                '<div class="contact-card-fields">' +
                    contactField('person-vcard', t('Customer number'), c.number, false) +
                    contactField('telephone', t('Phone'), c.phone, false) +
                    contactField('envelope', t('Email'), emailHtml, true) +
                    contactField('geo-alt', t('Address'), mapsHtml, true) +
                    contactField('cake', t('Date of Birth'), dob, false) +
                    contactField('journal-text', t('Notes'), c.notes, false) +
                '</div>' +
                (history.length ? '<div class="border-top px-3 pt-3 pb-2" id="client-history"></div>' : '');
            if (history.length) showClientHistory(id, history, 'All');
        })
        .catch(function() {
            document.getElementById('view-modal-body').innerHTML =
                _closeRow + '<p class="text-danger small p-3">' + t('Failed to load client.') + '</p>';
        });
};

window.openClientEdit = function(id) {
    _editClientId = id;
    document.getElementById('edit-modal-title').textContent = id ? t('Edit Client') : t('Add Client');
    document.getElementById('client-edit-alert').classList.add('d-none');
    document.getElementById('edit-firstname-err').classList.add('d-none');
    ['edit-firstname','edit-lastname','edit-phone','edit-email','edit-dob','edit-number','edit-address','edit-notes'].forEach(function(x) {
        var el = document.getElementById(x);
        if (el) el.value = '';
    });
    _ownClientNumber = window.ownClientNumber
        ? ownClientNumber(document.getElementById('edit-number-template'), document.getElementById('edit-number'), !id)
        : null;
    if (id) {
        fetch('/api/clients/' + id, { credentials: 'include' })
            .then(r => r.json())
            .then(function(c) {
                document.getElementById('edit-firstname').value = c.firstName || '';
                document.getElementById('edit-lastname').value  = c.lastName  || '';
                document.getElementById('edit-phone').value     = c.phone     || '';
                document.getElementById('edit-email').value     = c.email     || '';
                document.getElementById('edit-dob').value       = c.dateOfBirth ? c.dateOfBirth.substring(0,10) : '';
                document.getElementById('edit-number').value    = c.number    || '';
                document.getElementById('edit-address').value   = c.address   || '';
                document.getElementById('edit-notes').value     = c.notes     || '';
            })
            .catch(function() {});
    }
    getEditModal().show();
};

window.saveClient = function() {
    var firstName = document.getElementById('edit-firstname').value.trim();
    var err = document.getElementById('edit-firstname-err');
    if (!firstName) { err.classList.remove('d-none'); document.getElementById('edit-firstname').focus(); return; }
    err.classList.add('d-none');
    var body = {
        firstName:   firstName,
        lastName:    document.getElementById('edit-lastname').value.trim() || null,
        phone:       document.getElementById('edit-phone').value.trim()    || null,
        email:       document.getElementById('edit-email').value.trim()    || null,
        dateOfBirth: document.getElementById('edit-dob').value             || null,
        number:      document.getElementById('edit-number').value.trim()   || null,
        address:     document.getElementById('edit-address').value.trim()  || null,
        notes:       document.getElementById('edit-notes').value.trim()    || null,
        numberTemplateId: (_ownClientNumber && +_ownClientNumber.templateId()) || null
    };
    var btn = document.getElementById('btn-save-client');
    btn.disabled = true;
    var url    = _editClientId ? '/api/clients/' + _editClientId : '/api/clients';
    var method = _editClientId ? 'PUT' : 'POST';
    apiFetch(url, { method: method, headers: {'Content-Type':'application/json', 'X-Requested-With':'XMLHttpRequest'}, body: JSON.stringify(body) })
        .then(function(r) {
            if (r.status === 403) throw t('You do not have permission to perform this action.');
            if (r.status === 404) throw t('Client not found.');
            if (!r.ok) return r.json()
                .then(function(j) { throw j.error || j.title || t('Server error {0}', r.status); })
                .catch(function(e) { if (typeof e === 'string') throw e; throw t('Server error {0}', r.status); });
            return _editClientId ? null : r.json();
        })
        .then(function(added) {
            getEditModal().hide();
            // The number of a template is given when saving, so only now it is known
            showFlashToast(_editClientId ? t('Client saved.')
                : added && added.number && !body.number ? t('Client added with the number {0}.', added.number) : t('Client added.'));
            location.reload();
        })
        .catch(function(msg) {
            var al = document.getElementById('client-edit-alert');
            al.className = 'alert alert-danger py-2 px-3 mb-3';
            fillAlert(al, typeof msg === 'string' ? msg : (msg && msg.message) || t('Failed to save.'));
        })
        .finally(function() { btn.disabled = false; });
};

window.confirmDeleteClient = function(id, name) {
    _deleteClientId = id;
    document.getElementById('delete-client-name').textContent = name;
    getDeleteModal().show();
};

window.deleteClient = function() {
    if (!_deleteClientId) return;
    apiFetch('/api/clients/' + _deleteClientId, { method: 'DELETE' })
        .then(function(r) {
            if (!r.ok) throw t('Delete failed.');
            getDeleteModal().hide();
            showFlashToast(t('Client deleted.'), 'secondary');
            location.reload();
        })
        .catch(function(msg) { showToast(msg, 'danger'); });
};

if (_clientsPage.open !== null) document.addEventListener('DOMContentLoaded', () => openClientView(_clientsPage.open));
