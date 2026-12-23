/* Inventory item detail/edit modal */

// The parts of the modules in both windows, one for each that is on: { module, view(status), edit(item) }, kits with pieces of
// its actions as well (populateKitView, handleKitCheckin). Their scripts, item-<module>.js in the folder of the module, come
// after this one, and the page has them only while the module is on. So nothing here may name a function of theirs.
const itemParts = [];
const kitsPart = () => itemParts.find(part => part.module === 'kits');

let _currentItemId = null;
let _needsReload = false;
let _editNext = null;    // the item to edit once the view window has closed
let _detailModal = null;
let _editModal = null;
let _editItemId = null;
let _editOpeningQuantity = null;
let _editOpeningLocation = '';
let _editTagInput = null;
let _editOwnNumber = null;
let _canWrite = false;
let _currentItemData = null;

const _SWATCH_COLORS = ['#0d6efd','#198754','#dc3545','#ffc107','#fd7e14','#6f42c1','#d63384','#0dcaf0','#20c997','#6c757d','#212529'];

document.addEventListener('DOMContentLoaded', () => {
    // Row click -> open modal in view mode
    document.querySelectorAll('.inventory-row').forEach(row => {
        row.addEventListener('click', () => openItemModal(parseInt(row.dataset.itemId)));
    });

    // Close -> reload if data changed
    const el = document.getElementById('itemDetailModal');
    if (el) {
        _detailModal = new bootstrap.Modal(el);
        _canWrite = el.dataset.canWrite === '1';
        if (_canWrite) clientField(document.getElementById('co-by'), document.getElementById('co-client-id'), document.getElementById('co-client-dd'),
            { failed: message => showAlert('modal-alert', message, 'danger') });
        const reload = () => { if (_needsReload) { showFlashToast(t('Changes saved.')); location.reload(); } };
        // On the way to the edit window the reload waits until that one closes
        el.addEventListener('hidden.bs.modal', () => {
            const id = _editNext;
            _editNext = null;
            if (id) openEditModal(id); else reload();
        });
        document.getElementById('editItemModal')?.addEventListener('hidden.bs.modal', reload);
    }
});

async function openItemModal(id) {
    _currentItemId = id;
    _needsReload = false;
    clearJobNumber('co-job');
    clearJobNumber('adjust-job');
    // Nothing of the item before: neither its message nor what was typed for it
    clearAlert('modal-alert');
    // The fields are missing for a Viewer
    Object.entries({ 'co-qty': '1', 'adjust-qty': '1', 'co-notes': '', 'adjust-notes': '', 'co-by': '', 'co-client-id': '' }).forEach(([id, value]) => {
        const field = document.getElementById(id);
        if (field) field.value = value;
    });
    ['co-client-dd', 'co-client-err'].forEach(id => document.getElementById(id)?.classList.add('d-none'));

    setLoading(true);
    showViewMode(false);

    _detailModal.show();
    await refreshModal();
}

async function refreshModal() {
    try {
        const res = await fetch(`/api/inventory/item/${_currentItemId}`);
        if (!res.ok) throw new Error('Failed to load item');
        const status = await res.json();
        populateView(status);
        setLoading(false);
    } catch (e) {
        showAlert('modal-alert', t('Failed to load item details.'), 'danger');
        setLoading(false);
    }
}

