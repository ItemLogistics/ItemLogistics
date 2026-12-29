// The edit window of an item: its form, saving it and converting its type. It comes before inventory-detail.js, which opens it
// from the item window and has the helpers both windows use (showAlert, esc, the tabs).

let _editModal: BootstrapPart | null = null;
let _editItemId: number | null = null;
let _editItem: EditedItem | null = null;    // the item whose data is in the form
let _editOpeningQuantity: number | null = null;
let _editOpeningLocation = '';
let _editTags: TagInput | null = null;
let _editOwnNumber: OwnNumber | null = null;

// A field of the window by its id without "edit-"
const editField = <Kind extends HTMLElement = HTMLInputElement>(name: string) => document.getElementById('edit-' + name) as Kind;
const editShown = (name: string, isShown: boolean) => editField(name).classList[isShown ? 'remove' : 'add']('d-none');

// The whole number in a field, null while it is empty. Anything else is refused here, before something is sent: the browser
// reads "1,5" in a number field as empty.
function wholeNumber(id: string) {
    const el = document.getElementById(id) as HTMLInputElement, text = el.value.trim();
    if (el.validity.badInput || (text && !/^-?\d+$/.test(text))) throw noQuantity();
    return text ? Number(text) : null;
}
function idOrNull(value: string) { return Number(value) || null; }

// Each opening of the window has its number: an answer that belongs to an earlier one changes nothing in this one. The item
// can be saved and converted once its own data is in the form.
let _editOpening = 0, _editReady = false;

function setEditReady(ready: boolean) {
    _editReady = ready;
    editField<HTMLButtonElement>('save-btn').disabled = _editSaving || !ready;
}

async function openEditModal(id: number) {
    const opening = ++_editOpening, isLate = () => opening !== _editOpening;
    _editItemId = id;
    for (const [part, isShown] of [['alert', false], ['form', false], ['loading', true]] as const) editShown(part, isShown);
    setEditReady(false);
    _editModal ??= new bootstrap.Modal(document.getElementById('editItemModal')!);
    _editModal.show();
    try {
        const answer = await apiGet<ItemFormData>('/api/inventory/form-data?item=' + id);
        if (isLate()) return;
        populateEditForm(answer);
        setEditReady(true);
        editShown('form', true);
    } catch (reason) {
        if (isLate()) return;
        showEditAlert(typeof reason === 'string' ? reason : t('Failed to load item.'), 'danger');
    }
    editShown('loading', false);
}

// Where pieces are that have to come back before the item can be converted, and the serial numbers that have to go
function convertHolds(item: EditedItem) {
    const isReusable = item.itemType === 'Reusable', out = isReusable ? outCount(item) : 0, lost = isReusable ? item.lostCount : 0;
    const away = [out > 0 && t('{0} checked out', out), item.inCheck && t('In check: {0}', item.inCheck), item.prepared && t('Set aside: {0}', item.prepared), item.installed && t('Installed: {0}', item.installed), lost > 0 && t('{0} lost', lost)];
    return { away: away.filter(text => typeof text === 'string'), numbered: isReusable ? item.serials?.active ?? 0 : 0 };
}

const convertLabel = (target: string) => `<i class="bi bi-arrow-left-right"></i>${t('Convert to {0}', t(target))}`;

