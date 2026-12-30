// The card of the item on the Terminal: its numbers, warnings and who has it. What it shows is in terminal.ts, which comes
// after this file: here are only functions. That of a location and of a client's machine are here as well.

/** The text in one of the warnings of the card, or no warning without a text. */
function warn(id: string, text: string | null) {
    if (text) $(`${id}-text`).textContent = text;
    showIf(id, !!text);
}

function loadItem(item: ItemStatus) {
    currentItem = lastItem = cardItem = item;
    hideAllCards();
    // A piece has its place on its own card
    const sku = item.sku || '', place = item.unit ? '' : placeText(item);
    $('term-item-name').textContent = item.name;
    $('term-item-meta').textContent = sku && !item.unit ? `${place} · ${sku}` : sku || place;
    showIf('term-result', true);

    // How many can be handed out or used now
    const left = item.itemType === 0 ? item.quantity : item.availableQuantity;
    warn('term-warning', item.scanWarning);
    const care = maintenanceWarning(item);
    if (care) {
        $('term-maintenance-text').textContent = care.text;
        $('term-maintenance-warning').className = `alert ${care.cls} py-2 px-3 fs-6`;
    } else showIf('term-maintenance-warning', false);
    drawBadge(item, left);
    warn('term-stock-warning', left > 0 || item.unit ? null
        : item.itemType === 2 ? t('No complete kits available right now.')
        : item.itemType === 1 ? t('Out of stock - no units are available to check out.')
        : t('Out of stock - there is nothing left to use.'));

    // One part of the card for each kind. While kits are switched off, theirs only takes back what is still out
    showIf('term-reusable', item.itemType === 1);
    showIf('term-consumable', item.itemType === 0);
    showIf('term-kit', item.itemType === 2 && (kitsOn() || !!item.activeKitCheckouts?.length));
    $('term-stats').innerHTML = figures(item, left);
    if (item.itemType === 2) renderKitTerminal(item);
    else if (item.itemType === 1) {
        drawHolders(item);
        emptyCheckout();
        showPiece(item);
        inputOf('term-checkout-btn').disabled = left <= 0;
    } else {
        inputOf('term-adjust-qty').value = '1';
        clearJobNumber('term-adjust-job');
        inputOf('term-consume-btn').disabled = left <= 0;    // more can be added all the same
    }
    cameraScan.no = -1;    // the label was read for this card: drawn again after a booking, or stopped by hand, the camera stays off
}

/** The numbers of the item, as HTML: each with its name below it, three beside each other. */
function figures(item: ItemStatus, left: number): string {
    const figure = (number: string | number, name: string, look = '') =>
        `<div class="col-4"><div class="term-stat border"><div class="term-stat-value ${look}">${number}</div><div class="term-stat-label text-muted">${name}</div></div></div>`;
    const low = item.isLowStock ? 'text-warning' : '';
    if (item.itemType === 2)
        return figure(item.buildableQuantity, t('Kits'), item.buildableQuantity > 0 ? 'text-success' : 'text-danger') + figure(item.components?.length ?? 0, t('Items'), 'text-muted');
    if (item.itemType === 0) return figure(left, t('In Stock'), left > 0 ? low : 'text-danger') + figure(item.minimumQuantity, t('Min Qty'), 'text-muted') + asideLines(item, 'btn btn-outline-secondary term-btn px-3');

    // The stock bar (item-level.js), and the figures with its patterns, which say the same
    const bar = levelHtml(item), pattern = (part: string) => (bar ? `<i class="il-sw il-level-${part}"></i>` : '');
    const least = item.minimumQuantity > 0 ? `<span>${pattern('min')}${t('Min Qty')} ${item.minimumQuantity}</span>` : '';
    return [
        bar && `<div class="col-12 term-level">${bar}${least}</div>`,
        figure(item.quantity, t('Total')),
        figure(pattern('on') + left, t('Available'), left > 0 ? low || 'text-success' : 'text-danger'),
        figure(pattern('out') + outCount(item), t('Checked Out')),
        item.outForMaintenanceCount > 0 && figure(pattern('maint') + item.outForMaintenanceCount, t('In maintenance')),
        item.lostCount > 0 && figure(pattern('lost') + item.lostCount, t('Lost'), 'text-danger'),
        checkLine(item)
    ].filter(Boolean).join('');
}

