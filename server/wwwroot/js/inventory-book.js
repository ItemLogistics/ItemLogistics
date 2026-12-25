// What is booked in the view of an item, in its window or beside the list: hand out, check in, lost, found, written off, use and
// restock, and a kit that is out. The view itself is in inventory-detail.js, which comes after this file: here are only functions.

// The last booking of each kind by item: { what, at: when it was pressed, isOn: the next one has to wait, said: its result,
// isTwice: Enter was pressed twice for it, isRefused: another one was not sent because of it, sent: what its form had then, isTyped:
// something was typed since into one of its fields }
const _booked = new Map();
// What is in this field is being booked: it is not waiting for anybody (item-panel.js). Nor is it when it has that again, as after
// a scan was typed into it and taken out (desk-scan.js)
const isBooking = field => [..._booked.values()].some(b => b.isOn && b.fields.includes(field) &&
    (!b.isTyped || !!b.sent && JSON.parse(b.sent)[b.fields.indexOf(field)] === document.getElementById(field)?.value));
const TWICE = 500, NEAR = 24;    // ms and pixels between the two clicks of a double click
let _click = null, _bookedBy = null;    // the last click, and the one that booked last; late: how long the page took to get to it
const SCANNING = 150;    // ms after a key in which the next one of a scan is there, also on a slow computer
let _keyAt = -Infinity;    // when a key last typed something

// The second click of a double click is not for the window: the answer may be there already and another button under the
// pointer. Anything else done in between, a key typed or another button pressed, makes the next press a booking of its own.
function holdDoubleClicks() {
    const isOver = () => { _bookedBy = null; for (const booking of _booked.values()) booking.at = -Infinity; };
    document.addEventListener('input', e => { isOver(); for (const booking of _booked.values()) if (booking.fields.includes(e.target.id)) booking.isTyped = true; }, true);
    document.addEventListener('keydown', e => { if (e.key?.length === 1) _keyAt = performance.now(); }, true);
    document.addEventListener('click', e => {
        const by = _bookedBy, isKey = !e.detail;    // Enter in a form or on a button clicks the button as well, without a place
        if (!isKey && by && !by.isKey && e.timeStamp - by.at <= TWICE && Math.hypot(e.clientX - by.x, e.clientY - by.y) <= NEAR) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        const button = e.target.closest('button')?.outerHTML;    // the form of a kit is made anew after a booking: the same button is another element
        if (button !== _click?.button) isOver();
        _click = { at: e.timeStamp, late: performance.now() - e.timeStamp, x: e.clientX, y: e.clientY, button, isKey };
    }, true);
}