// The way to convert the item, or why that is not possible now. A kit always stays one
function convertPart(item: EditedItem) {
    const say = (text: string) => `<p class="text-muted small mb-0">${text}</p>`;
    if (item.itemType === 'Kit') return say(t('A kit is a bundle of other items; its type cannot be changed.'));
    if (!_canWrite) return say(t('Item type cannot be changed after creation.'));
    const target = item.itemType === 'Reusable' ? 'Consumable' : 'Reusable', { away, numbered } = convertHolds(item), held = item.setAside?.[0];
    if (!held && away.length === 0 && numbered === 0)
        return `<button type="button" class="btn il-btn" id="convert-type-btn" data-target-type="${target}" onclick="handleConvertTypeClick()">${convertLabel(target)}</button>`;
    const reason = held ? t('Cannot convert: prepared order {0} has pieces of it. Put them back first.', held.order.id) : away.length === 0
        ? tn(numbered, 'Cannot convert: {0} piece has a serial number. Remove the serial numbers first.', 'Cannot convert: {0} pieces have a serial number. Remove the serial numbers first.')
        : t('Convert to {0} — check in all units first ({1})', t(target),
            [...away, ...(numbered ? [tn(numbered, '{0} piece with a serial number', '{0} pieces with a serial number')] : [])].join(', '));
    return say(`<i class="bi bi-arrow-left-right me-1"></i>${reason}`);
}

// What the item is, with the way to convert it
function showEditType(item: EditedItem) {
    const [icon, word] = { Reusable: ['bi-arrow-repeat', t('Reusable')], Consumable: ['bi-box', t('Consumable')], Kit: ['bi-box-seam', t('Kit')] }[item.itemType];
    editField('type-display').innerHTML = `<span class="il-st"><i class="bi ${icon}"></i>${word}</span>${convertPart(item)}`;
}

// Safety context: for reusables, show what's currently out so the total isn't set below outstanding checkouts by accident.
function showEditStock(item: EditedItem) {
    const qtyHelp = document.getElementById('edit-quantity-help')!, isReusable = item.itemType === 'Reusable';
    qtyHelp.textContent = !isReusable ? (item.setAside ? t('Set aside: {0}', asideCount(item)) : '') : t('{0} checked out · {1} lost · {2} available', outCount(item), item.lostCount || 0, item.availableQuantity)
        + (item.inCheck ? ' · ' + t('In check: {0}', item.inCheck) : '') + (item.prepared ? ' · ' + t('Set aside: {0}', item.prepared) : '') + (item.installed ? ' · ' + t('Installed: {0}', item.installed) : '');
    qtyHelp.classList.toggle('d-none', !qtyHelp.textContent);
}

// A serial number was added or removed in the window (item-units.js), which is saved at once: the item has this quantity now and so many
// numbers. A quantity that is typed and not saved yet stays. own: the quantities this can have led to if nobody else changed the item
// since the window last heard of it. With a typed one any other is somebody else's change: saving tells it, also when the item has the
// quantity of before again by then, so what the window was opened with becomes one that no item has.
function editPiecesChanged(quantity: number, active: number, own: number[]) {
    const field = editField('quantity'), item = _editItem!, isTyped = field.value !== String(_editOpeningQuantity);
    if (!isTyped || (_editOpeningQuantity === item.quantity && own.includes(quantity))) _editOpeningQuantity = quantity;
    else if (!own.includes(quantity)) _editOpeningQuantity = -1;
    if (!isTyped) field.value = String(quantity);
    item.availableQuantity += quantity - item.quantity;
    item.quantity = quantity;
    item.serials = { ...item.serials!, active };
    showEditType(item);
    showEditStock(item);
}