function populateView(s) {
    _currentItemData = s;
    activateTab('view-tab-general-btn');
    const isReusable = s.itemType === 'Reusable';
    const isKit = s.itemType === 'Kit';

    // Header
    document.getElementById('modal-item-name').textContent = s.name;
    const typeBadge = document.getElementById('modal-type-badge');
    typeBadge.textContent = t(s.itemType);
    typeBadge.className = `badge ms-2 ${isReusable ? 'bg-info' : isKit ? 'bg-dark' : 'bg-secondary'}`;
    // Title stock badge: red when nothing is available, yellow when low.
    const stockBadge = document.getElementById('modal-stock-badge');
    // For kits the "stock" is how many whole kits can be built (availableQuantity).
    const availForBadge = (isReusable || isKit) ? s.availableQuantity : s.quantity;
    if (availForBadge <= 0) {
        stockBadge.className = 'badge bg-danger ms-1';
        stockBadge.textContent = t('Out of Stock');
        stockBadge.classList.remove('d-none');
    } else if (s.isLowStock) {
        stockBadge.className = 'badge bg-warning text-dark ms-1';
        stockBadge.textContent = t('Low Stock');
        stockBadge.classList.remove('d-none');
    } else {
        stockBadge.classList.add('d-none');
    }
    if (_canWrite) {
        var editBtn = document.getElementById('btn-switch-edit');
        editBtn.onclick = function(e) {
            e.preventDefault();
            // Close the view modal first so the two never stack, then open edit.
            _editNext = s.id;
            _detailModal.hide();
        };
        editBtn.classList.remove('d-none');
    }

    // Stats - labelled differently per type. For consumables the single
    // quantity is "In Stock"; reusables break it into Total/Available/Out/Lost.
    // Kits show their buildable count as the headline number; consumables/reusables show stock.
    document.getElementById('modal-stat-qty').textContent = isKit ? s.buildableQuantity : s.quantity;
    document.getElementById('modal-stat-qty-label').textContent = isReusable ? t('Total') : isKit ? t('Kits Available') : t('In Stock');
    document.getElementById('modal-stat-min').textContent = s.minimumQuantity;

    const availCol = document.getElementById('stat-available-col');
    const outCol   = document.getElementById('stat-out-col');
    const lostCol  = document.getElementById('stat-lost-col');
    availCol.classList.toggle('d-none', !isReusable);
    outCol.classList.toggle('d-none', !isReusable);
    lostCol.classList.toggle('d-none', !isReusable); lostCol.parentElement.querySelector('[data-in-check]')?.remove();
    if (isReusable) {
        document.getElementById('modal-stat-available').textContent = s.availableQuantity;
        document.getElementById('modal-stat-out').textContent = outCount(s);
        document.getElementById('modal-stat-lost').textContent = s.lostCount; lostCol.parentElement.insertAdjacentHTML('beforeend', checkLine(s));
    }

    // Colour the headline stock number by health (Available for reusables, In Stock for consumables).
    const available = (isReusable || isKit) ? s.availableQuantity : s.quantity;
    const headlineEl = isReusable
        ? document.getElementById('modal-stat-available')
        : document.getElementById('modal-stat-qty');
    headlineEl.classList.remove('text-success', 'text-warning', 'text-danger');
    let healthClass;
    if (available <= 0)    healthClass = 'text-danger';
    else if (s.isLowStock) healthClass = 'text-warning';
    else                   healthClass = 'text-success';
    // Reusables and kits always tint the headline; consumables stay neutral when healthy.
    if (isReusable || isKit || available <= 0 || s.isLowStock) headlineEl.classList.add(healthClass);

    // Product image drives the two-column top layout: when present the image takes
    // the left column and info fills the remaining 8 cols; otherwise info is full width.
    const imageCol  = document.getElementById('modal-image-col');
    const infoCol   = document.getElementById('modal-info-col');
    const itemImage = document.getElementById('modal-item-image');
    if (window.modules && window.modules.lookup && s.metadataImageUrl) {
        itemImage.src = s.metadataImageUrl;
        imageCol.classList.remove('d-none');
        infoCol.classList.add('col-md-8');
    } else {
        imageCol.classList.add('d-none');
        infoCol.classList.remove('col-md-8');
    }

    // Details
    document.getElementById('modal-detail-location').textContent = s.location || '-';
    document.getElementById('modal-detail-sku').textContent = s.sku || '-';

    // Category - show as a coloured pill when set
    const catDt = document.getElementById('lbl-category');
    const catDd = document.getElementById('modal-detail-category');
    if (s.categoryName) {
        const color = s.categoryColor || '#6c757d';
        catDd.innerHTML = `<span class="badge rounded-pill" style="background:${esc(color)}">${esc(s.categoryName)}</span>`;
        catDt.classList.remove('d-none');
        catDd.classList.remove('d-none');
    } else {
        catDt.classList.add('d-none');
        catDd.classList.add('d-none');
    }

    // Expiry - a consumable concern; colour-code expired / expiring soon
    const expDt = document.getElementById('lbl-expiry');
    const expDd = document.getElementById('modal-detail-expiry');
    if (!isReusable && s.expiryDate) {
        expDd.innerHTML = formatExpiry(s.expiryDate);
        expDt.classList.remove('d-none');
        expDd.classList.remove('d-none');
    } else {
        expDt.classList.add('d-none');
        expDd.classList.add('d-none');
    }

    // Tags - coloured pills; hide the whole section when the item has none.
    const tagsBlock = document.getElementById('modal-tags-block');
    const tagsEl    = document.getElementById('modal-detail-tags');
    if (tagsBlock && tagsEl) {
        if (s.tags && s.tags.length) {
            tagsEl.innerHTML = s.tags.map(t => window.tagPillHtml(t.name)).join('');
            tagsBlock.classList.remove('d-none');
        } else {
            tagsBlock.classList.add('d-none');
        }
    }

    const descBlock = document.getElementById('modal-desc-block');
    const descDd    = document.getElementById('modal-detail-desc');
    if (s.description) {
        descDd.textContent = s.description;
        descBlock.classList.remove('d-none');
    } else {
        descBlock.classList.add('d-none');
    }

    // Scan warning is safety-relevant: surface it as a banner at the top, not a quiet row.
    const warnBanner = document.getElementById('modal-warning-banner');
    const warnText   = document.getElementById('modal-warning-text');
    if (s.scanWarning) {
        warnText.textContent = s.scanWarning;
        warnBanner.classList.remove('d-none');
    } else {
        warnBanner.classList.add('d-none');
    }

    // Actions - one section per item type.
    document.getElementById('actions-reusable').classList.toggle('d-none', !isReusable);
    document.getElementById('actions-consumable').classList.toggle('d-none', !(!isReusable && !isKit));
    document.getElementById('actions-kit').classList.toggle('d-none', !isKit);

    if (isReusable) {
        buildActiveCheckouts(s.activeCheckouts || []);
        buildLostCheckouts(s.lostCheckouts || []);
    }
    if (isKit) {
        populateKitView(s);
    }
    for (const part of itemParts) part.view?.(s);

    document.getElementById('modal-content').classList.remove('d-none');
}

