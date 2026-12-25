/* The view of an item, in its window or in the panel beside the list (item-panel.js, which comes after this file). What is booked in
   it is in inventory-book.js, the edit window in inventory-edit.js: both come before this file and are used by it, and they use its
   state and its helpers (showAlert, esc, the tabs). */

// The parts of the modules in both windows, one for each that is on: { module, view(status), edit(item), beforeSave() }, kits with
// pieces of its actions as well (populateKitView, handleKitCheckin in inventory-book.js). beforeSave is for a part that saves by
// itself: saving the item waits for it, and what it throws is shown and stops the save (inventory-edit.js). Their scripts, item-<module>.js in the folder of
// the module, come after this one, and the page has them only while the module is on. So nothing here or in inventory-book.js and
// inventory-edit.js may name a function of theirs.
const itemParts = [];
const kitsPart = () => itemParts.find(part => part.module === 'kits');

let _currentItemId = null;    // null while the window is closed or the panel empty
let _needsReload = false;    // something was booked in the window since the page was loaded, for whichever item
let _itemReady = Promise.resolve();    // when the item opened last is read
let _currentUnit = null;    // the piece with a serial number the open item was scanned as (#10, item-units.js)
let _editNext = null;    // the item to edit once the view window has closed
let _detailModal = null;
let _canWrite = false;   // Admin and Manager
let _canBook = false;    // and Staff: hand out, take back, use
let _currentItemData = null;
let _allOut = false;     // all checkouts of the item are shown, not only the first ones

document.addEventListener('DOMContentLoaded', () => {
    const el = itemView.el;
    if (el) {
        _canWrite = el.dataset.canWrite === '1';
        _canBook = el.dataset.canBook === '1';
        if (_canBook) {
            holdDoubleClicks();
            holdScans(el);
            clientField(document.getElementById('co-by'), document.getElementById('co-client-id'), document.getElementById('co-client-dd'),
                { failed: message => showAlert('modal-alert', message, 'danger') });
            _forClient = clientPick(document.getElementById('adjust-for'), { button: 'btn btn-link p-0', bar: 'mb-0 py-2 px-3', ask: 'il-join', input: 'form-control', close: 'btn il-btn il-btn-sq' },
                { changed() {}, failed: message => showAlert('modal-alert', message, 'danger') });
            bookForm(document.getElementById('co-form'), handleCheckOut);
            bookForm(document.getElementById('adjust-form'), handleConsume);
        }
        el.addEventListener('click', e => {
            const button = e.target.closest('[data-step]');
            if (!button) return;
            const field = button.parentElement.querySelector('input');
            field.value = Math.max(1, (parseInt(field.value) || 0) + Number(button.dataset.step));
            field.dispatchEvent(new Event('input', { bubbles: true }));    // counts as typed
        });
        const editor = document.getElementById('editItemModal');
        if (itemView.inPanel) {
            // Saved or not: what is in a kit, its cost and its maintenance are changed at once in the edit window
            editor?.addEventListener('hidden.bs.modal', () => { itemView.changed(_editItemId); if (_editItemId === _currentItemId) refreshModal(); });
            return;
        }
        _detailModal = new bootstrap.Modal(el);
        // Close -> reload if data changed
        const reload = () => { if (_needsReload) reloadPage(t('Changes saved.')); };
        // Bootstrap opens the window again before it says that it was closed. By then it belongs to the next item
        let isLeft = false;
        el.addEventListener('hide.bs.modal', () => { isLeft = true; });
        el.addEventListener('show.bs.modal', () => { isLeft = false; _editNext = null; });
        // On the way to the edit window the reload waits until that one closes
        el.addEventListener('hidden.bs.modal', () => {
            if (!isLeft) return;
            const id = _editNext;
            _editNext = null;
            _currentItemId = null;    // an answer that comes now has no window to say so in
            if (id) openEditModal(id); else reload();
        });
        editor?.addEventListener('hidden.bs.modal', reload);
    }
});