// Runs work(item) for the item that is open now. The same booking (what) pressed twice within TWICE runs once, however fast its
// answer comes. While one is on its way, the next with the same lock (else the same what) is not sent, and the window says so.
// once: nor before the item was read again, for what can be booked only once, such as a record that comes back.
// fields: { id: value when empty } of the form. They are emptied when the booking is done, unless the next one is in them: other
// things were typed into them since it was pressed (what the page itself put in, such as the client it found, does not count), or
// it was pressed already and not sent. after: the booking (item.booking) that asked something first and goes on with this one.
// asks: work only asks the server. No booking is on its way then, and pressed again meanwhile there is nothing to say.
// The answer can come when another item is open or none: then item.done() and item.failed() say the result as a toast with the
// name of its item, and nothing of the item that is open now is touched. item.isOpen() asks for the same.
async function forItem(what, work, { lock = what, once = false, fields = {}, after, asks = false } = {}) {
    const id = _currentItemId, name = _currentItemData?.name;
    const key = `${id} ${lock}`, last = _booked.get(key);
    const now = performance.now() - (_click?.late ?? 0);    // when it was pressed: a busy page gets to a click later
    if (last?.what === what && now - last.at <= TWICE) {
        // An Enter always gets an answer: the result of the booking, or that it was booked once, where the booking has no message
        if (!_click?.isKey) return;
        last.isTwice = true;
        if (last.said && document.getElementById('modal-alert').classList.contains('d-none')) showAlert('modal-alert', bookedOnce(), 'success');
        return;
    }
    _bookedBy = _click;
    if (last?.isOn) {
        if (asks) return;
        Object.assign(last, { what, at: now, isRefused: true });
        if (last.said) showAlert('modal-alert', last.said, 'success');
        else showAlert('modal-alert', t('The booking before is still on its way. This one was not sent: try again after the answer.'), 'info');
        return;
    }
    const typed = () => JSON.stringify(Object.keys(fields).map(id => document.getElementById(id)?.value ?? fields[id]));
    const empty = JSON.stringify(Object.values(fields));
    const mine = { what, at: now, isOn: true, said: null, fields: Object.keys(fields), sent: after ? !after.isRefused && after.sent : typed(),
        isTyped: !!(after?.isTyped || after?.isRefused) };
    _booked.set(key, mine);
    const isOther = () => empty !== '[]' && (mine.isRefused || mine.isTyped && ![mine.sent, empty].includes(typed()));
    const before = message => t('What is in the form now is not booked yet. The booking before: {0}', message);
    const isOpen = () => id === _currentItemId, late = message => (name ? `${name}: ${message}` : message);
    try {
        await work({
            id, isOpen, booking: mine,
            // message: null for a booking that shows its result in another way. The list shows it too: at once, or when the window closes.
            // offer: a toast that says it as well, with "Undo".
            async done(message, offer) {
                itemView.changed(id);
                mine.said = message ?? t('Changes saved.');
                mine.isOn = once;
                if (offer) offerUndo(offer, isOpen());
                if (!isOpen()) { if (!offer) showToast(late(mine.said)); return; }
                if (isOther()) showAlert('modal-alert', before(mine.said), 'info');
                else {
                    resetFields(fields);
                    if (message ?? mine.isTwice) showAlert('modal-alert', message ?? bookedOnce(), 'success'); else clearAlert('modal-alert');
                }
                await refreshModal();
                itemView.askNoMore();
            },
            failed(message) {
                if (!isOpen()) { showToast(late(message), 'danger'); return; }
                // Signed out: only the message alone gets the way back in (fillAlert), and it says already that nothing was saved
                const isAlone = !isOther() || message === t('You have been signed out. Nothing was saved.');
                showAlert('modal-alert', isAlone ? message : before(message), 'danger');
            }
        });
    } finally { mine.isOn = false; }
}

function bookedOnce() { return t('Booked once: the second Enter does not count.'); }

// Fields a booking has used up: { id: value }. One that is not there (a module that is off) is left out.
function resetFields(values) {
    for (const [id, value] of Object.entries(values)) {
        const field = document.getElementById(id);
        if (field) field.value = value;
    }
    keptClient.fill(Object.keys(values));    // the next one is for the client kept again
}

// The Enter of a scanner books nothing in the window win, wherever the cursor is: in a field or on the button pressed last. Held
// back are an Enter that ends a scan (scan-keys.js), one less than CALM after a character or after an Enter held back (a slow
// scanner, a short code, a second Enter) and a key held down. A person who types that fast is told to press Enter again, in the
// message alertId of the window, wherever that Enter would have done something.
// A number field gets back what it had before a scan, or 3 pieces become 3705. In the view of an item desk-scan.js takes a scan
// before it comes here and deals with its code.
function holdScans(win, alertId = 'modal-alert') {
    const CALM = 300, keys = scanKeys.reader();
    let last = -Infinity;
    win.addEventListener('keydown', e => {
        const at = e.target, isField = scanKeys.kind(at) === 'field', isCalm = e.timeStamp - last >= CALM;
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key !== 'Enter') {
            if (e.key?.length !== 1) return;
            if (e.key === ' ' && !isField && !isCalm) e.preventDefault();    // a space in a code presses no button either
            last = e.timeStamp;
            keys.key(e.key, e.timeStamp, at, isField ? at.value : null);
            return;
        }
        const scan = keys.enter(e.timeStamp);
        if (!scan && !e.repeat && isCalm) return;
        e.preventDefault();
        last = e.timeStamp;
        if (!scan) {
            if (e.repeat) return;
            const borrower = at.form?.querySelector('[role=combobox]');
            // In the field of the borrower an Enter looks for the client until one is chosen: that is not held back
            const books = at.form && (isField ? at !== borrower || !!at.form.querySelector('[type=hidden]')?.value : at.type === 'submit');
            if (books) showAlert(alertId, t('Press Enter again to book.'), 'info');
            else if (!isField && at.matches('button, a')) showAlert(alertId, t('Press Enter again.'), 'info');
            return;
        }
        if (at.type !== 'number' || scan.before === null || scan.place.id !== at.id) return;
        at.value = scan.before;
    }, true);
}

