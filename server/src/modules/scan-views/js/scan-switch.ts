// The scan views of a page (#462): the tiles, the bar, which view is open and the way from one to the other. What a scan means in a view is in
// scan-views.js, what is not in the list in scan-lines.js, the question about another client in scan-out.js, the chooser of
// Check In and Take Out in scan-in.js, the box of Review, which has no list, in scan-review.js, the device of Parts in scan-parts.js. Used by scan-several.js, which
// has the list, for the scan window and the Terminal. Without this script, while the module is off, both are as ever.
//
// "everything" is no view of the list: it is the page as it always was, one at a time or "Scan several". The list belongs to the view it was
// begun in, and its rows lock it: they are booked or emptied before another view opens. Only a press changes the view, never a scan.
window.scanSwitch = function (several) {
    const { list, page, look } = several, on = page.views!, root = on.root, h = scanListCore.h;
    const element = (id: string) => document.getElementById(id)!;
    const tiles = element('scan-tiles'), bar = element('scan-bar'), back = element('scan-back');
    // Install and Take Out are the two sides of one tile, which can come later than the others (scan-parts.js)
    const isSide = (view: string | null) => view === 'install' || view === 'takeout', nameOf = (view: string) => isSide(view) ? 'parts' : view;
    const tileOf = (view: string) => Array.from(tiles.querySelectorAll<HTMLElement>('[data-view]')).find((tile) => tile.dataset.view === nameOf(view));
    const has = (view: string) => { const tile = tileOf(view); return !!tile && (view === 'takeout' || view === 'review' || !tile.classList.contains('d-none')); }, called = (view: string) => tileOf(view)?.textContent?.trim() ?? '';
    let mode: 'tiles' | ScanMode = 'everything', isAwaited = false;    // isAwaited: the view used last is Parts, and whether there is something to take out is still asked

    // ── What is remembered on this device, for each account. It stays after signing out, as light and dark does ──
    const KEY = `it-scan-view-${several.account}`;
    function kept(): { view?: unknown; place?: unknown } {
        try {
            const read: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
            return read !== null && typeof read === 'object' ? read : {};
        } catch { return {}; }
    }
    /** The view used last; null for none, and for one this page does not have */
    function remembered(): ScanMode | null {
        const { view } = kept();
        return typeof view !== 'string' || !has(view) ? null : view === 'parts' ? parts.first() : view as ScanMode;
    }
    function remember(what: { view: string } | { place: number }) {
        try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), ...what })); } catch { /* chosen anew next time */ }
    }

    // ── Rows that wait, or a booking without an answer, keep the view ──
    const waits = () => list.size() > 0 || list.locked() !== '';
    const why = () => !waits() ? '' : list.locked() || tn(list.size(), '{0} scanned item is not booked yet. Book it or empty the list first.', '{0} scanned items are not booked yet. Book them or empty the list first.');
    const barred = () => list.view() === null ? '' : why();

    // ── Which view is shown ──
    /** isChosen: for this time only it is today's window, with its own title */
    function show(next: typeof mode, isChosen: boolean) {
        mode = next;
        isAwaited = false;
        root.dataset.scanView = next;
        tiles.classList.toggle('d-none', next !== 'tiles');
        bar.classList.toggle('d-none', next === 'tiles');
        for (const button of bar.querySelectorAll<HTMLElement>('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === nameOf(next)));
        element('scan-now-icon').className = tileOf(next)?.querySelector('i')?.className ?? '';
        nameIt(isChosen);
        const view = list.view();
        lineBox.classList.toggle('d-none', view === null);
        if (view !== null) lines.judge(view);
        offer();
        if (next !== 'review') review.close();
        if (next === 'in' || next === 'takeout') chooser.read();    // also when only the rows that wait are shown again (listed)
    }
    function nameIt(isChosen: boolean) {
        element('scan-now').textContent = called(mode);
        on.title?.(mode === 'tiles' ? t('What is next?') : isChosen ? called(mode) : null);
    }
    /** Review is offered while there is a check place or something in check, and when that is not known. Its place is kept until the server has answered, so that no tile moves under a finger */
    let offered: boolean | null = null;
    function offer() {
        for (const button of root.querySelectorAll<HTMLElement>('#scan-views [data-view="review"]')) {
            button.classList.toggle('invisible', offered === null && mode !== 'review');
            button.classList.toggle('d-none', offered === false && mode !== 'review');
        }
    }
    /** The list of today's window begins anew, unless its own rows wait. */
    function everything(isChosen: boolean) {
        if (!waits() && (list.view() !== null || mode === 'tiles')) {
            if (several.on()) several.toggle();
            list.begin(null);
        }
        show('everything', isChosen);
    }
    function listOf(view: ScanView) {
        // Off and on again: what is still being looked up is named, and goes into neither list
        if (several.on() && (list.view() !== view || mode !== view)) several.toggle();
        const isOn = several.on(), client = page.picked.get();
        if ((!isOn || view !== 'out') && !waits()) list.begin(view);    // Check In begins as its setting says, also when it is opened again
        show(view, true);
        if (!isOn) several.toggle();    // the client that is kept comes with it
        // Opened again as it was left: the client is the one that is kept by now, or nobody. A typed name stays
        else if (!waits()) { if (client) several.client(client); else list.setClient(null); }
    }
    function open(view: ScanMode) {
        if (view !== 'review') { if (view === 'everything') everything(true); else listOf(view); return; }
        if (several.on()) several.toggle();
        show(view, true);
        review.open();
    }
    function choose(): void {
        on.camera(false);
        if (several.on()) several.toggle();
        show('tiles', true);
    }
    /** Somebody pressed a tile or a button. False: not now, and why was said */
    function change(view: ScanMode): boolean {
        if (waits() && (list.view() ?? 'everything') !== view) {
            page.alert(why(), 'warning');
            return false;
        }
        closeCard();
        if (mode !== view) open(view);
        remember({ view: nameOf(view) });
        focus();
        return true;
    }
    // On a screen that is touched the keyboard would open; the keys of a scanner need no field there
    function focus() { if (window.matchMedia('(pointer: fine)').matches) page.field.focus(); }
    /** In the tap itself, as a browser allows it only then. Without HTTPS a photo is taken, by its own button. */
    function startCamera() { if (window.isSecureContext && !window.matchMedia('(pointer: fine)').matches) on.camera(true); }

    root.addEventListener('click', (e) => {
        const button = (e.target as Element).closest<HTMLElement>('#scan-views [data-view], #scan-views [data-other], #scan-back button');
        if (!button) return;
        if (button.dataset.view !== undefined) {
            const isTile = tiles.contains(button);
            // The side that is open stays when its button is pressed again
            const view = button.dataset.view !== 'parts' ? button.dataset.view as ScanMode : isSide(list.view()) ? list.view()! : parts.first();
            if (change(view) && isTile) startCamera();
        } else if (button.dataset.other === undefined) {
            closeCard();
            focus();
        } else if (waits()) page.alert(why(), 'warning');
        else { closeCard(); choose(); }
    });
    // The keyboard of a phone lies over the page: the button that books the list stands above it. A page made larger with two fingers shows less of
    // itself as well, but has no keyboard
    const seen = window.visualViewport;
    seen?.addEventListener('resize', () => { root.style.setProperty('--scan-keyboard', `${Math.max(0, Math.round(window.innerHeight - seen.height * seen.scale))}px`); });

    // ── What is not in the list, and the question about another client: above the button that books ──
    const bring = (view: string, code: string) => { if (change(view as ScanMode)) on.bring(code); };
    const lineBox = h('div', { class: 'scan-lines d-none' }), out = scanOut(several);
    several.send.before(lineBox);
    const lines = scanLines(lineBox, look, {
        judge: (item) => parts.judge(list.view() ?? 'out', item as FoundItem),
        details: (line) => { if (line.machine) openCard(line.machine); else openCard(null, line.item!.id, line.item!.unit); },
        has, called, barred: why,
        open: bring,
        intoCheck: (line) => chooser.intoCheck(line),
        put: (line) => chooser.put(line),
        drawn: () => chooser.draw()    // a line on the shelf needs a place as well
    });
    // The chooser of Check In stands above the list
    const chooserBox = h('div', { class: 'scan-in d-none' });
    several.send.parentElement!.prepend(chooserBox);
    const chooser = scanIn(several, chooserBox, { last: () => kept().place, use: (place) => remember({ place }), hasShelfLine: () => lines.isOnShelf(), said: (answer) => {
        offered = answer === null || answer.inCheck || answer.places.length > 0;
        offer();
        if (answer === null) return;
        parts.offered(answer);
        if (isAwaited && has('parts')) open(parts.first()); else if (isSide(mode)) nameIt(true);
        isAwaited = false;
        lines.draw();
    } });
    const reviewBox = h('div', { class: 'scan-review d-none' });
    back.parentElement!.appendChild(reviewBox);    // below what a search found
    const review = scanReview(several, reviewBox, { has, called, open: bring, isCard: () => isCard, details: (id, unit) => openCard(null, id, unit) });
    const parts = scanParts(several, Array.from(root.querySelectorAll<HTMLElement>('[data-view="parts"]')), { root, open: change, scan: on.bring, focus, taken: (item) => lines.taken(keyOf(item)) });
    several.send.parentElement!.prepend(parts.boxes[0]);    // the switch of Parts, the chooser, the device
    chooserBox.after(parts.boxes[1]);
    const keyOf = (item: Pick<ItemStatus, 'id' | 'unit'>) => `item ${item.id} ${item.unit?.id ?? 0}`;

    function put(is: ScanJudged, found: Found | FoundNothing | null, query: string | null | undefined, from: ScanFrom, label?: ScanSeen | null) {
        const item = found?.id && !found.displayName && !found.contents ? found as FoundItem : undefined, machine = found?.machine;
        const name = item ? scanPieces.title(item) : machine ? scanPieces.title({ name: machine.name, unit: { serialNumber: machine.number } }) : query ?? '';
        if (label && item) takeBack(label, item);
        // The label with the SKU of a box: its piece can still be read (sameBox in scan-camera.js)
        if (from.camera && item?.serials && !item.unit) from.seen!.list = several.booked();
        const isNew = lines.add({ key: item ? keyOf(item) : machine ? `machine ${machine.id}` : `code ${name}`, name, says: is.says ?? '', opens: is.opens, order: is.order, isOnShelf: is.isOnShelf, code: query || (item ? item.unit?.serialNumber ?? item.sku : machine?.number) || name, item, machine }, from.seen ?? null);
        // A label that stays in front of the camera is quiet
        if (isNew || !from.camera) several.sound('bad');
    }
    /** The other label of its box counted for itself: in the list, or on a line. label: null for one of a hand scanner */
    function takeBack(label: ScanSeen | null, item: FoundItem) {
        if (label) label.list = null;
        if (!lines.uncount(label, keyOf({ id: item.id }))) list.uncount(item, label ?? {});
    }

    // ── One item on its card, over the list ──
    let isCard = false, cardNo = 0;
    const shown = new Set<number>();    // the items that were on it: read again after it, as anything can have been done with them
    function openCard(machine: ClientMachine | null, id?: number, unit?: { id: number } | null) {
        const no = ++cardNo;
        isCard = true;
        root.dataset.scanCard = '';
        back.querySelector('span')!.textContent = t('Back to {0}', called(mode));
        back.classList.remove('d-none');
        page.hide();
        page.clear();
        list.draw();
        if (machine) { on.card({ machine } as FoundMachine); return; }
        shown.add(id!);
        const failed = (message: unknown) => { if (no === cardNo) page.alert(typeof message === 'string' ? message : t('Action failed.'), 'danger'); };
        itemStatus(id!, unit).then((item) => { if (no !== cardNo) return; if (item) on.card(item); else failed(t('No item found.')); }).catch(failed);
    }
    function closeCard() {
        if (!isCard) return;
        isCard = false;
        cardNo++;
        delete root.dataset.scanCard;
        back.classList.add('d-none');
        page.begin();
        page.clear();
        for (const id of shown) { list.renew(id); lines.renew(id); parts.renew(id); }
        shown.clear();
        list.draw();
        if (mode === 'review') review.again();
    }

    /** Today's window for this time. Also when the rows of a view went while it was open: then the list is no longer for that view. */
    function away() {
        closeCard();
        if (mode !== 'everything' || list.view() !== null) everything(false);
    }

    show('everything', false);
    return {
        open(how) {
            closeCard();
            chooser.read(true);    // nobody waits for it
            const last = remembered(), own = list.view();
            // The rows that wait come first, whatever is remembered
            if (waits() && own !== null) listOf(own);
            else if (how === null) everything(false);
            else if (waits()) { if (!several.on()) several.toggle(); show('everything', true); }
            else if (last === null) { choose(); isAwaited = kept().view === 'parts'; return; }
            else open(last);
            if (how === 'several' && mode === 'everything' && !several.on()) several.toggle();
            if (how === 'tap' && mode !== 'everything') startCamera();
        },
        closed() {
            closeCard();
            isAwaited = false;
            const n = lines.size();
            if (n > 0) showToast(tn(n, '{0} scan is not in the list.', '{0} scans are not in the list.'), 'warning');
            if (mode === 'everything') show(mode, false);    // it can be opened for one item next
        },
        leave: away,
        isReview: () => mode === 'review',
        reads(find, query) {
            if (mode !== 'review') { away(); return false; }
            closeCard();
            review.take(find, query);
            return true;
        },
        barred,
        everything() {
            if (barred() !== '') { page.alert(barred(), 'warning'); return false; }
            away();
            return true;
        },
        install(machine) {
            if (waits() && list.view() !== 'install') { page.alert(why(), 'warning'); return; }
            closeCard();
            if (mode !== 'install' || !several.on()) listOf('install');
            if (list.locked() || !parts.set(machine)) page.alert(why(), 'warning');
        },
        look(id, unit) {
            if (isCard) openCard(null, id, unit);
            return isCard;
        },

        // In today's window "Scan several" shows the rows that wait for another view in that one. Booked meanwhile, the list is that of the window again
        listed() {
            const own = list.view();
            if (own === null || mode === own) return;
            if (waits()) { show(own, true); return; }
            list.begin(null);
            several.client(page.picked.get());
        },
        holds: () => out.isOpen() ? t('Not taken. Scan it again.') : '',
        // Check In also waits for the check places
        isHeld: () => out.isOpen() || isCard || scanPieces.isBack(list.view()) && !chooser.isKnown(),
        scanned() { closeCard(); parts.scanned(); },
        take(found, query, from, label, late) {
            const view = list.view();
            if (view === null) return 'go';
            from.into = false;    // there is no machine to name in "Where to"
            // Names that are only similar: whoever typed can choose, a code that was scanned is unknown
            const is = parts.judge(view, found?.length && found[0]!.similar && !from.isByHand ? null : found);
            const box = isSide(view) ? parts.boxOf(found, is, from) : null;
            if (box === 'after') return 'done';    // quiet, as with the camera
            if (box === 'before') takeBack(null, found as FoundItem);
            if (is.is === 'row' || is.is === 'choice') return 'go';
            if (is.is === 'device' || is.is === 'parts') {
                const item = found!.machine ? null : found as FoundItem;
                if (label && item) takeBack(label, item);    // before it is asked whether rows wait
                const how = parts.take(found as Found);
                if (how === null) { put({ is: 'line', says: why() }, found, query, from); return 'done'; }
                if (item) lines.taken(keyOf(item));
                else lines.taken(`machine ${found!.machine!.id}`);
                if (query) lines.taken(`code ${query}`);
                if (how === 'new' || !from.camera) several.sound('ok');
                return 'done';
            }
            if (is.is === 'chosen' && view !== 'out') {
                if (chooser.scanned(found as FoundLocation) || !from.camera) several.sound('ok');
                return 'done';
            }
            if (is.is === 'chosen') {
                const target = list.target(), client = found as FoundClient;
                if (late || list.size() === 0 || !target?.person || target.clientId === client.id) return 'client';
                out.ask(client);
                several.sound('bad');
                return 'done';
            }
            if (is.is === 'note') {
                lines.note(is.says!);
                if (!from.camera) several.sound('bad');
                return 'done';
            }
            // The camera waits first whether it is the other code of a box (hold)
            if (from.camera && is.opens === 'everything') return 'go';
            // It can have been a row until now
            if (found?.id && !found.contents) list.without(found as FoundItem);
            put(is, found, query, from, label);
            return 'done';
        },
        taken(found, query, label) {
            lines.taken(keyOf(found));
            if (query) lines.taken(`code ${query}`);
            return !!label && lines.uncount(label);
        },
        refused(found, query) {
            put({ is: 'line', says: t('At most {0} items fit in one list. Book these first.', scanList.MAX) }, found, query, {});
        },
        unknown(code, message, isCamera) {
            if (list.view() === null || !code) return false;
            const isNew = lines.add({ key: `code ${code}`, name: code, says: message, code, ...message === t('No item found.') ? { opens: 'everything' } : {} }, null);
            if (isNew || !isCamera) several.sound('bad');
            return true;
        },
        unfit(row) {
            const view = list.view(), is = view === null ? null : scanViews.unfit(view, row, list.target()?.machine);
            if (is === null) return false;
            put(is, row.item as FoundItem, null, {});
            return true;
        },
        details: (item) => openCard(null, item.id, item.unit),
        start: () => scanPieces.isBack(list.view()) ? chooser.start() : parts.start(),
        outdated() { if (scanPieces.isBack(list.view())) chooser.read(true); },
        drawn() {
            out.draw();
            chooser.draw();
            parts.draw();
            lines.draw();    // whether another view can be opened
        },
        done(message) {
            lines.note(null);
            const n = list.view() === null ? 0 : lines.size();
            return n === 0 ? message : `${message} ${tn(n, '{0} scan is not in the list.', '{0} scans are not in the list.')}`;
        },
        booked() {
            const next = out.next();
            if (next) page.picked.set(next);
            if (scanPieces.isBack(list.view())) chooser.booked();
            parts.booked();
        },
        failed: out.failed,
        size: () => lines.size() + Number(review.isDirty())
    };
};
