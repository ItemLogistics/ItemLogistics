// What is booked on the card of the scan window: hand out, check in, lost, use and restock. What it books on is in
// scanner.js, which comes after this file: here are only functions.

function setBtn(id, loading) {
    var btn = document.getElementById(id);
    if (!btn) return;
    btn.disabled = loading;
}

function book(url, body) {
    var before = unbooked, no = lookupNo;
    unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
    return apiSend(url, body).catch(function (msg) {
        if (no === lookupNo) unbooked = before;
        if (msg === noAnswer()) refreshCurrentItem(no);    // it may have been booked: the card shows what is true now
        throw msg;
    });
}

window.doCheckout = function () {
    if (!currentItem) return;
    var client   = picked.get();
    var name     = client ? client.displayName : document.getElementById('checkout-client-input').value.trim();
    var clientId = client ? client.id : parseInt(document.getElementById('checkout-client-id').value) || null;
    var qty      = parseInt(document.getElementById('action-qty').value) || 1;
    var notes    = document.getElementById('action-notes').value.trim() || null;
    var nameErr  = document.getElementById('checkout-client-err');
    if (!name) { nameErr.classList.remove('d-none'); document.getElementById('checkout-client-input').focus(); return; }
    nameErr.classList.add('d-none');
    setBtn('btn-checkout', true);
    var no = lookupNo;
    book('/api/inventory/checkout', { itemId: currentItem.id, checkedOutBy: name, clientId: clientId, quantity: qty, notes: notes, jobNumber: jobNumberFrom('action-job') })
        .then(function () {
            if (no === lookupNo) {
                document.getElementById('checkout-client-input').value = '';
                document.getElementById('checkout-client-id').value = '';
                document.getElementById('checkout-client-dd').classList.add('d-none');
                clearJobNumber('action-job');
            }
            showActionAlert(client ? t('Checked out to {0}.', name) : t('Checked out successfully.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) { showActionAlert(msg || t('Check out failed.')); })
        .finally(function () { setBtn('btn-checkout', false); });
};

window.doCheckin = function (recordId, check) {
    var no = lookupNo;
    document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = true; });
    book('/api/inventory/checkin', { recordId: recordId, notes: null })
        .then(function () {
            showActionAlert(check ? t('Back in stock.') : t('Checked in successfully.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) {
            showActionAlert(msg || t('Check in failed.'));
            document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = false; });
        });
};

window.doMarkLost = function (recordId) {
    if (!confirm(t('Mark this item as lost?'))) return;
    var no = lookupNo;
    document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = true; });
    book('/api/inventory/lost', { recordId: recordId, notes: null })
        .then(function () {
            showActionAlert(t('Item marked as lost.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) {
            showActionAlert(msg || t('Action failed.'));
            document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = false; });
        });
};

window.doConsume = function () {
    if (!currentItem) return;
    if (picked.expired()) { showActionAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
    var qty   = parseInt(document.getElementById('consume-qty').value) || 1;
    var notes = document.getElementById('consume-notes').value.trim() || null;
    var client = picked.get();
    setBtn('btn-consume', true);
    var no = lookupNo;
    book('/api/inventory/consume', { itemId: currentItem.id, quantity: qty, notes: notes, jobNumber: jobNumberFrom('consume-job'), clientId: client && client.id })
        .then(function () {
            showActionAlert(consumedText(qty, client), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) { showActionAlert(msg || t('Consume failed.')); })
        .finally(function () { setBtn('btn-consume', false); });
};

window.doRestock = function () {
    if (!currentItem) return;
    // Quantity and notes are the fields that "Consume stock" reads too.
    var qty   = parseInt(document.getElementById('consume-qty').value) || 1;
    var notes = document.getElementById('consume-notes').value.trim() || null;
    setBtn('btn-restock', true);
    var no = lookupNo;
    clearJobNumber('consume-job');
    book('/api/inventory/restock', { itemId: currentItem.id, quantity: qty, notes: notes })
        .then(function () {
            showActionAlert(tn(qty, 'Restocked {0} unit.', 'Restocked {0} units.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) { showActionAlert(msg || t('Restock failed.')); })
        .finally(function () { setBtn('btn-restock', false); });
};
