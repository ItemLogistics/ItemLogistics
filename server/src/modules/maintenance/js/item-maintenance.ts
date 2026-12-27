// Maintenance in the item window (inventory-detail) and the edit window (inventory-edit): what is out for it, what is due, the form
// that sends pieces to a vendor and takes them back, and the schedule. The page loads it only while the module is on.
itemParts.push({ module: 'maintenance', view: showItemMaintenance, edit: showItemSchedule });

const MAINT_API = '/api/inventory/maintenance/';
const DUE_SOON = 14;    // days before a service from which on the window speaks of it

const maintEl = (id: string) => document.getElementById(id)!;
const maintField = (id: string) => document.getElementById(id) as HTMLInputElement;

// ── Days ──

/** The day of a date without a time (yyyy-MM-dd), null when there is none. */
function maintDay(date: string | null | undefined): Date | null {
    const day = date ? new Date(`${date}T00:00:00`) : null;
    return day && !Number.isNaN(day.getTime()) ? day : null;
}

const maintDayText = (day: Date) => day.toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' });

/** A date for a person; what is no date as it came. */
function maintDateText(date: string): string {
    const day = maintDay(date);
    return day ? maintDayText(day) : date;
}

/** Whether a service should have been or comes soon; null: neither, or none is planned. */
function maintUrgency(due: string | null | undefined): 'late' | 'soon' | null {
    const day = maintDay(due), today = new Date().setHours(0, 0, 0, 0);
    if (!day) return null;
    const left = Math.round((day.getTime() - today) / 86400000);
    if (left > DUE_SOON) return null;
    return left < 0 ? 'late' : 'soon';
}

/** What the server knows about the maintenance of an item, null without an answer. */
async function readMaintenance(itemId: number | null): Promise<ItemMaintenance | null> {
    try {
        const answer = await fetch(`${MAINT_API}status/${itemId}`);
        return answer.ok ? await answer.json() as ItemMaintenance : null;
    } catch { return null; }
}

// ── The item window ──

async function showItemMaintenance(item: ItemDetails): Promise<void> {
    const isTool = item.itemType === 'Reusable';
    sayMaintenance(item);
    setTabVisible('view-tab-maintenance', isTool);
    if (!isTool) return;
    for (const id of ['modal-maint-last', 'modal-maint-next']) maintEl(id).textContent = '-';
    // What is typed for the next visit stays when the item is read again; what no longer holds goes at once
    const actions = maintEl('modal-maintenance-actions'), shows = `${item.id} ${item.maintenanceOut ? 'out' : 'here'}`;
    if (actions.dataset.shows !== shows) actions.innerHTML = '';
    actions.dataset.shows = shows;
    const found = await readMaintenance(item.id);
    if (!found || item.id !== _currentItemId) return;
    showServiceDays(found.schedule);
    showMaintenanceActions(item, found.openVisit);
}

/** The line above the stock, from what the item itself says. */
function sayMaintenance({ maintenanceOut, nextMaintenanceDue }: ItemDetails): void {
    const banner = maintEl('modal-maintenance-banner'), urgency = maintUrgency(nextMaintenanceDue);
    const say = (title: string, text: string, look = '') => {
        maintEl('modal-maintenance-text').innerHTML = `<strong>${title}</strong> ${text}`;
        banner.className = `il-note${look}`;
    };
    const due = nextMaintenanceDue ? esc(maintDateText(nextMaintenanceDue)) : '';
    if (maintenanceOut) say(t('Out for maintenance.'), t('This item is currently being serviced.'));
    else if (urgency === 'late') say(t('Maintenance overdue.'), t('Service was due {0}.', due), ' il-note-alarm');
    else if (urgency === 'soon') say(t('Maintenance due.'), t('Service is due {0}.', due));
    else banner.classList.add('d-none');
}

function showServiceDays(schedule: ItemMaintenance['schedule']): void {
    const last = schedule?.lastMaintainedDate, next = schedule?.nextDueDate, urgency = maintUrgency(next);
    maintEl('modal-maint-last').textContent = last ? maintDateText(last) : t('Never');
    if (!next) { maintEl('modal-maint-next').textContent = t('Not scheduled'); return; }
    const day = esc(maintDateText(next)), [look, word] = urgency === 'late' ? ['bad', t('Overdue')] : ['warn', t('Due soon')];
    maintEl('modal-maint-next').innerHTML = urgency
        ? `<span class="il-st il-st-${look}"><i class="bi bi-tools"></i>${word}</span> <span class="text-muted">${day}</span>` : day;
}

