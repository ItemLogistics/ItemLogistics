// "Edit label sizes" on the Barcode Sheet (#14, Admin and Manager): one window with the shared label sizes and with which
// labels use which size. The page's block #label-sizes holds what is saved: { rev, sizes, locations, uncategorized,
// categories, categoryList }. Save sends all of it at once to /api/label-sizes, which checks it, and loads the page again.
// The window is built each time it opens, so Cancel drops what was typed.
(function () {
    const open = document.getElementById('label-sizes-edit'), block = document.getElementById('label-sizes');
    if (!open || !block) return;
    const saved = JSON.parse(block.textContent) as SavedLabelSizes;

    function el<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className?: string, text?: string): HTMLElementTagNameMap[Tag] {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    function button(className: string, text?: string): HTMLButtonElement {
        const element = el('button', className, text);
        element.type = 'button';
        return element;
    }

    let fields = 0;
    // A field with its label, in a box of its own
    function labelled(input: HTMLElement, text: string, className?: string): HTMLElement {
        const box = el('div', className), label = el('label', 'form-label small mb-1', text);
        label.htmlFor = input.id = 'label-sizes-field-' + ++fields;
        box.append(label, input);
        return box;
    }

    function build(): HTMLElement {
        const modal = el('div', 'modal fade no-print il-win');
        modal.id = 'labelSizesModal';
        modal.tabIndex = -1;
        modal.setAttribute('aria-labelledby', 'labelSizesTitle');
        const content = modal.appendChild(el('div', 'modal-dialog modal-lg modal-dialog-scrollable')).appendChild(el('div', 'modal-content'));

        const header = content.appendChild(el('div', 'modal-header'));
        header.appendChild(el('h2', 'modal-title', t('Label sizes'))).id = 'labelSizesTitle';
        const close = header.appendChild(button('btn-close'));
        close.setAttribute('aria-label', t('Close'));
        close.dataset.bsDismiss = 'modal';

        const body = content.appendChild(el('div', 'modal-body'));
        body.appendChild(el('p', 'text-muted small', t('Everyone can choose these sizes when printing labels.')));
        const list = body.appendChild(el('div'));
        const add = body.appendChild(button('btn il-btn mb-4', t('Add size')));
        add.id = 'label-sizes-add';
        body.appendChild(el('h3', '', t('Which labels use which size')));
        const uses = body.appendChild(el('div', 'row g-2'));
        const alert = content.appendChild(el('div', 'alert alert-danger mx-3 mb-2 py-2 d-none'));
        alert.id = 'label-sizes-error';
        alert.setAttribute('role', 'alert');

        const footer = content.appendChild(el('div', 'modal-footer'));
        const cancel = footer.appendChild(button('btn il-btn', t('Cancel')));
        cancel.dataset.bsDismiss = 'modal';
        const save = footer.appendChild(button('btn il-btn il-btn-go', t('Save')));
        save.id = 'label-sizes-save';

        // The sizes. A select refers to the row of a size, not to its name, so a renamed size keeps its labels.
        const rows: LabelSizeRow[] = [], selects: { id: string; select: HTMLSelectElement }[] = [];
        const optionText = (row: LabelSizeRow) => row.name.value.trim() || '…';

        function number(value: number | ''): HTMLInputElement {
            const input = el('input', 'form-control');
            Object.assign(input, { type: 'number', min: '15', max: '200', step: '0.1', autocomplete: 'off', value });
            input.style.width = '6.5rem';
            return input;
        }

        function addRow(size: { name: string; width: number | ''; height: number | '' }): LabelSizeRow {
            const name = el('input', 'form-control');
            Object.assign(name, { type: 'text', maxLength: 40, autocomplete: 'off', value: size.name });
            const row = { key: String(rows.length + 1), name, width: number(size.width), height: number(size.height), gone: false };
            const box = list.appendChild(el('div', 'label-sizes-row d-flex flex-wrap gap-2 align-items-end mb-2'));
            const remove = button('btn il-btn il-btn-risk', t('Remove'));
            box.append(labelled(name, t('Name'), 'flex-grow-1'), labelled(row.width, t('Width (mm)')), labelled(row.height, t('Height (mm)')), remove);
            rows.push(row);
            selects.forEach(({ select }) => select.add(new Option(optionText(row), row.key)));
            name.addEventListener('input', () => selects.forEach(({ select }) => {
                Array.from(select.options).find(option => option.value === row.key)!.text = optionText(row);
            }));
            remove.addEventListener('click', () => {
                row.gone = true;
                box.remove();
                selects.forEach(({ select }) => {
                    const used = select.value === row.key;
                    Array.from(select.options).find(option => option.value === row.key)!.remove();
                    if (used) select.value = '';
                });
                add.focus();
            });
            return row;
        }

        // id: 'locations', 'uncategorized' or the number of a category
        function addSelect(id: string, text: string, name: string | null | undefined): void {
            const select = el('select', 'form-select');
            select.autocomplete = 'off';
            select.dataset.use = id;
            select.add(new Option(t('No size set'), ''));
            rows.forEach(row => select.add(new Option(optionText(row), row.key)));
            select.value = rows.find(row => row.name.value === name)?.key ?? '';
            uses.appendChild(labelled(select, text, 'col-sm-6'));
            selects.push({ id, select });
        }

        saved.sizes.forEach(addRow);
        addSelect('locations', t('Location labels'), saved.locations);
        addSelect('uncategorized', t('Uncategorized'), saved.uncategorized);
        for (const { id, name } of saved.categoryList) addSelect(String(id), name, saved.categories[id]);
        add.addEventListener('click', () => addRow({ name: '', width: '', height: '' }).name.focus());

        // What is typed, as the server takes it; an empty field is null there and gets the server's text
        function typed(): LabelSizesToSave {
            const nameOf = (key: string) => rows.find(row => row.key === key)?.name.value ?? null;
            const used = Object.fromEntries(selects.map(({ id, select }) => [id, nameOf(select.value)])) as Pick<LabelSizeUses, 'locations' | 'uncategorized'> & Record<string, string | null>;
            const { locations, uncategorized, ...categories } = used;
            return {
                rev: saved.rev,
                sizes: rows.filter(row => !row.gone)
                    .map(({ name, width, height }) => ({ name: name.value, width: width.valueAsNumber, height: height.valueAsNumber })),
                locations, uncategorized,
                categories: Object.fromEntries(Object.entries(categories).filter(([, name]) => name !== null) as [string, string][]),
            };
        }

        function fail(message: unknown): void {
            fillAlert(alert, message);
            alert.classList.remove('d-none');
        }

        save.addEventListener('click', async () => {
            save.disabled = true;
            alert.classList.add('d-none');
            let done = false;
            try {
                const answer = await apiFetch('/api/label-sizes', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(typed()),
                });
                done = answer.ok;
                if (done) return location.reload();
                const error = await answer.json().then(value => (value as { error?: unknown } | null)?.error, () => null);
                fail(typeof error === 'string' && error ? error
                    : answer.status === 403 ? t('You do not have permission to do that.')
                    : answer.status === 400 ? t('This page is out of date. Reload it and try again.')
                    : t('Something went wrong ({0}).', answer.status));
            } catch (message) {
                fail(message); // a ready text of apiFetch: offline, no answer, signed out
            } finally {
                if (!done) save.disabled = false;
            }
        });
        return modal;
    }

    open.addEventListener('click', () => {
        // Enter pressed twice: the button keeps the focus until the window has faded in
        if (document.getElementById('labelSizesModal')) return;
        const modal = document.body.appendChild(build()), dialog = bootstrap.Modal.getOrCreateInstance(modal, { backdrop: 'static' });
        modal.addEventListener('hidden.bs.modal', () => { dialog.dispose(); modal.remove(); open.focus(); });
        dialog.show();
    });
}());