function populateEditForm(data: ItemFormData) {
    const item = _editItem = data.item!, isKit = item.itemType === 'Kit', isReusable = item.itemType === 'Reusable';
    activateTab('edit-tab-general-btn');
    showEditType(item);

    // The pieces of a reusable item are counted wherever they are, those of a consumable on the shelf; a kit has none of its own. Only a consumable expires
    editField('quantity-label').textContent = isReusable ? t('Total Quantity') : t('In Stock');
    editShown('quantity-col', !isKit);
    editShown('expiry-col', item.itemType === 'Consumable');
    showEditStock(item);

    // The product somebody looks up in this window comes in later (upc-lookup.js): that of the item before is none of this one
    const values = { name: item.name, quantity: item.quantity, 'min-quantity': item.minimumQuantity, sku: item.sku, location: item.location, expiry: item.expiryDate,
        'scan-warning': item.scanWarning, description: item.description, 'metadata-id': null };
    for (const [name, value] of Object.entries(values)) editField(name).value = String(value ?? '');
    editShown('match-badge', false);
    _editOpeningQuantity = item.quantity;
    _editOpeningLocation = item.location ?? '';
    if (isKit) editField('kit-allow-partial').checked = item.allowPartial;    // saving sends it, also while the kits module is off
    editField('location-required').checked = item.locationRequired;
    editShown('location-required-wrap', !isKit);

    editField('location-list').innerHTML = data.locations.map(place => `<option value="${esc(place)}"></option>`).join('');
    const category = editField<HTMLSelectElement>('category');
    category.innerHTML = `<option value="">${t('— None —')}</option>` + data.categories.map(categoryOption).join('');
    category.value = data.categories.some(c => c.id === item.categoryId) ? String(item.categoryId) : '';
    updateLocationRequired('edit');
    setupNewCategory();

    _editTags = initTagInput('edit-tags', data.tags, item.tags);
    // Number templates module: an item without a SKU can get the next number of a template.
    _editOwnNumber = typeof ownItemNumber === 'function' ? ownItemNumber(editField('own-number'), editField('sku'), category, !!item.sku) : null;
    for (const part of itemParts) part.edit?.(item);
}

// What a category asks of its items goes with it: the place (updateLocationRequired), the template of its numbers (own-number.js)
function categoryOption({ id, name, locationRequired, numberTemplateId }: CategoryChoice) {
    return `<option value="${id}"${locationRequired ? ' data-location-required="true"' : ''}${numberTemplateId ? ` data-number-template="${numberTemplateId}"` : ''}>${esc(name)}</option>`;
}

// Shows the star when the item or its category needs a location. Kits hide the checkbox and never need one.
function updateLocationRequired(prefix: 'edit' | 'add') {
    const isKit = document.getElementById(`${prefix}-location-required-wrap`)!.classList.contains('d-none');
    const category = (document.getElementById(`${prefix}-category`) as HTMLSelectElement).selectedOptions[0];
    const required = !isKit && ((document.getElementById(`${prefix}-location-required`) as HTMLInputElement).checked
        || !!category?.dataset.locationRequired);
    document.getElementById(`${prefix}-location-star`)!.classList.toggle('d-none', !required);
    (document.getElementById(`${prefix}-location`) as HTMLInputElement).required = required;
}

// The small form for a new category under the choice of one. It is set up when the window is opened for the first time
const CATEGORY_COLORS = '0d6efd 198754 dc3545 ffc107 fd7e14 6f42c1 d63384 0dcaf0 20c997 6c757d 212529'.split(' ').map(code => '#' + code);

let _emptyNewCategory: (() => void) | null = null;

