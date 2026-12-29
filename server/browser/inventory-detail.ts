/* The view of an item, in its window or in the panel beside the list (item-panel.js, which comes after this file). What is booked in
   it is in inventory-book.js, the edit window in inventory-edit.js: both come before this file and are used by it, and they use its
   state and its helpers (showAlert, esc, the tabs). */

// The parts of the modules in both windows, one for each that is on: { module, view(status), edit(item), beforeSave() }, kits with
// pieces of its actions as well (populateKitView, handleKitCheckin in inventory-book.js). beforeSave is for a part that saves by
// itself: saving the item waits for it, and what it throws is shown and stops the save (inventory-edit.js). Their scripts, item-<module>.js in the folder of
// the module, come after this one, and the page has them only while the module is on. So nothing here or in inventory-book.js and
// inventory-edit.js may name a function of theirs.
const itemParts: ItemPart[] = [];
const kitsPart = () => itemParts.find(part => part.module === 'kits');

let _currentItemId: number | null = null;    // null while the window is closed or the panel empty
let _needsReload = false;    // something was booked in the window since the page was loaded, for whichever item
let _itemReady = Promise.resolve();    // when the item opened last is read
let _currentUnit: { id: number; serialNumber?: string } | null = null;    // the piece with a serial number the open item was scanned as (#10, item-units.js)
let _editNext: number | null = null;    // the item to edit once the view window has closed
let _detailModal: BootstrapPart | null = null;    // the frame, unless that is the panel
let _canWrite = false;   // Admin and Manager
let _canBook = false;    // and Staff: hand out, take back, use
let _currentItemData: ItemDetails | null = null;    // null until the item is read
let _allOut = false;     // all checkouts of the item are shown, not only the first ones

document.addEventListener('DOMContentLoaded', setupView);

function setupView() {
    const frame = itemView.el;
    if (!frame) return;
    const { canWrite, canBook } = frame.dataset;
    _canWrite = canWrite === '1';
    _canBook = canBook === '1';
    if (_canBook) setupBooking(frame);
    frame.addEventListener('click', stepNumber);
    if (itemView.inPanel) setupBesideList(); else setupWindow(frame);
}

function setupBooking(frame: HTMLElement) {
    const byId = <Kind extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as Kind;
    const failed = (message: string) => showAlert('modal-alert', message, 'danger');
    holdDoubleClicks();
    holdScans(frame);
    clientField(byId('co-by'), byId('co-client-id'), byId('co-client-dd'), { failed });
    _forClient = clientPick(byId('adjust-for'), { button: 'btn btn-link p-0', bar: 'mb-0 py-2 px-3', ask: 'il-join', input: 'form-control', close: 'btn il-btn il-btn-sq' }, { changed() {}, failed });
    bookForm(byId<HTMLFormElement>('co-form'), handleCheckOut);
    // What is agreed with the client (#461), while the module is on
    const service = document.getElementById('co-service') as HTMLSelectElement | null;
    if (service) window.servicePick?.add(service, () => Number(byId('co-client-id').value) || null, { scan: code => deskTake(code) });
    bookForm(byId<HTMLFormElement>('adjust-form'), handleConsume);
}

// The buttons - and + beside a number
function stepNumber(e: Event) {
    const button = (e.target as Element).closest<HTMLElement>('[data-step]');
    if (!button) return;
    const field = button.parentElement!.querySelector('input')!;
    field.value = String(Math.max(1, (parseInt(field.value) || 0) + Number(button.dataset.step)));
    field.dispatchEvent(new Event('input', { bubbles: true }));    // counts as typed
}

// Saved or not: what is in a kit, its cost and its maintenance are changed at once in the edit window
function setupBesideList() {
    document.getElementById('editItemModal')?.addEventListener('hidden.bs.modal', () => {
        window.inventoryList?.read(_editItemId!);
        if (_editItemId === _currentItemId) refreshModal();
    });
}

