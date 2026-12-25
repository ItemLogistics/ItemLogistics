// The Clients page: the list, the window of a client with its machines (client-machines.js) and its checkouts, the windows to add, change and delete one. The page writes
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
var _deletingClient = false, _savingClient = false;
var _ownClientNumber = null;  // number templates module
// Counts how often a window was opened for a client: a client that is read when it shows another one by now is dropped. The answer to
// a save or a delete cannot come late: its window stays open until then
var _viewTurn = 0, _editTurn = 0;

function mkInitials(name) {
    var parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0][0].toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

document.querySelectorAll('.client-list-avatar').forEach(function(el) {
    if (el.dataset.name) el.textContent = mkInitials(el.dataset.name);
});

// A click anywhere on a row opens its client; the name in it is a button, so Tab and Enter do as well. Who opened it with a key
// gets the cursor back there once every window is closed. After the mouse (detail above 0) it stays away, or the Enter of the next
// scan would open the client again.
(function () {
    var rows = document.getElementById('clients-tbody'), opener = null, open = new Set();
    if (!rows) return;
    rows.addEventListener('click', function (e) {
        var row = e.target.closest('[data-client-id]');
        if (!row) return;
        opener = e.detail === 0 ? row.querySelector('button') : null;
        openClientView(Number(row.dataset.clientId));
    });
    // On the way from the client to its edit window the next one is asked for before the first is gone
    document.addEventListener('show.bs.modal', function (e) { open.add(e.target); });
    document.addEventListener('hidden.bs.modal', function (e) {
        open.delete(e.target);
        if (!opener || open.size) return;
        var now = document.activeElement;
        if (now === document.body || now.closest('.modal')) opener.focus();
        opener = null;
    });
}());

function getViewModal()   { return _clientViewModal   || (_clientViewModal   = new bootstrap.Modal(document.getElementById('clientViewModal'))); }
function getEditModal()   { return _clientEditModal   || (_clientEditModal   = new bootstrap.Modal(document.getElementById('clientEditModal'))); }
function getDeleteModal() { return _clientDeleteModal || (_clientDeleteModal = new bootstrap.Modal(document.getElementById('clientDeleteModal'))); }

// A line of the window: value is markup, escaped by whoever calls it
function contactField(label, value) {
    return value ? '<dt>' + escHtml(label) + '</dt><dd>' + value + '</dd>' : '';
}

// The checkouts of a client: one button for each state with its number, the export takes the same list.
function showClientHistory(id, history, show) {
    var states = [['All', t('Everything')], ['Out', t('Checked out')], ['Returned', t('Returned')], ['Lost', t('Lost')], ['WrittenOff', t('Written off')], ['Used', t('Used')]];
    var standing = { Out: 'Checked out', Returned: 'Returned', Lost: 'Lost', WrittenOff: 'Written off', Used: 'Used' };
    var sign = { 'Checked out': 'box-arrow-up-right', 'Returned': 'check-circle', 'Lost': 'x-circle', 'Written off': 'slash-circle', 'Used': 'box-arrow-down' };
    var rowsOf = function(state) { return history.filter(function(r) { return state === 'All' || r.standing === standing[state]; }); };

    var buttons = states.filter(function(s) { return (s[0] !== 'WrittenOff' && s[0] !== 'Used') || rowsOf(s[0]).length; }).map(function(s) {
        return '<button type="button" class="il-chip" data-show="' + s[0] +
               '" aria-pressed="' + (s[0] === show) + '">' + escHtml(s[1]) + ' ' + rowsOf(s[0]).length + '</button>';
    }).join('');
    var rows = rowsOf(show).map(function(r) {
        var details = [r.jobNumber && t('Job {0}', r.jobNumber), r.kitName && t('Kit: {0}', r.kitName)].filter(Boolean).join(', ');
        var ended   = r.endedAt && r.standing !== 'Used' ? window.fmtUtc(r.endedAt, 'date') + (r.writtenOffBy ? ', ' + r.writtenOffBy : '') : '';
        return '<tr><td><span class="fw-semibold">' + escHtml(r.itemName) + '</span>' +
                    (r.serialNumber ? '<div class="text-muted small text-break">S/N ' + escHtml(r.serialNumber) + '</div>' : '') +
                    (details ? '<div class="text-muted small">' + escHtml(details) + '</div>' : '') + '</td>' +
               '<td class="text-end">' + r.quantity + '</td>' +
               '<td class="text-muted">' + escHtml(window.fmtUtc(r.checkedOutAt, 'date')) + '</td>' +
               '<td><span class="il-st' + (r.standing === 'Lost' ? ' il-st-bad' : '') + '"><i class="bi bi-' + sign[r.standing] + '" aria-hidden="true"></i>' + escHtml(t(r.standing)) + '</span>' +
                    (ended ? '<div class="text-muted small">' + escHtml(ended) + '</div>' : '') + '</td></tr>';
    }).join('');

    var box = document.getElementById('client-history');
    box.innerHTML =
        '<div class="il-bar"><h3 class="mb-0">' + escHtml(t('Checkout History')) + '</h3>' +
            '<a class="btn il-btn il-btn-quiet" href="/api/clients/' + id + '/history.csv?show=' + show + '"><i class="bi bi-download" aria-hidden="true"></i>' + escHtml(t('Export CSV')) + '</a>' +
        '</div>' +
        '<div class="il-cl-states">' + buttons + '</div>' +
        (rows ? '<div class="table-responsive"><table class="table"><thead><tr><th>' + escHtml(t('Item')) + '</th><th class="text-end">' + escHtml(t('Qty')) +
                '</th><th>' + escHtml(t('Checked out')) + '</th><th>' + escHtml(t('Status')) + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
              : '<p class="text-muted mb-1">' + escHtml(t('Nothing here.')) + '</p>');
    box.querySelectorAll('[data-show]').forEach(function(button) {
        button.addEventListener('click', function() {
            showClientHistory(id, history, button.dataset.show);
            box.querySelector('[data-show="' + button.dataset.show + '"]').focus();
        });
    });
}