/** Below the days: the pieces that are out with the button to take them back, the form to send some away, or why there is neither. */
function showMaintenanceActions(item: ItemDetails, visit: ItemMaintenance['openVisit']): void {
    const actions = maintEl('modal-maintenance-actions'), canWrite = maintEl('view-pane-maintenance').dataset.canWrite === '1';
    if (visit) redraw(actions, maintenanceOutHtml(visit, canWrite));
    else if (canWrite && item.availableQuantity > 0) redraw(actions, maintenanceFormHtml(item.availableQuantity));
    else actions.innerHTML = `<p class="text-muted mb-0">${canWrite ? t('No units available to send out for maintenance.') : t('This item is not out for maintenance.')}</p>`;
}

function maintenanceOutHtml({ vendorName, quantity, outForMaintenanceAt }: NonNullable<ItemMaintenance['openVisit']>, canWrite: boolean): string {
    const where = vendorName ? t('Out for maintenance to <strong>{0}</strong>', esc(vendorName)) : t('Out for maintenance');
    return `<div class="il-out">
        <div class="il-out-say"><p><span><i class="bi bi-tools me-1"></i>${where}</span> <span>x${quantity}</span>
            <span class="text-muted">${t('since {0}', window.fmtUtc(outForMaintenanceAt, 'date'))}</span></p></div>
        ${canWrite ? `<div class="il-out-do"><button type="button" class="btn il-btn" onclick="handleMaintenanceReturn()">
            <i class="bi bi-box-arrow-in-down"></i>${t('Return from maintenance')}</button></div>` : ''}
    </div>`;
}

function maintenanceFormHtml(most: number): string {
    return `<h3>${t('Send Out for Maintenance')}</h3>
        <div class="il-book">
            <div class="il-f il-full"><label for="maint-vendor-input">${t('Vendor')} <span class="text-muted">${t('(optional)')}</span></label>
                <div class="position-relative">
                    <input type="text" id="maint-vendor-input" class="form-control" placeholder="${esc(t('Search vendors…'))}" oninput="onMaintVendorInput()" autocomplete="off" />
                    <input type="hidden" id="maint-vendor-id" />
                    <div id="maint-vendor-dd" class="client-list d-none"></div>
                </div>
            </div>
            <div class="il-f"><label for="maint-qty">${t('Qty')}</label><input type="number" id="maint-qty" class="form-control" value="1" min="1" max="${most}"></div>
            <div class="il-f"><label for="maint-notes">${t('Notes')}</label><input type="text" id="maint-notes" class="form-control" placeholder="${esc(t('Optional'))}"></div>
            <button type="button" class="btn il-btn il-btn-go il-full" onclick="handleMaintenanceOut()"><i class="bi bi-tools"></i>${t('Send Out')}</button>
        </div>`;
}

/** Books one of the two ways for the item and says how it went. */
async function bookMaintenance(item: BookingItem, way: 'out' | 'return', details: object, done: string): Promise<void> {
    try { await apiSend(MAINT_API + way, { itemId: item.id, ...details }); } catch (reason) { item.failed(reason as string || t('Action failed.')); return; }
    await item.done(done);
}

// One visit can be open for an item, so each of the two is booked only once
window.handleMaintenanceOut = () => forItem('maintenance out', async item => {
    const vendor = maintField('maint-vendor-input'), vendorId = Number(maintField('maint-vendor-id').value) || null;
    if (!vendorId && vendor.value.trim()) {
        // Only typed: it would be booked without a vendor, and nothing would say so
        item.failed(t('This vendor is not chosen yet. Choose or create it in the list, or leave the field empty. Nothing was booked.'));
        vendor.focus({ preventScroll: true });
        onMaintVendorInput();    // the list again
        return;
    }
    const quantity = piecesFrom(maintField('maint-qty').value), notes = maintField('maint-notes').value.trim();
    if (quantity === null) { item.failed(noQuantity()); return; }
    await bookMaintenance(item, 'out', { quantity, vendorId, notes }, t('Sent out for maintenance.'));
}, { lock: 'maintenance', once: true });

window.handleMaintenanceReturn = () => forItem('maintenance return',
    item => bookMaintenance(item, 'return', {}, t('Returned from maintenance.')), { lock: 'maintenance', once: true });

// ── The vendor of a visit ──

// Goes up with each change of the field and when the list closes: an answer for a number before is late
let _maintSearch = 0;
let _maintWait: number | undefined;

window.onMaintVendorInput = () => {
    const text = maintField('maint-vendor-input').value.trim();
    maintField('maint-vendor-id').value = '';    // whoever was chosen, this is another name
    stopMaintSearch();
    if (!text) { hideMaintVendorDd(); return; }
    const mine = _maintSearch;
    _maintWait = setTimeout(async () => {
        const vendors = await searchMaintVendors(text);
        if (mine !== _maintSearch) return;
        if (vendors) listMaintVendors(vendors, text); else hideMaintVendorDd();
    }, 200);
};

function stopMaintSearch(): void {
    clearTimeout(_maintWait);
    _maintSearch++;
}

