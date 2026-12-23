// Maintenance in the item window (server/wwwroot/js/inventory-detail.js) and the edit window (inventory-edit.js beside it). The page
// loads it only while the module is on.
itemParts.push({ module: 'maintenance', view: setupViewMaintenance, edit: setupEditMaintenance });

// 'overdue' when the next-due date is in the past, 'due' when within 14 days, else null.
function maintenanceDueState(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d)) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Math.round((d - today) / 86400000);
    if (days < 0) return 'overdue';
    if (days <= 14) return 'due';
    return null;
}

function fmtMaintDate(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d)) return esc(dateStr);
    return d.toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' });
}

// Top-of-modal banner: out for maintenance, or due/overdue. Driven by the status fields.
function applyMaintenanceBanner(s) {
    const banner = document.getElementById('modal-maintenance-banner');
    const text   = document.getElementById('modal-maintenance-text');
    banner.classList.add('d-none');
    if (s.maintenanceOut) {
        banner.className = 'alert alert-info d-flex align-items-start gap-2 mb-3';
        text.innerHTML = `<strong>${t('Out for maintenance.')}</strong> ${t('This item is currently being serviced.')}`;
        banner.classList.remove('d-none');
        return;
    }
    const state = maintenanceDueState(s.nextMaintenanceDue);
    if (state === 'overdue') {
        banner.className = 'alert alert-danger d-flex align-items-start gap-2 mb-3';
        text.innerHTML = `<strong>${t('Maintenance overdue.')}</strong> ${t('Service was due {0}.', fmtMaintDate(s.nextMaintenanceDue))}`;
        banner.classList.remove('d-none');
    } else if (state === 'due') {
        banner.className = 'alert alert-warning d-flex align-items-start gap-2 mb-3';
        text.innerHTML = `<strong>${t('Maintenance due.')}</strong> ${t('Service is due {0}.', fmtMaintDate(s.nextMaintenanceDue))}`;
        banner.classList.remove('d-none');
    }
}

// View modal: maintenance tab (reusable items only) + the due/overdue banner.
function setupViewMaintenance(s) {
    setTabVisible('view-tab-maintenance', false);
    applyMaintenanceBanner(s);
    if (s.itemType !== 'Reusable') return;
    setTabVisible('view-tab-maintenance', true);
    document.getElementById('modal-maint-last').textContent = '-';
    document.getElementById('modal-maint-next').textContent = '-';
    document.getElementById('modal-maintenance-actions').innerHTML = '';
    fetch('/api/inventory/maintenance/status/' + s.id)
        .then(r => r.ok ? r.json() : null)
        .then(m => { if (m) renderViewMaintenance(s, m); })
        .catch(() => {});
}

function maintNextBadge(dateStr) {
    const state = maintenanceDueState(dateStr);
    const pretty = fmtMaintDate(dateStr);
    if (state === 'overdue') return `<span class="badge bg-danger">${t('Overdue')}</span> <span class="text-muted small">${pretty}</span>`;
    if (state === 'due')     return `<span class="badge bg-warning text-dark">${t('Due soon')}</span> <span class="text-muted small">${pretty}</span>`;
    return esc(pretty);
}

