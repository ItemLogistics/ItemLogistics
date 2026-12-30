// The overview: the list "Available to Checkout" (from /api/inventory/available, turned by pages), the pagers of its other
// lists, and the scan window on /?scan=1. Its list "To do today" is in dashboard-todo.js. Loaded by
// server/src/modules/dashboard/view/page.ts.

// ── Available to Checkout ────────────────────────────────────────────────
(function () {
    const part = (name: string) => document.getElementById(`avail-${name}`)!;
    let items: AvailableItem[] | null = null;    // null until they were read
    let wanted = '';    // the text of the filter in small letters
    let page = 1, perPage = 5;
    let reads = 0;    // only the last answer counts

    function show(state: 'loading' | 'error' | 'empty' | 'results') {
        for (const one of ['loading', 'error', 'empty', 'results']) part(one).classList.toggle('d-none', one !== state);
    }

    // What is there now; the filter also finds what is not, so that nobody takes it for an item that is missing
    function isShown(item: AvailableItem) {
        if (!wanted) return item.availableQuantity > 0;
        return [item.name, item.categoryName, placeText(item)].some(text => text?.toLowerCase().includes(wanted));
    }

    function row(item: AvailableItem, mayBook: boolean) {
        const name = escHtml(item.name), free = Math.max(0, item.availableQuantity), word = escHtml(t('Checkout'));
        const below = [placeText(item), item.categoryName].filter(Boolean).map(text => `<span>${escHtml(text)}</span>`).join(' · ');
        const button = `<button type="button" class="btn il-btn"${free ? '' : ' disabled'} onclick="lookupById(${item.id})" aria-label="${word}: ${name}">${word}</button>`;
        return `<li class="il-line"><button type="button" class="il-open" onclick="openItemModal(${item.id})"><b>${name}</b><small>${below}</small></button>` +
            `<b class="il-num${free ? '' : ' il-bad'}" title="${escHtml(t('Available'))}">${free}</b>${mayBook ? button : ''}</li>`;
    }

    function draw() {
        if (!items) return;
        const found = items.filter(isShown), last = Math.max(1, Math.ceil(found.length / perPage));
        page = Math.min(Math.max(1, page), last);
        if (!found.length) { show('empty'); return; }
        const before = (page - 1) * perPage, seen = found.slice(before, before + perPage);
        const mayBook = document.getElementById('avail')!.hasAttribute('data-can-book');
        part('rows').innerHTML = seen.map(item => row(item, mayBook)).join('');
        part('range-label').textContent = t('Showing {0}–{1} of {2}', before + 1, before + seen.length, found.length);
        (part('prev') as HTMLButtonElement).disabled = page === 1;
        (part('next') as HTMLButtonElement).disabled = page === last;
        show('results');
    }

    // Read again after a booking the list stays in sight until the answer is there
    async function read() {
        const mine = ++reads;
        if (!document.getElementById('avail')) return;    // there is no item yet
        if (!items) show('loading');
        const answer = await apiGet<AvailableItem[] | null>('/api/inventory/available').then(all => all ?? [], () => null);
        if (mine !== reads) return;
        items = answer;
        if (items) draw(); else show('error');
    }
    window.loadAvailableItems = () => { void read(); };
    window.filterAvailItems = () => {
        wanted = (part('filter') as HTMLInputElement).value.trim().toLowerCase();
        page = 1;
        draw();
    };
    window.changeAvailPageSize = size => {
        perPage = Number(size) || 5;
        page = 1;
        draw();
    };
    window.changeAvailPage = by => {
        page += by;
        draw();
    };
}());

// ── The other lists: what is out, and what is lost ───────────────────────
window.turnPages = () => {
    for (const list of ['co', 'lost']) if (document.getElementById(`${list}-rows`)) pgInit(`${list}-pg`, `${list}-rows`, 10);
};

document.addEventListener('DOMContentLoaded', () => {
    loadAvailableItems();
    turnPages();
});

// The scan shortcut of the installed app
if (new URLSearchParams(location.search).get('scan') === '1') window.addEventListener('load', () => openScannerModal(null, { views: 'link' }));
