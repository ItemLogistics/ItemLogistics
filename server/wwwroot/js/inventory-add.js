// The add window of /Inventory, for Admin and Manager.
initSkuScanner('add-sku', 'add-sku-scan-btn', 'add-sku-scan-cancel', 'add-sku-scanner-area',
               'add-sku-scanner-viewport', 'add-sku-scanner-video',
               'add-sku-capture-input', 'add-sku-scan-hint');

// ── Add Item Modal ────────────────────────────────────────────────────────────
var _addItemModal = null;
var _addTagInput = null;  // tag type-ahead controller for the Add modal
var _addOwnNumber = null; // number templates module: the template chosen for an own number
var _addSaving = false;   // a new item is being sent
var _addSdsName = null;   // confirmed chemical name to attach to the new item on save (SDS module)

// Preview an SDS lookup in the Add modal (the item does not exist yet, so itemId=0 = no save).
async function lookupAddSds() {
    var nameField = document.getElementById('add-sds-name');
    var name = (nameField.value || '').trim();
    if (!name) { name = document.getElementById('add-name').value.trim(); nameField.value = name; }
    var status = document.getElementById('add-sds-status');
    var result = document.getElementById('add-sds-result');
    var btn = document.getElementById('add-sds-lookup-btn');
    _addSdsName = null;
    result.innerHTML = '';
    if (!name) { status.innerHTML = '<span class="text-danger">' + t('Enter a chemical name first.') + '</span>'; return; }
    btn.disabled = true;
    status.innerHTML = '<span class="text-muted"><span class="spinner-border spinner-border-sm me-1"></span>' + t('Searching PubChem…') + '</span>';
    try {
        var res = await fetch('/api/sds/lookup?itemId=0&name=' + encodeURIComponent(name), { method: 'POST' });
        if (!res.ok) { status.innerHTML = '<span class="text-danger">' + t('Lookup failed.') + '</span>'; return; }
        var data = await res.json();
        if (!data.success) {
            var html = '<span class="text-warning">' + escHtml(data.error || t('No data found.')) + '</span>';
            if (data.suggestions && data.suggestions.length) {
                html += '<div class="mt-1"><span class="text-muted">' + t('Did you mean:') + '</span> ' +
                    data.suggestions.map(function (s) {
                        return '<button type="button" class="btn btn-sm btn-outline-secondary me-1 mb-1" data-name="' + escHtml(s) + '" onclick="addSdsSuggest(this.dataset.name)">' + escHtml(s) + '</button>';
                    }).join('') + '</div>';
            } else if (data.error !== t('This source is switched off.') && data.error !== t('Lookup failed: no connection.')) {
                html += '<div class="text-muted small mt-1">' + t('Try a chemical name rather than a brand or product name.') + '</div>';
            }
            status.innerHTML = html;
            return;
        }
        _addSdsName = name;
        status.innerHTML = '<span class="text-success"><i class="bi bi-check-lg me-1"></i>' + t('Found. Will attach when you save.') + '</span>';
        result.innerHTML = (data.sheets || []).map(sdsCardHtml).join('');
    } catch {
        status.innerHTML = '<span class="text-danger">' + t('Network error.') + '</span>';
    } finally { btn.disabled = false; }
}

function addSdsSuggest(name) {
    document.getElementById('add-sds-name').value = name;
    lookupAddSds();
}

// F8 on another page (desk-keys.js) leads here with ?add=1 and what is known. The address forgets it: the page is loaded anew after saving
document.addEventListener('DOMContentLoaded', () => {
    const to = new URL(location.href), known = { name: to.searchParams.get('name') ?? '', sku: to.searchParams.get('sku') ?? '' };
    if (to.searchParams.get('add') !== '1') return;
    ['add', 'name', 'sku'].forEach(name => to.searchParams.delete(name));
    history.replaceState(history.state, '', to);
    openAddItemModal(known);
});

