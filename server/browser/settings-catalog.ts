// Settings > Categories, Settings > Tags and Settings > Conditions: the windows that edit one, and for the first two the window that puts items into it. Settings > Locations
// has a window of that kind too, so settings-locations.js comes after this one and takes it, the pages of its list and the
// way to send a form from here. Loaded on these four tabs only.

for (const kind of ['cats', 'tags', 'conds', 'locs']) if (document.getElementById(`${kind}-tbody`)) pgInit(`${kind}-pg`, `${kind}-tbody`, 10);

function openSettingsWindow(id: string): void {
    bootstrap.Modal.getOrCreateInstance(document.getElementById(id)!).show();
}

// Sends the fields to a handler of the page; the answer is its JSON. Refused as apiFetch is, or with an error when the answer is none
async function postSettings<Answer extends SettingsClick>(handler: string, fields: Record<string, string>): Promise<Answer> {
    const answer = await apiFetch(`/Settings?handler=${handler}`, { method: 'POST', body: new URLSearchParams(fields) });
    return await answer.json() as Answer;
}

// What is said when postSettings failed: the sentence of apiFetch, or that it did not work
function settingsFailure(error: unknown): string {
    return typeof error === 'string' ? error : t('Action failed.');
}

// ── The window with the items of a category, a tag or a location (server/src/modules/settings/item-list.ts itemWindow) ──
function settingsItemWindow(own: CatalogItemsOf): CatalogItemWindow {
    const part = (name: string) => document.getElementById(`${own.prefix}-${name}`)!;
    const show = (name: string, isShown: boolean) => part(name).classList.toggle('d-none', !isShown);
    const inside = document.getElementById(own.list)!, choice = part('add-select') as HTMLSelectElement;
    let shown = '';    // the one it was opened for

    function complain(text: string): void {
        part('error').textContent = text;
        show('error', true);
        part('error').scrollIntoView({ block: 'nearest' });
    }

    const line = (name: string, small: string, button = '') => `<div class="il-set-item"><div><b>${escHtml(name)}</b>${small && `<small>${escHtml(small)}</small>`}</div>${button}</div>`;
    const takeOut = (id: number) => `<button type="button" class="btn il-btn il-btn-quiet il-btn-risk" data-take-out="${id}">${t('Remove')}</button>`;

    function draw({ items, others, pieces = [] }: CatalogItemLists): void {
        const heading = pieces.length === 0 ? '' : `<p class="il-set-say mt-3 mb-1">${tn(pieces.length, '{0} piece with a serial number', '{0} pieces with a serial number')}</p>`;
        inside.innerHTML = items.length + pieces.length === 0 ? `<p class="il-set-say">${own.nothing}</p>`
            : [...items.map((item) => line(item.name, item.sku ?? '', takeOut(item.id))), heading, ...pieces.map((piece) => line(piece.name, `S/N ${piece.serialNumber}`))].join('');
        choice.replaceChildren(...others.map(({ id, name, sku, at }) => new Option(name + (sku ? ` (${sku})` : '') + (at ? ` - ${at}` : ''), String(id))));
        choice.disabled = others.length === 0;
        if (choice.disabled) choice.add(new Option(own.everything, ''));
    }

    async function load(): Promise<void> {
        const asked = shown;
        let lists: CatalogItemLists | null = null;
        try {
            const answer = await fetch(`/Settings?handler=${own.reads}&${own.key}=${encodeURIComponent(asked)}`);
            lists = own.lists(await answer.json());
        } catch { /* said below */ }
        // Another one was opened meanwhile
        if (asked !== shown) return;
        show('loading', false);
        if (lists === null) { complain(t('Failed to load items.')); return; }
        draw(lists);
        show('content', true);
    }

    async function put(itemId: string, isIn: boolean): Promise<void> {
        show('error', false);
        let failure = '';
        try {
            const answer = await postSettings(own.sets, { itemId, ...own.change(shown, isIn) });
            if (!answer.success) failure = answer.error || t('Action failed.');
        } catch (error) {
            failure = settingsFailure(error);
        }
        if (failure) { complain(failure); return; }
        own.changed?.();
        await load();
    }

    inside.addEventListener('click', (e) => {
        const button = (e.target as Element).closest<HTMLElement>('[data-take-out]');
        if (button) void put(button.dataset.takeOut!, false);
    });

    return {
        open(key, name) {
            shown = key;
            document.getElementById(own.name)!.textContent = name;
            show('loading', true);
            show('content', false);
            show('error', false);
            openSettingsWindow(own.window);
            void load();
        },
        add() { if (choice.value) void put(choice.value, true); },
    };
}

