// A new item from the scan window, when nothing was found: the short form and the lookup of its barcode. It comes before
// scanner.js, which has the rest of the window.

window.showQuickAddForm = function () {
    document.getElementById('not-found').classList.add('d-none');
    var picker = document.getElementById('search-results-picker');
    if (picker) picker.classList.add('d-none');
    var qaForm = document.getElementById('quick-add-form');
    if (!qaForm) return;
    document.getElementById('qa-name').value = '';
    document.getElementById('qa-sku').value = window.currentScannedSku || '';
    document.getElementById('qa-location').value = '';
    document.getElementById('qa-qty').value = '1';
    document.getElementById('qa-type').value = '1';
    document.getElementById('qa-metadata-id').value = '';
    var nameErr = document.getElementById('qa-name-error');
    if (nameErr) nameErr.classList.add('d-none');
    qaForm.classList.remove('d-none');
    document.getElementById('qa-name').focus();
};

window.lookupScannedBarcode = function () {
    if (!window.currentScannedSku) {
        alert(t('No barcode to lookup'));
        return;
    }
    // Create/update hidden input with the scanned barcode
    var tempInput = document.getElementById('scanner-lookup-sku-temp');
    if (!tempInput) {
        tempInput = document.createElement('input');
        tempInput.type = 'hidden';
        tempInput.id = 'scanner-lookup-sku-temp';
        document.body.appendChild(tempInput);
    }
    tempInput.value = window.currentScannedSku;
    // Call the UPC lookup function of upc-lookup.js
    if (typeof openUpcLookup === 'function') {
        openUpcLookup('scanner-lookup-sku-temp', 'scanner-lookup-name');
    } else {
        alert(t('Lookup function not available'));
    }
};

window.lookupQaBarcode = function () {
    if (!window.currentScannedSku) {
        alert(t('No barcode to lookup'));
        return;
    }
    var tempInput = document.getElementById('scanner-lookup-sku-temp');
    if (!tempInput) {
        tempInput = document.createElement('input');
        tempInput.type = 'hidden';
        tempInput.id = 'scanner-lookup-sku-temp';
        document.body.appendChild(tempInput);
    }
    tempInput.value = window.currentScannedSku;
    if (typeof openUpcLookup === 'function') {
        openUpcLookup('scanner-lookup-sku-temp', 'scanner-lookup-name');
    } else {
        alert(t('Lookup function not available'));
    }
};

var quickAdding = false;    // one item at a time, whatever calls it
window.doQuickAdd = function () {
    if (quickAdding) return;
    var name = document.getElementById('qa-name').value.trim();
    var nameErr = document.getElementById('qa-name-error');
    if (!name) { nameErr.classList.remove('d-none'); document.getElementById('qa-name').focus(); return; }
    nameErr.classList.add('d-none');
    var qty      = parseInt(document.getElementById('qa-qty').value) || 1;
    var type     = parseInt(document.getElementById('qa-type').value);
    var location = document.getElementById('qa-location').value.trim() || null;
    var sku      = document.getElementById('qa-sku').value.trim() || null;
    var metadataId = parseInt(document.getElementById('qa-metadata-id').value) || null;
    quickAdding = true;
    setBtn('btn-quick-add', true);
    var no = lookupNo;
    apiSend('/api/inventory/quick-add', { name: name, quantity: qty, itemType: type, location: location, sku: sku, metadataId: metadataId })
        .then(function (r) { return r.json(); })
        .then(function (status) {
            if (no === lookupNo) { unbooked = Promise.resolve(status); loadItemStatus(status); }
            showActionAlert(t('Item added successfully.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
        })
        .catch(function (msg) { showActionAlert(msg || t('Failed to add item.')); })
        .finally(function () { quickAdding = false; setBtn('btn-quick-add', false); });
};
