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
        banner.className = 'il-note';
        text.innerHTML = `<strong>${t('Out for maintenance.')}</strong> ${t('This item is currently being serviced.')}`;
        return;
    }
    const state = maintenanceDueState(s.nextMaintenanceDue);
    if (state === 'overdue') {
        banner.className = 'il-note il-note-alarm';
        text.innerHTML = `<strong>${t('Maintenance overdue.')}</strong> ${t('Service was due {0}.', fmtMaintDate(s.nextMaintenanceDue))}`;
    } else if (state === 'due') {
        banner.className = 'il-note';
        text.innerHTML = `<strong>${t('Maintenance due.')}</strong> ${t('Service is due {0}.', fmtMaintDate(s.nextMaintenanceDue))}`;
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
    // What is typed for the next visit stays when the item is read again; what no longer holds goes at once
    const actions = document.getElementById('modal-maintenance-actions'), shows = `${s.id} ${!!s.maintenanceOut}`;
    if (actions.dataset.shows !== shows) actions.innerHTML = '';
    actions.dataset.shows = shows;
    fetch('/api/inventory/maintenance/status/' + s.id)
        .then(r => r.ok ? r.json() : null)
        .then(m => { if (m && s.id === _currentItemId) renderViewMaintenance(s, m); })
        .catch(() => {});
}

function maintNextBadge(dateStr) {
    const state = maintenanceDueState(dateStr);
    const pretty = fmtMaintDate(dateStr);
    if (state === 'overdue') return `<span class="il-st il-st-bad"><i class="bi bi-tools"></i>${t('Overdue')}</span> <span class="text-muted">${pretty}</span>`;
    if (state === 'due')     return `<span class="il-st il-st-warn"><i class="bi bi-tools"></i>${t('Due soon')}</span> <span class="text-muted">${pretty}</span>`;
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
        redraw(actions, `
            <div class="il-out">
                <div class="il-out-say"><p><span><i class="bi bi-tools me-1"></i>${out}</span> <span>x${visit.quantity}</span>
                    <span class="text-muted">${t('since {0}', since)}</span></p></div>
                ${canWrite ? `<div class="il-out-do"><button type="button" class="btn il-btn" onclick="handleMaintenanceReturn()">
                    <i class="bi bi-box-arrow-in-down"></i>${t('Return from maintenance')}</button></div>` : ''}
            </div>`);
        return;
    }

    if (!canWrite) { actions.innerHTML = `<p class="text-muted mb-0">${t('This item is not out for maintenance.')}</p>`; return; }
    if (s.availableQuantity <= 0) {
        actions.innerHTML = `<p class="text-muted mb-0">${t('No units available to send out for maintenance.')}</p>`;
        return;
    }

    redraw(actions, `
        <h3>${t('Send Out for Maintenance')}</h3>
        <div class="il-book">
            <div class="il-f il-full"><label for="maint-vendor-input">${t('Vendor')} <span class="text-muted">${t('(optional)')}</span></label>
                <div class="position-relative">
                    <input type="text" id="maint-vendor-input" class="form-control" placeholder="${esc(t('Search vendors…'))}" oninput="onMaintVendorInput()" autocomplete="off" />
                    <input type="hidden" id="maint-vendor-id" />
                    <div id="maint-vendor-dd" class="client-list d-none"></div>
                </div>
            </div>
            <div class="il-f"><label for="maint-qty">${t('Qty')}</label><input type="number" id="maint-qty" class="form-control" value="1" min="1" max="${s.availableQuantity}"></div>
            <div class="il-f"><label for="maint-notes">${t('Notes')}</label><input type="text" id="maint-notes" class="form-control" placeholder="${esc(t('Optional'))}"></div>
            <button type="button" class="btn il-btn il-btn-go il-full" onclick="handleMaintenanceOut()"><i class="bi bi-tools"></i>${t('Send Out')}</button>
        </div>`);
}

function maintApiPost(path, body) {
    return apiSend('/api/inventory/maintenance/' + path, body);
}

