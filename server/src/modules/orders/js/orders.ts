// The page Prepared Orders (#454): its list, whose rows open the window of an order (order-view.js). The page writes before the scripts
// <script type="application/json" id="orders-page">:
//   open       the number of the order whose window opens with the page (?open=), or null
//   locations  the locations to choose from, only for those who may book: { id, name, check: true for a check place }
(function () {
    const { open: opensFirst } = JSON.parse(document.getElementById('orders-page')!.textContent!) as OrdersPage;
    const list = () => document.getElementById('orders-list')!;
    const isOpen = () => !!document.querySelector('.modal.show');
    let isOld = false, opener: number | null = null;

    // A click anywhere on a row opens its order. Who opened it with a key gets the cursor back there; after the mouse (detail above 0) it
    // stays away, or the Enter of the next scan would open the order again.
    list().addEventListener('click', clicked);
    function clicked(e: MouseEvent) {
        const row = (e.target as Element).closest<HTMLElement>('[data-order]');
        if (!row) return;
        opener = e.detail === 0 ? Number(row.dataset.order) : null;
        openOrder(Number(row.dataset.order));
    }
    function toOpener() {
        const now = document.activeElement!;
        if (opener !== null && !isOpen() && (now === document.body || now.closest('.modal'))) list().querySelector<HTMLElement>(`[data-order="${opener}"] button`)?.focus();
        opener = null;
    }

    // The page has the list as it was before the bookings: it is read again once the window is closed
    async function readAgain() {
        isOld = false;
        try {
            const answer = await apiFetch(location.pathname + location.search);
            if (!answer.ok) throw new Error();
            const now = new DOMParser().parseFromString(await answer.text(), 'text/html').getElementById('orders-list');
            if (!now) throw new Error();
            const fresh = document.importNode(now, true);
            fresh.addEventListener('click', clicked);
            list().replaceWith(fresh);
            hydrateDates(fresh);
        } catch { showToast(noServer(), 'danger'); }
    }
    document.addEventListener('order-booking', () => { isOld = true; });
    orderWindow.el.addEventListener('hidden.bs.modal', async () => {
        if (isOld) await readAgain();
        toOpener();
    });

    document.addEventListener('DOMContentLoaded', () => {
        const address = new URL(location.href);
        if (!address.searchParams.has('open')) return;
        address.searchParams.delete('open');
        history.replaceState(history.state, '', address.pathname + address.search + address.hash);
        if (opensFirst !== null) openOrder(opensFirst);
    });
}());
