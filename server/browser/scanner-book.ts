// What is booked on the card of the scan window: hand out, check in, lost, use and restock. What it books on is in
// scanner.js, which comes after this file: here are only functions.

// ── What the fields of a form say: at least one piece, else null, which is told, and no notes as null ──
function scanQuantity(id: string): number | null {
    const quantity = piecesFrom(scanField(id).value);
    if (quantity === null) showActionAlert(noQuantity());
    return quantity;
}
function scanNotes(id: string): string | null { return scanField(id).value.trim() || null; }

// null: a question about a seal was cancelled (sendSealed), and nothing is booked
function book<Answer extends Response | null = Response>(url: string, body: object, send: (url: string, body: object) => Promise<Answer> = apiSend as typeof send): Promise<Answer> {
    var before = unbooked, no = lookupNo;
    unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
    return send(url, body).then(function (answer) {
        if ((answer === null || answer.status === 409) && no === lookupNo) unbooked = before;    // a question: nothing is booked yet
        return answer;
    }).catch(function (msg) {
        if (no === lookupNo) unbooked = before;
        if (msg === noAnswer()) refreshCurrentItem(no);    // it may have been booked: the card shows what is true now
        throw msg;
    });
}

// Something was booked: the page is loaded again once the window is closed, the list of the overview at once
function stockChanged(): void {
    pageIsOld();
    window.loadAvailableItems?.();
}
// no: the lookup the item on the card is from, which is read again
function sayBooked(message: string, no: number): void {
    showActionAlert(message, 'success');
    stockChanged();
    refreshCurrentItem(no);
}

// While its request is on its way, the button of a form cannot be pressed again
function whileSending(buttonId: string, request: Promise<void>, failed: string): void {
    const button = document.getElementById(buttonId) as HTMLButtonElement;
    button.disabled = true;
    request.catch((message) => showActionAlert(message || failed)).finally(() => { button.disabled = false; });
}

window.doCheckout = () => {
    const item = currentItem, no = lookupNo;
    if (!item) return;
    const client = picked.get(), field = scanField('checkout-client-input'), name = client ? client.displayName : field.value.trim();
    showScanPart('checkout-client-err', !name);
    if (!name) { field.focus(); return; }
    const quantity = scanQuantity('action-qty');
    if (quantity === null) return;
    const sent = {
        itemId: item.id, checkedOutBy: name, clientId: client ? client.id : parseInt(scanField('checkout-client-id').value) || null,
        quantity, notes: scanNotes('action-notes'), jobNumber: jobNumberFrom('action-job'),
        serviceId: window.servicePick?.value(document.getElementById('checkout-service')) || undefined,
        // A piece with a serial number, and whether it was on the shelf if that was asked
        ...(item.unit ? { unitId: item.unit.id, recordId: saidThere(scanPart('reusable-actions')) } : {})
    };
    whileSending('btn-checkout', book('/api/inventory/checkout', sent).then(() => {
        // Of another item that was scanned meanwhile the form stays as it is
        if (no === lookupNo) {
            for (const id of ['checkout-client-input', 'checkout-client-id']) scanField(id).value = '';
            showScanPart('checkout-client-dd', false);
            clearJobNumber('action-job');
            window.servicePick?.check();
        }
        sayBooked(client ? t('Checked out to {0}.', name) : t('Checked out successfully.'), no);
    }), t('Check out failed.'));
};

// The buttons of the records and of the card of a piece (unit-card.js), also those for its condition, its place, its software, its seal and its write-off, off until the answer is there
function switchOff(): () => void {
    const buttons = document.querySelectorAll<HTMLButtonElement>('#checkout-list button, #reusable-actions :is([data-act], [data-set], [data-set-condition], [data-put], [data-write-off], [data-software] button, [data-seal] button)');
    const allow = (isAllowed: boolean): void => buttons.forEach((button) => { button.disabled = !isAllowed; });
    allow(false);
    return () => allow(true);
}

// Books on one record. Gives what the server says about the record, or null. at: the buttons it was pressed with, where a seal is asked about (#460)
async function bookOne(url: string, body: object, said: string, failed: string, at?: Element | null): Promise<CheckedInRecord | null> {
    const no = lookupNo, item = currentItem, allowAgain = switchOff();
    try {
        const answer = await book(url, body, (to, sent) => sendSealed(to, sent, at, sealedName(item, sent)));
        if (answer === null) { allowAgain(); return null; }
        sayBooked(window.sealAsk?.said(answer) ?? said, no);
        return await (answer.json() as Promise<CheckedInRecord>).catch(() => null);
    } catch (message) {
        allowAgain();
        showActionAlert(typeof message === 'string' && message || failed);
        return null;
    }
}

// What a message calls the piece a booking is about: that on the card, or that of the record in the list of the item
function sealedName(item: ItemStatus | null, { recordId }: { recordId?: number }): string {
    const unit = item?.unit ?? item?.activeCheckouts?.find(({ id }) => id === recordId)?.unit;
    return item ? scanPieces!.title(unit ? { name: item.name, unit } : item) : '';
}