// ── The buttons in the rows of the lists: what they work on is in their data attributes ──
function onSettingsRow(buttons: string, open: (row: DOMStringMap) => void): void {
    document.querySelectorAll<HTMLElement>(buttons).forEach((button) => button.addEventListener('click', () => open(button.dataset)));
}

const settingsField = (id: string) => document.getElementById(id) as HTMLInputElement;

// The colour of a category or a condition is one of the buttons, and the hidden field beside them is what the form sends
const COLOUR_FORMS = ['addCat', 'editCat', 'addCondition', 'editCondition'] as const;
function chooseColour(form: typeof COLOUR_FORMS[number], chosen: string): void {
    settingsField(`${form}Color`).value = chosen;
    for (const button of document.querySelectorAll<HTMLElement>(`#${form}Swatches .swatch-btn`)) button.setAttribute('aria-pressed', String(button.dataset.color === chosen));
}
for (const form of COLOUR_FORMS) onSettingsRow(`#${form}Swatches .swatch-btn`, ({ color }) => chooseColour(form, color!));

if (document.getElementById('manageCategoryModal')) {
    const items = settingsItemWindow({
        window: 'manageCategoryModal', prefix: 'mgr-cat', name: 'mgr-cat-name', list: 'mgr-cat-in-list',
        nothing: t('No items in this category.'), everything: t('All items are already in this category'),
        reads: 'CategoryItemsJson', key: 'categoryId', sets: 'SetItemCategory',
        lists(answer) {
            const { inCategory, others } = answer as CategoryItems;
            return { items: inCategory, others: others.map((item) => ({ ...item, at: item.category })) };
        },
        change: (id, isIn) => ({ newCategoryId: isIn ? id : '0' }),
    });
    window.mgrCatAddItem = items.add;

    onSettingsRow('.js-manage-category', ({ id, name }) => items.open(id!, name!));
    onSettingsRow('.js-edit-category', ({ id, name, color, locationRequired, template, hasSoftware }) => {
        settingsField('editCatId').value = id!;
        settingsField('editCatName').value = name!;
        settingsField('editCatLocationRequired').checked = locationRequired === 'true';
        const templates = document.getElementById('editCatNumberTemplate') as HTMLSelectElement | null;    // only when the module is on
        if (templates) templates.value = template!;
        const software = document.getElementById('editCatHasSoftware') as HTMLInputElement | null;    // that one too
        if (software) software.checked = hasSoftware === 'true';
        chooseColour('editCat', color!);
        openSettingsWindow('editCategoryModal');
    });
}

if (document.getElementById('manageTagModal')) {
    const items = settingsItemWindow({
        window: 'manageTagModal', prefix: 'mgr-tag', name: 'mgr-tag-name', list: 'mgr-tag-in-list',
        nothing: t('No items have this tag.'), everything: t('All items already have this tag'),
        reads: 'TagItemsJson', key: 'tagId', sets: 'SetItemTag',
        lists(answer) {
            const { tagged, others } = answer as TagItems;
            return { items: tagged, others };
        },
        change: (tagId, isIn) => ({ tagId, assigned: String(isIn) }),
    });
    window.mgrTagAddItem = items.add;
    onSettingsRow('.js-manage-tag', ({ id, name }) => items.open(id!, name!));
    onSettingsRow('.js-edit-tag', ({ id, name }) => {
        settingsField('editTagId').value = id!;
        settingsField('editTagName').value = name!;
        openSettingsWindow('editTagModal');
    });
}

onSettingsRow('.js-edit-condition', ({ id, name, color, place }) => {
    settingsField('editConditionId').value = id!;
    settingsField('editConditionName').value = name!;
    settingsField('editConditionPlace').value = place!;
    chooseColour('editCondition', color!);
    openSettingsWindow('editConditionModal');
});

// Called by the form of a row: which pieces lose the condition, and that nothing else happens to them. Those that were removed or written off have
// no row in the list of an item any more, but the reports show their condition
function confirmDeleteCondition({ name, pieces, retired }: DOMStringMap): boolean {
    const active = Number(pieces), gone = Number(retired), says = [t('Delete condition \'{0}\'?', name)];
    if (active > 0) says.push(tn(active, '{0} piece has it and will have no condition. Nothing else about it changes.', '{0} pieces have it and will have no condition. Nothing else about them changes.'));
    if (gone > 0) says.push(tn(gone, '{0} removed or written-off piece has it and loses it, also in the reports.', '{0} removed or written-off pieces have it and lose it, also in the reports.'));
    if (active + gone === 0) says.push(t('No piece has it.'));
    return confirm(says.join(' '));
}
