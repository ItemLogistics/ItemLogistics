// The edit window of an item: its form, saving it and converting its type. It comes before inventory-detail.js, which opens it
// from the item window and has the helpers both windows use (showAlert, esc, the tabs).

let _editModal = null;
let _editItemId = null;
let _editItem = null;    // the item whose data is in the form
let _editOpeningQuantity = null;
let _editOpeningLocation = '';
let _editTagInput = null;
let _editOwnNumber = null;

const _SWATCH_COLORS = ['#0d6efd','#198754','#dc3545','#ffc107','#fd7e14','#6f42c1','#d63384','#0dcaf0','#20c997','#6c757d','#212529'];

// The whole number in a field, null while it is empty. Anything else is refused here, before something is sent: the browser
// reads "1,5" in a number field as empty.
function wholeNumber(id) {
    const el = document.getElementById(id), text = el.value.trim();
    if (el.validity.badInput || (text && !/^-?\d+$/.test(text))) throw t('Enter the quantity as a whole number.');
    return text ? Number(text) : null;
}
function idOrNull(value) { return Number(value) || null; }

// Each opening of the window has its number: an answer that belongs to an earlier one changes nothing in this one. The item
// can be saved and converted once its own data is in the form.
let _editOpening = 0, _editReady = false;

function setEditReady(ready) {
    _editReady = ready;
    document.getElementById('edit-save-btn').disabled = _editSaving || !ready;
}

async function openEditModal(id) {
    _editItemId = id;
    const opening = ++_editOpening;
    const el = document.getElementById('editItemModal');
    if (!_editModal) _editModal = new bootstrap.Modal(el);

    document.getElementById('edit-loading').classList.remove('d-none');
    document.getElementById('edit-form').classList.add('d-none');
    document.getElementById('edit-alert').classList.add('d-none');
    setEditReady(false);
    _editModal.show();

    try {
        const data = await apiGet('/api/inventory/form-data?item=' + id);
        if (opening !== _editOpening) return;
        populateEditForm(data);
        setEditReady(true);
        document.getElementById('edit-form').classList.remove('d-none');
    } catch (msg) {
        if (opening !== _editOpening) return;
        showEditAlert(typeof msg === 'string' ? msg : t('Failed to load item.'), 'danger');
    }
    document.getElementById('edit-loading').classList.add('d-none');
}

// What the item is, and the way to convert it, or why that is not possible now
function showEditType(item) {
    const typeDisplay = document.getElementById('edit-type-display');
    const isReusable = item.itemType === 'Reusable', isKit = item.itemType === 'Kit';
    const [icon, word] = isKit ? ['bi-box-seam', t('Kit')] : isReusable ? ['bi-arrow-repeat', t('Reusable')] : ['bi-box', t('Consumable')];
    typeDisplay.innerHTML = `<span class="il-st"><i class="bi ${icon}"></i>${word}</span>`;
    // Kits never convert to another type, so skip the convert affordance for them.
    if (isKit) {
        typeDisplay.innerHTML += `<p class="text-muted small mb-0">${t('A kit is a bundle of other items; its type cannot be changed.')}</p>`;
    } else if (_canWrite) {
        const targetType = isReusable ? 'Consumable' : 'Reusable';
        const out  = isReusable ? outCount(item) : 0;
        const lost = isReusable ? (item.lostCount       || 0) : 0;
        const pieces = isReusable ? (item.serials?.active || 0) : 0;
        const blocking = [];
        if (out  > 0) blocking.push(t('{0} checked out', out));
        if (item.inCheck) blocking.push(t('In check: {0}', item.inCheck));
        if (item.installed) blocking.push(t('Installed: {0}', item.installed));
        if (lost > 0) blocking.push(t('{0} lost', lost));
        if (blocking.length || pieces) {
            const reason = !blocking.length
                ? tn(pieces, 'Cannot convert: {0} piece has a serial number. Remove the serial numbers first.', 'Cannot convert: {0} pieces have a serial number. Remove the serial numbers first.')
                : t('Convert to {0} — check in all units first ({1})', t(targetType),
                    blocking.concat(pieces ? tn(pieces, '{0} piece with a serial number', '{0} pieces with a serial number') : []).join(', '));
            typeDisplay.innerHTML +=
                `<p class="text-muted small mb-0">
                    <i class="bi bi-arrow-left-right me-1"></i>${reason}
                 </p>`;
        } else {
            typeDisplay.innerHTML +=
                `<button type="button" class="btn il-btn" id="convert-type-btn" data-target-type="${targetType}"
                         onclick="handleConvertTypeClick()">
                     <i class="bi bi-arrow-left-right"></i>${t('Convert to {0}', t(targetType))}
                 </button>`;
        }
    } else {
        typeDisplay.innerHTML += `<p class="text-muted small mb-0">${t('Item type cannot be changed after creation.')}</p>`;
    }
}