// at: the buttons on the card of a piece; those in the list are found by their call. unitId: the piece that came back, when the record does not name it yet (#10). The return of a piece can be undone (check-in-undo.js)
// A part comes out of its machine with the same button (parts-card.js); how many is asked below its row
window.doCheckin = function (recordId, check, unitId, at) {
    var item = currentItem, buttons = at || besideCall('doCheckin(' + recordId + ','), sent: { recordId: number; notes: null; unitId?: number } = { recordId: recordId, notes: null }, part = installedRecord(item, recordId);
    if (part && !unitId) return takeOut(part, {
        at: document.querySelector('#checkout-list [data-record="' + recordId + '"]')!, look: { go: 'btn il-btn il-btn-go', btn: 'btn il-btn' }, failed: showActionAlert, buttons: buttons,
        book: function (url, body, where) { return bookOne(url, body, t('Taken out.'), t('Action failed.'), where); }
    });
    if (unitId) sent.unitId = unitId;
    return bookOne('/api/inventory/checkin', sent, part ? t('Taken out.') : check ? t('Back in stock.') : t('Checked in successfully.'), t('Check in failed.'), buttons)
        .then(function (record) { if (record && record.unit) offerPieceUndo(record, item!.name, !!check, !!unitId); });
};

window.doMarkLost = (recordId, at) => { if (confirm(t('Mark this item as lost?'))) void bookOne('/api/inventory/lost', { recordId, notes: null }, t('Item marked as lost.'), t('Action failed.'), at ?? besideCall(`doMarkLost(${recordId})`)); };

// Written off without being lost (write-off.js), for Admin and Manager
const WRITE_OFF: WriteOffLook = { open: 'btn il-btn il-btn-quiet il-btn-risk', risk: 'btn il-btn', btn: 'btn il-btn il-btn-quiet', input: 'form-control' };
async function doWriteOff(url: string, body: object): Promise<UnitQuestion | boolean> {
    const no = lookupNo, allowAgain = switchOff();
    keptClient.touch();    // as apiSend does for a booking (kept-client.js)
    try {
        const answer = await book(url, body, sendAsking);
        if (answer.status !== 409) { sayBooked(t('Written off.'), no); return true; }
        allowAgain();
        return await answer.json() as UnitQuestion;
    } catch (message) {
        allowAgain();
        showActionAlert(typeof message === 'string' && message || t('Action failed.'));
        return false;
    }
}

// For Admin and Manager, on the card of a piece: it turned up, or it is the one that was lost without its number
function doMarkFound(recordId: number): void { bookOne('/api/inventory/found', { recordId: recordId, notes: null }, t('Marked as found.'), t('Action failed.')); }
function doLinkPiece(recordId: number, unitId: number): void { bookOne('/api/inventory/units/link', { id: unitId, recordId: recordId }, t('Changes saved.'), t('Action failed.')); }

// Something about the piece on the card that is no booking, such as its condition (#455) or what software is on it (#459), or its seal (#460): the piece still waits for the
// client scanned next, as it is then. send gives what to say, null for nothing: it was cancelled
function changePiece(item: ItemStatus, send: () => Promise<string | null>): void {
    const no = lookupNo, before = unbooked, allowAgain = switchOff(), sent = send();
    const now = sent.then((said) => (said === null ? null : itemStatus(item.id, item.unit)));
    unbooked = unbookedStill(before, item, now);
    sent.then((said) => { if (said === null) { allowAgain(); return; } picked.touch(); showActionAlert(said, 'success'); stockChanged(); }, (message) => { allowAgain(); showActionAlert(message || t('Action failed.')); });
    now.then((is) => {
        if (!is?.id) return;
        if (no === lookupNo && samePiece(currentItem, item)) loadItemStatus(is);
        else if (cardItem === item) cardItem = is;    // the client was scanned meanwhile, who brings the card back with what was typed
    }).catch(() => { /* the card shows what it did */ });
}
function doSetCondition(item: ItemStatus, id: number, conditionId: number | null): void {
    changePiece(item, () => book('/api/inventory/units/condition', { id, conditionId }).then(() => t('Changes saved.')));
}

// ── A consumable: used up, or refilled. Both read the same fields, but a refill has no job number ──
window.doConsume = () => {
    const item = currentItem, no = lookupNo;
    if (!item) return;
    if (picked.expired()) { showActionAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
    const quantity = scanQuantity('consume-qty'), client = picked.get();
    if (quantity === null) return;
    const sent = { itemId: item.id, quantity, notes: scanNotes('consume-notes'), jobNumber: jobNumberFrom('consume-job'), clientId: client && client.id };
    whileSending('btn-consume', book('/api/inventory/consume', sent).then(() => sayBooked(consumedText(quantity, client), no)), t('Consume failed.'));
};

window.doRestock = () => {
    const item = currentItem, no = lookupNo;
    if (!item) return;
    const quantity = scanQuantity('consume-qty'), sent = { itemId: item.id, quantity, notes: scanNotes('consume-notes') };
    if (quantity === null) return;
    clearJobNumber('consume-job');
    whileSending('btn-restock', book('/api/inventory/restock', sent).then(() => sayBooked(tn(quantity, 'Restocked {0} unit.', 'Restocked {0} units.'), no)), t('Restock failed.'));
};
