// What is booked in the item window: hand out, check in, lost, found, written off, use and restock, and a kit that is out. The
// window itself is in inventory-detail.js, which comes after this file: here are only functions.

async function handleCheckOut() {
    const by       = document.getElementById('co-by').value.trim();
    const clientId = parseInt(document.getElementById('co-client-id').value) || null;
    const qty      = parseInt(document.getElementById('co-qty').value) || 1;
    const notes    = document.getElementById('co-notes').value.trim();
    const err      = document.getElementById('co-client-err');

    if (!by) {
        err.classList.remove('d-none');
        document.getElementById('co-by').focus();
        return;
    }
    err.classList.add('d-none');

    const res = await bookItem('checkout', { itemId: _currentItemId, checkedOutBy: by, clientId, quantity: qty, notes, jobNumber: jobNumberFrom('co-job') });
    if (res.success) {
        document.getElementById('co-by').value = '';
        document.getElementById('co-client-id').value = '';
        document.getElementById('co-client-dd').classList.add('d-none');
        document.getElementById('co-notes').value = '';
        clearJobNumber('co-job');
        document.getElementById('co-qty').value = '1';
        showAlert('modal-alert', t('Checked out successfully.'), 'success');
        _needsReload = true;
        await refreshModal();
    } else {
        showAlert('modal-alert', res.error || t('Check out failed.'), 'danger');
    }
}

// Books on one record with the note typed beside it (field: ci-notes- or found-notes-), then shows what is true now.
async function bookRecord(action, recordId, field, done, failed) {
    const notes = (document.getElementById(field + recordId)?.value || '').trim();
    const res = await bookItem(action, { recordId, notes });
    if (res.success) {
        showAlert('modal-alert', done, 'success');
        _needsReload = true;
        await refreshModal();
    } else {
        showAlert('modal-alert', res.error || failed, 'danger');
    }
}

function handleCheckIn(recordId, check) { return bookRecord('checkin', recordId, 'ci-notes-', check ? t('Back in stock.') : t('Checked in successfully.'), t('Check in failed.')); }
function handleMarkLost(recordId) { return bookRecord('lost', recordId, 'ci-notes-', t('Marked as lost.'), t('Action failed.')); }
function handleMarkFound(recordId) { return bookRecord('found', recordId, 'found-notes-', t('Marked as found.'), t('Action failed.')); }

async function handleWriteOff(recordId, quantity) {
    const before = _currentItemData.quantity;
    if (!confirm(tn(quantity, 'Write off {0} lost piece for good? The quantity goes from {1} to {2}.',
        'Write off {0} lost pieces for good? The quantity goes from {1} to {2}.', before, Math.max(0, before - quantity)))) return;
    await bookRecord('writeoff', recordId, 'found-notes-', t('Written off.'), t('Action failed.'));
}

// Consume (−) and restock (+) share one quantity/notes control in the detail modal.
async function handleConsume() {
    const qty   = parseInt(document.getElementById('adjust-qty').value) || 1;
    const notes = document.getElementById('adjust-notes').value.trim();
    const res = await bookItem('consume', { itemId: _currentItemId, quantity: qty, notes, jobNumber: jobNumberFrom('adjust-job') });
    if (res.success) {
        document.getElementById('adjust-notes').value = '';
        clearJobNumber('adjust-job');
        document.getElementById('adjust-qty').value = '1';
        clearAlert('modal-alert');
        _needsReload = true;
        await refreshModal();
        // Glow the stock number red instead of a banner that shifts the buttons.
        flashStat('modal-stat-qty', 'down');
    } else {
        showAlert('modal-alert', res.error || t('Consume failed.'), 'danger');
    }
}

async function handleRestock() {
    const qty   = parseInt(document.getElementById('adjust-qty').value) || 1;
    const notes = document.getElementById('adjust-notes').value.trim();
    const res = await bookItem('restock', { itemId: _currentItemId, quantity: qty, notes });
    if (res.success) clearJobNumber('adjust-job');
    if (res.success) {
        document.getElementById('adjust-notes').value = '';
        document.getElementById('adjust-qty').value = '1';
        clearAlert('modal-alert');
        _needsReload = true;
        await refreshModal();
        // Glow the stock number green instead of a banner that shifts the buttons.
        flashStat('modal-stat-qty', 'up');
    } else {
        showAlert('modal-alert', res.error || t('Restock failed.'), 'danger');
    }
}

// ── Kit detail view ───────────────────────────────────────────────────────────