// Safety context: for reusables, show what's currently out so the total isn't set below outstanding checkouts by accident.
function showEditStock(item) {
    const qtyHelp = document.getElementById('edit-quantity-help'), isReusable = item.itemType === 'Reusable';
    qtyHelp.textContent = !isReusable ? '' : t('{0} checked out · {1} lost · {2} available', outCount(item), item.lostCount || 0, item.availableQuantity)
        + (item.inCheck ? ' · ' + t('In check: {0}', item.inCheck) : '') + (item.installed ? ' · ' + t('Installed: {0}', item.installed) : '');
    qtyHelp.classList.toggle('d-none', !isReusable);
}

// A serial number was added or removed in the window (item-units.js), which is saved at once: the item has this quantity now and so many
// numbers. A quantity that is typed and not saved yet stays. own: the quantities this can have led to if nobody else changed the item
// since the window last heard of it. With a typed one any other is somebody else's change: saving tells it, also when the item has the
// quantity of before again by then, so what the window was opened with becomes one that no item has.
function editPiecesChanged(quantity, active, own) {
    const field = document.getElementById('edit-quantity'), isTyped = field.value !== String(_editOpeningQuantity);
    if (!isTyped || (_editOpeningQuantity === _editItem.quantity && own.includes(quantity))) _editOpeningQuantity = quantity;
    else if (!own.includes(quantity)) _editOpeningQuantity = -1;
    if (!isTyped) field.value = quantity;
    _editItem.availableQuantity += quantity - _editItem.quantity;
    _editItem.quantity = quantity;
    _editItem.serials = { ..._editItem.serials, active };
    showEditType(_editItem);
    showEditStock(_editItem);
}