/** Beside the name: nothing left, or little. Of a piece its own card says where it is. */
function drawBadge(item: ItemStatus, left: number) {
    const badge = $('term-stock-badge'), isOut = left <= 0, says = !item.unit && (isOut || item.isLowStock);
    badge.textContent = !says ? '' : isOut ? t('Out of stock') : t('Low stock');
    badge.className = `badge fs-6 ${!says ? 'd-none' : isOut ? 'bg-danger' : 'bg-warning text-dark'}`;
}

/** The page has this button for Admin and Manager only. */
const mayManage = () => !!$id('term-restock-btn');

// Written off without being lost (write-off.js)
const WRITE_OFF: WriteOffLook = { open: 'btn btn-outline-danger term-btn px-3', risk: 'btn btn-danger term-btn px-3', btn: 'btn btn-outline-secondary term-btn px-3', input: 'form-control term-input' };
async function termWriteOff(url: string, body: object): Promise<UnitQuestion | boolean> {
    const no = lookupNo;
    try {
        const answer = await bookOne(url, body, sendAsking);
        if (answer.status === 409) return await answer.json() as UnitQuestion;
    } catch (message) {
        showAlert(message || t('Action failed.'));
        return false;
    }
    showAlert(t('Written off.'), 'success');
    refresh(no);
    return true;
}

/** Who has pieces of the item, each with the button that brings them back. */
function drawHolders(item: ItemStatus) {
    const records = item.unit ? [] : partsLast(item.activeCheckouts || []);    // a piece has its own card
    // takeOut (parts-card.js) finds the row of a part in a machine by its record, and puts its question below it
    $('term-active-list').innerHTML = records.map((record) => `
        <div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item${record.installed || record.check ? ` flex-wrap gap-2" data-record="${record.id}` : ''}">
            <div><span class="fw-semibold">${esc(holderText(record))}</span><span class="text-muted ms-1">${record.unit ? esc(serialText(record)) : `×${record.quantity}`}</span>
                <div class="text-muted small">${fmtUtc(record.checkedOutAt, 'date')}</div></div>
            ${record.check?.order ? orderLink(record.check.order, 'btn btn-outline-secondary term-btn px-3')
                : `<button class="btn btn-success term-btn px-3" onclick="termCheckin(${record.id},${!!record.check})"><i class="bi bi-box-arrow-in-down me-1"></i>${returnText(record)}</button>`}
        </div>`).join('');
    // In check it can be written off, too, for Admin and Manager
    if (mayManage()) for (const record of records.filter((r) => r.check && !r.check.order)) {
        const back = document.querySelector(`#term-active-list [data-record="${record.id}"] > .btn`)!, buttons = document.createElement('div');
        buttons.className = 'd-flex flex-wrap justify-content-end gap-2 ms-auto';
        back.replaceWith(buttons);
        buttons.append(writeOffButton(item, { record }, WRITE_OFF, () => buttons, { book: termWriteOff }), back);
    }
    showIf('term-active', records.length > 0);
}

// One piece with a serial number (#10): its card, and the checkout for it alone while it is there. On the card of an item whose
// pieces on the shelf all have a number: ask for one. The next scan is that number: the cursor goes into the field, but no keyboard of a
// screen opens for it (sendScansTo takes the keys there), and a camera that read the label goes on
function showPiece(item: ItemStatus) {
    var box = $('term-reusable'), unit = item.unit, manage = mayManage();
    box.querySelectorAll('[data-unit], [data-need]').forEach(function (el) { el.remove(); });
    if (window.machineForm) machineForm!.card(item, $('term-active'), { btn: 'btn btn-outline-secondary term-btn', chosen: 'btn btn-primary term-btn', input: 'form-control term-input' }, function () {});
    $('term-checkout-box').classList.toggle('d-none', unit ? !canTake(unit) || item.availableQuantity < 1 : needsSerial(item));
    var stepper = $('term-co-qty').parentElement!;    // one piece is one: nothing to choose
    stepper.parentElement!.classList.toggle('d-none', !!unit);
    stepper.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input').forEach(function (el) { el.disabled = !!unit; });
    if (unit) {
        var id = unit.id;
        box.prepend(unitCard(item, { book: true, manage: manage }, { btn: 'btn btn-success term-btn px-3', set: 'btn btn-outline-secondary term-btn px-3', put: 'btn btn-outline-primary term-btn w-100 mt-2', row: 'btn btn-outline-secondary term-btn', off: WRITE_OFF }, {
            open: termPick,
            back: function (r, isLinked, at) { termCheckin(r.id, !!r.check, isLinked ? id : null, at); },
            found: function (r) { termOnPiece('/api/inventory/found', { recordId: r.id, notes: null }, t('Marked as found.')); },
            link: function (r) { termOnPiece('/api/inventory/units/link', { id: id, recordId: r.id }, t('Changes saved.')); },
            condition: function (condition) { termChange(item, () => bookOne('/api/inventory/units/condition', { id, conditionId: condition }).then(() => t('Changes saved.'))); }, writeOff: termWriteOff,
            seal: { manages: manage, run: function (_what, send) { termChange(item, send); } },
            put: termOnPiece, scans: scans
        }));
        return;
    }
    if (!needsSerial(item)) return;
    var note = document.createElement('div');
    note.className = 'alert alert-info py-3 px-3 fs-5';
    note.dataset.need = '';
    note.textContent = needsSerialText(item);
    box.prepend(note);
    if (window.matchMedia('(pointer: fine)').matches) { searchInput.focus(); searchInput.select(); }
    if (cameraScan.no === lookupNo) termStartScan(cameraScan.code);
}

