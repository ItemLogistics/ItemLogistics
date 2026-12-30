// What is booked on the card of an item on the Terminal: hand out, check in, use and restock, and for a piece what its own card
// (unit-card.js) offers. What it books on is in terminal.ts, which comes after this file: here are only functions.

/** btn: off until the answer is there. null: a question about a seal was cancelled (sendSealed), and nothing is booked */
function apiPost<Answer extends Response | null = Response>(url: string, body: object, btn?: HTMLButtonElement | null, send: (url: string, body: object) => Promise<Answer> = apiSend as typeof send): Promise<Answer> {
    const setOff = (isOff: boolean) => { if (btn) btn.disabled = isOff; };
    setOff(true);
    var before = unbooked, no = lookupNo;
    unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
    return send(url, body).then(function (answer) {
        if ((answer === null || answer.status === 409) && no === lookupNo) unbooked = before;    // a question: nothing is booked yet
        return answer;
    }).catch(function (msg) {
        if (no === lookupNo) unbooked = before;
        if (msg === noAnswer()) refreshKeepingTyped(no);    // it may have been booked: the card shows what is true now
        throw msg;
    }).finally(() => setOff(false));
}

/** Books for the item on the card, says what was done, and shows the item as it is then. job: the field that is emptied then */
async function bookItem(button: string, url: string, body: object, says: (answer: Response) => string | Promise<string>, how: { job?: string; failed: string }) {
    const no = lookupNo;
    try {
        const said = await says(await apiPost(url, body, $(button) as HTMLButtonElement));
        if (how.job && no === lookupNo) clearJobNumber(how.job);
        window.servicePick?.check();
        showAlert(said, 'success');
        refresh(no);
    } catch (message) {
        showAlert(message || how.failed);
    }
}

window.termCheckout = () => {
    if (!currentItem) return;
    const { id, unit } = currentItem, to = borrower('term-client-input', 'term-client-id');
    if (!to.name) {
        showAlert(t('Enter a borrower name first.'), 'warning');
        $('term-client-input').focus();
        return;
    }
    const quantity = unit ? 1 : quantityIn('term-co-qty');    // one piece is one: its field is not shown
    if (quantity === null) return;
    const sent = { itemId: id, checkedOutBy: to.name, clientId: to.id, quantity, notes: null, jobNumber: jobNumberFrom('term-co-job'), serviceId: window.servicePick?.value($id('term-service')) || undefined,
        ...(unit && { unitId: unit.id, recordId: saidThere($('term-reusable')) }) };
    const says = async (answer: Response) => t('Checked out to {0}.', (await answer.json() as CheckoutRecord).checkedOutBy);
    bookItem('term-checkout-btn', '/api/inventory/checkout', sent, says, { job: 'term-co-job', failed: t('Check out failed.') });
};

// The buttons of the card of a piece (unit-card.js), also those for its condition, its place, its seal and its write-off, are off until it is shown again
function bookOne<Answer extends Response | null = Response>(url: string, body: object, send: (url: string, body: object) => Promise<Answer> = apiSend as typeof send): Promise<Answer> {
    var buttons = $('term-reusable').querySelectorAll<HTMLButtonElement>('[data-act], [data-set], [data-set-condition], [data-put], [data-write-off], [data-seal] button');
    buttons.forEach(function (b) { b.disabled = true; });
    var allow = function () { buttons.forEach(function (b) { b.disabled = false; }); };
    return apiPost(url, body, null, send).then(function (answer) { if (answer === null || answer.status === 409) allow(); return answer; }, function (msg) { allow(); throw msg; });
}

// The same where a seal can be asked about (#460), at the buttons it was pressed with
function bookSealed(url: string, body: { recordId?: number }, at: Element | null | undefined) {
    const item = cardItem, unit = item?.unit ?? item?.activeCheckouts?.find(({ id }) => id === body.recordId)?.unit;
    return bookOne(url, body, (to, sent) => sendSealed(to, sent, at, item ? scanPieces.title(unit ? { name: item.name, unit } : item) : ''));
}

// at: the buttons on the card of a piece; those in the list are found by their call. unitId: the piece that came back, when the record does not name it yet (#10). The return of a piece can be undone (check-in-undo.js)
// A part comes out of its machine with the same button (parts-card.js); how many is asked below its row. The item is that of the card:
// it can still be pressed while the next code is looked up, and then there is no currentItem
window.termCheckin = function (recordId, check, unitId, at) {
    var no = lookupNo, buttons = at || document.querySelector('#term-active-list [onclick^="termCheckin(' + recordId + ',"]'), item = cardItem, sent: { recordId: number; notes: null; unitId?: number } = { recordId: recordId, notes: null }, part = installedRecord(item, recordId);
    if (part && !unitId) return takeOut(part, {
        at: document.querySelector('#term-active-list [data-record="' + recordId + '"]')!, look: { go: 'btn btn-primary term-btn px-3', btn: 'btn btn-outline-secondary term-btn px-3' }, failed: showAlert, buttons: buttons,
        book: function (url, body, where) {
            return bookSealed(url, body, where).then(function (answer) { if (answer === null) return; showAlert(window.sealAsk?.said(answer) || t('Taken out.'), 'success'); refresh(no); }).catch(function (msg) { showAlert(msg || t('Action failed.')); });
        }
    });
    if (unitId) sent.unitId = unitId;
    bookSealed('/api/inventory/checkin', sent, buttons)
        .then(async function (answer) {
            if (answer === null) return;
            var record = await answer.json() as CheckedInRecord;
            showAlert(window.sealAsk?.said(answer) || (part ? t('Taken out.') : check ? t('Back in stock.') : t('Checked in.')), 'success');
            refresh(no);
            if (record.unit) offerPieceUndo(record, item!.name, !!check, !!unitId);
        })
        .catch(function (msg) { showAlert(msg || t('Check in failed.')); });
};

// For Admin and Manager, on the card of a piece: it turned up, or it is the one that was lost without its number
function termOnPiece(url: string, body: object, said: string, at?: Element) {
    var no = lookupNo;
    bookSealed(url, body, at).then(function (answer) { if (answer === null) return; showAlert(window.sealAsk?.said(answer) || said, 'success'); refresh(no); }).catch(function (msg) { showAlert(msg || t('Action failed.')); });
}

window.termConsume = () => {
    if (!currentItem) return;
    if (picked.expired()) { showAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
    const quantity = quantityIn('term-adjust-qty'), client = picked.get();
    if (quantity === null) return;
    const sent = { itemId: currentItem.id, quantity, notes: null, jobNumber: jobNumberFrom('term-adjust-job'), clientId: client && client.id };
    bookItem('term-consume-btn', '/api/inventory/consume', sent, () => consumedText(quantity, client), { job: 'term-adjust-job', failed: t('Consume failed.') });
};

// Only Admin and Manager have the button. A job number is only for what is used, so one that was typed goes
window.termRestock = () => {
    if (!currentItem || !$id('term-restock-btn')) return;
    const quantity = quantityIn('term-adjust-qty');
    if (quantity === null) return;
    clearJobNumber('term-adjust-job');
    bookItem('term-restock-btn', '/api/inventory/restock', { itemId: currentItem.id, quantity, notes: null },
        () => tn(quantity, 'Restocked {0} unit.', 'Restocked {0} units.'), { failed: t('Restock failed.') });
};