function populateEditForm(data) {
    const item = _editItem = data.item;

    activateTab('edit-tab-general-btn');

    const isReusable = item.itemType === 'Reusable';
    const isKit = item.itemType === 'Kit';
    showEditType(item);

    // Type-aware fields: reusables track a total pool; expiry only applies to consumables.
    // Kits hold no stock of their own, so they hide quantity and expiry entirely.
    document.getElementById('edit-quantity-label').textContent = isReusable ? t('Total Quantity') : t('In Stock');
    document.getElementById('edit-quantity-col').classList.toggle('d-none', isKit);
    document.getElementById('edit-expiry-col').classList.toggle('d-none', isReusable || isKit);
    if (isKit) document.getElementById('edit-kit-allow-partial').checked = !!item.allowPartial;    // saving sends it, also while the kits module is off
    showEditStock(item);

    // Reset product-match state; a fresh lookup during this edit will set it.
    const editMetaId = document.getElementById('edit-metadata-id');
    if (editMetaId) editMetaId.value = '';
    const editMatchBadge = document.getElementById('edit-match-badge');
    if (editMatchBadge) editMatchBadge.classList.add('d-none');

    document.getElementById('edit-name').value          = item.name || '';
    document.getElementById('edit-quantity').value      = item.quantity;
    _editOpeningQuantity = item.quantity;
    _editOpeningLocation = item.location || '';
    document.getElementById('edit-min-quantity').value  = item.minimumQuantity;
    document.getElementById('edit-sku').value           = item.sku || '';
    document.getElementById('edit-location').value      = item.location || '';
    document.getElementById('edit-expiry').value        = item.expiryDate || '';
    document.getElementById('edit-scan-warning').value  = item.scanWarning || '';
    document.getElementById('edit-description').value   = item.description || '';

    const locList = document.getElementById('edit-location-list');
    locList.innerHTML = (data.locations || []).map(l => `<option value="${esc(l)}"></option>`).join('');

    const catSel = document.getElementById('edit-category');
    catSel.innerHTML = `<option value="">${t('— None —')}</option>` +
        (data.categories || []).map(c =>
            `<option value="${c.id}"${item.categoryId === c.id ? ' selected' : ''}${c.locationRequired ? ' data-location-required="true"' : ''}${c.numberTemplateId ? ` data-number-template="${c.numberTemplateId}"` : ''}>${esc(c.name)}</option>`
        ).join('');

    document.getElementById('edit-location-required').checked = !!item.locationRequired;
    document.getElementById('edit-location-required-wrap').classList.toggle('d-none', isKit);
    updateLocationRequired('edit');

    initEditCategoryWidget();
    _editTagInput = initTagInput('edit-tags', data.tags || [], item.tags || []);
    // Number templates module: an item without a SKU can get the next number of a template.
    _editOwnNumber = window.ownItemNumber
        ? ownItemNumber(document.getElementById('edit-own-number'), document.getElementById('edit-sku'), catSel, !!item.sku)
        : null;
    for (const part of itemParts) part.edit?.(item);
}

// Shows the star when the item or its category needs a location. Kits hide the checkbox and never need one.
function updateLocationRequired(prefix) {
    const isKit = document.getElementById(`${prefix}-location-required-wrap`).classList.contains('d-none');
    const category = document.getElementById(`${prefix}-category`).selectedOptions[0];
    const required = !isKit && (document.getElementById(`${prefix}-location-required`).checked
        || !!category?.dataset.locationRequired);
    document.getElementById(`${prefix}-location-star`).classList.toggle('d-none', !required);
    document.getElementById(`${prefix}-location`).required = required;
}