// What was typed for the item before stays with it
function setupNewCategory() {
    if (_emptyNewCategory) { _emptyNewCategory(); return; }
    const colors = editField('new-cat-swatches'), name = editField('new-cat-name'), color = editField('new-cat-color'), save = editField<HTMLButtonElement>('new-cat-save');
    colors.innerHTML = ['', ...CATEGORY_COLORS].map(code => `<button type="button" class="swatch-btn" data-color="${code}" title="${code || esc(t('None'))}"
        style="width:28px;height:28px;border-radius:4px;border:2px solid;background:${code || '#f8f9fa'}"></button>`).join('');
    // The chosen one has a black frame, and the one without a colour always one, or nobody would see it. null: none is chosen
    const choose = (chosen: string | null) => {
        color.value = chosen ?? '';
        for (const button of colors.querySelectorAll('button')) {
            const own = button.dataset.color;
            button.style.borderColor = own === chosen ? '#000' : own ? 'transparent' : '#dee2e6';
        }
    };
    const refuse = (message: string) => { editField('new-cat-error').textContent = message; editShown('new-cat-error', message !== ''); };
    const close = () => { editShown('new-cat-form', false); name.value = ''; choose(null); refuse(''); };
    const create = async () => {
        if (save.disabled) return;    // is being sent
        const typed = name.value.trim();
        refuse(typed ? '' : t('Name is required.'));
        if (!typed) return;
        const opening = _editOpening, item = editField('name').value.trim();
        save.disabled = true;
        try {
            const made = await (await apiSend('/api/inventory/categories', { name: typed, color: color.value })).json() as { id: number; name: string };
            const category = editField<HTMLSelectElement>('category'), id = String(made.id), isLate = opening !== _editOpening;
            // The next item can have it, but it was not chosen for that one
            if (![...category.options].some(option => option.value === id)) category.add(new Option(made.name, id));
            if (isLate) return;
            category.value = id;
            updateLocationRequired('edit');
            close();
        } catch (reason) {
            const message = typeof reason === 'string' ? reason : t('Failed to create category.');
            if (isEditShown(opening)) refuse(message); else editRefused(opening, item, message);
        } finally { if (opening === _editOpening) save.disabled = false; }
    };
    _emptyNewCategory = () => { save.disabled = false; close(); };
    choose(null);
    colors.addEventListener('click', e => { const button = (e.target as Element).closest('button'); if (button) choose(button.dataset.color!); });
    editField('new-cat-btn').addEventListener('click', () => { if (!editField('new-cat-form').classList.toggle('d-none')) name.focus(); });
    editField('new-cat-cancel').addEventListener('click', close);
    save.addEventListener('click', create);
    name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); create(); } });
}

// Waits for the edit modal to fully close, then reopens the refreshed view so the two never stack. The list is loaded again
// when that one closes; an item beside the list and its row are read again when the edit window closes (inventory-detail.js), or
// here if it was closed before the answer. If the window was closed or opened again in the meantime, only a note is shown, and a list
// without that place beside it is loaded again: at once, or when the window with the other item closes.
function showSavedItem(opening: number, id: number) {
    const frame = document.getElementById('editItemModal')!, isLeft = !isEditShown(opening);
    if (itemView.inPanel && isLeft) {
        itemView.changed(id);
        if (id === _currentItemId) refreshModal();
    }
    window.inventoryList?.noRefusal();
    if (isLeft && !itemView.inPanel) {
        if (!frame.classList.contains('show')) { reloadPage!(t('Changes saved.')); return; }
        _needsReload = true;
    }
    if (isLeft || itemView.inPanel) showToast(t('Changes saved.'), 'success');
    if (isLeft) return;
    setEditReady(false);
    if (!itemView.inPanel) {
        frame.addEventListener('hidden.bs.modal', () => { openItemModal(_editItemId!); _needsReload = true; }, { once: true });
        _needsReload = false;    // or closing the edit window would load the list now
    }
    _editModal!.hide();
}

// Saving and converting run once at a time, whatever calls them. Once done, their buttons stay off until the window is
// opened again: a second conversion would turn the item back.
let _editSaving = false, _converting = false;

// What is in the form, as the server takes it (server/src/modules/stock). Throws the sentence for a quantity that is none
function editedValues(id: number) {
    const text = (name: string) => editField(name).value.trim();
    if (isWrongDate(editField('expiry'))) throw t('The expiry date is not a valid date.');
    return {
        id, name: text('name'), sku: text('sku'), description: text('description'), scanWarning: text('scan-warning'), expiryDate: text('expiry'),
        quantity: wholeNumber('edit-quantity'), openingQuantity: _editOpeningQuantity, minimumQuantity: wholeNumber('edit-min-quantity'),
        location: text('location'), openingLocation: _editOpeningLocation, locationRequired: editField('location-required').checked,
        categoryId: idOrNull(text('category')), selectedMetadataId: idOrNull(text('metadata-id')), tags: _editTags?.getTags().join(',') ?? '',
        allowPartial: editField('kit-allow-partial').checked, numberTemplateId: idOrNull(_editOwnNumber?.templateId() ?? ''),
    };
}

