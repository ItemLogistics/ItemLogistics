// "Undo" after a return or a release from check (#199): a message with the button for 8 seconds, and the booking that takes the
// return back (POST /api/inventory/checkin/undo). Whoever booked calls offerUndo with what the server answered. The overview
// (dashboard-todo.js) has the button in the row as well: it takes the event checkin-undone and shows the row as it was. The inventory
// reads the row of the item again and the item beside it; on any other page the window of the item is read again, or the page.
//
// An offer: { recordId, itemId, checkedInAt, notes, name, check }. checkedInAt is the time of the return as the answer has it,
// notes the note of the record from before the return, name that of the item, with the serial number of a piece, check whether the
// pieces were in check, unlink (only where it is so) that the return said which piece it was (#10), which the record does not name any
// more once it is undone.
(function () {
    const STAYS = 8000, KEPT = 'it-undo';
    const BRAKE = 700;    // ms after the message came in which a click still belongs to the one that booked
    const booking = new Map<number, Promise<void>>();    // the records on their way, with their answer: whoever presses meanwhile gets the same
    let last: HTMLElement | null = null;    // the message shown last

    // The view of an item (item-panel.js, after this file); the Terminal has none, and reads the item of its card again (terminal.js)
    const view = () => (typeof itemView === 'undefined' ? null : itemView);
    const undone = (offer: UndoOffer) => (offer.check ? t('In check again.') : t('Check-in undone.'));
    const toastOf = (id: number) => document.querySelector(`#toast-container [data-undone="${id}"]`);
    const keep = (value: { offer: UndoOffer; page: string; until: number } | null) => { try { if (value) sessionStorage.setItem(KEPT, JSON.stringify(value)); else sessionStorage.removeItem(KEPT); } catch { /* no storage */ } };

    // answer: that of the return; typed: the note that was sent with it; before: the note the page showed until then, unless the note
    // went on another record of the check place, or was typed at the question about a seal: then the answer says it (notesBefore). null: it cannot be undone, as a piece of a kit,
    // a part taken out of a machine, or one that went into check as its seal was broken (inCheck)
    window.undoOffer = (answer, { name, check, typed, before }) => (!answer?.checkedInAt || answer.kitCheckoutId || answer.installed || answer.inCheck ? null
        : { recordId: answer.id, itemId: answer.inventoryItemId, checkedInAt: answer.checkedInAt, notes: 'notesBefore' in answer ? answer.notesBefore || null : typed ? before || null : answer.notes, name: answer.unit ? `${name} (S/N ${answer.unit.serialNumber})` : name, check: !!check });

    // The return of a piece with a serial number, on the cards of the scan window and the Terminal, which have said it already.
    // isLinked: it was "This is the one from ..."
    window.offerPieceUndo = function (record, name, check, isLinked) {
        const offer = undoOffer(record, { name, check });
        if (offer) offerUndo(isLinked ? { ...offer, unlink: true } : offer, true);
    };

    // Shows the message. isSaid: the page has said it already, so a screen reader does not hear it twice. The window of an item loads its
    // page again when it closes: the message is there again for the rest of its time
    window.offerUndo = function (offer, isSaid, stays = STAYS) {
        const text = `${offer.name}: ${offer.check ? t('Back in stock.') : t('Checked in.')}`, from = performance.now();
        const el = document.createElement('div');
        el.className = 'toast align-items-center text-bg-success border-0';
        if (!isSaid) el.setAttribute('role', 'alert');
        el.dataset.undone = offer.recordId as unknown as string;    // it is written as text
        el.innerHTML = `<div class="d-flex align-items-center"><div class="toast-body">${escHtml(text)}</div>
            <button type="button" class="btn il-btn ms-auto" data-undo aria-label="${escHtml(t('Undo'))}: ${escHtml(offer.name)}"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>${escHtml(t('Undo'))}</button>
            <button type="button" class="btn-close btn-close-white mx-2" data-bs-dismiss="toast" aria-label="${escHtml(t('Close'))}"></button></div>`;
        // An open window holds the cursor; in this message it may be
        el.addEventListener('focusin', e => e.stopPropagation());
        el.querySelector('[data-undo]')!.addEventListener('click', async e => {
            if (performance.now() - from < BRAKE) return;
            const button = e.currentTarget as HTMLButtonElement;
            button.disabled = true;
            try { await undoCheckIn(offer); } catch (message) { button.disabled = false; showToast(`${offer.name}: ${message}`, 'danger'); }
        });
        el.addEventListener('hidden.bs.toast', () => { el.remove(); if (last === el) keep(null); });
        toastOf(offer.recordId)?.remove();
        document.getElementById('toast-container')!.append(el);
        new bootstrap.Toast(el, { delay: stays }).show();
        last = el;
        keep({ offer, page: location.href, until: Date.now() + stays });
    };

    // The item as it is by now; null: nothing can be read
    async function itemNow(id: number) {
        try { const answer = await apiFetch(`/api/inventory/item/${id}`, { cache: 'no-store' }); return answer.ok ? await answer.json() as ItemDetails : null; } catch { return null; }
    }

    // Takes the return back, once however often it is pressed; throws the message of a refusal, to everybody who pressed
    window.undoCheckIn = function (offer) {
        const id = offer.recordId;
        if (!booking.has(id)) booking.set(id, takeBack(offer).finally(() => booking.delete(id)));
        return booking.get(id)!;
    };

    async function takeBack(offer: UndoOffer) {
        const { recordId, checkedInAt, notes } = offer, sent: { recordId: number; checkedInAt: string; notes: string | null; unlink?: true } = { recordId, checkedInAt, notes };
        if (offer.unlink) sent.unlink = true;
        try { await apiSend('/api/inventory/checkin/undo', sent); } catch (message) {
            // The answer got lost, or somebody else was faster: when the record is open again, it is undone. Else what the page shows
            // is read again, as something else has changed
            const item = await itemNow(offer.itemId);
            if (!item?.activeCheckouts?.some(record => record.id === recordId)) {
                if (item) {
                    document.dispatchEvent(new CustomEvent('checkin-not-undone'));
                    if (view()?.inPanel) view()!.changed(offer.itemId);
                    if (view() && _currentItemId === offer.itemId) refreshModal!();
                }
                throw message;
            }
        }
        toastOf(recordId)?.remove();
        keep(null);
        const said = `${offer.name}: ${undone(offer)}`;
        showToast(said);
        let isShown = !document.dispatchEvent(new CustomEvent('checkin-undone', { detail: offer, cancelable: true }));
        // The list beside the item reads its row; the window of an item (inventory-detail.js) loads the page behind it again when it closes
        if (view() && (view()!.inPanel || _currentItemId !== null)) {
            isShown = true;
            view()!.changed(offer.itemId);
            if (_currentItemId === offer.itemId) refreshModal!();
        }
        if (!isShown) reloadPage!(said);
    }

    document.addEventListener('DOMContentLoaded', () => {
        let kept = null as { offer: UndoOffer; page: string; until: number } | null;
        try { kept = JSON.parse(sessionStorage.getItem(KEPT)!) as typeof kept; } catch { /* no storage */ }
        keep(null);
        const left = kept?.page === location.href ? kept.until - Date.now() : 0;
        if (left > 1000) offerUndo(kept!.offer, false, Math.min(left, STAYS));
    });
}());