function initEditCategoryWidget() {
    const swatchContainer = document.getElementById('edit-new-cat-swatches');
    if (!swatchContainer.dataset.built) {
        swatchContainer.dataset.built = '1';
        const none = `<button type="button" class="swatch-btn" data-color="" title="${esc(t('None'))}" style="width:28px;height:28px;border-radius:4px;background:#f8f9fa;border:2px solid #dee2e6;"></button>`;
        const swatches = _SWATCH_COLORS.map(c =>
            `<button type="button" class="swatch-btn" data-color="${c}" title="${c}" style="width:28px;height:28px;border-radius:4px;background:${c};border:2px solid transparent;"></button>`
        ).join('');
        swatchContainer.innerHTML = none + swatches;

        const colorInput = document.getElementById('edit-new-cat-color');
        swatchContainer.querySelectorAll('.swatch-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const color = btn.dataset.color || '';
                colorInput.value = color;
                swatchContainer.querySelectorAll('.swatch-btn').forEach(b => {
                    const match = (b.dataset.color || '') === color;
                    b.style.border = match ? '2px solid #000' : '2px solid transparent';
                    if (b.dataset.color === '') b.style.border = match ? '2px solid #000' : '2px solid #dee2e6';
                });
            });
        });
    }

    const toggleBtn  = document.getElementById('edit-new-cat-btn');
    const form       = document.getElementById('edit-new-cat-form');
    const cancelBtn  = document.getElementById('edit-new-cat-cancel');
    const saveBtn    = document.getElementById('edit-new-cat-save');
    const nameInput  = document.getElementById('edit-new-cat-name');
    const colorInput = document.getElementById('edit-new-cat-color');
    const errorEl    = document.getElementById('edit-new-cat-error');
    const select     = document.getElementById('edit-category');

    function resetCatForm() {
        form.classList.add('d-none');
        nameInput.value = '';
        colorInput.value = '';
        errorEl.classList.add('d-none');
        swatchContainer.querySelectorAll('.swatch-btn').forEach(s => {
            s.style.border = s.dataset.color === '' ? '2px solid #dee2e6' : '2px solid transparent';
        });
    }

    const newToggle = toggleBtn.cloneNode(true);
    toggleBtn.replaceWith(newToggle);
    const newCancel = cancelBtn.cloneNode(true);
    cancelBtn.replaceWith(newCancel);
    const newSave = saveBtn.cloneNode(true);
    saveBtn.replaceWith(newSave);

    newToggle.addEventListener('click', () => {
        form.classList.toggle('d-none');
        if (!form.classList.contains('d-none')) nameInput.focus();
    });
    newCancel.addEventListener('click', resetCatForm);
    nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); newSave.click(); } });

    newSave.addEventListener('click', async () => {
        if (newSave.disabled) return;    // is being sent
        const name = nameInput.value.trim();
        if (!name) { errorEl.textContent = t('Name is required.'); errorEl.classList.remove('d-none'); return; }
        newSave.disabled = true;
        errorEl.classList.add('d-none');
        try {
            const cat = await (await apiSend('/api/inventory/categories', { name, color: colorInput.value })).json();
            select.appendChild(new Option(cat.name, cat.id, true, true));
            select.value = cat.id;
            updateLocationRequired('edit');
            resetCatForm();
        } catch (msg) {
            errorEl.textContent = typeof msg === 'string' ? msg : t('Failed to create category.');
            errorEl.classList.remove('d-none');
        } finally {
            newSave.disabled = false;
        }
    });
}

// Waits for the edit modal to fully close, then reopens the refreshed view so the two never stack. The list is loaded again
// when that one closes; an item beside the list and its row are read again when the edit window closes (inventory-detail.js), or
// here if it was closed before the answer. If the window was opened again in the meantime, it stays and only a note is shown.
function showSavedItem(opening, id) {
    if (itemView.inPanel && (opening !== _editOpening || !document.getElementById('editItemModal').classList.contains('show'))) {
        itemView.changed(id);
        if (id === _currentItemId) refreshModal();
    }
    if (opening !== _editOpening) { showToast(t('Changes saved.'), 'success'); return; }
    setEditReady(false);
    if (itemView.inPanel) { showToast(t('Changes saved.'), 'success'); _editModal.hide(); return; }
    document.getElementById('editItemModal').addEventListener('hidden.bs.modal', () => {
        openItemModal(_editItemId);
        _needsReload = true;
    }, { once: true });
    _needsReload = false;    // or closing the edit window would load the list now
    _editModal.hide();
}

// Saving and converting run once at a time, whatever calls them. Once done, their buttons stay off until the window is
// opened again: a second conversion would turn the item back.
let _editSaving = false, _converting = false;