function buildActiveCheckouts(checkouts) {
    const list = document.getElementById('active-checkouts-list');
    if (!checkouts.length) {
        list.innerHTML = '<p class="text-muted small">' + t('No active checkouts.') + '</p>';
        return;
    }
    list.innerHTML = checkouts.map(c => {
        const daysOut = Math.floor((Date.now() - new Date(c.checkedOutAt)) / 86400000);
        const dayLabel = daysOut === 0 ? t('today') : tn(daysOut, '{0} day ago', '{0} days ago');
        return `
        <div class="border rounded p-2 mb-2">
            <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">
                <div>
                    <strong>${esc(holderText(c))}</strong>
                    <span class="badge bg-secondary ms-1">x${c.quantity}</span>
                    <span class="text-muted small ms-2">${dayLabel}</span>
                    ${c.jobNumber ? `<span class="badge text-bg-light border ms-2">${t('Job {0}', esc(c.jobNumber))}</span>` : ''}
                    ${c.notes ? `<span class="text-muted small ms-2">${esc(c.notes)}</span>` : ''}
                </div>
                ${_canWrite ? `
                <div class="d-flex gap-2 align-items-center flex-wrap">
                    <input type="text" id="ci-notes-${c.id}" class="form-control form-control-sm"
                           style="width:140px" placeholder="${esc(t('Notes'))}">
                    <button class="btn btn-sm btn-outline-success"
                            onclick="handleCheckIn(${c.id}, ${!!c.check})">
                        <i class="bi bi-box-arrow-in-down me-1"></i>${returnText(c)}
                    </button>
                    <button class="btn btn-sm btn-outline-danger"
                            onclick="handleMarkLost(${c.id})">
                        <i class="bi bi-x-circle me-1"></i>${t('Mark Lost')}
                    </button>
                </div>` : ''}
            </div>
        </div>`;
    }).join('');
}