function renderViewMaintenance(s, m) {
    const canWrite = document.getElementById('view-pane-maintenance').dataset.canWrite === '1';
    const sched = m.schedule;
    const visit = m.openVisit;

    document.getElementById('modal-maint-last').textContent =
        sched && sched.lastMaintainedDate ? fmtMaintDate(sched.lastMaintainedDate) : t('Never');
    document.getElementById('modal-maint-next').innerHTML =
        sched && sched.nextDueDate ? maintNextBadge(sched.nextDueDate) : t('Not scheduled');

    const actions = document.getElementById('modal-maintenance-actions');
    if (visit) {
        const since  = window.fmtUtc(visit.outForMaintenanceAt, 'date');
        const out    = visit.vendorName ? t('Out for maintenance to <strong>{0}</strong>', esc(visit.vendorName)) : t('Out for maintenance');
        actions.innerHTML = `
            <div class="border rounded p-2 mb-2 d-flex justify-content-between align-items-center flex-wrap gap-2">
                <div><i class="bi bi-tools me-1"></i>${out}
                    <span class="badge bg-secondary ms-1">x${visit.quantity}</span>
                    <span class="text-muted small ms-2">${t('since {0}', since)}</span></div>
                ${canWrite ? `<button class="btn btn-sm btn-outline-success" onclick="handleMaintenanceReturn()">
                    <i class="bi bi-box-arrow-in-down me-1"></i>${t('Return from maintenance')}</button>` : ''}
            </div>`;
        return;
    }

    if (!canWrite) { actions.innerHTML = `<p class="text-muted small mb-0">${t('This item is not out for maintenance.')}</p>`; return; }
    if (s.availableQuantity <= 0) {
        actions.innerHTML = `<p class="text-muted small mb-0">${t('No units available to send out for maintenance.')}</p>`;
        return;
    }

    actions.innerHTML = `
        <h6 class="fw-semibold mb-2">${t('Send Out for Maintenance')}</h6>
        <div class="mb-2">
            <label class="form-label small mb-1">${t('Vendor')} <span class="text-muted">${t('(optional)')}</span></label>
            <div class="position-relative">
                <input type="text" id="maint-vendor-input" class="form-control form-control-sm" placeholder="${esc(t('Search vendors…'))}" oninput="onMaintVendorInput()" autocomplete="off" />
                <input type="hidden" id="maint-vendor-id" />
                <div id="maint-vendor-dd" class="d-none position-absolute w-100 border rounded bg-body shadow-sm"
                     style="top:100%;z-index:1060;max-height:180px;overflow-y:auto;font-size:.875rem"></div>
            </div>
        </div>
        <div class="row g-2 mb-1 align-items-end">
            <div class="col-3"><label class="form-label small mb-1">${t('Qty')}</label><input type="number" id="maint-qty" class="form-control form-control-sm" value="1" min="1" max="${s.availableQuantity}"></div>
            <div class="col"><label class="form-label small mb-1">${t('Notes')}</label><input type="text" id="maint-notes" class="form-control form-control-sm" placeholder="${esc(t('Optional'))}"></div>
            <div class="col-auto"><button class="btn btn-sm btn-primary" onclick="handleMaintenanceOut()"><i class="bi bi-tools me-1"></i>${t('Send Out')}</button></div>
        </div>`;
}

function maintApiPost(path, body) {
    return apiSend('/api/inventory/maintenance/' + path, body);
}

window.handleMaintenanceOut = async function () {
    const vendorId = parseInt(document.getElementById('maint-vendor-id').value) || null;
    const qty      = parseInt(document.getElementById('maint-qty').value) || 1;
    const notes    = (document.getElementById('maint-notes').value || '').trim();
    try {
        await maintApiPost('out', { itemId: _currentItemId, quantity: qty, vendorId, notes });
        showAlert('modal-alert', t('Sent out for maintenance.'), 'success');
        _needsReload = true;
        await refreshModal();
    } catch (msg) { showAlert('modal-alert', msg || t('Action failed.'), 'danger'); }
};

window.handleMaintenanceReturn = async function () {
    try {
        await maintApiPost('return', { itemId: _currentItemId });
        showAlert('modal-alert', t('Returned from maintenance.'), 'success');
        _needsReload = true;
        await refreshModal();
    } catch (msg) { showAlert('modal-alert', msg || t('Action failed.'), 'danger'); }
};

// Vendor typeahead for the out-for-maintenance panel (mirrors the client typeahead).
var _maintVendorTimer = null;
window.onMaintVendorInput = function () {
    clearTimeout(_maintVendorTimer);
    document.getElementById('maint-vendor-id').value = '';
    const q = (document.getElementById('maint-vendor-input').value || '').trim();
    if (q.length < 1) { hideMaintVendorDd(); return; }
    _maintVendorTimer = setTimeout(function () {
        fetch('/api/vendors/search?q=' + encodeURIComponent(q), { credentials: 'include' })
            .then(r => r.json())
            .then(vendors => showMaintVendorDd(vendors, q))
            .catch(() => hideMaintVendorDd());
    }, 200);
};

