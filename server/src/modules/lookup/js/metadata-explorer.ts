// The window "Product Metadata" of /Inventory, for Admin and Manager (modules/inventory/view/windows.ts): the products the barcode
// lookup has stored, each to read again from its source or to delete.
(function () {
    const ASKS_FOR = 4000;    // ms: so long "Delete" is a question
    const asking = new WeakMap<HTMLButtonElement, number>();
    const by = (id: string): HTMLElement => document.getElementById(`md-explorer-${id}`)!;
    /** One of the four parts of the window */
    const show = (part: 'loading' | 'empty' | 'error' | 'table-wrap'): void => {
        for (const name of ['loading', 'empty', 'error', 'table-wrap']) by(name).classList.toggle('d-none', name !== part);
    };
    const rowOf = (id: string | undefined): HTMLElement | null => document.getElementById(`md-row-${id}`);

    function rowHtml({ id, source, barcode, name, brand, category, size, weight, imageUrl, linkedCount, fetchedAt }: ProductRow): string {
        const button = (call: string, icon: string, says: string, risk = ''): string =>
            `<button type="button" class="btn il-btn il-btn-sq${risk}" data-id="${id}" title="${escHtml(says)}" aria-label="${escHtml(says)}" onclick="${call}"><i class="bi ${icon}"></i></button>`;
        const cell = (look: string, value: string | null): string => `<td class="${look}">${escHtml(value || '-')}</td>`;
        const picture = imageUrl ? `<img alt="" src="${escHtml(imageUrl)}" width="36" height="36" style="object-fit:contain;border-radius:4px" onerror="this.remove()">`
            : '<i class="bi bi-image opacity-50 text-muted"></i>';
        return `<tr id="md-row-${id}"><td class="text-nowrap">${button('mdRefresh(this)', 'bi-arrow-clockwise', t('Refresh from source'))}
            ${button('mdDelete(this)', 'bi-trash', t('Delete'), ' il-btn-risk')}</td>
            <td>${picture}</td>${cell('small text-muted text-nowrap', barcode)}${cell('small text-nowrap', productSource(source))}
            ${cell('md-cell-name', name)}${cell('small md-cell-brand', brand)}${cell('small md-cell-category', category)}${cell('small md-cell-size', size)}${cell('small md-cell-weight', weight)}
            <td class="text-end">${linkedCount > 0 ? `<b>${linkedCount}</b>` : '<span class="text-muted">0</span>'}</td>
            ${cell('small text-muted text-nowrap', fetchedAt && new Date(fetchedAt).toLocaleDateString(APP_LOCALE))}</tr>`;
    }

    window.loadMetadataExplorer = async () => {
        show('loading');
        try {
            const answer = await fetch('/api/metadata');
            if (!answer.ok) throw answer.status;
            const products = await answer.json() as ProductRow[];
            by('tbody').innerHTML = products.map(rowHtml).join('');
            show(products.length > 0 ? 'table-wrap' : 'empty');
        } catch {
            by('error').textContent = t('Could not load metadata.');
            show('error');
        }
    };
    window.openMetadataExplorer = () => {
        bootstrap.Modal.getOrCreateInstance(document.getElementById('metadataExplorerModal')!).show();
        void loadMetadataExplorer();
    };

    /** Asks the server to do something with the product of a button: its answer, or null after saying why there is none. */
    async function ask<Answer extends { success: boolean; error?: string }>(button: HTMLButtonElement, what: string, refused: string, failed: string): Promise<Answer | null> {
        button.disabled = true;
        let why = failed;
        try {
            const answer = await (await fetch(`/api/metadata/${button.dataset.id}/${what}`, { method: 'POST' })).json() as Answer;
            if (answer.success) return answer;
            why = answer.error || refused;
        } catch { /* no answer */ }
        showToast(why, 'danger');
        button.disabled = false;
        return null;
    }

    window.mdRefresh = async (button) => {
        const arrow = button.querySelector('i')!;
        arrow.classList.add('spin');
        const answer = await ask<{ success: boolean; item: ProductRow }>(button, 'refresh', t('No data returned from the source.'), t('Refresh failed.'));
        arrow.classList.remove('spin');
        if (!answer) return;
        const row = rowOf(button.dataset.id);
        if (row) row.outerHTML = rowHtml(answer.item);
        showToast(t('Metadata refreshed.'));
    };

    // The question stands in the button itself, so that no window opens over this one. The label for a screen reader goes before the text
    function drawDelete(button: HTMLButtonElement, asks: boolean): void {
        button.classList.toggle('il-btn-sq', !asks);
        button.innerHTML = asks ? `<i class="bi bi-exclamation-triangle"></i>${t('Confirm')}` : '<i class="bi bi-trash"></i>';
        button.setAttribute('aria-label', asks ? t('Confirm') : t('Delete'));
    }
    window.mdDelete = async (button) => {
        const question = asking.get(button);
        if (question === undefined) {
            drawDelete(button, true);
            asking.set(button, setTimeout(() => {
                asking.delete(button);
                drawDelete(button, false);
            }, ASKS_FOR));
            return;
        }
        clearTimeout(question);
        asking.delete(button);
        const answer = await ask<{ success: boolean; unlinked: number }>(button, 'delete', t('Delete failed.'), t('Delete failed.'));
        if (!answer) { drawDelete(button, false); return; }
        rowOf(button.dataset.id)?.remove();
        if (by('tbody').childElementCount === 0) show('empty');
        showToast(answer.unlinked > 0 ? tn(answer.unlinked, 'Deleted. Unlinked from {0} item.', 'Deleted. Unlinked from {0} items.') : t('Deleted.'));
    };
}());
