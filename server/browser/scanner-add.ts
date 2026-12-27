// A new item from the scan window, when nothing was found: the short form and the lookup of its barcode. It comes before
// scanner.js, which has the rest of the window. Only Admin and Manager have the form.

window.showQuickAddForm = () => {
    showScanPart('not-found', false);
    showScanPart('search-results-picker', false);
    if (!document.getElementById('quick-add-form')) return;
    const start = { name: '', sku: currentScannedSku || '', location: '', qty: '1', type: '1', 'metadata-id': '' };
    for (const [field, value] of Object.entries(start)) scanField(`qa-${field}`).value = value;
    showScanPart('qa-name-error', false);
    showScanPart('quick-add-form', true);
    scanField('qa-name').focus();
};

// upc-lookup.js reads the barcode from a field and, by the name of the second one, knows that the product goes into the short form.
// The field here is one of its own: what is typed into the form as the SKU is not what was scanned
window.lookupQaBarcode = () => {
    if (!currentScannedSku) { alert(t('No barcode to lookup')); return; }
    let scanned = document.getElementById('scanner-lookup-sku-temp') as HTMLInputElement | null;
    if (!scanned) {
        scanned = Object.assign(document.createElement('input'), { type: 'hidden', id: 'scanner-lookup-sku-temp' });
        document.body.append(scanned);
    }
    scanned.value = currentScannedSku;
    if (typeof openUpcLookup !== 'function') { alert(t('Lookup function not available')); return; }
    openUpcLookup(scanned.id, 'scanner-lookup-name');
};

let isQuickAdding = false;    // one item at a time, whatever calls it
window.doQuickAdd = () => {
    if (isQuickAdding) return;
    const read = (field: string): string => scanField(`qa-${field}`).value.trim(), name = read('name'), no = lookupNo;
    showScanPart('qa-name-error', !name);
    if (!name) { scanField('qa-name').focus(); return; }
    const quantity = scanQuantity('qa-qty');
    if (quantity === null) return;
    const sent = { name, quantity, itemType: parseInt(read('type')), location: read('location') || null, sku: read('sku') || null, metadataId: parseInt(read('metadata-id')) || null };
    isQuickAdding = true;
    const added = apiSend('/api/inventory/quick-add', sent).then((answer) => answer.json() as Promise<ItemStatus>).then((item) => {
        // Unless something else was scanned meanwhile its card is shown, and a client scanned next takes it
        if (no === lookupNo) { unbooked = Promise.resolve(item); loadItemStatus(item); }
        showActionAlert(t('Item added successfully.'), 'success');
        stockChanged();
    });
    whileSending('btn-quick-add', added.finally(() => { isQuickAdding = false; }), t('Failed to add item.'));
};