// The condition of the piece on the card (#455), and its seal (#460). It is no booking: what was typed stays, and the piece still waits for the client scanned
// next. send gives what to say, null for nothing: it was cancelled
function termChange(item: ItemStatus, send: () => Promise<string | null>) {
    const no = lookupNo, before = unbooked, sent = send();
    const now = sent.then((said) => (said === null ? null : itemStatus(item.id, item.unit)));
    unbooked = unbookedStill(before, item, now);
    sent.then((said) => { if (said === null) return; picked.touch(); showAlert(said, 'success'); }, (message) => showAlert(message || t('Action failed.')));
    now.then((is) => {
        if (!is?.id) return;
        if (no === lookupNo && samePiece(currentItem, item)) loadItemKeepingTyped(is);
        else if (cardItem === item) cardItem = is;    // the client was scanned meanwhile, who brings the card back with what was typed
    }).catch(() => { /* the card stays as it is */ });
}

/** The form that hands the item out, without what was typed for the one before. */
function emptyCheckout() {
    for (const [id, value] of [['term-client-input', ''], ['term-client-id', ''], ['term-co-qty', '1']] as const) inputOf(id).value = value;
    showIf('term-client-dd', false);
    for (const id of ['term-co-job', 'term-adjust-job']) clearJobNumber(id);
    window.servicePick?.check();
}

// ── A location, and the machine of a client ──
function showLocation(location: FoundLocation) {
    var no = lookupNo;
    trail.show(location, function (box) { if (no === lookupNo) drawLocation(location, box); });
}
// before: the location scanned directly before this one, or null (box-card.js)
function drawLocation(location: FoundLocation, before: LocationFound | null) {
    hideAllCards();
    showIf('term-location', true);
    var item = lastItem, no = lookupNo, mine = unbooked;
    showLocationCard($('term-location-box'), location, item,
        { title: 'fw-bold fs-3 lh-sm', move: 'btn btn-primary term-btn term-btn-lg w-100', second: 'btn btn-outline-primary term-btn term-btn-lg w-100', row: 'btn btn-outline-secondary term-btn text-start' },
        {
            open: termPick, scans: scans, box: before,
            openBox: function (inner) { trail.end(); lookUp(findLocation(inner.code), inner.code); },
            sending: function () { trail.used(location); },
            moved: function (message) {
                if (lastItem === item) lastItem = null;
                if (unbooked === mine) unbooked = nothingUnbooked;
                trail.changed();
                done(message || t('{0} moved to {1}.', scanPieces.title(item!), location.name));
            },
            boxMoved: done,
            failed: function (message) { showAlert(message || t('Action failed.')); }
        });
    // Said, and the card is drawn with what is there now
    function done(message: string) {
        showAlert(message, 'success');
        if (no !== lookupNo) return;    // the next item was scanned meanwhile
        findLocation(location.code)
            .then(function (now) { if (no === lookupNo && now) showLocation(now); })
            .catch(function () {});
    }
}

// The number of a client's machine was scanned (#11): what is in it now
function showMachine(machine: ClientMachine) {
    var no = lookupNo;
    apiGet<ClientMachine>('/api/machines/client/' + machine.id).then(function (now) {
        if (no !== lookupNo) return;
        hideAllCards();
        showIf('term-location', true);
        machineCard($('term-location-box'), now, { title: 'fw-bold fs-3 lh-sm', row: 'btn btn-outline-secondary term-btn' }, { open: termPick });
    }).catch(function (message) { if (no === lookupNo) { hideAllCards(); showAlert(message || t('Action failed.')); } });
}