// The window: when it closes after a booking the page behind it is loaded again, but on the way to the edit window only when that one closes
function setupWindow(frame: HTMLElement) {
    // While the edit window is still being saved a new page would cut that off: showSavedItem loads it afterwards
    const reload = () => { if (_needsReload && !_editSaving) reloadPage!(t('Changes saved.')); };
    // Bootstrap opens the window again before it says that it was closed. By then it belongs to the next item
    let isLeft = false;
    _detailModal = new bootstrap.Modal(frame);
    frame.addEventListener('hide.bs.modal', () => { isLeft = true; });
    frame.addEventListener('show.bs.modal', () => { isLeft = false; _editNext = null; });
    frame.addEventListener('hidden.bs.modal', () => {
        if (!isLeft) return;
        const next = _editNext;
        _currentItemId = _editNext = null;    // an answer that comes now has no window to say so in
        if (next) openEditModal(next); else reload();
    });
    document.getElementById('editItemModal')?.addEventListener('hidden.bs.modal', reload);
}

// how: { wait: ms before the item is read, for who goes on through the list, isStep: item-panel.js, unit: the piece of it that was scanned }
function openItemModal(id: number, how?: ItemOpening) {
    return _itemReady = openItem(id, how);
}
async function openItem(id: number, how: ItemOpening = {}): Promise<void> {
    const isSame = id === _currentItemId;
    // The same item again: what is typed for it stays
    if (isSame && how.unit) _currentUnit = how.unit;
    if (isSame && _currentItemData?.id === id) {
        // Scanned again, perhaps another piece of it: what the last booking said is not about this one
        if (document.getElementById('modal-alert')!.classList.contains('alert-success')) clearAlert('modal-alert');
        window.itemUnits?.scanned(_currentItemData);
        itemView.show(id, how);
        return refreshModal();
    }
    if (!isSame) {
        if (!itemView.mayLeave(() => openItemModal(id, how), id)) return;
        _currentUnit = how.unit ?? null;
    }
    [_currentItemId, _currentItemData, _allOut] = [id, null, false];
    emptyView(window.inventoryList?.name(id) || t('Loading...'));
    itemView.show(id, how);
    if (how.wait) {
        await new Promise(resolve => { setTimeout(resolve, how.wait); });
        if (id !== _currentItemId) return;
    }
    return refreshModal();
}

// Nothing of the item before stays: neither its message, its name and its buttons nor what was typed for it. Bars stand in for the next one
const FORMS_EMPTY = { 'co-qty': '1', 'adjust-qty': '1', 'co-notes': '', 'adjust-notes': '', 'co-by': '', 'co-client-id': '', 'co-unit': '', 'co-serial': '', 'co-service': '' };
function emptyView(name: string) {
    clearAlert('modal-alert');
    setText('modal-item-name', name);
    // Not all are on every page: a Viewer has no fields, and the maintenance is missing while its module is off
    for (const id of ['active-checkouts-list', 'lost-checkouts-list', 'actions-kit', 'modal-maintenance-actions']) document.getElementById(id)?.replaceChildren();
    for (const [id, value] of Object.entries(FORMS_EMPTY)) {
        const field = document.getElementById(id) as HTMLInputElement | null;
        if (field) field.value = value;
    }
    for (const id of ['co-job', 'adjust-job']) clearJobNumber(id);
    for (const id of ['modal-image-col', 'modal-info-col', 'btn-switch-edit', 'btn-delete-item', 'co-client-dd', 'co-client-err', 'modal-content']) document.getElementById(id)?.classList.add('d-none');
    document.getElementById('serials-section')?.removeAttribute('data-condition-set');    // what was proposed for a piece (unit-card.js)
    _forClient?.release();
    window.servicePick?.check();
    showBars(true);
}
function showBars(isWaiting: boolean) { document.getElementById('modal-loading')!.classList.toggle('d-none', !isWaiting); }

let _reading = 0;
// Reads the item that is open and shows it. An answer that comes after another item was opened, or after a later one, is left out.
async function refreshModal(): Promise<void> {
    const id = _currentItemId, mine = ++_reading, isLate = () => id !== _currentItemId || mine !== _reading;
    if (id === null) return;
    try {
        const answer = await fetch(`/api/inventory/item/${id}`), isGone = answer.status === 404;
        if (!answer.ok && !isGone) throw answer.status;
        const item = isGone ? null : await answer.json() as ItemDetails;
        if (isLate()) return;
        if (item) populateView(item);
        showBars(false);
        if (item) keepCursor(); else itemView.gone(id);
    } catch {
        if (isLate()) return;
        showAlert('modal-alert', t('Failed to load item details.'), 'danger');
        showBars(false);
    }
}