// name, sku: what is known of the new item already
async function openAddItemModal({ name = '', sku = '' } = {}) {
    if (!_addItemModal) {
        _addItemModal = new bootstrap.Modal(document.getElementById('addItemModal'));
        // Not after a time: a slow device would take the focus from a field somebody types in already (site.js gives it back)
        document.getElementById('addItemModal').addEventListener('shown.bs.modal', () => document.getElementById('add-name').focus());
        document.getElementById('add-expiry').addEventListener('input', () => document.getElementById('add-expiry-error').classList.add('d-none'));
    }
    // Reset form
    document.getElementById('add-name').value = name;
    document.getElementById('add-quantity').value = '0';
    document.getElementById('add-min-quantity').value = '0';
    document.getElementById('add-sku').value = sku;
    document.getElementById('add-metadata-id').value = '';    // the product a lookup finds for this item (upc-lookup.js)
    document.getElementById('add-match-badge').classList.add('d-none');
    _addOwnNumber = null;
    document.getElementById('add-own-number').classList.add('d-none');
    document.getElementById('add-location').value = '';
    document.getElementById('add-location-required').checked = false;
    document.getElementById('add-expiry').value = '';
    document.getElementById('add-expiry-error').classList.add('d-none');
    document.getElementById('add-scan-warning').value = '';
    document.getElementById('add-description').value = '';
    document.getElementById('add-type-consumable').checked = true;
    document.getElementById('add-more').open = false;
    document.getElementById('add-new-cat-form').classList.add('d-none');
    document.getElementById('add-alert').classList.add('d-none');
    document.getElementById('add-save-btn').disabled = _addSaving;

    // SDS ("hazmat") module: show the optional SDS lookup in the Add modal.
    _addSdsName = null;
    var addSdsSection = document.getElementById('add-sds-section');
    if (addSdsSection) {
        var sdsOn = window.modules && window.modules.sds;
        addSdsSection.classList.toggle('d-none', !sdsOn);
        document.getElementById('add-sds-name').value = '';
        document.getElementById('add-sds-status').innerHTML = '';
        document.getElementById('add-sds-result').innerHTML = '';
    }
    applyAddItemType();

    // Load categories and locations
    try {
        const res = await fetch('/api/inventory/form-data');
        if (res.ok) {
            const data = await res.json();
            const sel = document.getElementById('add-category');
            sel.innerHTML = '<option value="">' + t('— None —') + '</option>' +
                (data.categories || []).map(c => `<option value="${c.id}"${c.locationRequired ? ' data-location-required="true"' : ''}${c.numberTemplateId ? ` data-number-template="${c.numberTemplateId}"` : ''}>${escHtml(c.name)}</option>`).join('');
            updateLocationRequired('add');
            const dl = document.getElementById('add-location-list');
            dl.innerHTML = (data.locations || []).map(l => `<option value="${escHtml(l)}"></option>`).join('');
            initAddCatSwatches(data.categories || []);
            _addTagInput = initTagInput('add-tags', data.tags || [], []);
            // Number templates module: "Own number" under the SKU field.
            if (window.ownItemNumber) _addOwnNumber = ownItemNumber(document.getElementById('add-own-number'), document.getElementById('add-sku'), sel, false);
        } else {
            const alertEl = document.getElementById('add-alert');
            alertEl.className = 'alert alert-warning mb-3';
            alertEl.textContent = t('Could not load categories. You can still save the item.');
            alertEl.classList.remove('d-none');
        }
    } catch {
        const alertEl = document.getElementById('add-alert');
        alertEl.className = 'alert alert-warning mb-3';
        alertEl.textContent = t('Could not load categories. You can still save the item.');
        alertEl.classList.remove('d-none');
    }

    _addItemModal.show();
}

// Show only the fields relevant to the chosen item type.
function applyAddItemType() {
    var isReusable = document.getElementById('add-type-reusable').checked;
    var kitRadio = document.getElementById('add-type-kit');   // absent when the Kits module is off
    var isKit = kitRadio ? kitRadio.checked : false;
    document.getElementById('add-quantity-label').innerHTML =
        (isReusable ? t('Total Quantity') : t('In Stock')) + ' <span class="text-danger">*</span>';
    // A kit holds no stock of its own — hide the quantity/expiry fields and show its options.
    document.getElementById('add-quantity-col').classList.toggle('d-none', isKit);
    document.getElementById('add-expiry-col').classList.toggle('d-none', isReusable || isKit);
    document.getElementById('add-kit-options').classList.toggle('d-none', !isKit);
    document.getElementById('add-location-required-wrap').classList.toggle('d-none', isKit);
    document.getElementById('add-more-names').textContent =
        Array.from(document.querySelectorAll('#add-more [data-more]:not(.d-none)'), f => f.dataset.more).join(', ');
    updateLocationRequired('add');
}

// Leads to the field that is refused, without one to the first of them, also when it is under "More details", which is closed at first
function showRefusedField(field) {
    field ??= Array.from(document.querySelectorAll('#add-form :invalid')).find(f => !f.closest('.d-none'));
    if (!field) return;
    const more = field.closest('details');
    if (more) more.open = true;
    field.focus();
}

function initAddCatSwatches() {
    const colors = ['','#0d6efd','#198754','#dc3545','#ffc107','#fd7e14','#6f42c1','#d63384','#0dcaf0','#20c997','#6c757d','#212529'];
    const container = document.getElementById('add-new-cat-swatches');
    container.innerHTML = colors.map(c => {
        const bg = c || '#f8f9fa';
        const border = c ? 'transparent' : '#dee2e6';
        return `<button type="button" class="swatch-btn" data-color="${c}"
            style="width:28px;height:28px;border-radius:4px;background:${bg};border:2px solid ${border};"
            onclick="selectAddSwatch(this)"></button>`;
    }).join('');
}

function selectAddSwatch(btn) {
    const color = btn.dataset.color || '';
    document.getElementById('add-new-cat-color').value = color;
    document.querySelectorAll('#add-new-cat-swatches .swatch-btn').forEach(b => {
        const match = (b.dataset.color || '') === color;
        b.style.border = match ? '2px solid #000' : (b.dataset.color === '' ? '2px solid #dee2e6' : '2px solid transparent');
    });
}