async function saveEditItem() {
    if (_editSaving || !_editReady) return;
    const opening = _editOpening, id = _editItemId!, name = editField('name').value.trim();
    if (!name) { showEditAlert(t('Name is required.'), 'danger'); return; }
    _editSaving = true;
    setEditReady(true);
    editShown('alert', false);
    try {
        // What was typed for a part that saves by itself, and what of it is on its way: it comes first, and its refusal stops the save
        for (const part of itemParts) {
            await part.beforeSave?.();
            if (opening !== _editOpening) throw t('Save failed.');    // the form and the next part have another item now
        }
        const answer = await apiFetch('/api/inventory/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editedValues(id)) });
        if (answer.status === 409) {
            // The message names the new stock, so saving again is a decision made with that number.
            const changed = await answer.json() as { error: string; currentQuantity: number };
            if (opening === _editOpening) _editOpeningQuantity = changed.currentQuantity;
            throw changed.error;
        }
        const { ownNumber, keptNumber } = await (await throwIfFailed(answer)).json() as { ownNumber?: string | null; keptNumber?: string | null };
        if (ownNumber) showToast(t('The item got the number {0}.', ownNumber), 'success');
        else if (keptNumber) showToast(t('The item already had the number {0} and keeps it.', keptNumber), 'warning');
        showSavedItem(opening, id);
    } catch (reason) {
        editRefused(opening, name, typeof reason === 'string' ? reason : t('Save failed.'));
    } finally {
        _editSaving = false;
        setEditReady(_editReady);
    }
}

// The reason is shown in the window it belongs to; if that one was closed or opened again, in a note with the item's name.
const isEditShown = (opening: number) => opening === _editOpening && document.getElementById('editItemModal')!.classList.contains('show');

function editRefused(opening: number, name: string, message: string) {
    if (isEditShown(opening)) showEditAlert(message, 'danger');
    else showToast(`${name}: ${message}`, 'danger');
}

function showEditAlert(message: string, type: string) {
    const box = editField('alert');
    box.className = `alert alert-${type} mb-3`;
    fillAlert(box, message);
    box.scrollIntoView({ block: 'nearest' });
}

// ── Converting ──

// The button asks before it converts: the first press arms it, and only a second one within these ms counts
const CONVERT_ASKS = 4000;
let _convertAsks: number | undefined;    // of the button armed last. Only its own second press stops it, not a late refusal for the item before

function armConvert(button: HTMLElement, isArmed: boolean) {
    const target = button.dataset.targetType!;
    button.dataset.armed = isArmed ? '1' : '';
    button.classList.toggle('il-btn-risk', isArmed);
    button.innerHTML = isArmed ? `<i class="bi bi-exclamation-triangle"></i>${t('Confirm convert to {0}?', t(target))}` : convertLabel(target);
    if (isArmed) _convertAsks = setTimeout(armConvert, CONVERT_ASKS, button, false);
}

function handleConvertTypeClick() {
    const button = document.getElementById('convert-type-btn');
    if (!button) return;
    if (button.dataset.armed === '1') doConvertType(); else armConvert(button, true);
}

async function doConvertType() {
    const button = document.getElementById('convert-type-btn') as HTMLButtonElement | null;
    if (_converting || !_editReady || button?.disabled) return;
    const opening = _editOpening, id = _editItemId!, name = editField('name').value.trim();
    clearTimeout(_convertAsks);
    _converting = true;
    if (button) button.disabled = true;
    try {
        await apiSend('/api/inventory/convert', { id });
        showSavedItem(opening, id);
    } catch (reason) {
        editRefused(opening, name, typeof reason === 'string' ? reason : t('Conversion failed.'));
        if (button) { button.disabled = false; armConvert(button, false); }
    } finally { _converting = false; }
}