/** null when they could not be asked for */
async function searchMaintVendors(text: string): Promise<VendorRow[] | null> {
    try {
        const answer = await fetch(`/api/vendors/search?q=${encodeURIComponent(text)}`, { credentials: 'include' });
        return answer.ok ? await answer.json() as VendorRow[] : null;
    } catch { return null; }
}

/** The vendors that were found, and below them the one to create under the name that is typed. */
function listMaintVendors(vendors: VendorRow[], typed: string): void {
    const list = document.getElementById('maint-vendor-dd');
    if (!list) return;    // the form is gone
    const row = (name: string, look: string, does: string, inside: string) =>
        `<div class="client-row${look}" data-name="${escHtml(name)}" onmousedown="${does}">${inside}</div>`;
    list.innerHTML = vendors.map(({ id, name, phone }) => row(name, '', `selectMaintVendor(${id}, this.dataset.name)`,
        escHtml(name) + (phone ? `<span class="text-muted ms-2">${escHtml(phone)}</span>` : ''))).join('')
        + row(typed, ' text-primary border-top', 'quickCreateMaintVendor(this.dataset.name)', `<i class="bi bi-plus-circle me-1"></i>${t('Create "{0}"', escHtml(typed))}`);
    list.classList.remove('d-none');
}

function hideMaintVendorDd(): void {
    stopMaintSearch();
    document.getElementById('maint-vendor-dd')?.classList.add('d-none');
}

window.selectMaintVendor = (id, name) => {
    hideMaintVendorDd();
    maintField('maint-vendor-input').value = name;
    maintField('maint-vendor-id').value = String(id);
};

window.quickCreateMaintVendor = async name => {
    hideMaintVendorDd();
    const mine = _maintSearch, field = maintField('maint-vendor-input');
    const isLate = () => mine !== _maintSearch || !field.isConnected;    // typed on since, or the item is closed
    try {
        const vendor = await (await apiSend('/api/vendors/quick-create', { name })).json() as VendorRow;
        if (!isLate()) selectMaintVendor(vendor.id, vendor.name);
    } catch (reason) {
        if (!isLate()) showAlert('modal-alert', typeof reason === 'string' ? reason : t('Failed to create vendor.'), 'danger');
    }
};

// ── The schedule in the edit window ──

/** Fills the fields. null: there is none yet, and the unit is that of the first choice, months. */
function fillSchedule(schedule: ItemMaintenance['schedule']): void {
    const values = { last: schedule?.lastMaintainedDate?.slice(0, 10), interval: schedule?.intervalValue || '', unit: schedule?.intervalUnit ?? 1, notes: schedule?.notes };
    for (const [name, value] of Object.entries(values)) maintField(`edit-maint-${name}`).value = String(value ?? '');
    updateEditMaintNext();
}

async function showItemSchedule(item: EditedItem): Promise<void> {
    const isTool = item.itemType === 'Reusable', id = _editItemId;
    setTabVisible('edit-tab-maintenance', isTool);
    if (!isTool) return;
    maintEl('edit-maint-status').textContent = '';
    fillSchedule(null);
    const found = await readMaintenance(id);
    if (found?.schedule && id === _editItemId) fillSchedule(found.schedule);
}

/** Tells the day the fields lead to, while they are typed. */
function updateEditMaintNext(): void {
    const line = document.getElementById('edit-maint-next');
    if (!line) return;
    const day = maintDay(maintField('edit-maint-last').value), every = parseInt(maintField('edit-maint-interval').value) || 0;
    if (!day || every <= 0) { line.textContent = ''; return; }
    switch (maintField('edit-maint-unit').value) {
        case '0': day.setDate(day.getDate() + every); break;
        case '1': day.setMonth(day.getMonth() + every); break;
        default: day.setFullYear(day.getFullYear() + every);
    }
    line.textContent = t('Next due: {0}', maintDayText(day));
}

async function saveMaintenance(): Promise<void> {
    const itemId = _editItemId, status = maintEl('edit-maint-status'), button = maintField('edit-maint-save-btn');
    const typed = (name: string) => maintField(`edit-maint-${name}`).value.trim();
    const failed = (reason: unknown) => { status.innerHTML = `<span class="text-danger">${esc(reason)}</span>`; };
    if (isWrongDate(maintField('edit-maint-last'))) { failed(t('The day of the last maintenance is not a valid date.')); return; }
    button.disabled = true;
    status.textContent = '';
    try {
        await apiSend(`${MAINT_API}schedule`, { itemId, lastMaintainedDate: typed('last') || null, intervalValue: parseInt(typed('interval')) || 0,
            intervalUnit: Number(typed('unit')), notes: typed('notes') || null });    // unit 0 means days
        status.innerHTML = `<span class="text-success"><i class="bi bi-check-lg me-1"></i>${t('Saved.')}</span>`;
        updateEditMaintNext();
        itemView.changed(itemId);
    } catch (reason) {
        failed(reason);
    }
    button.disabled = false;
}
