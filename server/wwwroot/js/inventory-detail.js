/* The window of an item. What is booked in it is in inventory-book.js, the edit window in inventory-edit.js: both come before this
   file and are used by it, and they use its state and its helpers (showAlert, esc, the tabs). */

// The parts of the modules in both windows, one for each that is on: { module, view(status), edit(item) }, kits with pieces of
// its actions as well (populateKitView, handleKitCheckin in inventory-book.js). Their scripts, item-<module>.js in the folder of
// the module, come after this one, and the page has them only while the module is on. So nothing here or in inventory-book.js and
// inventory-edit.js may name a function of theirs.
const itemParts = [];
const kitsPart = () => itemParts.find(part => part.module === 'kits');

let _currentItemId = null;
let _needsReload = false;
let _editNext = null;    // the item to edit once the view window has closed
let _detailModal = null;
let _canWrite = false;
let _currentItemData = null;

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