// how: { wait: ms before the item is read, for who goes on through the list, isStep: item-panel.js, unit: the piece of it that was scanned }
function openItemModal(id, how) {
    return _itemReady = openItem(id, how);
}
async function openItem(id, how = {}) {
    // The same item again: what is typed for it stays
    if (id === _currentItemId && how.unit) _currentUnit = how.unit;
    if (id === _currentItemId && _currentItemData?.id === id) {
        // Scanned again, perhaps another piece of it: what the last booking said is not about this one
        if (document.getElementById('modal-alert').classList.contains('alert-success')) clearAlert('modal-alert');
        window.itemUnits?.scanned(_currentItemData); itemView.show(id, how); await refreshModal(); return;
    }
    if (id !== _currentItemId && !itemView.mayLeave(() => openItemModal(id, how), id)) return;
    if (id !== _currentItemId) _currentUnit = how.unit ?? null;
    _currentItemId = id;
    _currentItemData = null;
    _allOut = false;
    clearJobNumber('co-job');
    clearJobNumber('adjust-job');
    // Nothing of the item before: neither its message, its name and its buttons nor what was typed for it
    clearAlert('modal-alert');
    document.getElementById('modal-item-name').textContent = window.inventoryList?.name(id) || t('Loading...');
    ['modal-image-col', 'modal-info-col', 'btn-switch-edit', 'btn-delete-item'].forEach(id => document.getElementById(id)?.classList.add('d-none'));
    // The fields are missing for a Viewer, the maintenance while its module is off
    ['active-checkouts-list', 'lost-checkouts-list', 'actions-kit', 'modal-maintenance-actions'].forEach(id => document.getElementById(id)?.replaceChildren());
    Object.entries({ 'co-qty': '1', 'adjust-qty': '1', 'co-notes': '', 'adjust-notes': '', 'co-by': '', 'co-client-id': '', 'co-unit': '', 'co-serial': '' }).forEach(([id, value]) => {
        const field = document.getElementById(id);
        if (field) field.value = value;
    });
    ['co-client-dd', 'co-client-err'].forEach(id => document.getElementById(id)?.classList.add('d-none'));
    _forClient?.release();

    setLoading(true);

    itemView.show(id, how);
    if (how.wait) {
        await new Promise(resolve => { setTimeout(resolve, how.wait); });
        if (id !== _currentItemId) return;
    }
    await refreshModal();
}

let _reading = 0;
// Reads the item that is open and shows it. An answer that comes after another item was opened, or after a later one, is left out.
async function refreshModal() {
    const id = _currentItemId, mine = ++_reading;
    if (id === null) return;
    const isLate = () => id !== _currentItemId || mine !== _reading;
    try {
        const res = await fetch(`/api/inventory/item/${id}`);
        if (res.status === 404 && !isLate()) { setLoading(false); itemView.gone(id); return; }
        if (!res.ok) throw new Error('Failed to load item');
        const status = await res.json();
        if (isLate()) return;
        populateView(status);
        setLoading(false);
        keepCursor();
    } catch (e) {
        if (isLate()) return;
        showAlert('modal-alert', t('Failed to load item details.'), 'danger');
        setLoading(false);
    }
}

// The button just pressed can be gone. The window or the panel then takes the cursor, or Escape would no longer lead out of it.
function keepCursor() {
    const el = itemView.el, at = document.activeElement;
    if ((!at || at === document.body || at.checkVisibility && el.contains(at) && !at.checkVisibility()) && itemView.takesCursor()) el.focus({ preventScroll: true });
}

// Draws a part of the window anew: what is typed in its fields and the cursor stay.
function redraw(el, markup) {
    const typed = [...el.querySelectorAll('input[id]')].map(field => [field.id, field.value]), at = document.activeElement?.id;
    el.innerHTML = markup;
    for (const [id, value] of typed) {
        const field = document.getElementById(id);
        if (!field) continue;
        field.value = value;
        if (id === at) field.focus();
    }
}

const TYPES = { Reusable: 'bi-arrow-repeat', Consumable: 'bi-box', Kit: 'bi-box-seam' };