// The button just pressed can be gone. The window or the panel then takes the cursor, or Escape would no longer lead out of it.
function keepCursor() {
    const el = itemView.el!, at = document.activeElement;
    if ((!at || at === document.body || at.checkVisibility && el.contains(at) && !at.checkVisibility()) && itemView.takesCursor()) el.focus({ preventScroll: true });
}

// Draws a part of the window anew: what is typed in its fields and the cursor stay.
function redraw(el: HTMLElement, markup: string) {
    const typed = [...el.querySelectorAll<HTMLInputElement>('input[id]')].map(field => [field.id, field.value] as const), at = document.activeElement?.id;
    el.innerHTML = markup;
    for (const [id, value] of typed) {
        const field = document.getElementById(id) as HTMLInputElement | null;
        if (!field) continue;
        field.value = value;
        if (id === at) field.focus();
    }
}

const TYPES = { Reusable: 'bi-arrow-repeat', Consumable: 'bi-box', Kit: 'bi-box-seam' };

function populateView(item: ItemDetails) {
    const isOther = _currentItemData?.id !== item.id;
    _currentItemData = item;
    if (isOther) activateTab('view-tab-general-btn');
    showHead(item);
    showWarnings(item);
    showStock(item);
    showDetails(item);
    showActions(item);
    for (const part of itemParts) part.view?.(item);
    if (isOther) keptClient.fill(true);
    window.deskKeys?.viewed(item);
    document.getElementById('modal-content')!.classList.remove('d-none');
}

// What can be booked: each kind of item has a part of its own, with what is out
function showActions(item: ItemDetails) {
    const kind = item.itemType, show = (id: string, is: boolean) => document.getElementById(id)?.classList.toggle('d-none', !is);
    show('actions-reusable', kind === 'Reusable');
    show('actions-consumable', kind === 'Consumable' && _canBook);
    show('actions-kit', kind === 'Kit');
    if (kind === 'Kit') populateKitView(item);
    if (kind !== 'Reusable') return;
    show('co-form', item.availableQuantity > 0);
    show('co-none', item.availableQuantity <= 0);
    buildActiveCheckouts(item.activeCheckouts ?? []);
    buildLostCheckouts(item.lostCheckouts ?? []);
}

const categoryPill = (s: ItemDetails) => `<span class="badge rounded-pill" style="background:${esc(s.categoryColor || '#6c757d')}">${esc(s.categoryName)}</span>`;
const tagPills = (s: ItemDetails) => (s.tags || []).map(tag => window.tagPillHtml(tag.name)).join('');