// The client a consumable is used for ("For: ..."), as in the scan window; made by inventory-detail.js for who may book
let _forClient = null;

// A client was scanned or chosen in the desk (byHand): goes into the form of the item that is open and is kept for the next ones, as
// there is one on the screen, not two (kept-client.js). False: there is no form for one, and nothing was done.
function bookFor(client, byHand) {
    const type = _canBook && _currentItemData?.itemType, kind = { Reusable: 'co', Kit: 'kit-co' }[type];
    const by = kind && document.getElementById(kind + '-by');
    if (type !== 'Consumable' && (!by || by.closest('form').classList.contains('d-none'))) return false;
    activateTab('view-tab-general-btn');
    keptClient.set(client, byHand);
    if (!by) { _forClient.set(client); return true; }
    by.dispatchEvent(new Event('scan-taken'));    // client-pick.js: no hits for what was there
    by.value = client.displayName;
    document.getElementById(kind + '-client-id').value = client.id;
    document.getElementById(kind + '-client-err')?.classList.add('d-none');
    // For the next booking, if one is on its way: it stays when that one is done
    for (const booking of _booked.values()) if (booking.isOn && booking.fields.includes(by.id)) booking.isTyped = true;
    return true;
}

// A form of the window: Enter in one of its fields books as its filled button does, with book().
function bookForm(form, book) {
    form.addEventListener('submit', e => { e.preventDefault(); book(); });
}