async function saveEditItem() {
    if (_editSaving || !_editReady) return;

    const name = document.getElementById('edit-name').value.trim();
    if (!name) { showEditAlert(t('Name is required.'), 'danger'); return; }
    const opening = _editOpening, id = _editItemId;
    _editSaving = true;
    setEditReady(true);
    document.getElementById('edit-alert').classList.add('d-none');

    try {
        // What was typed for a part that saves by itself, and what of it is on its way: it comes first, and its refusal stops the save
        for (const part of itemParts) await part.beforeSave?.();
        const res = await apiFetch('/api/inventory/edit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id,
                name,
                quantity:          wholeNumber('edit-quantity'),
                openingQuantity:   _editOpeningQuantity,
                openingLocation:   _editOpeningLocation,
                minimumQuantity:   wholeNumber('edit-min-quantity'),
                sku:               document.getElementById('edit-sku').value.trim(),
                location:          document.getElementById('edit-location').value.trim(),
                locationRequired:  document.getElementById('edit-location-required').checked,
                categoryId:        idOrNull(document.getElementById('edit-category').value),
                expiryDate:        document.getElementById('edit-expiry').value,
                scanWarning:       document.getElementById('edit-scan-warning').value.trim(),
                description:       document.getElementById('edit-description').value.trim(),
                selectedMetadataId: idOrNull(document.getElementById('edit-metadata-id').value),
                tags:              _editTagInput ? _editTagInput.getTags().join(',') : '',
                allowPartial:      document.getElementById('edit-kit-allow-partial').checked,
                numberTemplateId:  _editOwnNumber ? idOrNull(_editOwnNumber.templateId()) : null
            })
        });
        if (res.status === 409) {
            // The message names the new stock, so saving again is a decision made with that number.
            const changed = await res.json();
            if (opening === _editOpening) _editOpeningQuantity = changed.currentQuantity;
            throw changed.error;
        }
        await throwIfFailed(res);
        const data = await res.json();
        if (data.ownNumber) showToast(t('The item got the number {0}.', data.ownNumber), 'success');
        else if (data.keptNumber) showToast(t('The item already had the number {0} and keeps it.', data.keptNumber), 'warning');
        showSavedItem(opening, id);
    } catch (msg) {
        editRefused(opening, name, typeof msg === 'string' ? msg : t('Save failed.'));
    } finally {
        _editSaving = false;
        setEditReady(_editReady);
    }
}

// The reason is shown in the window it belongs to; if that one was opened again, in a note with the item's name.
function editRefused(opening, name, msg) {
    if (opening === _editOpening) showEditAlert(msg, 'danger');
    else showToast(`${name}: ${msg}`, 'danger');
}

function showEditAlert(msg, type) {
    const el = document.getElementById('edit-alert');
    el.className = `alert alert-${type} mb-3`;
    fillAlert(el, msg);
    el.scrollIntoView({ block: 'nearest' });
}

// ── Convert item type ─────────────────────────────────────────────────────────

function handleConvertTypeClick() {
    const btn = document.getElementById('convert-type-btn');
    if (!btn) return;
    if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.classList.add('il-btn-risk');
        btn.innerHTML = `<i class="bi bi-exclamation-triangle"></i>${t('Confirm convert to {0}?', t(btn.dataset.targetType))}`;
        btn._resetTimer = setTimeout(() => {
            btn.dataset.armed = '';
            btn.classList.remove('il-btn-risk');
            btn.innerHTML = `<i class="bi bi-arrow-left-right"></i>${t('Convert to {0}', t(btn.dataset.targetType))}`;
        }, 4000);
        return;
    }
    clearTimeout(btn._resetTimer);
    doConvertType();
}

async function doConvertType() {
    const btn = document.getElementById('convert-type-btn');
    if (_converting || !_editReady || (btn && btn.disabled)) return;
    const opening = _editOpening, id = _editItemId, name = document.getElementById('edit-name').value.trim();
    _converting = true;
    if (btn) btn.disabled = true;
    try {
        await apiSend('/api/inventory/convert', { id });
        showSavedItem(opening, id);
    } catch (msg) {
        editRefused(opening, name, typeof msg === 'string' ? msg : t('Conversion failed.'));
        if (btn) {
            btn.disabled = false;
            btn.dataset.armed = '';
            btn.classList.remove('il-btn-risk');
            btn.innerHTML = `<i class="bi bi-arrow-left-right"></i>${t('Convert to {0}', t(btn.dataset.targetType))}`;
        }
    } finally { _converting = false; }
}