// The head of the window: the client's name with its initials, or until it is known "Client"
function showClientHead(name) {
    document.getElementById('view-title').textContent = name || t('Client');
    var avatar = document.getElementById('view-avatar');
    avatar.classList.toggle('d-none', !name);
    avatar.textContent = name ? mkInitials(name) : '';
}

window.openClientView = function(id) {
    var turn = ++_viewTurn, box = document.getElementById('view-modal-body');
    showClientHead(null);
    box.innerHTML = '<div class="text-center py-4"><span class="spinner-border spinner-border-sm text-muted"></span></div>';
    // Only Admin and Manager have these two. They wait for the client: the question names it
    var editBtn = document.getElementById('view-edit-btn'), deleteBtn = document.getElementById('view-delete-btn');
    [editBtn, deleteBtn].forEach(function(button) { if (button) button.disabled = true; });
    getViewModal().show();
    var machines = document.createElement('div');
    machines.id = 'client-machines';

    Promise.all([
        apiFetch('/api/clients/' + id).then(throwIfFailed).then(r => r.json()),
        fetch('/api/clients/' + id + '/history', { credentials: 'include' }).then(r => r.json()).catch(() => []),
        clientMachines(machines, id, { mayChange: !!editBtn, open: function(itemId, unit) { getViewModal().hide(); openItemModal(itemId, { unit: unit }); } })
    ]).then(function(results) {
            if (turn !== _viewTurn) return;    // another client was opened since
            var c       = results[0];
            var history = results[1] || [];
            var name  = c.displayName || (c.firstName + (c.lastName ? ' ' + c.lastName : ''));
            var dob   = c.dateOfBirth
                ? new Date(c.dateOfBirth + 'T00:00:00').toLocaleDateString(APP_LOCALE, {year:'numeric',month:'long',day:'numeric'})
                : null;
            var link = function(href, text, more) { return '<a href="' + escHtml(href) + '"' + (more || '') + '>' + escHtml(text) + '</a>'; };

            showClientHead(name);
            box.innerHTML =
                '<dl class="il-kv">' +
                    contactField(t('Customer number'), escHtml(c.number)) +
                    contactField(t('Phone'), c.phone && link('tel:' + c.phone.replace(/\s/g, ''), c.phone)) +
                    contactField(t('Email'), c.email && link('mailto:' + c.email, c.email)) +
                    contactField(t('Address'), c.address && (!_clientsPage.mapLinks ? escHtml(c.address)
                        : link('https://maps.google.com/?q=' + encodeURIComponent(c.address), c.address, ' target="_blank" rel="noopener"'))) +
                    contactField(t('Date of Birth'), escHtml(dob)) +
                    contactField(t('Notes'), escHtml(c.notes)) +
                '</dl>' +
                (history.length ? '<div id="client-history"></div>' : '');
            if (machines.hasChildNodes()) box.querySelector('dl').after(machines);
            if (history.length) showClientHistory(id, history, 'All');
            if (editBtn) { editBtn.disabled = false; editBtn.onclick = function() { getViewModal().hide(); openClientEdit(id); }; }
            if (deleteBtn) { deleteBtn.disabled = false; deleteBtn.onclick = function() { getViewModal().hide(); confirmDeleteClient(id, name); }; }
        })
        .catch(function() {
            if (turn === _viewTurn) box.innerHTML = '<p class="text-danger mb-0">' + escHtml(t('Failed to load client.')) + '</p>';
        });
};