// Renders the read-only contents + whole-kit actions into #actions-kit. While the kits module is off a kit that is out can
// still be checked in, nothing else: the rest is in the part of that module.
function populateKitView(s) {
    const canWrite = document.getElementById('actions-kit').dataset.canWrite === '1', kits = kitsPart();
    const comps = s.components || [];
    const checkouts = s.activeKitCheckouts || [];

    const memberRows = comps.length ? comps.map(c => {
        const typeBadge = c.itemType === 'Reusable'
            ? `<span class="badge bg-info">${t('Reusable')}</span>`
            : `<span class="badge bg-secondary">${t('Consumable')}</span>`;
        const short = c.availableQuantity < c.perKitQuantity;
        return `<tr>
            <td>${esc(c.name)}</td>
            <td>${typeBadge}</td>
            <td class="text-end">${c.perKitQuantity}</td>
            <td class="text-end ${short ? 'text-danger fw-semibold' : ''}">${c.availableQuantity}</td>
        </tr>`;
    }).join('') : `<tr><td colspan="4" class="text-muted">${kits ? t('No items in this kit yet. Use Edit to add some.') : t('This kit has no items.')}</td></tr>`;

    const membersTable = `
        <h6 class="fw-semibold mb-2">${t('Kit Contents')}</h6>
        <div class="table-responsive mb-3">
            <table class="table table-sm align-middle mb-0">
                <thead class="table-light"><tr>
                    <th>${t('Item')}</th><th>${t('Type')}</th><th class="text-end">${t('Per Kit')}</th><th class="text-end">${t('Available')}</th>
                </tr></thead>
                <tbody>${memberRows}</tbody>
            </table>
        </div>`;

    const checkoutsHtml = checkouts.length ? `
        <h6 class="fw-semibold mb-2">${t('Checked-out Kits')}</h6>
        <div class="mb-3">${checkouts.map(k => {
            const when = window.fmtUtc(k.checkedOutAt, 'date');
            return `<div class="border rounded p-2 mb-2 d-flex justify-content-between align-items-center flex-wrap gap-2">
                <div><strong>${esc(k.checkedOutBy)}</strong>
                    <span class="badge bg-secondary ms-1">x${k.quantity}</span>
                    <span class="text-muted small ms-2">${when}</span></div>
                ${canWrite ? `<div class="d-flex gap-2">
                    <button class="btn btn-sm btn-outline-success" onclick="handleKitCheckin(${k.id})"><i class="bi bi-box-arrow-in-down me-1"></i>${t('Check In')}</button>
                    ${kits ? kits.lostButton(k) : ''}
                </div>` : ''}
            </div>`;
        }).join('')}</div>` : '';

    document.getElementById('actions-kit').innerHTML = membersTable + checkoutsHtml + (canWrite && kits ? kits.checkOutPanel() : '');
}

// POSTs JSON to a /api/inventory/kit/* endpoint. Resolves to the parsed body, or throws the
// server's plain-text message so callers can surface it.
async function kitApiPost(path, body) {
    const res = await apiSend('/api/inventory/kit/' + path, body);
    try { return await res.json(); } catch { return {}; }
}

async function kitApiGet(path) {
    const res = await fetch('/api/inventory/kit/' + path, { credentials: 'include' });
    if (!res.ok) return null;
    try { return await res.json(); } catch { return null; }
}

async function doKitCheckin(kitCheckoutId, usage) {
    try {
        await kitApiPost('checkin', usage ? { kitCheckoutId, usage } : { kitCheckoutId });
        showAlert('modal-alert', t('Kit checked in.'), 'success');
        _needsReload = true;
        await refreshModal();
    } catch (msg) { showAlert('modal-alert', msg || t('Check in failed.'), 'danger'); }
}

window.handleKitCheckin = async function (kitCheckoutId) {
    // When reconciliation is on, ask how many consumables were used before checking in. While kits is off the server wants no count.
    const meta = await kitApiGet('reconcile/meta/' + kitCheckoutId), kits = kitsPart();
    if (!meta || !meta.enabled || !(meta.lines || []).length) { doKitCheckin(kitCheckoutId, null); return; }
    // Loaded while kits was off, which is on again: this page cannot ask for the count, and without one all of it counts as used
    if (!kits) { showAlert('modal-alert', t('This page is out of date. Reload it and try again.'), 'danger'); return; }
    kits.countDialog(kitCheckoutId, meta.mode || 'used', meta.lines);
};

// A booking (server/src/modules/stock/book-routes.ts). An empty field is sent as none, so a record keeps the note it has.
async function bookItem(action, data) {
    for (const name of ['notes', 'jobNumber']) if (data[name] === '') data[name] = null;
    try { await apiSend('/api/inventory/' + action, data); } catch (msg) { return { success: false, error: msg }; }
    return { success: true };
}