function buildLostCheckouts(checkouts) {
    const section = document.getElementById('lost-checkouts-section');
    if (!section) return;
    if (!checkouts.length) {
        section.classList.add('d-none');
        return;
    }
    section.classList.remove('d-none');
    const list = document.getElementById('lost-checkouts-list');
    list.innerHTML = checkouts.map(c => {
        const lostAt = c.checkedInAt ? window.fmtUtc(c.checkedInAt, 'date') : '-';
        return `
        <div class="border rounded p-2 mb-2 border-danger-subtle">
            <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">
                <div>
                    <strong>${esc(holderText(c))}</strong>
                    <span class="badge bg-secondary ms-1">x${c.quantity}</span>
                    <span class="text-muted small ms-2">${t('lost {0}', lostAt)}</span>
                    ${c.jobNumber ? `<span class="badge text-bg-light border ms-2">${t('Job {0}', esc(c.jobNumber))}</span>` : ''}
                    ${c.notes ? `<span class="text-muted small ms-2">${esc(c.notes)}</span>` : ''}
                </div>
                ${_canWrite ? `
                <div class="d-flex gap-2 align-items-center flex-wrap">
                    <input type="text" id="found-notes-${c.id}" class="form-control form-control-sm"
                           style="width:140px" placeholder="${esc(t('Notes'))}">
                    <button class="btn btn-sm btn-outline-success"
                            onclick="handleMarkFound(${c.id})">
                        <i class="bi bi-check-circle me-1"></i>${t('Mark Found')}
                    </button>
                    <button class="btn btn-sm btn-outline-danger"
                            onclick="handleWriteOff(${c.id}, ${c.quantity})">
                        <i class="bi bi-trash me-1"></i>${t('Write off')}
                    </button>
                </div>` : ''}
            </div>
        </div>`;
    }).join('');
}

function showViewMode() {
    document.getElementById('modal-view-body').classList.remove('d-none');
    document.getElementById('modal-view-footer').classList.add('d-none');
}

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

// The whole number in a field, null while it is empty. Anything else is refused here, before something is sent: the browser
// reads "1,5" in a number field as empty.
function wholeNumber(id) {
    const el = document.getElementById(id), text = el.value.trim();
    if (el.validity.badInput || (text && !/^-?\d+$/.test(text))) throw t('Enter the quantity as a whole number.');
    return text ? Number(text) : null;
}
function idOrNull(value) { return Number(value) || null; }