function populateView(s) {
    const isSame = _currentItemData?.id === s.id;
    _currentItemData = s;
    if (!isSame) activateTab('view-tab-general-btn');
    showHead(s);
    showWarnings(s);
    showStock(s);
    showDetails(s);

    // Actions - one section per item type.
    const isReusable = s.itemType === 'Reusable', isKit = s.itemType === 'Kit';
    document.getElementById('actions-reusable').classList.toggle('d-none', !isReusable);
    document.getElementById('actions-consumable').classList.toggle('d-none', isReusable || isKit || !_canBook);
    document.getElementById('actions-kit').classList.toggle('d-none', !isKit);

    if (isReusable) {
        document.getElementById('co-form')?.classList.toggle('d-none', s.availableQuantity <= 0);
        document.getElementById('co-none')?.classList.toggle('d-none', s.availableQuantity > 0);
        buildActiveCheckouts(s.activeCheckouts || []);
        buildLostCheckouts(s.lostCheckouts || []);
    }
    if (isKit) {
        populateKitView(s);
    }
    for (const part of itemParts) part.view?.(s);
    if (!isSame) keptClient.fill(true);
    window.deskKeys?.viewed(s);

    document.getElementById('modal-content').classList.remove('d-none');
}

const categoryPill = s => `<span class="badge rounded-pill" style="background:${esc(s.categoryColor || '#6c757d')}">${esc(s.categoryName)}</span>`;
const tagPills = s => (s.tags || []).map(tag => window.tagPillHtml(tag.name)).join('');

// The picture, the name and the line below it
function showHead(s) {
    document.getElementById('modal-item-name').textContent = s.name;
    document.getElementById('modal-type-badge').innerHTML = `<i class="bi ${TYPES[s.itemType]}"></i>${t(s.itemType)}`;
    // For kits the "stock" is how many whole kits can be built (availableQuantity).
    const badge = document.getElementById('modal-stock-badge'), isEmpty = inStock(s) <= 0;
    badge.className = `il-st ${isEmpty ? 'il-st-bad' : s.isLowStock ? 'il-st-warn' : 'd-none'}`;
    badge.innerHTML = `<i class="bi bi-exclamation-triangle"></i>${isEmpty ? t('Out of Stock') : t('Low Stock')}`;
    document.getElementById('item-line').innerHTML = `<span class="fw-semibold"><i class="bi bi-geo-alt"></i>${esc(placeText(s) || '-')}</span>` +
        (s.categoryName ? categoryPill(s) : '') + (s.sku ? `<span>${esc(s.sku)}</span>` : '') + tagPills(s);
    document.getElementById('modal-info-col').classList.remove('d-none');

    const isLookupOn = !!(window.modules && window.modules.lookup), hasPicture = isLookupOn && !!s.metadataImageUrl;
    if (hasPicture) document.getElementById('modal-item-image').src = s.metadataImageUrl;
    document.getElementById('modal-image-col').classList.toggle('d-none', !hasPicture);
    // A product without a picture can have details all the same
    const hasDetails = hasPicture || isLookupOn && !!(s.metadataBrand || s.metadataCategory || s.metadataDescription);
    document.getElementById('item-product').classList.toggle('d-none', !hasDetails);

    if (_canWrite) {
        const edit = document.getElementById('btn-switch-edit');
        edit.onclick = function (e) {
            e.preventDefault();
            itemView.edit(s.id);
        };
        edit.classList.remove('d-none');
        // Only where the window that asks first is (confirmDelete, inventory-list.js)
        const remove = document.getElementById('btn-delete-item');
        if (remove) {
            Object.assign(remove.dataset, { itemId: s.id, itemName: s.name });
            remove.classList.remove('d-none');
        }
    }
}

// The warnings the window knows itself; those of maintenance and safety data come from the parts of these modules
function showWarnings(s) {
    document.getElementById('modal-warning-text').textContent = s.scanWarning || '';
    document.getElementById('modal-warning-banner').classList.toggle('d-none', !s.scanWarning);
    const left = s.itemType !== 'Reusable' && s.expiryDate ? daysLeft(s.expiryDate) : NaN, banner = document.getElementById('modal-expiry-banner');
    banner.className = `il-note ${left < 0 ? 'il-note-alarm' : left <= 30 ? '' : 'd-none'}`;
    banner.innerHTML = left <= 30 ? `<div>${formatExpiry(s.expiryDate)}</div>` : '';
}

// What is there to be handed out or used
const inStock = s => (s.itemType === 'Consumable' ? s.quantity : s.availableQuantity);

