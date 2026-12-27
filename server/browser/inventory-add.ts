// The window "Add item" of /Inventory, for Admin and Manager (modules/inventory/view/add-window.ts): the fields each kind of item has,
// a new category, the safety data looked up before there is an item, and sending it all.
initSkuScanner('add-sku', 'add-sku-scan-btn', 'add-sku-scan-cancel', 'add-sku-scanner-area', 'add-sku-scanner-video', 'add-sku-capture-input', 'add-sku-scan-hint');

let _addItemModal: BootstrapPart | null = null;    // made when it is opened for the first time

(function () {
    let openedNo = 0;    // of the last opening: an answer that was asked for before it belongs to the item before

    /** A part of the window by its id without "add-" */
    const part = <Part extends HTMLElement = HTMLInputElement>(name: string): Part => document.getElementById(`add-${name}`) as Part;
    const text = (name: string): string => part(name).value.trim();
    const show = (name: string, isShown: boolean): void => { part(name).classList.toggle('d-none', !isShown); };

    // ── The message at the top ──
    function say(look: 'warning' | 'danger', message: string): void {
        const place = part('alert');
        place.className = `alert alert-${look} mb-3`;
        fillAlert(place, message);
    }

    // Leads to the field that is refused, without one to the first of them, also when it is under "More details", which is closed at first
    function leadTo(field?: HTMLElement): void {
        field ??= Array.from(document.querySelectorAll<HTMLElement>('#add-form :invalid')).find((one) => !one.closest('.d-none'));
        if (!field) return;
        const more = field.closest('details');
        if (more) more.open = true;
        field.focus();
    }

    // ── The kind of the item: only the fields it has ──
    window.applyAddItemType = () => {
        const isReusable = part('type-reusable').checked;
        const isKit = document.querySelector('#add-type-kit:checked') !== null;    // the choice is only there with the kits module
        part('quantity-label').innerHTML = `${escHtml(isReusable ? t('Total Quantity') : t('In Stock'))} <span class="text-danger">*</span>`;
        // A kit has no stock: it is made up of other items
        show('quantity-col', !isKit);
        show('expiry-col', !isKit && !isReusable);
        show('location-required-wrap', !isKit);
        show('kit-options', isKit);
        part('more-names').textContent = Array.from(document.querySelectorAll<HTMLElement>('#add-more [data-more]:not(.d-none)'), (field) => field.dataset.more).join(', ');
        updateLocationRequired('add');
    };

    // ── A new category ──
    const COLOURS = ['#0d6efd', '#198754', '#dc3545', '#ffc107', '#fd7e14', '#6f42c1', '#d63384', '#0dcaf0', '#20c997', '#6c757d', '#212529'];

    // The colours to choose from, first the one that means none
    function drawColours(): void {
        part('new-cat-swatches').replaceChildren(...['', ...COLOURS].map((colour) => {
            const swatch = document.createElement('button');
            swatch.type = 'button';
            swatch.className = 'swatch-btn';
            swatch.dataset.color = colour;
            swatch.style.cssText = `width:28px;height:28px;border:2px solid;border-radius:4px;background:${colour || '#f8f9fa'}`;
            swatch.addEventListener('click', () => chooseColour(colour));
            return swatch;
        }));
    }
    // The chosen one has a black frame; undefined: none is chosen yet, which is saved like no colour
    function chooseColour(chosen?: string): void {
        part('new-cat-color').value = chosen ?? '';
        for (const { dataset, style } of part('new-cat-swatches').querySelectorAll('button'))
            style.borderColor = dataset.color === chosen ? '#000' : dataset.color ? 'transparent' : '#dee2e6';
    }
    function closeCategory(): void {
        show('new-cat-form', false);
        show('new-cat-error', false);
        part('new-cat-name').value = '';
        chooseColour();
    }
    function refuseCategory(why: string): void {
        part('new-cat-error').textContent = why;
        show('new-cat-error', true);
    }
    async function makeCategory(): Promise<void> {
        const send = part<HTMLButtonElement>('new-cat-save'), name = text('new-cat-name'), no = openedNo;
        if (send.disabled) return;    // is being sent
        if (!name) { refuseCategory(t('Name is required.')); return; }
        send.disabled = true;
        show('new-cat-error', false);
        try {
            const made = await (await apiSend('/api/inventory/categories', { name, color: part('new-cat-color').value })).json() as CategoryChoice;
            const category = part<HTMLSelectElement>('category'), id = String(made.id);
            if (!Array.from(category.options).some(({ value }) => value === id)) category.append(new Option(made.name, id));
            if (no !== openedNo) return;    // the next item can have it, but it was not chosen for that one
            category.value = id;
            updateLocationRequired('add');
            closeCategory();
        } catch (why) {
            if (no !== openedNo) return;
            refuseCategory(typeof why === 'string' ? why : t('Failed to create category.'));
        }
        send.disabled = false;
    }
    part('new-cat-btn').addEventListener('click', () => {
        if (!part('new-cat-form').classList.toggle('d-none')) part('new-cat-name').focus();
    });
    part('new-cat-cancel').addEventListener('click', closeCategory);
    part('new-cat-save').addEventListener('click', makeCategory);
    part('new-cat-name').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        void makeCategory();
    });

    // ── The safety data (SDS module): there is no item yet, so it is only shown, and looked up again for the item once that is saved ──
    let sheetFor: string | null = null;    // the name it was found for
    let sheetNo = 0;                       // of the last lookup: the answer of another one belongs to the item before

    function saySheet(look: string, html: string): void { part('sds-status').innerHTML = `<span class="text-${look}">${html}</span>`; }
    function emptySheet(): void {
        sheetFor = null;
        sheetNo++;
        part('sds-status').replaceChildren();
        part('sds-result').replaceChildren();
        part<HTMLButtonElement>('sds-lookup-btn').disabled = false;
    }
    // The names that are near, each to look it up; without any what helps, unless the name was not the problem
    function adviseSheet({ error, suggestions = [] }: SafetyLookup): void {
        const advice = document.createElement('div'), isAsked = error !== t('This source is switched off.') && error !== t('Lookup failed: no connection.');
        saySheet('warning', escHtml(error || t('No data found.')));
        if (suggestions.length > 0) {
            advice.className = 'mt-1';
            advice.innerHTML = `<span class="text-muted">${t('Did you mean:')}</span> `;
            advice.append(...suggestions.map((name) => {
                const near = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-sm btn-outline-secondary me-1 mb-1', textContent: name });
                near.addEventListener('click', () => {
                    part('sds-name').value = name;
                    void lookupAddSds();
                });
                return near;
            }));
        } else if (isAsked) {
            advice.className = 'text-muted small mt-1';
            advice.textContent = t('Try a chemical name rather than a brand or product name.');
        }
        part('sds-status').append(advice);
    }
    window.lookupAddSds = async () => {
        const name = text('sds-name') || text('name');
        part('sds-name').value = name;
        emptySheet();
        if (!name) { saySheet('danger', t('Enter a chemical name first.')); return; }
        const no = sheetNo, button = part<HTMLButtonElement>('sds-lookup-btn');
        button.disabled = true;
        saySheet('muted', `<span class="spinner-border spinner-border-sm me-1"></span>${t('Searching PubChem…')}`);
        let found: SafetyLookup | null = null, failed = t('Lookup failed.');
        try {
            const answer = await fetch(`/api/sds/lookup?itemId=0&name=${encodeURIComponent(name)}`, { method: 'POST' });
            if (answer.ok) found = await answer.json() as SafetyLookup;
        } catch { failed = t('Network error.'); }
        if (no !== sheetNo) return;
        button.disabled = false;
        if (!found) saySheet('danger', failed);
        else if (!found.success) adviseSheet(found);
        else {
            sheetFor = name;
            saySheet('success', `<i class="bi bi-check-lg me-1"></i>${t('Found. Will attach when you save.')}`);
            part('sds-result').innerHTML = (found.sheets ?? []).map((sheet) => sdsCardHtml(sheet)).join('');
        }
    };

    // ── Opening ──
    let tags: TagInput | null = null, ownNumber: OwnNumber | null = null;
    let isSending = false;
    let isLeft = false;      // the window was closed after it was opened last
    let isBehind = false;    // the list does not have an item yet that was saved while the window was there for the next one

    const AT_FIRST = { quantity: '0', 'min-quantity': '0', 'metadata-id': '', location: '', category: '', expiry: '', 'scan-warning': '', description: '', 'sds-name': '' };
    function startAgain(name: string, sku: string): void {
        openedNo++;
        isLeft = false;
        for (const [field, value] of Object.entries({ ...AT_FIRST, name, sku })) part(field).value = value;
        for (const field of ['alert', 'match-badge', 'expiry-error']) show(field, false);
        for (const choice of ['location-required', 'kit-allow-partial']) part(choice).checked = false;
        part('type-consumable').checked = true;
        part<HTMLDetailsElement>('more').open = false;
        part<HTMLButtonElement>('save-btn').disabled = isSending;
        // Both are made anew with the lists. If those do not come, the item can still have tags, but no own number
        tags = initTagInput('add-tags', [], []);
        ownNumber = null;
        if (typeof ownItemNumber === 'function') ownItemNumber(part('own-number'), part('sku'), part<HTMLSelectElement>('category'), true);
        part<HTMLButtonElement>('new-cat-save').disabled = false;
        closeCategory();
        emptySheet();
        show('sds-section', Boolean(window.modules?.sds));
        applyAddItemType();
    }
    function fillLists({ categories, locations, tags: known }: ItemFormData): void {
        const category = part<HTMLSelectElement>('category');
        category.replaceChildren(new Option(t('— None —'), ''), ...categories.map(({ id, name, locationRequired, numberTemplateId }) => {
            const choice = new Option(name, String(id));
            if (locationRequired) choice.dataset.locationRequired = 'true';
            if (numberTemplateId) choice.dataset.numberTemplate = String(numberTemplateId);
            return choice;
        }));
        updateLocationRequired('add');
        part('location-list').replaceChildren(...locations.map((place) => new Option('', place)));
        tags = initTagInput('add-tags', known, []);
        // Number templates module: "Own number" under the SKU field
        if (typeof ownItemNumber === 'function') ownNumber = ownItemNumber(part('own-number'), part('sku'), category, false);
    }
    window.openAddItemModal = async ({ name = '', sku = '' } = {}) => {
        if (!_addItemModal) {
            const el = document.getElementById('addItemModal')!;
            _addItemModal = new bootstrap.Modal(el);
            // Not after a time: a slow device would take the focus from a field somebody types in already (site.js gives it back)
            el.addEventListener('shown.bs.modal', () => part('name').focus());
            el.addEventListener('hide.bs.modal', () => { isLeft = true; });
            el.addEventListener('hidden.bs.modal', () => { if (isBehind && isLeft && !isSending) location.reload(); });
            part('expiry').addEventListener('input', () => show('expiry-error', false));
            drawColours();
        }
        startAgain(name, sku);
        try {
            const answer = await fetch('/api/inventory/form-data');
            if (!answer.ok) throw answer.status;
            fillLists(await answer.json() as ItemFormData);
        } catch {
            say('warning', t('Could not load categories. You can still save the item.'));
        }
        _addItemModal.show();
    };

    // F8 on another page (desk-keys.js) leads here with ?add=1 and what is known. The address forgets it: the page is loaded anew after saving
    document.addEventListener('DOMContentLoaded', () => {
        const to = new URL(location.href), known = { name: to.searchParams.get('name') ?? '', sku: to.searchParams.get('sku') ?? '' };
        if (to.searchParams.get('add') !== '1') return;
        ['add', 'name', 'sku'].forEach((name) => to.searchParams.delete(name));
        history.replaceState(history.state, '', to);
        void openAddItemModal(known);
    });

    // ── Saving ──
    // A date that is not complete or does not exist has no value: it would be left out without a word. The message stands at
    // the field, as the top of the window is out of sight there on a phone
    function hasWrongDate(): boolean {
        const expiry = part('expiry'), isWrong = expiry.validity.badInput && !expiry.closest('.d-none');
        part('expiry-error').textContent = isWrong ? t('The expiry date is not a valid date.') : '';
        show('expiry-error', isWrong);
        if (isWrong) {
            leadTo(expiry);
            part('expiry-error').scrollIntoView({ block: 'nearest' });
        }
        return isWrong;
    }
    // Throws a sentence when a number is none
    function whatToSend(name: string): object {
        const itemType = document.querySelector<HTMLInputElement>('input[name="add-item-type"]:checked')!.value;
        return {
            name,
            quantity: itemType === 'Kit' ? null : wholeNumber('add-quantity'),    // hidden for a kit, which holds no stock
            minimumQuantity: wholeNumber('add-min-quantity'),
            itemType,
            sku: text('sku'),
            selectedMetadataId: idOrNull(part('metadata-id').value),
            location: text('location'),
            locationRequired: part('location-required').checked,
            categoryId: idOrNull(part('category').value),
            expiryDate: part('expiry').value,
            scanWarning: text('scan-warning'),
            description: text('description'),
            tags: tags?.getTags().join(',') ?? '',
            allowPartial: part('kit-allow-partial').checked,
            numberTemplateId: ownNumber && idOrNull(ownNumber.templateId()),
        };
    }
    // Once at a time, whatever calls it. Once saved, Save stays off until the window is opened again: the page still shows while
    // it loads again, and a second click would make a second item. When the window is there for the next item by then, that one stays with
    // what is typed for it, and the page is loaded again after it.
    window.saveAddItem = async () => {
        const button = part<HTMLButtonElement>('save-btn'), name = text('name');
        if (isSending || button.disabled) return;
        if (!name) {
            say('warning', t('Name is required.'));
            part('name').focus();
            return;
        }
        show('alert', false);
        if (hasWrongDate()) return;
        isSending = button.disabled = true;
        const foundFor = sheetFor, no = sheetNo, opening = openedNo, isNext = (): boolean => opening !== openedNo && !isLeft;
        try {
            const made = await (await apiSend('/api/inventory/create', whatToSend(name))).json() as { id: number; ownNumber?: string };
            // The item is there whether its safety data can be attached or not. The window may have been opened again meanwhile
            const sheet = no === sheetNo ? sheetFor : foundFor;
            if (sheet) await fetch(`/api/sds/lookup?itemId=${made.id}&name=${encodeURIComponent(sheet)}`, { method: 'POST' }).catch(() => {});
            const said = made.ownNumber ? t('Item added with the number {0}.', made.ownNumber) : t('Item added.');
            if (isNext()) {
                isBehind = true;
                button.disabled = false;
                showToast(`${name}: ${said}`);
            } else {
                isBehind = false;
                _addItemModal!.hide();
                showFlashToast(said);
                location.reload();
            }
        } catch (why) {
            const message = typeof why === 'string' ? why : t('Failed to save item.');
            button.disabled = false;
            if (isBehind && isLeft) {
                showFlashToast(`${name}: ${message}`, 'danger');
                location.reload();
            } else if (opening !== openedNo || isLeft) showToast(`${name}: ${message}`, 'danger');
            if (opening === openedNo) {
                say('danger', message);
                leadTo();
                part('alert').scrollIntoView({ block: 'nearest' });
            }
        }
        isSending = false;
    };
}());
