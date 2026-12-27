// Where the view of an item is shown (layout/item-detail.ts): in the panel beside the list of /Inventory, which can also take the
// whole width, or, on every other page, in the window over it. inventory-detail.js fills it and asks here to show it.
//
// The address of /Inventory says what is shown: ?item= beside the list, ?open= wide, or on a phone in place of the list. Going
// through the list only replaces it, wide is a step of its own, so that "back" leads to the list and not through 20 items.
//
// With something typed for the item another one is shown only after "Discard".
const itemView: ItemView = (function () {
    const win = document.querySelector<HTMLElement>('#itemDetailModal'), panel = document.querySelector<HTMLElement>('#item-panel'), split = document.querySelector<HTMLElement>('.il-split');
    const phone = window.matchMedia?.('(max-width: 899.98px)');    // as in inventory.css
    const PUSHED = { list: true };    // the state of a step that began at the list
    const typedIn = new Set<string>();        // the ids of the fields somebody typed into
    let goOn: { go: () => void; id: number | null; at: number } | null = null;                  // what waits for "Discard": { go, id: the item it shows, or null, at: when it was chosen }
    let hasCursor = false;            // the cursor is, or was last, in the panel
    let shownAt = -Infinity, timer: number | null = null;

    const isPhone = () => !!phone?.matches;
    const isWide = () => !!split?.classList.contains('is-wide');
    const setWide = (is: boolean) => split!.classList.toggle('is-wide', is);
    const list = () => window.inventoryList;
    const isShown = () => _currentItemId !== null && (!panel || !isPhone() || isWide());

    function address(id: number | null) {
        const to = new URL(location.href);
        ['item', 'open', 'importResult'].forEach(name => to.searchParams.delete(name));
        if (id !== null && (isWide() || !isPhone())) to.searchParams.set(isWide() ? 'open' : 'item', id as unknown as string);    // it is written as text
        return to;
    }
    // Not more often than an item is read: a browser takes only so many
    function writeAddress(id: number | null, wait = 0) {
        clearTimeout(timer!);
        const write = () => history.replaceState(history.state, '', address(id));
        if (wait) timer = setTimeout(write, wait); else write();
    }

    // ── What is typed ──
    function isTyped() {
        return [...typedIn].some(id => {
            const field = document.getElementById(id) as HTMLInputElement | null;
            // An empty borrower is nobody, and the client kept was not typed
            if (field?.matches('[role=combobox]') && (!field.value.trim() || keptClient.isIn(field))) return false;
            return !!field && !isBooking(id) && (field.matches('select') ? ![...(field as Element as HTMLSelectElement).options].every(o => o.selected === o.defaultSelected)
                : field.type === 'checkbox' ? field.checked !== field.defaultChecked : field.value.trim() !== field.defaultValue);
        });
    }
    function ask(on: boolean) { document.getElementById('item-typed')?.classList.toggle('d-none', !on); if (!on) goOn = null; }
    // Booked or emptied by hand: there is nothing to ask for any more, and what waited for it does not come
    function askNoMore() { if (!isTyped()) ask(false); }
    // True if the item may be left now; else the line above its form asks, and go runs after "Discard". id: the item that go shows
    function mayLeave(go: () => void, id: number | null = null) {
        if (_currentItemId === null || !isTyped()) return true;
        ask(true);
        goOn = { go, id, at: performance.now() };
        if (id !== null) shownAt = -Infinity;    // what is scanned next is not for the item that stays
        if (panel && isPhone() && !isWide()) toWide();
        list()?.mark(_currentItemId);
        document.getElementById('item-typed')!.scrollIntoView({ block: 'nearest' });
        if (!document.activeElement?.matches('.il-inv-name')) document.getElementById('item-keep')!.focus();
        return false;
    }

    // ── The panel ──
    function toWide() {
        setWide(true);
        history.pushState(PUSHED, '', address(_currentItemId));
        toTop();
    }
    function toTop() {
        panel!.scrollTop = 0;
        if (isPhone()) document.getElementById('content-wrapper')!.scrollTop = 0;
        panel!.focus({ preventScroll: true });
    }
    function empty() {
        _currentItemId = _currentItemData = null;
        typedIn.clear();
        ask(false);
        panel!.classList.add('is-empty');
        list()?.mark(null);
    }
    // Shows the item that is being read. wait: ms until the address says so; isStep: it comes from the address
    function show(id: number, { wait, isStep }: ItemOpening = {}) {
        shownAt = performance.now();
        if (_currentItemData?.id !== id) typedIn.clear();
        ask(false);
        if (!panel) { _detailModal!.show(); return; }
        panel.classList.remove('is-empty');
        list()?.mark(id, true);
        if (isPhone() && !isWide()) {
            if (!isStep) { toWide(); return; }
            setWide(true);
        }
        writeAddress(id, wait);
    }
    // The list again: beside the item, or on a phone in place of it, where what was typed stays for when it is opened again
    function toList(id: number | null) {
        setWide(false);
        if (id === null || isPhone() && !isTyped()) empty();
        writeAddress(_currentItemId);
        list()?.focus(id);
    }
    function back() {
        if (!isWide()) return;
        if (history.state?.list) history.back(); else toList(_currentItemId);
    }
    function gone(id: number) {
        showToast(t('Item not found.'), 'danger');
        setWide(false);
        empty();
        writeAddress(null);
        list()?.noRefusal();
        list()?.read(id);
    }

    if (panel) {
        window.addEventListener('popstate', () => {
            const asked = new URLSearchParams(location.search), number = (name: string) => Number(asked.get(name)) || null;
            const id = number('open') ?? number('item'), was = _currentItemId;
            // The item seen last stays beside the list, and one with something typed for it anywhere
            if (!asked.has('open') && was !== null) { toList(was); return; }
            setWide(asked.has('open'));
            if (was !== null && isTyped()) writeAddress(was); else if (id !== was) openItemModal(id!, { isStep: true });
        });
        document.addEventListener('focusin', e => { hasCursor = panel.contains(e.target as Node); });
        document.addEventListener('pointerdown', e => { if (!panel.contains(e.target as Node)) hasCursor = false; }, true);
        // Escape goes back: from wide to the list, from the panel to the row of its item
        document.addEventListener('keydown', e => {
            const at = e.target as Element;
            if (e.key !== 'Escape' || e.defaultPrevented || !at.closest || at.closest('.modal, #topnav') || document.querySelector('.modal.show, .dropdown-menu.show')) return;
            if (isWide()) back(); else if (panel.contains(at)) list()?.focus(_currentItemId);
        });
        document.addEventListener('DOMContentLoaded', () => { if (split!.dataset.item) openItemModal(Number(split!.dataset.item), { isStep: true }); });
    }
    document.addEventListener('DOMContentLoaded', () => {
        const el = panel ?? win;
        if (!el) return;
        el.addEventListener('input', e => { if ((e.target as Element).id && (e.target as Element).id !== 'jobs-filter') typedIn.add((e.target as Element).id); askNoMore(); });
        document.getElementById('item-keep')!.addEventListener('click', () => {
            ask(false);
            shownAt = performance.now();    // chosen again
            const first = [...typedIn].map(id => document.getElementById(id)).find(field => field?.checkVisibility());
            (first ?? el).focus();
        });
        document.getElementById('item-discard')!.addEventListener('click', () => {
            const next = goOn;
            typedIn.clear();
            ask(false);
            el.focus({ preventScroll: true });
            next?.go();
        });
    });

    return {
        /** The frame: the panel or the window */
        el: panel ?? win,
        inPanel: !!panel,
        /** An item is there to be seen and booked on */
        isShown,
        /** The item scanned or chosen last, which the next label or customer number is for: { id, at (performance.now()), waits: it is
            not shown before "Discard", which goes with the window }, or null. The one that stayed because of that counts again after "Keep editing" */
        last: () => (_currentItemId !== null && goOn && goOn.id !== null ? { id: goOn.id, at: goOn.at, waits: true } : isShown() ? { id: _currentItemId!, at: shownAt } : null),
        show, mayLeave, askNoMore, back, isPhone,
        wide() { if (panel && !isWide() && _currentItemId !== null) toWide(); },
        /** Something is typed for it that is not booked yet */
        hasTyped: () => _currentItemId !== null && isTyped(),
        /** The item is not there any more. In the window its message says so */
        gone(id) { if (panel) gone(id); else showAlert('modal-alert', t('Item not found.'), 'danger'); },
        /** The edit window. The window of the item closes before, so that the two never stack */
        edit(id) { if (panel) openEditModal(id); else { _editNext = id; _detailModal!.hide(); } },
        /** Something of the item was changed: its row is read again, or the page once its window closes */
        changed(id) {
            if (!panel) { _needsReload = true; return; }
            list()?.noRefusal();
            list()?.read(id!);
        },
        /** A button of the view had the cursor and is gone */
        takesCursor: () => (panel ? hasCursor : win!.classList.contains('show')),
    };
}());