function showMaintVendorDd(vendors, query) {
    const dd = document.getElementById('maint-vendor-dd');
    if (!dd) return;
    const rows = (vendors || []).map(v =>
        '<div class="px-2 py-1" style="cursor:pointer" ' +
        'data-name="' + escHtml(v.name) + '" onmousedown="selectMaintVendor(' + v.id + ', this.dataset.name)" ' +
        'onmouseover="this.classList.add(\'bg-body-secondary\')" onmouseout="this.classList.remove(\'bg-body-secondary\')">' +
        escHtml(v.name) + (v.phone ? '<span class="text-muted ms-2">' + escHtml(v.phone) + '</span>' : '') + '</div>');
    rows.push('<div class="px-2 py-1 text-primary" style="cursor:pointer;border-top:1px solid var(--bs-border-color)" ' +
        'data-name="' + escHtml(query) + '" onmousedown="quickCreateMaintVendor(this.dataset.name)" ' +
        'onmouseover="this.classList.add(\'bg-body-secondary\')" onmouseout="this.classList.remove(\'bg-body-secondary\')">' +
        '<i class="bi bi-plus-circle me-1"></i>' + t('Create "{0}"', escHtml(query)) + '</div>');
    dd.innerHTML = rows.join('');
    dd.classList.remove('d-none');
}

function hideMaintVendorDd() {
    const dd = document.getElementById('maint-vendor-dd');
    if (dd) dd.classList.add('d-none');
}

window.selectMaintVendor = function (id, name) {
    document.getElementById('maint-vendor-id').value = id;
    document.getElementById('maint-vendor-input').value = name;
    hideMaintVendorDd();
};

window.quickCreateMaintVendor = function (name) {
    hideMaintVendorDd();
    fetch('/api/vendors/quick-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: name })
    })
    .then(r => r.json())
    .then(v => selectMaintVendor(v.id, v.name))
    .catch(() => {});
};

// Edit modal: maintenance schedule form (reusable items only).
function setupEditMaintenance(item) {
    const isReusable = item.itemType === 'Reusable';
    setTabVisible('edit-tab-maintenance', isReusable);
    if (!isReusable) return;
    document.getElementById('edit-maint-last').value = '';
    document.getElementById('edit-maint-interval').value = '';
    document.getElementById('edit-maint-unit').value = '1';
    document.getElementById('edit-maint-notes').value = '';
    document.getElementById('edit-maint-next').textContent = '';
    document.getElementById('edit-maint-status').innerHTML = '';
    fetch('/api/inventory/maintenance/status/' + _editItemId)
        .then(r => r.ok ? r.json() : null)
        .then(m => {
            if (!m || !m.schedule) return;
            const sc = m.schedule;
            if (sc.lastMaintainedDate) document.getElementById('edit-maint-last').value = sc.lastMaintainedDate.substring(0, 10);
            document.getElementById('edit-maint-interval').value = sc.intervalValue || '';
            document.getElementById('edit-maint-unit').value = String(sc.intervalUnit ?? 1);
            document.getElementById('edit-maint-notes').value = sc.notes || '';
            updateEditMaintNext();
        })
        .catch(() => {});
}

function updateEditMaintNext() {
    const el = document.getElementById('edit-maint-next');
    if (!el) return;
    const last = document.getElementById('edit-maint-last').value;
    const val  = parseInt(document.getElementById('edit-maint-interval').value) || 0;
    const unit = document.getElementById('edit-maint-unit').value;
    if (!last || val <= 0) { el.textContent = ''; return; }
    const d = new Date(last + 'T00:00:00');
    if (isNaN(d)) { el.textContent = ''; return; }
    if (unit === '0') d.setDate(d.getDate() + val);
    else if (unit === '1') d.setMonth(d.getMonth() + val);
    else d.setFullYear(d.getFullYear() + val);
    el.textContent = t('Next due: {0}', d.toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' }));
}

async function saveMaintenance() {
    const status = document.getElementById('edit-maint-status');
    const btn    = document.getElementById('edit-maint-save-btn');
    const payload = {
        itemId: _editItemId,
        lastMaintainedDate: document.getElementById('edit-maint-last').value || null,
        intervalValue: parseInt(document.getElementById('edit-maint-interval').value) || 0,
        intervalUnit: Number(document.getElementById('edit-maint-unit').value),    // 0 means days
        notes: document.getElementById('edit-maint-notes').value.trim() || null
    };
    btn.disabled = true;
    status.innerHTML = '';
    try {
        await maintApiPost('schedule', payload);
        status.innerHTML = `<span class="text-success"><i class="bi bi-check-lg me-1"></i>${t('Saved.')}</span>`;
        updateEditMaintNext();
        _needsReload = true;
    } catch (msg) {
        status.innerHTML = `<span class="text-danger">${esc(msg)}</span>`;
    } finally {
        btn.disabled = false;
    }
}
