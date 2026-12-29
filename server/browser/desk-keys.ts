// The keys (#199): a whole booking without the mouse. F2 brings the cursor to where the item is handed out or used up, F4 to where
// it comes back or is filled up, F8 opens the window for a new item. F2 and F4 only move the cursor, Enter alone books, so a wrong
// key costs nothing. They are for the item that is shown (item-panel.js), on the overview for the row with the cursor; without
// either, with Ctrl, Alt or Meta, and while any other window is open, they stay with the browser.
//
// The bar at the foot of the overview and of the inventory (#key-bar, server/src/pages/layout/keys.ts) names those that do something
// here for the role, with the arrows, Enter and Escape of the lists. Pressed, its buttons do the same.
(function () {
    const bar = document.getElementById('key-bar'), field = document.getElementById('desk-q') as HTMLInputElement, adjust = document.getElementById('adjust-form');
    const canWrite = !!window.canManage, canBook = !!document.getElementById('desk-for');
    const RETURNS = 'button[onclick^="handleCheckIn("], button[onclick^="handleKitCheckin("]';
    const word = (button: Element) => button.textContent!.trim();
    let isWindow = false, opened: Promise<unknown> = Promise.resolve();    // the window of an item is there, and when it has the cursor
    let last: Element | null = null;          // what had the cursor before the bar
    let shows = '';           // what the bar shows
    let refills = false;      // Enter fills the consumable up instead of using it
    let toRefill: number | null = null;      // the item that is being opened for that
    let presses = 0;          // whoever goes on typing or clicking before the cursor is where F2 or F4 leads does not get it there: a
                              // number typed too early is not in the form, and the next Enter would book without it

    if (!itemView.inPanel) {
        const win = itemView.el!;
        win.addEventListener('show.bs.modal', () => { isWindow = true; opened = new Promise(done => { win.addEventListener('shown.bs.modal', done, { once: true }); }); });
        win.addEventListener('hide.bs.modal', () => { isWindow = false; toRefill = null; });
    }
    const isShown = () => itemView.isShown() && (itemView.inPanel || isWindow);
    // Another window is open, opens or closes
    const isBlocked = () => document.body.classList.contains('modal-open') && !isWindow || [...document.querySelectorAll('.modal.show')].some(el => el !== itemView.el);
    const cursor = () => (bar?.contains(document.activeElement) ? last : document.activeElement);
    // A row of the overview whose item can be opened
    const row = () => { const at = isShown() ? null : cursor()?.closest?.('.il-job, .il-line'); return at?.querySelector('button.il-open') ? at : null; };

    // ── The item that is shown ──
    const formOf = (type: ItemTypeName) => document.getElementById(type === 'Kit' ? 'kit-co-form' : 'co-form');
    const returnOf = (type: ItemTypeName) => document.getElementById(type === 'Kit' ? 'actions-kit' : 'active-checkouts-list')!.querySelector<HTMLElement>(RETURNS);
    // What F2 and F4 do, by their words; without a word nothing
    function ofItem({ itemType }: ItemDetails) {
        if (itemType === 'Consumable') return { F2: t('Use up'), F4: canWrite ? t('Refill') : '' };
        const form = formOf(itemType), back = returnOf(itemType);
        return { F2: form && !form.classList.contains('d-none') ? t('Check Out') : '', F4: back ? word(back) : '' };
    }
    function into(input: HTMLInputElement) { input.focus(); input.select(); }
    async function inItem(key: DeskBookKey) {
        const id = _currentItemId, mine = presses;
        await Promise.all([_itemReady, opened]);
        const s = _currentItemData;
        if (mine !== presses || id !== _currentItemId || !s || !isShown() || !ofItem(s)[key]) return;
        activateTab('view-tab-general-btn');
        if (s.itemType === 'Consumable') { into(document.getElementById('adjust-qty') as HTMLInputElement); setRefills(key === 'F4'); }
        else if (key === 'F4') returnOf(s.itemType)!.focus();
        else {
            const kind = s.itemType === 'Kit' ? 'kit-co' : 'co', hasClient = !!(document.getElementById(kind + '-client-id') as HTMLInputElement).value;
            const qty = document.getElementById(kind + '-qty') as HTMLInputElement, choose = document.querySelector<HTMLElement>('#serials-section [data-choose]');
            // A piece with a serial number is one: nothing to count, Enter on the button books. Without one chosen the form may wait for it (item-units.js)
            if (kind === 'co' && choose && document.getElementById('co-choose')) choose.focus();
            else if (hasClient && qty.disabled) formOf(s.itemType)!.querySelector<HTMLElement>('[type=submit]')!.focus();
            else into(hasClient ? qty : document.getElementById(kind + '-by') as HTMLInputElement);
        }
    }

    // Enter in the form of a consumable uses it up. After F4, and from "Refill" of the overview, it fills it up until the cursor
    // leaves the form; the filled button is the one it presses
    const refillButton = () => adjust!.querySelector<HTMLElement>('[onclick="handleRestock()"]')!;
    function setRefills(is: boolean) {
        if (!canWrite || !adjust) return;
        refills = is;
        adjust.querySelector('[type=submit]')!.classList.toggle('il-btn-go', !is);
        refillButton().classList.toggle('il-btn-go', is);
        drawSoon();
    }
    if (canWrite && adjust) {
        adjust.addEventListener('focusin', () => { if (toRefill !== null && toRefill === _currentItemId) setRefills(true); toRefill = null; });
        // Not when only the window of the browser loses it
        adjust.addEventListener('focusout', () => setTimeout(() => { if (refills && document.hasFocus() && !adjust.contains(document.activeElement)) setRefills(false); }));
        // After holdScans (inventory-book.js), which holds back the Enter of a scanner and of a key held down
        adjust.addEventListener('keydown', e => {
            if (!refills || e.key !== 'Enter' || e.defaultPrevented || !(e.target as Element).matches('input')) return;
            e.preventDefault();
            refillButton().click();
        });
        document.addEventListener('click', e => { const button = (e.target as Element).closest?.<HTMLElement>('[data-refill]'); if (button) toRefill = Number(button.dataset.refill); }, true);
    }

    // ── A row of the overview ──
    function ofRow(at: Element) {
        const group = at.closest('ul')!.previousElementSibling?.querySelector<HTMLElement>('[data-fresh]')?.dataset.fresh;    // its state, dashboard/view/todo.ts
        const book = at.querySelector<HTMLElement>('[data-book]:not(:disabled)'), refill = at.querySelector<HTMLElement>('[data-refill]'), kit = at.querySelector<HTMLElement>('.il-act [onclick]');
        return {
            // What is low can be of any kind, and only who may fill it up sees which
            F2: refill || group === 'exp' ? t('Use up') : group === 'low' && !canWrite ? '' : t('Check Out'),
            F4: book ? word(book) : refill ? t('Refill') : kit ? t('Check In') : '',
            go(key: DeskBookKey) {
                if (key === 'F2') { at.querySelector<HTMLElement>('.il-open')!.click(); inItem(key); }
                else if (book) book.focus();
                else if (refill) refill.click();
                else { kit!.click(); inItem(key); }
            }
        };
    }

    // ── A new item: a code that is in the desk field becomes its SKU, any other text its name, the label of a location nothing ──
    // The code nobody knows that was scanned in the view of an item, as long as that says so (desk-scan.js)
    function missed() {
        const code = deskField.scanned(), said = document.getElementById('modal-alert')!;
        return code && isShown() && !said.classList.contains('d-none') && said.textContent!.startsWith(code + ':') ? code : '';
    }
    function add() {
        const text = missed() || field.value.trim();
        const known: { sku?: string; name?: string } = !text || isLocationLabel(text) ? {} : deskField.scanned() === text || /^\S*\d\S*$/.test(text) ? { sku: text } : { name: text };
        const go = () => { if (window.openAddItemModal as unknown) openAddItemModal!(known); else location.href = '/Inventory?' + new URLSearchParams({ add: 1 as unknown as string, ...known }); };    // it writes any value as text
        if (itemView.inPanel || itemView.mayLeave(go)) go();
    }

    // What the key does now, or null
    function work(key: DeskKey) {
        if (isBlocked()) return null;
        if (key === 'F8') return canWrite ? add : null;
        if (!canBook) return null;
        if (isShown()) return !_currentItemData || ofItem(_currentItemData)[key] ? () => inItem(key) : null;
        const at = row();
        return at && (key === 'F2' || ofRow(at)[key]) ? () => ofRow(at).go(key) : null;
    }
    // Pressed while a scan is still being looked up, the key is for what that shows, not for the item before it: the cursor leaves the
    // form of that one and waits
    function pressed(key: DeskKey) {
        const scan = deskScan();
        if (!scan || isBlocked() || !(key === 'F8' ? canWrite : canBook)) return work(key);
        return () => {
            const mine = presses;
            if (key !== 'F8' && isShown()) itemView.el!.focus({ preventScroll: true });
            scan.then(isThere => { if (mine === presses && (isThere || key === 'F8')) work(key)?.(); });
        };
    }
    window.addEventListener('keydown', e => { if (!e.repeat && (e.key?.length === 1 || /^(Enter|F[248])$/.test(e.key))) presses++; }, true);
    window.addEventListener('pointerdown', () => { presses++; }, true);
    document.addEventListener('keydown', e => {
        if (!['F2', 'F4', 'F8'].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
        const go = pressed(e.key as DeskKey);
        if (!go) return;
        e.preventDefault();
        if (!e.repeat) go();
    });

    // ── The bar ──
    // What Enter does where the cursor is
    function enter() {
        const at = cursor(), isHere = isShown() && itemView.inPanel;
        if (at?.closest?.('form.il-book')) return refills ? t('Refill') : _currentItemData?.itemType === 'Consumable' ? t('Use up') : t('Check Out');
        if (at?.matches?.(RETURNS + ', [data-book], [data-checked]')) return word(at);
        return isHere ? t('Show wide') : t('Open');
    }
    function draw() {
        if (!bar) return;
        const isWide = !!document.querySelector('.il-split.is-wide'), at = isShown() ? null : row();
        const does: { F2?: string; F4?: string } | null = !canBook ? {} : isShown() ? _currentItemData && ofItem(_currentItemData) : at && ofRow(at);
        const say = (key: string, text: string) => `<span><kbd>${key}</kbd>${escHtml(text)}</span>`, press = (key: string, text: string | undefined) => (text ? `<button type="button" data-key="${key}"><kbd>${key}</kbd>${escHtml(text)}</button>` : '');
        const hasRows = !isWide && !!document.querySelector('.il-job, .il-line, #inv-tbody tr');
        const markup = (hasRows ? say('↑ ↓', t('Choose')) : '') + (hasRows || cursor()?.closest?.('form.il-book') ? say('Enter', enter()) : '') +
            press('F2', does?.F2) + press('F4', does?.F4) + (isWide ? press('Esc', t('Back to the list')) : '') + (canWrite ? press('F8', t('Add Item')) : '');
        if (shows === markup) return;
        bar.innerHTML = shows = markup;
    }
    let timer: number | null = null, of: number | null = null;    // of: the item that was drawn last
    function drawSoon() { clearTimeout(timer!); timer = setTimeout(draw); }    // once the cursor has arrived
    // The item s was drawn (inventory-detail.js)
    window.deskKeys = { viewed(s) { if (refills && of !== s.id) setRefills(false); of = s.id; drawSoon(); } };
    if (!bar) return;
    bar.addEventListener('mousedown', e => e.preventDefault());    // the cursor stays where it is
    bar.addEventListener('click', e => {
        const key = (e.target as Element).closest<HTMLElement>('[data-key]')?.dataset.key;
        if (key === 'Esc') itemView.back(); else if (key) pressed(key as DeskKey)?.();
    });
    document.addEventListener('focusin', e => { if (!bar.contains(e.target as Element)) last = e.target as Element; drawSoon(); });
    ['focusout', 'shown.bs.modal', 'hidden.bs.modal'].forEach(type => document.addEventListener(type, drawSoon));
    // The item is shown wide, or the panel is empty
    const seen = new MutationObserver(drawSoon);
    document.querySelectorAll('.il-split, #item-panel').forEach(el => seen.observe(el, { attributeFilter: ['class'] }));
    draw();
}());