(function() {
    document.getElementById('add-new-cat-btn').addEventListener('click', function() {
        var f = document.getElementById('add-new-cat-form');
        f.classList.toggle('d-none');
        if (!f.classList.contains('d-none')) document.getElementById('add-new-cat-name').focus();
    });
    document.getElementById('add-new-cat-cancel').addEventListener('click', function() {
        document.getElementById('add-new-cat-form').classList.add('d-none');
        document.getElementById('add-new-cat-name').value = '';
        document.getElementById('add-new-cat-color').value = '';
        document.getElementById('add-new-cat-error').classList.add('d-none');
    });
    document.getElementById('add-new-cat-name').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('add-new-cat-save').click(); }
    });
    document.getElementById('add-new-cat-save').addEventListener('click', async function() {
        if (this.disabled) return;    // is being sent
        var name = document.getElementById('add-new-cat-name').value.trim();
        var color = document.getElementById('add-new-cat-color').value;
        var errEl = document.getElementById('add-new-cat-error');
        if (!name) { errEl.textContent = t('Name is required.'); errEl.classList.remove('d-none'); return; }
        this.disabled = true;
        errEl.classList.add('d-none');
        try {
            var cat = await (await apiSend('/api/inventory/categories', { name, color })).json();
            var sel = document.getElementById('add-category');
            sel.appendChild(new Option(cat.name, cat.id, true, true));
            sel.value = cat.id;
            updateLocationRequired('add');
            document.getElementById('add-new-cat-form').classList.add('d-none');
            document.getElementById('add-new-cat-name').value = '';
            document.getElementById('add-new-cat-color').value = '';
        } catch (msg) {
            errEl.textContent = typeof msg === 'string' ? msg : t('Failed to create category.');
            errEl.classList.remove('d-none');
        } finally { this.disabled = false; }
    });
}());

// Once at a time, whatever calls it. Once saved, Save stays off until the window is opened again: the page still shows while
// it loads again, and a second click would make a second item.
async function saveAddItem() {
    const btn = document.getElementById('add-save-btn');
    if (_addSaving || btn.disabled) return;
    const name = document.getElementById('add-name').value.trim();
    const alertEl = document.getElementById('add-alert');
    if (!name) {
        alertEl.className = 'alert alert-warning mb-3';
        alertEl.textContent = t('Name is required.');
        alertEl.classList.remove('d-none');
        document.getElementById('add-name').focus();
        return;
    }
    alertEl.classList.add('d-none');
    // A date that is not complete or does not exist has no value: it would be left out without a word. The message stands at
    // the field, as the top of the window is out of sight there on a phone
    const expiry = document.getElementById('add-expiry'), expiryError = document.getElementById('add-expiry-error');
    const refused = expiry.validity.badInput && !expiry.closest('.d-none');
    expiryError.textContent = refused ? t('The expiry date is not a valid date.') : '';
    expiryError.classList.toggle('d-none', !refused);
    if (refused) {
        showRefusedField(expiry);
        expiryError.scrollIntoView({ block: 'nearest' });
        return;
    }
    _addSaving = btn.disabled = true;
    try {
        const itemType = document.querySelector('input[name="add-item-type"]:checked').value;
        const res = await apiSend('/api/inventory/create', {
            name,
            quantity: itemType === 'Kit' ? null : wholeNumber('add-quantity'),    // hidden for a kit, which holds no stock
            minimumQuantity: wholeNumber('add-min-quantity'),
            itemType,
            sku: document.getElementById('add-sku').value.trim(),
            selectedMetadataId: idOrNull(document.getElementById('add-metadata-id').value),
            location: document.getElementById('add-location').value.trim(),
            locationRequired: document.getElementById('add-location-required').checked,
            categoryId: idOrNull(document.getElementById('add-category').value),
            expiryDate: document.getElementById('add-expiry').value,
            scanWarning: document.getElementById('add-scan-warning').value.trim(),
            description: document.getElementById('add-description').value.trim(),
            tags: _addTagInput ? _addTagInput.getTags().join(',') : '',
            allowPartial: document.getElementById('add-kit-allow-partial').checked,
            numberTemplateId: _addOwnNumber ? idOrNull(_addOwnNumber.templateId()) : null
        });
        const data = await res.json();
        // Attach the previewed SDS data to the freshly created item (SDS module).
        if (window.modules && window.modules.sds && _addSdsName && data.id) {
            try {
                await fetch('/api/sds/lookup?itemId=' + data.id + '&name=' + encodeURIComponent(_addSdsName), { method: 'POST' });
            } catch {}
        }
        _addItemModal.hide();
        showFlashToast(data.ownNumber ? t('Item added with the number {0}.', data.ownNumber) : t('Item added.'));
        location.reload();
    } catch (msg) {
        alertEl.className = 'alert alert-danger mb-3';
        fillAlert(alertEl, typeof msg === 'string' ? msg : t('Failed to save item.'));
        showRefusedField();
        alertEl.scrollIntoView({ block: 'nearest' });
        btn.disabled = false;
    } finally { _addSaving = false; }
}