// The bar and the numbers. A consumable has one number, "In Stock", a kit how many whole ones its items give.
function showStock(s) {
    const isReusable = s.itemType === 'Reusable', isKit = s.itemType === 'Kit';
    const bar = document.getElementById('modal-level');
    bar.innerHTML = isReusable ? levelHtml(s) : '';
    document.getElementById('modal-stats').classList.toggle('il-figs-level', bar.innerHTML !== '');
    document.getElementById('modal-stat-qty-label').textContent = isReusable ? t('Total') : isKit ? t('Kits Available') : t('In Stock');
    const numbers = { qty: isKit ? s.buildableQuantity : s.quantity, min: s.minimumQuantity, available: s.availableQuantity, out: outCount(s),
        check: s.inCheck || 0, inst: s.installed || 0, maint: s.outForMaintenanceCount, lost: s.lostCount };
    for (const [name, number] of Object.entries(numbers)) {
        const col = document.getElementById(`stat-${name}-col`);
        document.getElementById('modal-stat-' + name).textContent = number;
        col.classList.toggle('il-figs-none', number === 0);
        const isShown = name === 'qty' || name === 'min' || isReusable && (number > 0 || !['check', 'inst', 'maint'].includes(name));
        col.classList.toggle('d-none', !isShown);
    }
    document.getElementById('modal-stat-lost').classList.toggle('text-danger', s.lostCount > 0);

    // The number that counts has the colour of the stock; that of a consumable only when it is low
    const headline = document.getElementById(isReusable ? 'modal-stat-available' : 'modal-stat-qty');
    document.getElementById('modal-stat-qty').classList.remove('text-success', 'text-warning', 'text-danger');
    headline.classList.remove('text-success', 'text-warning', 'text-danger');
    if (inStock(s) <= 0) headline.classList.add('text-danger');
    else if (s.isLowStock) headline.classList.add('text-warning');
    else if (isReusable || isKit) headline.classList.add('text-success');
}

function showDetails(s) {
    const show = (value, ...ids) => ids.forEach(id => document.getElementById(id).classList.toggle('d-none', !value));
    document.getElementById('modal-detail-sku').textContent = s.sku || '-';
    document.getElementById('modal-detail-location').textContent = placeText(s) || '-';
    document.getElementById('modal-detail-category').innerHTML = s.categoryName ? categoryPill(s) : '';
    show(s.categoryName, 'lbl-category', 'modal-detail-category');
    const expiry = s.itemType !== 'Reusable' && s.expiryDate;    // a consumable concern
    document.getElementById('modal-detail-expiry').innerHTML = expiry ? formatExpiry(expiry) : '';
    show(expiry, 'lbl-expiry', 'modal-detail-expiry');
    document.getElementById('modal-detail-tags').innerHTML = tagPills(s);
    show(s.tags?.length, 'modal-tags-block');
    document.getElementById('modal-detail-desc').textContent = s.description || '';
    show(s.description, 'modal-desc-block');
}

// One checkout: who has how many since when, with the controls of the role. All texts are escaped here, controls are markup.
// record: the Id of one in a machine, which takeOut (parts-card.js) asks below
function outRow({ who, quantity, when, jobNumber, notes, serial, record }, extra = '', controls = '') {
    const row = controls && `<div class="il-out-do">${controls}</div>`, isBeside = !extra && !controls.includes('<input');
    return `<div class="il-out"${record ? ` data-record="${record}"` : ''}>
        <div class="il-out-say"><p><b>${esc(who)}</b> <span>${serial ? esc(serial) : `x${quantity}`}</span> <span class="text-muted">${esc(when)}</span>
            ${jobNumber ? `<span class="text-muted">${t('Job {0}', esc(jobNumber))}</span>` : ''}
            ${notes ? `<span class="text-muted">${esc(notes)}</span>` : ''}</p>${isBeside ? row : extra}</div>
        ${isBeside ? '' : row}
    </div>`;
}

