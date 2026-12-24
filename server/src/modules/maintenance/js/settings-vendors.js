// Settings > Vendors (admins and managers, while the maintenance module is on): the list, its search, and the windows that
// add, edit and delete a vendor. Loaded by the Settings page on that tab only.
var _vendorEditId = null;
var _vendorDeleteId = null;
var _vendorEditModal = null;
var _vendorDeleteModal = null;

function getVendorEditModal()   { return _vendorEditModal   || (_vendorEditModal   = new bootstrap.Modal(document.getElementById('vendorEditModal'))); }
function getVendorDeleteModal() { return _vendorDeleteModal || (_vendorDeleteModal = new bootstrap.Modal(document.getElementById('vendorDeleteModal'))); }

function loadVendors() {
    fetch('/api/vendors', { credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (vendors) {
            var tbody = document.getElementById('vendors-tbody');
            if (!vendors.length) {
                tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted py-4">' + t('No vendors yet.') + '</td></tr>';
                return;
            }
            tbody.innerHTML = vendors.map(function (v) {
                return '<tr data-search="' + escHtml((v.name + ' ' + (v.phone||'') + ' ' + (v.email||'')).toLowerCase()) + '">' +
                    '<td class="fw-semibold">' + escHtml(v.name) + '</td>' +
                    '<td class="d-none d-md-table-cell">' + (v.phone ? escHtml(v.phone) : '—') + '</td>' +
                    '<td class="d-none d-lg-table-cell">' + (v.email ? escHtml(v.email) : '—') + '</td>' +
                    '<td class="il-set-acts">' +
                        '<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="openVendorEdit(' + v.id + ')" title="' + escHtml(t('Edit')) + '"><i class="bi bi-pencil" aria-hidden="true"></i></button>' +
                        '<button type="button" class="btn il-btn il-btn-quiet il-btn-sq il-btn-risk" data-name="' + escHtml(v.name) + '" onclick="confirmDeleteVendor(' + v.id + ', this.dataset.name)" title="' + escHtml(t('Delete')) + '"><i class="bi bi-trash" aria-hidden="true"></i></button>' +
                    '</td></tr>';
            }).join('');
        })
        .catch(function () {
            document.getElementById('vendors-tbody').innerHTML = '<tr><td colspan="4" class="text-danger text-center py-4">' + t('Failed to load vendors.') + '</td></tr>';
        })
        .then(filterVendorRows);    // the list is new, the search is still there
}

// The rows of the vendors only: "No vendors yet." stays whatever is typed
window.filterVendorRows = function () {
    var field = document.getElementById('vendor-search');
    var q = field.value.toLowerCase().trim();
    var rows = Array.from(document.querySelectorAll('#vendors-tbody tr[data-search]'));
    var shown = rows.filter(function (row) { return row.dataset.search.indexOf(q) !== -1; });
    rows.forEach(function (row) { row.style.display = shown.includes(row) ? '' : 'none'; });
    showNoMatch(document.getElementById('vendors-tbody').closest('.table-responsive'), rows.length > 0 && !shown.length, function () {
        field.value = '';
        filterVendorRows();
        field.focus();
    });
};

window.openVendorEdit = function (id) {
    _vendorEditId = id;
    document.getElementById('vendor-edit-title').textContent = id ? t('Edit Vendor') : t('Add Vendor');
    document.getElementById('vendor-edit-alert').classList.add('d-none');
    document.getElementById('vendor-name-err').classList.add('d-none');
    ['vendor-name','vendor-phone','vendor-email','vendor-address','vendor-notes'].forEach(function (x) { document.getElementById(x).value = ''; });
    if (id) {
        fetch('/api/vendors/' + id, { credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (v) {
                document.getElementById('vendor-name').value    = v.name    || '';
                document.getElementById('vendor-phone').value   = v.phone   || '';
                document.getElementById('vendor-email').value   = v.email   || '';
                document.getElementById('vendor-address').value = v.address || '';
                document.getElementById('vendor-notes').value   = v.notes   || '';
            }).catch(function () {});
    }
    getVendorEditModal().show();
};

window.saveVendor = function () {
    var name = document.getElementById('vendor-name').value.trim();
    var err = document.getElementById('vendor-name-err');
    if (!name) { err.classList.remove('d-none'); document.getElementById('vendor-name').focus(); return; }
    err.classList.add('d-none');
    var body = {
        name: name,
        phone:   document.getElementById('vendor-phone').value.trim()   || null,
        email:   document.getElementById('vendor-email').value.trim()   || null,
        address: document.getElementById('vendor-address').value.trim() || null,
        notes:   document.getElementById('vendor-notes').value.trim()   || null
    };
    var btn = document.getElementById('vendor-save-btn');
    btn.disabled = true;
    var url    = _vendorEditId ? '/api/vendors/' + _vendorEditId : '/api/vendors';
    var method = _vendorEditId ? 'PUT' : 'POST';
    fetch(url, { method: method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'include', body: JSON.stringify(body) })
        .then(function (r) {
            if (r.status === 403) throw t('You do not have permission to do that.');
            if (!r.ok) throw t('Server error {0}', r.status);
            getVendorEditModal().hide();
            showToast(_vendorEditId ? t('Vendor saved.') : t('Vendor added.'));
            loadVendors();
        })
        .catch(function (msg) {
            var al = document.getElementById('vendor-edit-alert');
            al.className = 'alert alert-danger';
            al.textContent = typeof msg === 'string' ? msg : t('Failed to save.');
            al.classList.remove('d-none');
        })
        .finally(function () { btn.disabled = false; });
};

window.confirmDeleteVendor = function (id, name) {
    _vendorDeleteId = id;
    document.getElementById('vendor-delete-name').textContent = name;
    getVendorDeleteModal().show();
};

window.deleteVendor = function () {
    if (!_vendorDeleteId) return;
    apiFetch('/api/vendors/' + _vendorDeleteId, { method: 'DELETE' })
        .then(function (r) {
            if (!r.ok) throw t('Delete failed.');
            getVendorDeleteModal().hide();
            showToast(t('Vendor deleted.'), 'secondary');
            loadVendors();
        })
        .catch(function (msg) { showToast(msg, 'danger'); });
};

document.addEventListener('DOMContentLoaded', loadVendors);