function editFailed(msg) {
    var al = document.getElementById('client-edit-alert');
    al.className = 'alert alert-danger py-2 px-3 mb-3';
    fillAlert(al, msg);
}

window.openClientEdit = function(id) {
    var turn = ++_editTurn, saveBtn = document.getElementById('btn-save-client');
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
    saveBtn.disabled = Boolean(id);    // nothing is saved before the fields have what is stored
    if (id) {
        apiFetch('/api/clients/' + id).then(throwIfFailed)
            .then(r => r.json())
            .then(function(c) {
                if (turn !== _editTurn) return;
                document.getElementById('edit-firstname').value = c.firstName || '';
                document.getElementById('edit-lastname').value  = c.lastName  || '';
                document.getElementById('edit-phone').value     = c.phone     || '';
                document.getElementById('edit-email').value     = c.email     || '';
                document.getElementById('edit-dob').value       = c.dateOfBirth ? c.dateOfBirth.substring(0,10) : '';
                document.getElementById('edit-number').value    = c.number    || '';
                document.getElementById('edit-address').value   = c.address   || '';
                document.getElementById('edit-notes').value     = c.notes     || '';
                saveBtn.disabled = false;
            })
            .catch(function() { if (turn === _editTurn) editFailed(t('Failed to load client.')); });
    }
    getEditModal().show();
};

window.saveClient = function() {
    if (_savingClient) return;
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
    _savingClient = btn.disabled = true;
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
            // The number of a template is given when saving, so only now it is known
            showFlashToast(_editClientId ? t('Client saved.')
                : added && added.number && !body.number ? t('Client added with the number {0}.', added.number) : t('Client added.'));
            location.reload();
        })
        .catch(function(msg) {
            _savingClient = btn.disabled = false;
            editFailed(typeof msg === 'string' ? msg : (msg && msg.message) || t('Failed to save.'));
            if (document.activeElement === document.body) btn.focus();    // lost while it was off; Escape closes the window again
        });
};

window.confirmDeleteClient = function(id, name) {
    _deleteClientId = id;
    document.getElementById('delete-client-name').textContent = name;
    document.getElementById('client-delete-alert').classList.add('d-none');
    getDeleteModal().show();
};

// A refusal is shown in the window, with the client it belongs to; so it stays open while the request runs
window.deleteClient = function() {
    if (!_deleteClientId || _deletingClient) return;
    var btn = document.getElementById('btn-delete-client'), al = document.getElementById('client-delete-alert');
    _deletingClient = btn.disabled = true;
    al.classList.add('d-none');
    apiFetch('/api/clients/' + _deleteClientId, { method: 'DELETE' }).then(throwIfFailed)
        .then(function() {
            showFlashToast(t('Client deleted.'), 'secondary');
            // The address may still ask for the window of this client
            var address = new URL(location.href);
            address.searchParams.delete('open');
            history.replaceState(history.state, '', address.pathname + address.search + address.hash);
            location.reload();
        })
        .catch(function(msg) {
            _deletingClient = btn.disabled = false;
            al.classList.remove('d-none');
            fillAlert(al, typeof msg === 'string' ? msg : noAnswer());
            btn.focus();    // lost while it was off; Escape closes the window again
        });
};

// Only Admin and Manager have these windows
document.getElementById('clientDeleteModal')?.addEventListener('hide.bs.modal', function(e) { if (_deletingClient) e.preventDefault(); });
document.getElementById('clientEditModal')?.addEventListener('hide.bs.modal', function(e) { if (_savingClient) e.preventDefault(); });

if (_clientsPage.open !== null) document.addEventListener('DOMContentLoaded', () => openClientView(_clientsPage.open));