// The first three; from four on a button shows them all
function outRows(rows) {
    if (_allOut || rows.length < 4) return rows.join('');
    return rows.map((row, i) => (i < 3 ? row : row.replace('class="il-out"', 'class="il-out d-none"'))).join('') +
        `<button type="button" class="btn btn-link px-0" onclick="showAllOut(this)">${t('Show all {0}', rows.length)}</button>`;
}
window.showAllOut = function (button) {
    _allOut = true;
    const rows = [...button.parentElement.querySelectorAll('.il-out.d-none')];
    rows.forEach(row => row.classList.remove('d-none'));
    button.remove();
    (rows[0]?.querySelector('button') || itemView.el).focus();
};

const noteField = id => `<input type="text" id="${id}" class="form-control" placeholder="${esc(t('Notes'))}" aria-label="${esc(t('Notes'))}">`;

// Pieces in machines (#11) come after people and check, under a heading of their own. A row is one record, as it is booked
function buildActiveCheckouts(checkouts) {
    const row = c => {
        const daysOut = Math.floor((Date.now() - new Date(c.checkedOutAt)) / 86400000);
        const when = daysOut === 0 ? t('today') : tn(daysOut, '{0} day ago', '{0} days ago');
        return outRow({ who: holderText(c), when, quantity: c.quantity, jobNumber: c.jobNumber, notes: c.notes, serial: serialText(c), record: c.installed && c.id },
            _canWrite ? `<button type="button" class="btn btn-link il-link-risk" onclick="handleMarkLost(${c.id})">${t('Mark Lost')}</button>` : '',
            _canBook ? `${c.installed && c.quantity > 1 ? '' : noteField('ci-notes-' + c.id)}
                <button type="button" class="btn il-btn" onclick="handleCheckIn(${c.id}, ${!!c.check})"><i class="bi bi-box-arrow-in-down"></i>${returnText(c)}</button>` : '');
    };
    const installed = checkouts.filter(c => c.installed), others = checkouts.filter(c => !c.installed);
    redraw(document.getElementById('active-checkouts-list'), (others.length ? outRows(others.map(row)) : `<p class="text-muted mt-2">${t('No active checkouts.')}</p>`) +
        (installed.length ? `<h3 class="mt-3">${t('Installed')}</h3><div data-installed>${outRows(installed.map(row))}</div>` : ''));
}

function buildLostCheckouts(checkouts) {
    document.getElementById('lost-checkouts-section').classList.toggle('d-none', !checkouts.length);
    redraw(document.getElementById('lost-checkouts-list'), checkouts.map(c => {
        const when = c.checkedInAt ? t('lost {0}', window.fmtUtc(c.checkedInAt, 'date')) : '';    // imported data may have no day
        return outRow({ who: holderText(c), when, quantity: c.quantity, jobNumber: c.jobNumber, notes: c.notes, serial: serialText(c) },
            _canWrite ? `<button type="button" class="btn btn-link il-link-risk" onclick="handleWriteOff(${c.id}, ${c.quantity})">${t('Write off')}</button>` : '',
            _canWrite ? `${noteField('found-notes-' + c.id)}
                <button type="button" class="btn il-btn" onclick="handleMarkFound(${c.id})"><i class="bi bi-check-circle"></i>${t('Mark Found')}</button>` : '');
    }).join(''));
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

// What it says stays until the next booking, scan or item. Gone by itself, it moved every button below it up
function showAlert(elId, msg, type) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.className = `alert alert-${type}`;
    fillAlert(el, msg);
}

function clearAlert(elId) {
    const el = document.getElementById(elId);
    if (el) el.className = 'alert d-none';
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

// Whole days from today to a date (yyyy-MM-dd), below 0 in the past; NaN when it is none
function daysLeft(dateStr) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.round((new Date(dateStr + 'T00:00:00') - today) / 86400000);
}

// An expiry date, with its state when it is expired or expires within 30 days
function formatExpiry(dateStr) {
    const left = daysLeft(dateStr);
    if (isNaN(left)) return esc(dateStr);
    const pretty = esc(new Date(dateStr + 'T00:00:00').toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' }));
    if (left > 30) return pretty;
    return left < 0 ? `<span class="il-st il-st-bad"><i class="bi bi-calendar-x"></i>${t('Expired')}</span> <span class="text-muted">${pretty}</span>`
        : `<span class="il-st il-st-warn"><i class="bi bi-clock-history"></i>${tn(left, 'Expires in {0} day', 'Expires in {0} days')}</span> <span class="text-muted">${pretty}</span>`;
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