// One visit can be open for an item, so each of the two is booked only once
window.handleMaintenanceOut = function () {
    return forItem('maintenance out', async item => {
        const vendorId = parseInt(document.getElementById('maint-vendor-id').value) || null;
        const vendor   = document.getElementById('maint-vendor-input');
        if (vendorId === null && vendor.value.trim()) {
            // Only typed: it would be booked without a vendor, and nothing would say so
            item.failed(t('This vendor is not chosen yet. Choose or create it in the list, or leave the field empty. Nothing was booked.'));
            vendor.focus({ preventScroll: true });
            onMaintVendorInput();    // the list again
            return;
        }
        const qty      = parseInt(document.getElementById('maint-qty').value) || 1;
        const notes    = (document.getElementById('maint-notes').value || '').trim();
        try { await maintApiPost('out', { itemId: item.id, quantity: qty, vendorId, notes }); } catch (msg) { item.failed(msg || t('Action failed.')); return; }
        await item.done(t('Sent out for maintenance.'));
    }, { lock: 'maintenance', once: true });
};

window.handleMaintenanceReturn = function () {
    return forItem('maintenance return', async item => {
        try { await maintApiPost('return', { itemId: item.id }); } catch (msg) { item.failed(msg || t('Action failed.')); return; }
        await item.done(t('Returned from maintenance.'));
    }, { lock: 'maintenance', once: true });
};

// Vendor typeahead for the out-for-maintenance panel (mirrors the client typeahead).
var _maintVendorTimer = null, _maintVendorNo = 0;    // only the answer for what was typed last counts, none once the list is closed
window.onMaintVendorInput = function () {
    clearTimeout(_maintVendorTimer);
    const no = ++_maintVendorNo;
    document.getElementById('maint-vendor-id').value = '';
    const q = (document.getElementById('maint-vendor-input').value || '').trim();
    if (q.length < 1) { hideMaintVendorDd(); return; }
    _maintVendorTimer = setTimeout(function () {
        fetch('/api/vendors/search?q=' + encodeURIComponent(q), { credentials: 'include' })
            .then(r => r.json())
            .then(vendors => { if (no === _maintVendorNo) showMaintVendorDd(vendors, q); })
            .catch(() => { if (no === _maintVendorNo) hideMaintVendorDd(); });
    }, 200);
};

function showMaintVendorDd(vendors, query) {
    const dd = document.getElementById('maint-vendor-dd');
    if (!dd) return;
    const rows = (vendors || []).map(v => '<div class="client-row" data-name="' + escHtml(v.name) + '" onmousedown="selectMaintVendor(' + v.id + ', this.dataset.name)">' +
        escHtml(v.name) + (v.phone ? '<span class="text-muted ms-2">' + escHtml(v.phone) + '</span>' : '') + '</div>');
    rows.push('<div class="client-row text-primary border-top" data-name="' + escHtml(query) + '" onmousedown="quickCreateMaintVendor(this.dataset.name)">' +
        '<i class="bi bi-plus-circle me-1"></i>' + t('Create "{0}"', escHtml(query)) + '</div>');
    dd.innerHTML = rows.join('');
    dd.classList.remove('d-none');
}

function hideMaintVendorDd() {
    clearTimeout(_maintVendorTimer);
    _maintVendorNo++;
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
    const no = _maintVendorNo, input = document.getElementById('maint-vendor-input');
    const isLate = () => no !== _maintVendorNo || !input.isConnected;    // typed on since, or the item is closed
    apiSend('/api/vendors/quick-create', { name: name })
        .then(r => r.json())
        .then(v => { if (!isLate()) selectMaintVendor(v.id, v.name); })
        .catch(msg => { if (!isLate()) showAlert('modal-alert', typeof msg === 'string' ? msg : t('Failed to create vendor.'), 'danger'); });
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
        itemView.changed(_editItemId);
    } catch (msg) {
        status.innerHTML = `<span class="text-danger">${esc(msg)}</span>`;
    } finally {
        btn.disabled = false;
    }
}
