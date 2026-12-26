// The window with the products a barcode stands for (pages/layout/item-edit.ts): the server asks its sources, and the one that is
// chosen goes into the window for a new item, the edit window or the short form of the scan window (scanner-add.js).
(function () {
    const SOURCES: Readonly<Record<string, string>> = { openlibrary: 'Open Library', upcitemdb: 'UPC Item DB', openfoodfacts: 'Open Food Facts' };
    let lookup: UpcLookup | null = null, products: ProductFound[] = [];
    let lastNo = 0;    // of the last lookup: the answer of an earlier one that comes late is dropped

    const field = (id: string | undefined): HTMLInputElement | null => (id ? document.getElementById(id) as HTMLInputElement | null : null);
    const badge = (id: string | undefined, isShown: boolean): void => { field(id)?.classList.toggle('d-none', !isShown); };
    const dialog = (): BootstrapPart => bootstrap.Modal.getOrCreateInstance(document.getElementById('upcLookupModal')!);
    /** What the window has: products or a message, or one of its two own parts */
    function show(part: 'spinner' | 'empty' | 'results', ...content: Node[]): void {
        for (const name of ['spinner', 'empty']) document.getElementById(`upc-lookup-${name}`)!.classList.toggle('d-none', name !== part);
        document.getElementById('upc-lookup-results')!.replaceChildren(...content);
    }
    function message(look: 'warning' | 'danger', text: string): Node {
        return Object.assign(document.createElement('div'), { className: `alert alert-${look}`, textContent: text });
    }

    window.productSource = (key) => SOURCES[key] ?? key;

    function card(product: ProductFound, index: number): Node {
        const { name, source, imageUrl, brand, category, size, weight, description } = product, small = 'text-muted small';
        const known = [brand && t('Brand: {0}', brand), category && t('Category: {0}', category), size && t('Size: {0}', size), weight && t('Weight: {0}', weight)];
        const picture = imageUrl ? `<img class="upc-result-img" src="${escHtml(imageUrl)}" alt="" onerror="this.remove()">`
            : '<div class="upc-result-img-placeholder" style="font-size:2rem"><i class="bi bi-image opacity-25"></i></div>';
        const about = description && description.length > 200 ? `${description.slice(0, 200)}...` : description;
        const el = document.createElement('div');
        el.className = 'card mb-2';
        el.innerHTML = `<div class="card-body p-3 d-flex align-items-start gap-3">${picture}
            <div class="min-w-0 flex-grow-1">
                <div class="mb-1 d-flex flex-wrap align-items-center gap-2"><strong>${escHtml(name)}</strong> <span class="text-muted">${escHtml(productSource(source))}</span></div>
                ${known.filter(Boolean).map((line) => `<div class="${small}">${escHtml(line)}</div>`).join('')}
                ${about ? `<div class="${small} mt-1" style="max-height:60px;overflow:hidden">${escHtml(about)}</div>` : ''}
            </div>
            <button type="button" class="btn il-btn align-self-center flex-shrink-0" onclick="applyUpcMatch(${index})">${t('Use This')}</button></div>`;
        return el;
    }

    window.openUpcLookup = async (skuInputId, nameId, _unused1, _unused2, badgeId, productId) => {
        const barcode = field(skuInputId)?.value.trim() ?? '';
        if (!barcode) { showToast(t('Please enter or scan a barcode first.'), 'warning'); return; }
        lookup = { barcode, nameId, badgeId, productId };
        products = [];
        // Another barcode than the one the chosen product was found with: that product is not the one looked for
        const chosen = field(productId);
        if (chosen?.value && chosen.dataset.barcode !== barcode) {
            chosen.value = '';
            badge(badgeId, false);
        }
        const no = ++lastNo;
        show('spinner');
        dialog().show();
        let answer: ProductFound[] | { error: string } | null = null;
        try {
            const sent = await fetch(`/api/barcode-lookup?barcode=${encodeURIComponent(barcode)}`, { method: 'POST' });
            answer = await sent.json() as ProductFound[] | { error: string };
        } catch { /* said below */ }
        if (no !== lastNo) return;
        if (Array.isArray(answer)) {
            products = answer;
            if (products.length > 0) show('results', ...products.map(card)); else show('empty');
            return;
        }
        // When no source could be reached the server says so in the visitor's language
        show('results', answer?.error ? message('warning', answer.error) : message('danger', t('Lookup failed. Please try again.')));
    };

    window.applyUpcMatch = (index) => {
        const product = products[index];
        if (!product || !lookup) return;
        const { barcode, nameId, badgeId, productId } = lookup, name = field(nameId), link = field(productId);
        if (name) name.value = product.name;
        // Saving the item links it to the product; the badge says so
        if (link) {
            link.value = String(product.id || '');
            link.dataset.barcode = barcode;
        }
        badge(badgeId, true);
        dialog().hide();
        // The short form of the scan window: a name typed there meanwhile stays
        const typed = field('qa-name');
        if (nameId !== 'scanner-lookup-name' || !typed || typed.value !== '') return;
        typed.value = product.name;
        field('qa-metadata-id')!.value = String(product.id || '');
    };
}());