// The picture, the name and the line below it
function showHead(s: ItemDetails) {
    setText('modal-item-name', s.name);
    document.getElementById('modal-type-badge')!.innerHTML = `<i class="bi ${TYPES[s.itemType]}"></i>${t(s.itemType)}`;
    const badge = document.getElementById('modal-stock-badge')!, isEmpty = inStock(s) <= 0;
    badge.className = `il-st ${isEmpty ? 'il-st-bad' : s.isLowStock ? 'il-st-warn' : 'd-none'}`;
    badge.innerHTML = `<i class="bi bi-exclamation-triangle"></i>${isEmpty ? t('Out of Stock') : t('Low Stock')}`;
    document.getElementById('item-line')!.innerHTML = `<span class="fw-semibold"><i class="bi bi-geo-alt"></i>${esc(placeText(s) || '-')}</span>` +
        (s.categoryName ? categoryPill(s) : '') + (s.sku ? `<span>${esc(s.sku)}</span>` : '') + tagPills(s);
    document.getElementById('modal-info-col')!.classList.remove('d-none');

    const isLookupOn = !!(window.modules && window.modules.lookup), hasPicture = isLookupOn && !!s.metadataImageUrl;
    if (hasPicture) (document.getElementById('modal-item-image') as HTMLImageElement).src = s.metadataImageUrl!;
    document.getElementById('modal-image-col')!.classList.toggle('d-none', !hasPicture);
    // A product without a picture can have details all the same
    const hasDetails = hasPicture || isLookupOn && !!(s.metadataBrand || s.metadataCategory || s.metadataDescription);
    document.getElementById('item-product')!.classList.toggle('d-none', !hasDetails);

    if (_canWrite) {
        const edit = document.getElementById('btn-switch-edit')!;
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
function showWarnings(s: ItemDetails) {
    setText('modal-warning-text', s.scanWarning || '');
    document.getElementById('modal-warning-banner')!.classList.toggle('d-none', !s.scanWarning);
    const left = s.itemType !== 'Reusable' && s.expiryDate ? daysLeft(s.expiryDate) : NaN, banner = document.getElementById('modal-expiry-banner')!;
    banner.className = `il-note ${left < 0 ? 'il-note-alarm' : left <= 30 ? '' : 'd-none'}`;
    banner.innerHTML = left <= 30 ? `<div>${formatExpiry(s.expiryDate!)}</div>` : '';
}

// What is there to be handed out or used: of a kit, as many as its items make up
const inStock = (s: ItemDetails) => (s.itemType === 'Consumable' ? s.quantity : s.availableQuantity);

// The bar and the numbers. A consumable has one number, "In Stock", a kit how many whole ones its items give.
function showStock(s: ItemDetails) {
    const isReusable = s.itemType === 'Reusable', isKit = s.itemType === 'Kit';
    const bar = document.getElementById('modal-level')!;
    bar.innerHTML = isReusable ? levelHtml(s) : '';
    document.getElementById('modal-stats')!.classList.toggle('il-figs-level', bar.innerHTML !== '');
    showAside(s);
    setText('modal-stat-qty-label', isReusable ? t('Total') : isKit ? t('Kits Available') : t('In Stock'));
    const numbers = { qty: isKit ? s.buildableQuantity : s.quantity, min: s.minimumQuantity, available: s.availableQuantity, out: outCount(s),
        check: s.inCheck || 0, ...(document.getElementById('stat-aside-col') ? { aside: s.prepared || 0 } : {}), inst: s.installed || 0, maint: s.outForMaintenanceCount, lost: s.lostCount };
    for (const [name, number] of Object.entries(numbers)) {
        const col = document.getElementById(`stat-${name}-col`)!;
        setText('modal-stat-' + name, String(number));
        col.classList.toggle('il-figs-none', number === 0);
        const isShown = name === 'qty' || name === 'min' || isReusable && (number > 0 || !['check', 'aside', 'inst', 'maint'].includes(name));
        col.classList.toggle('d-none', !isShown);
    }
    document.getElementById('modal-stat-lost')!.classList.toggle('text-danger', s.lostCount > 0);

    // The number that counts has the colour of the stock; that of a consumable only when it is low
    const headline = document.getElementById(isReusable ? 'modal-stat-available' : 'modal-stat-qty')!;
    document.getElementById('modal-stat-qty')!.classList.remove('text-success', 'text-warning', 'text-danger');
    headline.classList.remove('text-success', 'text-warning', 'text-danger');
    if (inStock(s) <= 0) headline.classList.add('text-danger');
    else if (s.isLowStock) headline.classList.add('text-warning');
    else if (isReusable || isKit) headline.classList.add('text-success');
}

// What is set aside in prepared orders (#454): a number of its own, or lines for a consumable. The page has neither until the first item that needs it
function showAside(s: ItemDetails) {
    if (s.prepared && !document.getElementById('stat-aside-col')) document.getElementById('stat-check-col')!.insertAdjacentHTML('afterend',
        `<div id="stat-aside-col"><dt id="modal-stat-aside-label">${t('Prepared')}</dt><dd><i class="il-sw il-level-aside"></i><span id="modal-stat-aside"></span></dd></div>`);
    document.getElementById('modal-aside')?.remove();
    if (s.setAside) document.getElementById('modal-stats')!.insertAdjacentHTML('afterend', `<div id="modal-aside" class="mb-3">${asideLines(s, 'btn il-btn')}</div>`);
}

function setText(id: string, text: string) { document.getElementById(id)!.textContent = text; }

function showDetails(s: ItemDetails) {
    const expiry = s.itemType === 'Reusable' ? null : s.expiryDate, show = (value: unknown, ...ids: string[]) => ids.forEach(id => document.getElementById(id)!.classList.toggle('d-none', !value));
    const draw = (id: string, markup: string) => { document.getElementById(id)!.innerHTML = markup; };
    setText('modal-detail-sku', s.sku || '-');
    setText('modal-detail-location', placeText(s) || '-');
    setText('modal-detail-desc', s.description || '');
    draw('modal-detail-category', s.categoryName ? categoryPill(s) : '');
    draw('modal-detail-expiry', expiry ? formatExpiry(expiry) : '');
    draw('modal-detail-tags', tagPills(s));
    show(s.categoryName, 'lbl-category', 'modal-detail-category');
    show(expiry, 'lbl-expiry', 'modal-detail-expiry');
    show(s.tags?.length, 'modal-tags-block');
    show(s.description, 'modal-desc-block');
}

// One checkout: who has how many since when, with the controls of the role. All texts are escaped here, controls are markup.
// record: the Id of one in a machine or in check, for what is asked below (parts-card.js, write-off.js)
function outRow({ who, quantity, when, jobNumber, service, assign, notes, serial, record }: OutRow, extra = '', controls = '') {
    const row = controls && `<div class="il-out-do">${controls}</div>`, isBeside = !extra && !controls.includes('<input');
    return `<div class="il-out"${record ? ` data-record="${record}"` : ''}>
        <div class="il-out-say"><p><b>${esc(who)}</b> <span>${serial ? esc(serial) : `x${quantity}`}</span> <span class="text-muted">${esc(when)}</span>
            ${jobNumber ? `<span class="text-muted">${t('Job {0}', esc(jobNumber))}</span>` : ''}
            ${service ? `<span class="text-muted">${esc(service)}</span>` : ''}${assign ?? ''}
            ${notes ? `<span class="text-muted">${esc(notes)}</span>` : ''}</p>${isBeside ? row : extra}</div>
        ${isBeside ? '' : row}
    </div>`;
}

// The first three; from four on a button shows them all
function outRows(rows: string[]) {
    if (_allOut || rows.length < 4) return rows.join('');
    return rows.map((row, i) => (i < 3 ? row : row.replace('class="il-out"', 'class="il-out d-none"'))).join('') +
        `<button type="button" class="btn btn-link px-0" onclick="showAllOut(this)">${t('Show all {0}', rows.length)}</button>`;
}
window.showAllOut = function (button) {
    _allOut = true;
    const rows = [...button.parentElement!.querySelectorAll('.il-out.d-none')];
    rows.forEach(row => row.classList.remove('d-none'));
    button.remove();
    (rows[0]?.querySelector('button') || itemView.el!).focus();
};

const noteField = (id: string) => `<input type="text" id="${id}" class="form-control" placeholder="${esc(t('Notes'))}" aria-label="${esc(t('Notes'))}">`;

const sayRecord = (c: CheckoutRecord, when: string): OutRow => ({ who: holderText(c), when, quantity: c.quantity, jobNumber: c.jobNumber, service: serviceText(c), notes: c.notes, serial: serialText(c) });

function activeRow(c: CheckoutRecord) {
    const days = Math.floor((Date.now() - Date.parse(c.checkedOutAt)) / 86400000), when = days <= 0 ? t('today') : tn(days, '{0} day ago', '{0} days ago');
    if (c.check?.order) return outRow(sayRecord(c, when), '', orderLink(c.check.order, 'btn il-btn'));
    const lost = _canWrite ? `<button type="button" class="btn btn-link il-link-risk" onclick="handleMarkLost(${c.id})">${t('Mark Lost')}</button>` : '';
    // Of several pieces in a machine it is asked first how many come out: that question has a note of its own
    const back = _canBook ? `${c.installed && c.quantity > 1 ? '' : noteField('ci-notes-' + c.id)}
                <button type="button" class="btn il-btn" onclick="handleCheckIn(${c.id}, ${!!c.check})"><i class="bi bi-box-arrow-in-down"></i>${returnText(c)}</button>` : '';
    return outRow({ ...sayRecord(c, when), assign: _canBook ? window.serviceLink?.button(c, 'record') : '', record: (c.installed || c.check) && c.id }, lost, back);
}

// Pieces in machines (#11) come after people and check, under a heading of their own. A row is one record, as it is booked
function buildActiveCheckouts(checkouts: CheckoutRecord[]) {
    const rowsOf = (isInstalled: boolean) => checkouts.filter(c => !!c.installed === isInstalled).map(activeRow);
    const installed = rowsOf(true), others = rowsOf(false);
    redraw(document.getElementById('active-checkouts-list')!, (others.length ? outRows(others) : `<p class="text-muted mt-2">${t('No active checkouts.')}</p>`) +
        (installed.length ? `<h3 class="mt-3">${t('Installed')}</h3><div data-installed>${outRows(installed)}</div>` : ''));
    if (_canWrite) checkouts.filter(c => c.check && !c.check.order).forEach(offerWriteOff);
}

function lostRow(c: CheckoutRecord) {
    const when = c.checkedInAt ? t('lost {0}', window.fmtUtc(c.checkedInAt, 'date')) : '';    // imported data may have no day
    if (!_canWrite) return outRow(sayRecord(c, when));
    return outRow(sayRecord(c, when), `<button type="button" class="btn btn-link il-link-risk" onclick="handleWriteOff(${c.id}, ${c.quantity})">${t('Write off')}</button>`,
        `${noteField('found-notes-' + c.id)}
                <button type="button" class="btn il-btn" onclick="handleMarkFound(${c.id})"><i class="bi bi-check-circle"></i>${t('Mark Found')}</button>`);
}

function buildLostCheckouts(checkouts: CheckoutRecord[]) {
    document.getElementById('lost-checkouts-section')!.classList.toggle('d-none', checkouts.length === 0);
    redraw(document.getElementById('lost-checkouts-list')!, checkouts.map(lostRow).join(''));
}

// What it says stays until the next booking, scan or item. Gone by itself, it moved every button below it up
function showAlert(id: string, message: string, type: string) {
    const alert = document.getElementById(id);
    if (!alert) return;
    alert.className = `alert alert-${type}`;
    fillAlert(alert, message);
}
function clearAlert(id: string) {
    const alert = document.getElementById(id);
    if (alert) alert.className = 'alert d-none';
}

// A number that changed glows for a second: green when it went up, red when it went down. Measuring the element in between
// starts the glow anew when it is still there from the booking before
function flashStat(id: string, way: 'up' | 'down') {
    const number = document.getElementById(id), glow = `stat-flash-${way}`;
    if (!number) return;
    number.classList.remove('stat-flash-up', 'stat-flash-down');
    number.getBoundingClientRect();
    number.classList.add(glow);
    setTimeout(() => { number.classList.remove(glow); }, 1000);
}

// Text for markup and for an attribute in double quotes
function esc(value: unknown) {
    const signs: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
    return String(value).replace(/[&<>"]/g, sign => signs[sign]!);
}

// Whole days from today to a date (yyyy-MM-dd), below 0 in the past; NaN when it is none
function daysLeft(date: string) {
    return Math.round((Date.parse(date + 'T00:00:00') - new Date().setHours(0, 0, 0, 0)) / 86400000);
}

// An expiry date, with its state when it is expired or expires within 30 days
function formatExpiry(date: string) {
    const left = daysLeft(date);
    if (Number.isNaN(left)) return esc(date);
    const day = esc(new Date(date + 'T00:00:00').toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' }));
    if (left > 30) return day;
    const [look, icon, says] = left < 0 ? ['bad', 'calendar-x', t('Expired')]
        : ['warn', 'clock-history', left === 0 ? t('Expires today') : tn(left, 'Expires in {0} day', 'Expires in {0} days')];
    return `<span class="il-st il-st-${look}"><i class="bi bi-${icon}"></i>${says}</span> <span class="text-muted">${day}</span>`;
}

// The tabs of the modules are hidden in the page: their parts show them (tabItemId: the <li> of one)
function setTabVisible(tabItemId: string, isVisible: boolean) { document.getElementById(tabItemId)?.classList.toggle('d-none', !isVisible); }

// Another item begins with its first tab: the one that was open may be one this item does not have
function activateTab(buttonId: string) {
    const button = document.getElementById(buttonId);
    if (button) window.bootstrap?.Tab?.getOrCreateInstance(button).show();
}