async function apiPost(handler, data) {
    const token = document.getElementById('af-token').value;
    const body  = new URLSearchParams(data);
    let res;
    try {
        res = await apiFetch(`/Inventory?handler=${handler}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'RequestVerificationToken': token
            },
            body: body.toString()
        });
    } catch (msg) { return { success: false, error: msg }; }
    try { return await res.json(); } catch { return { success: false, error: t('Server error ({0})', res.status) }; }
}

function setLoading(show) {
    document.getElementById('modal-loading').classList.toggle('d-none', !show);
    if (show) document.getElementById('modal-content').classList.add('d-none');
}

let _alertTimer = null;
function showAlert(elId, msg, type) {
    const el = document.getElementById(elId);
    if (!el) return;
    clearTimeout(_alertTimer);
    el.className = `alert alert-${type} mb-3`;
    fillAlert(el, msg);
    if (type === 'success') _alertTimer = setTimeout(() => clearAlert(elId), 3000);
}

function clearAlert(elId) {
    const el = document.getElementById(elId);
    if (el) el.className = 'alert d-none mb-3';
}

// Briefly pulse a stat number to signal a change: green for an increase, red for a decrease.
function flashStat(elId, direction) {
    const el = document.getElementById(elId);
    if (!el) return;
    const cls = direction === 'up' ? 'stat-flash-up' : 'stat-flash-down';
    el.classList.remove('stat-flash-up', 'stat-flash-down');
    void el.offsetWidth; // force reflow so the animation restarts on repeat clicks
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 1000);
}

function esc(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Render an expiry date (yyyy-MM-dd) with a colour-coded badge when it is
// expired or expiring within 30 days, otherwise plain text.
function formatExpiry(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d)) return esc(dateStr);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const daysLeft = Math.round((d - today) / 86400000);
    const pretty = d.toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' });
    if (daysLeft < 0) {
        return `<span class="badge bg-danger">${t('Expired')}</span> <span class="text-muted small">${esc(pretty)}</span>`;
    }
    if (daysLeft <= 30) {
        return `<span class="badge bg-warning text-dark">${tn(daysLeft, 'Expires in {0} day', 'Expires in {0} days')}</span> <span class="text-muted small">${esc(pretty)}</span>`;
    }
    return esc(pretty);
}

// ── Edit item modal ───────────────────────────────────────────────────────────

// Each opening of the window has its number: an answer that belongs to an earlier one changes nothing in this one. The item
// can be saved and converted once its own data is in the form.
let _editOpening = 0, _editReady = false;

function setEditReady(ready) {
    _editReady = ready;
    document.getElementById('edit-save-btn').disabled = _editSaving || !ready;
}

async function openEditModal(id) {
    _editItemId = id;
    const opening = ++_editOpening;
    const el = document.getElementById('editItemModal');
    if (!_editModal) _editModal = new bootstrap.Modal(el);

    document.getElementById('edit-loading').classList.remove('d-none');
    document.getElementById('edit-form').classList.add('d-none');
    document.getElementById('edit-alert').classList.add('d-none');
    setEditReady(false);
    _editModal.show();

    try {
        const data = await apiGet('/api/inventory/form-data?item=' + id);
        if (opening !== _editOpening) return;
        populateEditForm(data);
        setEditReady(true);
        document.getElementById('edit-form').classList.remove('d-none');
    } catch (msg) {
        if (opening !== _editOpening) return;
        showEditAlert(typeof msg === 'string' ? msg : t('Failed to load item.'), 'danger');
    }
    document.getElementById('edit-loading').classList.add('d-none');
}

function populateEditForm(data) {
    const item = data.item;

    activateTab('edit-tab-general-btn');

    const typeDisplay = document.getElementById('edit-type-display');
    const isReusable = item.itemType === 'Reusable';
    const isKit = item.itemType === 'Kit';
    typeDisplay.innerHTML = isKit
        ? `<span class="badge bg-dark fs-6"><i class="bi bi-box-seam me-1"></i>${t('Kit')}</span>`
        : isReusable
            ? `<span class="badge bg-info fs-6"><i class="bi bi-arrow-repeat me-1"></i>${t('Reusable')}</span>`
            : `<span class="badge bg-secondary fs-6"><i class="bi bi-box me-1"></i>${t('Consumable')}</span>`;
    // Kits never convert to another type, so skip the convert affordance for them.
    if (isKit) {
        typeDisplay.innerHTML += `<p class="text-muted small mt-1 mb-0">${t('A kit is a bundle of other items; its type cannot be changed.')}</p>`;
    } else if (_canWrite) {
        const targetType = isReusable ? 'Consumable' : 'Reusable';
        const out  = isReusable ? outCount(item) : 0;
        const lost = isReusable ? (item.lostCount       || 0) : 0;
        const blocking = [];
        if (out  > 0) blocking.push(t('{0} checked out', out));
        if (item.inCheck) blocking.push(t('In check: {0}', item.inCheck));
        if (lost > 0) blocking.push(t('{0} lost', lost));
        if (blocking.length) {
            typeDisplay.innerHTML +=
                `<p class="text-muted small mt-1 mb-0">
                    <i class="bi bi-arrow-left-right me-1"></i>${t('Convert to {0} — check in all units first ({1})', t(targetType), blocking.join(', '))}
                 </p>`;
        } else {
            typeDisplay.innerHTML +=
                `<div class="mt-2"><button type="button" class="btn btn-sm btn-outline-secondary"
                         id="convert-type-btn" data-target-type="${targetType}"
                         onclick="handleConvertTypeClick()">
                     <i class="bi bi-arrow-left-right me-1"></i>${t('Convert to {0}', t(targetType))}
                 </button></div>`;
        }
    } else {
        typeDisplay.innerHTML += `<p class="text-muted small mt-1 mb-0">${t('Item type cannot be changed after creation.')}</p>`;
    }

    // Type-aware fields: reusables track a total pool; expiry only applies to consumables.
    // Kits hold no stock of their own, so they hide quantity and expiry entirely.
    document.getElementById('edit-quantity-label').textContent = isReusable ? t('Total Quantity') : t('In Stock');
    document.getElementById('edit-quantity-col').classList.toggle('d-none', isKit);
    document.getElementById('edit-expiry-col').classList.toggle('d-none', isReusable || isKit);
    if (isKit) document.getElementById('edit-kit-allow-partial').checked = !!item.allowPartial;    // saving sends it, also while the kits module is off

    // Safety context: for reusables, show what's currently out so the total isn't set
    // below outstanding checkouts by accident.
    const qtyHelp = document.getElementById('edit-quantity-help');
    if (isReusable) {
        const out  = outCount(item);
        const lost = item.lostCount || 0;
        qtyHelp.textContent = t('{0} checked out · {1} lost · {2} available', out, lost, item.availableQuantity)
            + (item.inCheck ? ' · ' + t('In check: {0}', item.inCheck) : '');
        qtyHelp.classList.remove('d-none');
    } else {
        qtyHelp.textContent = '';
        qtyHelp.classList.add('d-none');
    }

    // Reset product-match state; a fresh lookup during this edit will set it.
    const editMetaId = document.getElementById('edit-metadata-id');
    if (editMetaId) editMetaId.value = '';
    const editMatchBadge = document.getElementById('edit-match-badge');
    if (editMatchBadge) editMatchBadge.classList.add('d-none');

    document.getElementById('edit-name').value          = item.name || '';
    document.getElementById('edit-quantity').value      = item.quantity;
    _editOpeningQuantity = item.quantity;
    _editOpeningLocation = item.location || '';
    document.getElementById('edit-min-quantity').value  = item.minimumQuantity;
    document.getElementById('edit-sku').value           = item.sku || '';
    document.getElementById('edit-location').value      = item.location || '';
    document.getElementById('edit-expiry').value        = item.expiryDate || '';
    document.getElementById('edit-scan-warning').value  = item.scanWarning || '';
    document.getElementById('edit-description').value   = item.description || '';

    const locList = document.getElementById('edit-location-list');
    locList.innerHTML = (data.locations || []).map(l => `<option value="${esc(l)}"></option>`).join('');

    const catSel = document.getElementById('edit-category');
    catSel.innerHTML = `<option value="">${t('-- None --')}</option>` +
        (data.categories || []).map(c =>
            `<option value="${c.id}"${item.categoryId === c.id ? ' selected' : ''}${c.locationRequired ? ' data-location-required="true"' : ''}${c.numberTemplateId ? ` data-number-template="${c.numberTemplateId}"` : ''}>${esc(c.name)}</option>`
        ).join('');

    document.getElementById('edit-location-required').checked = !!item.locationRequired;
    document.getElementById('edit-location-required-wrap').classList.toggle('d-none', isKit);
    updateLocationRequired('edit');

    initEditCategoryWidget();
    _editTagInput = initTagInput('edit-tags', data.tags || [], item.tags || []);
    // Number templates module: an item without a SKU can get the next number of a template.
    _editOwnNumber = window.ownItemNumber
        ? ownItemNumber(document.getElementById('edit-own-number'), document.getElementById('edit-sku'), catSel, !!item.sku)
        : null;
    for (const part of itemParts) part.edit?.(item);
}

// Shows the star when the item or its category needs a location. Kits hide the checkbox and never need one.
function updateLocationRequired(prefix) {
    const isKit = document.getElementById(`${prefix}-location-required-wrap`).classList.contains('d-none');
    const category = document.getElementById(`${prefix}-category`).selectedOptions[0];
    const required = !isKit && (document.getElementById(`${prefix}-location-required`).checked
        || !!category?.dataset.locationRequired);
    document.getElementById(`${prefix}-location-star`).classList.toggle('d-none', !required);
    document.getElementById(`${prefix}-location`).required = required;
}

function initEditCategoryWidget() {
    const swatchContainer = document.getElementById('edit-new-cat-swatches');
    if (!swatchContainer.dataset.built) {
        swatchContainer.dataset.built = '1';
        const none = `<button type="button" class="swatch-btn" data-color="" title="${esc(t('None'))}" style="width:28px;height:28px;border-radius:4px;background:#f8f9fa;border:2px solid #dee2e6;"></button>`;
        const swatches = _SWATCH_COLORS.map(c =>
            `<button type="button" class="swatch-btn" data-color="${c}" title="${c}" style="width:28px;height:28px;border-radius:4px;background:${c};border:2px solid transparent;"></button>`
        ).join('');
        swatchContainer.innerHTML = none + swatches;

        const colorInput = document.getElementById('edit-new-cat-color');
        swatchContainer.querySelectorAll('.swatch-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const color = btn.dataset.color || '';
                colorInput.value = color;
                swatchContainer.querySelectorAll('.swatch-btn').forEach(b => {
                    const match = (b.dataset.color || '') === color;
                    b.style.border = match ? '2px solid #000' : '2px solid transparent';
                    if (b.dataset.color === '') b.style.border = match ? '2px solid #000' : '2px solid #dee2e6';
                });
            });
        });
    }

    const toggleBtn  = document.getElementById('edit-new-cat-btn');
    const form       = document.getElementById('edit-new-cat-form');
    const cancelBtn  = document.getElementById('edit-new-cat-cancel');
    const saveBtn    = document.getElementById('edit-new-cat-save');
    const nameInput  = document.getElementById('edit-new-cat-name');
    const colorInput = document.getElementById('edit-new-cat-color');
    const errorEl    = document.getElementById('edit-new-cat-error');
    const select     = document.getElementById('edit-category');

    function resetCatForm() {
        form.classList.add('d-none');
        nameInput.value = '';
        colorInput.value = '';
        errorEl.classList.add('d-none');
        swatchContainer.querySelectorAll('.swatch-btn').forEach(s => {
            s.style.border = s.dataset.color === '' ? '2px solid #dee2e6' : '2px solid transparent';
        });
    }

    const newToggle = toggleBtn.cloneNode(true);
    toggleBtn.replaceWith(newToggle);
    const newCancel = cancelBtn.cloneNode(true);
    cancelBtn.replaceWith(newCancel);
    const newSave = saveBtn.cloneNode(true);
    saveBtn.replaceWith(newSave);

    newToggle.addEventListener('click', () => {
        form.classList.toggle('d-none');
        if (!form.classList.contains('d-none')) nameInput.focus();
    });
    newCancel.addEventListener('click', resetCatForm);
    nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); newSave.click(); } });

    newSave.addEventListener('click', async () => {
        if (newSave.disabled) return;    // is being sent
        const name = nameInput.value.trim();
        if (!name) { errorEl.textContent = t('Name is required.'); errorEl.classList.remove('d-none'); return; }
        newSave.disabled = true;
        errorEl.classList.add('d-none');
        try {
            const cat = await (await apiSend('/api/inventory/categories', { name, color: colorInput.value })).json();
            select.appendChild(new Option(cat.name, cat.id, true, true));
            select.value = cat.id;
            updateLocationRequired('edit');
            resetCatForm();
        } catch (msg) {
            errorEl.textContent = typeof msg === 'string' ? msg : t('Failed to create category.');
            errorEl.classList.remove('d-none');
        } finally {
            newSave.disabled = false;
        }
    });
}

// Waits for the edit modal to fully close, then reopens the refreshed view so the two never stack. The list is loaded again
// when that one closes. If the window was opened again in the meantime, it stays and only a note is shown.
function showSavedItem(opening) {
    if (opening !== _editOpening) { showToast(t('Changes saved.'), 'success'); return; }
    setEditReady(false);
    document.getElementById('editItemModal').addEventListener('hidden.bs.modal', () => {
        openItemModal(_editItemId);
        _needsReload = true;
    }, { once: true });
    _needsReload = false;    // or closing the edit window would load the list now
    _editModal.hide();
}

// Saving and converting run once at a time, whatever calls them. Once done, their buttons stay off until the window is
// opened again: a second conversion would turn the item back.
let _editSaving = false, _converting = false;

async function saveEditItem() {
    if (_editSaving || !_editReady) return;

    const name = document.getElementById('edit-name').value.trim();
    if (!name) { showEditAlert(t('Name is required.'), 'danger'); return; }
    const opening = _editOpening;
    _editSaving = true;
    setEditReady(true);
    document.getElementById('edit-alert').classList.add('d-none');

    try {
        const res = await apiFetch('/api/inventory/edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id:                _editItemId,
                name,
                quantity:          wholeNumber('edit-quantity'),
                openingQuantity:   _editOpeningQuantity,
                openingLocation:   _editOpeningLocation,
                minimumQuantity:   wholeNumber('edit-min-quantity'),
                sku:               document.getElementById('edit-sku').value.trim(),
                location:          document.getElementById('edit-location').value.trim(),
                locationRequired:  document.getElementById('edit-location-required').checked,
                categoryId:        idOrNull(document.getElementById('edit-category').value),
                expiryDate:        document.getElementById('edit-expiry').value,
                scanWarning:       document.getElementById('edit-scan-warning').value.trim(),
                description:       document.getElementById('edit-description').value.trim(),
                selectedMetadataId: idOrNull(document.getElementById('edit-metadata-id').value),
                tags:              _editTagInput ? _editTagInput.getTags().join(',') : '',
                allowPartial:      document.getElementById('edit-kit-allow-partial').checked,
                numberTemplateId:  _editOwnNumber ? idOrNull(_editOwnNumber.templateId()) : null
            })
        });
        if (res.status === 409) {
            // The message names the new stock, so saving again is a decision made with that number.
            const changed = await res.json();
            if (opening === _editOpening) _editOpeningQuantity = changed.currentQuantity;
            throw changed.error;
        }
        await throwIfFailed(res);
        const data = await res.json();
        if (data.ownNumber) showToast(t('The item got the number {0}.', data.ownNumber), 'success');
        else if (data.keptNumber) showToast(t('The item already had the number {0} and keeps it.', data.keptNumber), 'warning');
        showSavedItem(opening);
    } catch (msg) {
        editRefused(opening, name, typeof msg === 'string' ? msg : t('Save failed.'));
    } finally {
        _editSaving = false;
        setEditReady(_editReady);
    }
}

// The reason is shown in the window it belongs to; if that one was opened again, in a note with the item's name.
function editRefused(opening, name, msg) {
    if (opening === _editOpening) showEditAlert(msg, 'danger');
    else showToast(`${name}: ${msg}`, 'danger');
}

function showEditAlert(msg, type) {
    const el = document.getElementById('edit-alert');
    el.className = `alert alert-${type} mb-3`;
    fillAlert(el, msg);
    el.scrollIntoView({ block: 'nearest' });
}

// ── Convert item type ─────────────────────────────────────────────────────────

function handleConvertTypeClick() {
    const btn = document.getElementById('convert-type-btn');
    if (!btn) return;
    if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.classList.remove('btn-outline-secondary');
        btn.classList.add('btn-danger');
        btn.innerHTML = `<i class="bi bi-exclamation-triangle me-1"></i>${t('Confirm convert to {0}?', t(btn.dataset.targetType))}`;
        btn._resetTimer = setTimeout(() => {
            btn.dataset.armed = '';
            btn.classList.remove('btn-danger');
            btn.classList.add('btn-outline-secondary');
            btn.innerHTML = `<i class="bi bi-arrow-left-right me-1"></i>${t('Convert to {0}', t(btn.dataset.targetType))}`;
        }, 4000);
        return;
    }
    clearTimeout(btn._resetTimer);
    doConvertType();
}

async function doConvertType() {
    const btn = document.getElementById('convert-type-btn');
    if (_converting || !_editReady || (btn && btn.disabled)) return;
    const opening = _editOpening, name = document.getElementById('edit-name').value.trim();
    _converting = true;
    if (btn) btn.disabled = true;
    try {
        await apiSend('/api/inventory/convert', { id: _editItemId });
        showSavedItem(opening);
    } catch (msg) {
        editRefused(opening, name, typeof msg === 'string' ? msg : t('Conversion failed.'));
        if (btn) {
            btn.disabled = false;
            btn.dataset.armed = '';
            btn.classList.remove('btn-danger');
            btn.classList.add('btn-outline-secondary');
            btn.innerHTML = `<i class="bi bi-arrow-left-right me-1"></i>${t('Convert to {0}', t(btn.dataset.targetType))}`;
        }
    } finally { _converting = false; }
}

// Show/hide a nav-tab list item by id. The tabs of the modules are hidden in the page; the parts show them.
function setTabVisible(tabItemId, visible) {
    const el = document.getElementById(tabItemId);
    if (el) el.classList.toggle('d-none', !visible);
}

// Reset a tabbed modal to its first (General) tab so a reopened modal never
// lands on a tab that is now hidden.
function activateTab(btnId) {
    const btn = document.getElementById(btnId);
    if (btn && window.bootstrap && bootstrap.Tab) {
        bootstrap.Tab.getOrCreateInstance(btn).show();
    }
}