const sayReleased = () => showAlert('modal-alert', t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning');

function handleCheckOut() {
    if (keptClient.lapsed(document.getElementById('co-by'))) { sayReleased(); return; }
    return forItem('checkout', async item => {
        const by       = document.getElementById('co-by').value.trim();
        const clientId = parseInt(document.getElementById('co-client-id').value) || null;
        const qty      = parseInt(document.getElementById('co-qty').value) || 1;
        const notes    = document.getElementById('co-notes').value.trim();
        document.getElementById('co-client-err').classList.toggle('d-none', !!by);
        if (!by) { document.getElementById('co-by').focus(); return; }

        // The piece with a serial number that was chosen (#10, item-units.js)
        const unitId = Number(document.getElementById('co-unit')?.value) || undefined;
        const res = await bookItem('checkout', { itemId: item.id, checkedOutBy: by, clientId, quantity: qty, notes, jobNumber: jobNumberFrom('co-job'), unitId, recordId: unitId && saidThere(document.getElementById('co-form')) });
        if (res.success && unitId) window.itemUnits?.booked(unitId);
        if (res.success) await item.done(t('Checked out successfully.')); else item.failed(res.error || t('Check out failed.'));
    }, { fields: { 'co-by': '', 'co-client-id': '', 'co-notes': '', 'co-job': '', 'co-qty': '1', 'co-unit': '', 'co-serial': '' } });
}

// The note beside a record was booked. Of several records in one check place or machine it can be another one that ended
// (server/src/stock/groups.ts): then this one is still there, and the note is not for its next booking
function noteBooked(id) {
    const field = document.getElementById(id);
    if (field) field.value = '';
}

// Books on one record with the note typed beside it (field: ci-notes- or found-notes-), then shows what is true now.
function bookRecord(action, recordId, field, done, failed) {
    return forItem(`${action} ${recordId}`, async item => {
        const notes = (document.getElementById(field + recordId)?.value || '').trim();
        const res = await bookItem(action, { recordId, notes });
        if (res.success) noteBooked(field + recordId);
        if (res.success) await item.done(done); else item.failed(res.error || failed);
    }, { lock: `record ${recordId}`, once: true });
}

// A return, with "Undo" (check-in-undo.js). A part comes out of its machine with the same button, without it
function handleCheckIn(recordId, check) {
    const part = _currentItemData.activeCheckouts?.find(c => c.id === recordId && c.installed);
    if (part) return takePart(part);
    return forItem(`checkin ${recordId}`, async item => {
        const typed = (document.getElementById('ci-notes-' + recordId)?.value || '').trim(), { name, activeCheckouts } = _currentItemData;
        const before = activeCheckouts?.find(c => c.id === recordId)?.notes, res = await bookItem('checkin', { recordId, notes: typed });
        if (res.success) noteBooked('ci-notes-' + recordId);
        if (res.success) await item.done(check ? t('Back in stock.') : t('Checked in successfully.'), undoOffer(res.answer, { name, check, typed, before }));
        else item.failed(res.error || t('Check in failed.'));
    }, { lock: `record ${recordId}`, once: true });
}
function takePart(record) {
    return takeOut(record, {
        at: document.querySelector(`#active-checkouts-list [data-record="${record.id}"]`), look: { go: 'btn il-btn il-btn-go', btn: 'btn il-btn' },
        notes: (document.getElementById('ci-notes-' + record.id)?.value || '').trim(),
        book: (url, body) => forItem(`checkin ${record.id}`, async item => {
            try { await sendBooking(url, body); } catch (msg) { item.failed(msg || t('Action failed.')); return; }
            noteBooked('ci-notes-' + record.id);
            await item.done(t('Taken out.'));
        }, { lock: `record ${record.id}`, once: true })
    });
}
function handleMarkLost(recordId) {
    if (!confirm(t('Mark this item as lost?'))) return;
    return bookRecord('lost', recordId, 'ci-notes-', t('Marked as lost.'), t('Action failed.'));
}
function handleMarkFound(recordId) { return bookRecord('found', recordId, 'found-notes-', t('Marked as found.'), t('Action failed.')); }

async function handleWriteOff(recordId, quantity) {
    const before = _currentItemData.quantity;
    if (!confirm(tn(quantity, 'Write off {0} lost piece for good? The quantity goes from {1} to {2}.',
        'Write off {0} lost pieces for good? The quantity goes from {1} to {2}.', before, Math.max(0, before - quantity)))) return;
    await bookRecord('writeoff', recordId, 'found-notes-', t('Written off.'), t('Action failed.'));
}

// Consume and refill share the quantity and the notes. The number glows red or green in place of a message that shifts the buttons;
// used for a client the message names it.
function adjustStock(action, values, failed, way, client = null) {
    return forItem(action, async item => {
        const quantity = parseInt(document.getElementById('adjust-qty').value) || 1;
        const res = await bookItem(action, { itemId: item.id, quantity, notes: document.getElementById('adjust-notes').value.trim(), ...values });
        if (!res.success) { item.failed(res.error || failed); return; }
        await item.done(client && consumedText(quantity, client));
        if (item.isOpen()) flashStat('modal-stat-qty', way);
    }, { lock: 'stock', fields: { 'adjust-notes': '', 'adjust-job': '', 'adjust-qty': '1' } });
}
function handleConsume() {
    const isOver = [_forClient.expired(), keptClient.lapsed()].includes(true);    // both, so that the desk shows nobody either
    if (isOver) { sayReleased(); return; }
    const client = _forClient.get();
    _forClient.touch();
    return adjustStock('consume', { jobNumber: jobNumberFrom('adjust-job'), clientId: client && client.id }, t('Consume failed.'), 'down', client);
}
function handleRestock() { return adjustStock('restock', {}, t('Restock failed.'), 'up'); }

// ── Kit detail view ───────────────────────────────────────────────────────────

// Draws the form, the kits that are out and the contents into #actions-kit. While the kits module is off a kit that is out can
// still be checked in, nothing else: the rest is in the part of that module.
function populateKitView(s) {
    const el = document.getElementById('actions-kit'), canWrite = el.dataset.canWrite === '1', canBook = el.dataset.canBook === '1', kits = kitsPart();
    const comps = s.components || [];
    const checkouts = s.activeKitCheckouts || [];

    const memberRows = comps.map(c => {
        const isShort = c.availableQuantity < c.perKitQuantity;
        return `<tr>
            <td>${esc(c.name)}<small class="d-block text-muted">${c.itemType === 'Reusable' ? t('Reusable') : t('Consumable')}</small></td>
            <td class="text-end">${c.perKitQuantity}</td>
            <td class="text-end fw-semibold ${isShort ? 'text-danger' : ''}">${isShort ? '<i class="bi bi-exclamation-triangle me-1"></i>' : ''}${c.availableQuantity}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="3" class="text-muted">${kits ? t('No items in this kit yet. Use Edit to add some.') : t('This kit has no items.')}</td></tr>`;

    const contents = `<section class="il-work-in">
        <h3>${t('Kit Contents')}</h3>
        <table class="table table-sm align-middle mb-0">
            <thead><tr><th>${t('Item')}</th><th class="text-end">${t('Per Kit')}</th><th class="text-end">${t('Available')}</th></tr></thead>
            <tbody>${memberRows}</tbody>
        </table></section>`;

    const out = checkouts.length ? `<section class="il-work-out">
        <h3>${t('Checked-out Kits')}</h3>
        ${outRows(checkouts.map(k => outRow({ who: k.checkedOutBy, quantity: k.quantity, when: window.fmtUtc(k.checkedOutAt, 'date'), jobNumber: k.jobNumber, notes: k.notes },
            canWrite && kits ? kits.lostButton(k) : '',
            canBook ? `<button type="button" class="btn il-btn" onclick="handleKitCheckin(${k.id})"><i class="bi bi-box-arrow-in-down"></i>${t('Check In')}</button>` : '')))}
        </section>` : '';

    redraw(el, (canBook && kits ? kits.checkOutPanel() : '') + out + contents);
}

// POSTs JSON to a /api/inventory/kit/* endpoint. Resolves to the parsed body, or throws the
// server's plain-text message so callers can surface it.
async function kitApiPost(path, body) {
    const res = await sendBooking('/api/inventory/kit/' + path, body);
    try { return await res.json(); } catch { return {}; }
}

// null while the kits module is off (404); throws the message for any other answer that is none
async function kitApiGet(path) {
    const res = await apiFetch('/api/inventory/kit/' + path);
    if (res.status === 404) return null;
    return (await throwIfFailed(res)).json();
}

function doKitCheckin(kitCheckoutId, usage) {
    return forItem(`checkin ${kitCheckoutId}`, async item => {
        try { await kitApiPost('checkin', usage ? { kitCheckoutId, usage } : { kitCheckoutId }); }
        catch (msg) { item.failed(msg || t('Check in failed.')); return; }
        await item.done(t('Kit checked in.'));
    }, { lock: `kit ${kitCheckoutId}`, once: true });
}

window.handleKitCheckin = async function (kitCheckoutId) {
    let meta = null, opened = null;
    // When reconciliation is on, ask how many consumables were used before checking in. While kits is off the server wants no count.
    await forItem(`count ${kitCheckoutId}`, async item => {
        try { meta = await kitApiGet('reconcile/meta/' + kitCheckoutId); opened = item; }
        catch (msg) { item.failed(typeof msg === 'string' ? msg : t('Check in failed.')); }
    }, { asks: true });
    if (!opened) return;    // no answer, or the button was pressed twice
    // Another item is open by now: no dialog over it, and without the count nothing is booked
    if (!opened.isOpen()) { opened.failed(t('Check in failed.')); return; }
    if (!meta || !meta.enabled || !(meta.lines || []).length) { await doKitCheckin(kitCheckoutId, null); return; }
    const kits = kitsPart();
    // Loaded while kits was off, which is on again: this page cannot ask for the count, and without one all of it counts as used
    if (!kits) { showAlert('modal-alert', t('This page is out of date. Reload it and try again.'), 'danger'); return; }
    kits.countDialog(kitCheckoutId, meta.mode || 'used', meta.lines);
};

// Sends a booking. An answer that comes in the middle of a scan waits until that is over: the field it is typed into then has again
// what it had (desk-scan.js), and nobody typed anything for the next booking
async function sendBooking(url, body) {
    const at = performance.now();
    try { return await apiSend(url, body); }
    finally { while (_keyAt > at && performance.now() - _keyAt < SCANNING) await new Promise(done => { setTimeout(done, SCANNING); }); }
}

// A booking (server/src/modules/stock/book-routes.ts). An empty field is sent as none, so a record keeps the note it has. answer: the
// record; undefined for a booking without one.
async function bookItem(action, data) {
    for (const name of ['notes', 'jobNumber']) if (data[name] === '') data[name] = null;
    let res;
    try { res = await sendBooking('/api/inventory/' + action, data); } catch (msg) { return { success: false, error: msg }; }
    return { success: true, answer: await res.json().catch(() => undefined) };
}
