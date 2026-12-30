// Who gets the keys of a page with the desk field (#199), and what a scan or Enter in it does. A barcode scanner types like a
// keyboard, faster than a person, and ends with Enter. The one place that decides:
//   1. an open window has its own rule (scan-keys.js, sendScansTo), and the desk is silent. The view of an item is not one of them
//      (item-panel.js): a scan in its window, or in a field of its forms, is taken out of it again, books nothing and is dealt with
//      here like any other. Only in the field of a borrower a code that nobody knows stays, and clients are searched for it;
//   2. any other field, list or open menu with the cursor keeps what is typed, a field that takes scans itself
//      (data-own-scans) too;
//   3. otherwise a key that types something goes into the desk field and replaces what was there. A space alone presses the
//      button with the cursor or scrolls.
// While the scan window is opening it has no cursor yet: keys that come then are held back and go into it once it is there.
// While it or any other window closes, the keys go to the desk already, and what they open waits until it is closed. If another
// window follows that one (from an item to its edit window), it keeps the page to itself.
// Scans are looked up at once and dealt with in their order, and one that can no longer be shown is named: none is lost.
// scanner.js comes after this file; its names are used only when something is opened.
(function () {
    var GAP = 50, LEAST = 3;    // a scan: at least three keys less than 50 ms apart, then Enter (scan-keys.js)
    var SAME = 200;             // keys this close belong to the same code
    var AGAIN = 300;            // some scanners send Enter twice
    var WAIT = 300;             // ms before a slow answer is announced
    var field = document.getElementById('desk-q') as HTMLInputElement, desk = window.deskField, mayBook = !!document.querySelector('.desk-several');
    var last = -Infinity;       // when a key last typed something
    var burst: DeskBurst | null = null;           // the keys in the field that came as fast as a scanner sends them: { code, at, list: what was searched for in the list before }
    var taken = -Infinity;      // the last Enter in the field, until something is typed after it
    var enters = 0, enteredAt = -Infinity, typed = -Infinity;    // how often Enter was taken, when last, and when the text last changed (performance.now())
    var turn = Promise.resolve(), waiting = 0;                   // the Enters not dealt with yet
    var held: string[] | null = null;            // the keys held back while the scan window opens
    var then: (() => void) | null = null;            // what to do once it is open
    var leaving = new Set<Element>();    // the windows that are closing, the scan window or others
    var coming = new Set<Element>();     // the windows that are opening and not to be seen yet
    var leftAt = Infinity;      // when a window last began to close
    var next: DeskNext | null = null;            // what to open once none is closing, and the text that led there: { open, text }
    var toastAt = -Infinity;    // when a scan was last named over the page
    var win = document.querySelector('#itemDetailModal');        // the window of an item, not on /Inventory
    var own: DeskOwnKeys | null = null;             // the keys typed into the view of an item: { code, at, place, before, client }
    var passedAt = -Infinity;   // when a code was scanned that is no item: the label scanned next is not for the item before it
    var led = false;            // the last Enter led to one thing: not to a message, and not to a choice between several

    function types(e: KeyboardEvent) { return !!e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey; }
    function windowOpen() { return Array.from(document.querySelectorAll('.modal.show')).some(function (el) { return el !== win; }); }
    // There is a window, or one is about to open. The one of an item is not in the way: a scan changes the item in it
    function occupied() { return windowOpen() || !!held || Array.from(coming).some(function (el) { return el !== win; }); }
    function itemOpen() { return !!win && (win.classList.contains('show') || coming.has(win)); }
    // One that was taken from the page while it closed never says that it is closed
    function isLeaving() {
        leaving.forEach(function (el) { if (el.isConnected === false) leaving.delete(el); });
        return leaving.size > 0;
    }
    function keeps(el: HTMLElement) {
        if (el.closest('.modal:not(.show)')) return false;    // still has the cursor in a window that is closing
        return el.isContentEditable || !!document.querySelector('.dropdown-menu.show') || el.matches('select, textarea, ' +
            'input:not([type=radio]):not([type=checkbox]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]):not([type=file])');
    }

    // Before the handlers of the page, so that the second Enter of a scan reaches none of them
    window.addEventListener('keydown', function (e) {
        var now = e.timeStamp, before = last;
        if (e.key === 'Enter' && now - taken < (e.repeat ? Infinity : AGAIN)) { stop(e); return; }
        if (types(e)) { last = now; taken = -Infinity; }
        if (held) {
            if (e.key === 'Enter' || types(e)) { stop(e); held.push(e.key); }
            return;
        }
        // A scan that began in the field ends there, also when a window opened in the middle of it
        if (windowOpen() && !(burst && e.target === field && now - burst.at < GAP)) {
            burst = null;
            if (e.key === 'Enter' || types(e)) used(e);
            return;
        }
        if (inItem(e, now)) return;
        if (e.target !== field) {
            if (!types(e) || !(e.target as HTMLElement).matches || keeps(e.target as HTMLElement) || e.key === ' ' && now - before >= GAP) return;
            cursor(now - before < SAME);
        }
        if (e.isComposing) return;
        if (types(e)) {
            if (!burst || now - burst.at >= GAP) burst = { code: '', list: searched() } as DeskBurst;
            burst.code += e.key;
            burst.at = now;
        } else if (e.key === 'Enter') {
            stop(e);
            taken = now;
            var scan = burst && now - burst.at < GAP && burst.code.length >= LEAST ? burst.code.trim() : null;
            if (scan) noSearch();
            burst = null;
            entered(field.value.trim(), scan);
        } else if (e.key !== 'Shift') burst = null;
    }, true);
    function stop(e: Event) { e.preventDefault(); e.stopImmediatePropagation(); }
    // The desk field is the search of the list on /Inventory: the keys of a scan are no search
    function searched() { return desk.list && desk.list.text(); }
    function noSearch() { if (desk.list) desk.list.keep(burst!.list); }

    // ── In the view of an item: true if the key is for it. A scan in it books nothing, and its field gets back what it had, or 3
    // pieces become 3705; everything else goes on as it is
    function inItem(e: KeyboardEvent, now: number) {
        var place = e.target as HTMLInputElement, isIn = (place.matches as unknown) && itemView.el && itemView.el.contains(place);
        var isField = isIn && (place.matches('[role=combobox]') || /^(co|adjust|kit-co|ci-notes|found-notes|take)-/.test(place.id) && place.matches('input'));
        if (!isField && !itemOpen()) { own = null; return false; }
        if (!isField && (place.matches as unknown) && keeps(place) && place !== field) { own = null; return true; }
        if (e.isComposing) return true;
        if (types(e)) {
            // The first keys came into the desk field, and the window took the cursor since
            if (burst && now - burst.at < GAP) { own = { code: burst.code, at: burst.at }; noSearch(); burst = null; desk.clear(); }
            if (!own || now - own.at >= GAP) own = { code: '', place: isField ? place : null, before: isField ? place.value : '', client: isField ? clientOf(place).value : '', service: isField ? window.servicePick?.value(serviceOf(place)) : null } as DeskOwnKeys;
            own.code += e.key;
            own.at = now;
        } else if (e.key === 'Enter') {
            var scan = own && now - own.at < GAP && own.code.length >= LEAST ? own : null;
            own = null;
            if (!scan) return true;
            stop(e);
            taken = now;
            entered(scan.code.trim(), scan.code.trim(), { borrower: giveBack(scan) });
        } else if (e.key !== 'Shift') own = null;
        return true;
    }
    // The hidden field with the client of a borrower
    function clientOf(place: HTMLInputElement): { value?: string } { return place.matches('[role=combobox]') && place.parentElement!.querySelector<HTMLInputElement>('input[type=hidden]') || {}; }
    // What was chosen of what is agreed with that client (#461)
    function serviceOf(place: HTMLInputElement) { return place.form && place.form.querySelector<HTMLSelectElement>('[data-service-pick] select'); }
    // A scan typed into a choice in the view of an item, which has given it back (service-pick.js): dealt with like one typed into another field there
    window.deskTake = function (code) { taken = performance.now(); entered(code, code, {}); };
    // Gives the field of a borrower, else null. A field may have been drawn anew in the middle of the scan
    function giveBack(scan: DeskOwnKeys) {
        var place = scan.place && (scan.place.isConnected ? scan.place : document.getElementById(scan.place.id) as HTMLInputElement | null);
        if (!place) return null;
        place.value = scan.before!;
        if (!place.matches('[role=combobox]')) return null;
        clientOf(place).value = scan.client;
        place.dispatchEvent(new Event('scan-taken'));
        if (serviceOf(place)) window.servicePick?.set(serviceOf(place)!, scan.service ?? null);
        return place;
    }
    // Somebody works in the scan window: a scan of before no longer takes the place of what it shows (windowUsed, scanner.js)
    function used(e: Event) { if (modalEl.contains(e.target as Node)) windowUsed = performance.now(); }
    window.addEventListener('pointerdown', used, true);

    // The keys come from a keyboard or a scanner, so the one on the screen of a phone stays closed until the field is tapped
    function cursor(append: boolean) {
        field.setAttribute('inputmode', 'none');
        field.focus();
        if (append) field.setSelectionRange(field.value.length, field.value.length); else field.select();
    }
    ['pointerdown', 'blur'].forEach(function (type) { field.addEventListener(type, function () { field.removeAttribute('inputmode'); }); });
    field.addEventListener('input', function () { typed = performance.now(); });

    // Everything a code stands for, as hits. since: a client let go of by hand meanwhile stays so (#51)
    function ask(code: string) {
        var since = keptClient.hand();
        return apiGet<ScanAnswer>('/api/scan?code=' + encodeURIComponent(code)).then(function (found) {
            window.sealAsk?.scanned(found.items);
            var hits: DeskHit[] = found.items.map(function (item) { return { item: item }; });
            if (found.machines) hits = found.machines.map(function (machine): DeskHit { return { machine: machine }; }).concat(hits);
            if (found.client) hits.unshift({ client: found.client, since: since });
            if (found.location) hits.unshift({ location: found.location });
            return { code: code, hits: hits, gone: found.locationGone } as DeskAnswer;
        });
    }

    // Enter: text is all of the field, scan the code at its end if a scanner typed it. Together they may be one code, whose
    // first keys came slowly; if nobody knows it, the scan counts alone, and what was typed before it goes.
    // from: scanned in the view of an item: { borrower: the field it was typed into, if it is one }. The desk field has no part in it.
    function entered(text: string, scan: string | null, from?: DeskFrom) {
        enteredAt = performance.now();
        keptClient.touch();
        if (!text) { if (desk.list) desk.list.ask(''); return; }
        if (window.sealAsk?.holds(scan || text)) { if (!from) field.select(); return; }
        if (!scan && desk.picked() && desk.marked(text)) { deskOpen(desk.marked(text)!); return; }
        var marked = scan ? undefined : desk.marked(text), mine = ++enters, began = enteredAt;
        waiting++;
        function alone() { return mine === enters && typed <= began; }    // nothing came after it
        desk.quiet();
        if (!from) field.select();    // what comes next replaces it
        var slow = setTimeout(function () { if (alone() && !occupied() && !from) desk.say(t('Searching…')); }, WAIT);
        var known = ask(text).then(function (found) {
            return found.hits.length || found.gone || !scan || scan === text ? found
                : ask(scan).then(function (own) { return own.hits.length || own.gone ? own : found; });
        });
        var answer = known.then(function (found) {
            if (found.hits.length || found.gone || marked || from) return found;
            if (scan || !desk.list) return search();
            // On /Inventory the hits of what was typed are the rows of the list
            if (desk.list.ask(text)) return new Promise<never>(function () {});    // the page is left
            return desk.list.hit(text).then(function (row) { found.row = row; return row ? found : search(); });
            function search() { return desk.find(text, !!scan).then(function (search) { found.search = search; return found; }); }
        });
        answer.catch(function () {});    // dealt with in its turn
        turn = turn.then(function () { led = false; return answer; })
            .then(function (found) {
                return calm().then(function (on) {
                    if (on) return deal(found, text, scan, marked, mine, began, from);
                    else if (scan) name(found.code, t('Not taken. Scan it again.'), began);
                });
            })
            .catch(function (message) { return calm().then(function () {    // what waits for the window to close is open by then
                message = typeof message === 'string' ? message : t('Something went wrong ({0}).', message);
                if (scan && !isLocationLabel(scan)) passedAt = performance.now();
                if (from && alone() && !occupied() && itemView.isShown()) return showAlert('modal-alert', message, 'danger');
                if (alone() && !occupied()) {
                    if (scan && !field.value) put(text);
                    desk.say(message);
                } else {
                    if (alone()) desk.quiet();
                    if (scan) name(scan, message, began);
                }
            }); })
            .then(function () { clearTimeout(slow); waiting--; });
    }

    // Before anything is opened, which empties the field: true once no window is closing and no keys
    // are in the field that no Enter ended; false when somebody goes on typing, then only what is typed now counts
    function calm(): Promise<boolean> {
        return new Promise(function (resolve) {
            (function look() {
                if (!isLeaving() && typed <= enteredAt) resolve(true);
                else if (!isLeaving() && performance.now() - typed >= SAME) resolve(false);
                else setTimeout(look, 20);
            }());
        });
    }

    // A scan that nothing is shown for, named where somebody looks: in the scan window, or over the page. began: when it was
    // scanned. If nothing was done in the window since, what is scanned next is not for the item there (scanner.js).
    function name(code: string, message: unknown, began: number): void {
        if (windowUsed <= began) passOver(code);
        if (!isLocationLabel(code)) passedAt = performance.now();
        if (!held && modalEl.classList.contains('show') && !listOn()) nameMissed(code, message);
        else toast(code + ': ' + message);
    }
    function toast(message: string) { toastAt = performance.now(); showToast(message, 'warning'); }

    // Into the field, for the next scan to replace. The scan window may have emptied it, and was closed since: then the text is
    // new in the field, and the page is not loaded anew over it (deskBusy)
    function put(text: string) {
        desk.code(text);
        if (field.value.trim() !== text) { field.value = text; typed = performance.now(); }
        select();
        return text;
    }
    // Not when somebody types in another field meanwhile: select() would take the cursor along
    function select() {
        if (document.activeElement === field) field.select();
        else if (!keeps(document.activeElement as HTMLElement)) cursor(false);
    }

    // A promise if the next scan has to wait for it
    function deal(found: DeskAnswer, text: string, scan: string | null, marked: DeskHit | undefined, mine: number, began: number, from?: DeskFrom): Promise<void> | void {
        var newer = mine !== enters, code = found.code, hits = found.hits;
        if (occupied()) {
            if (!newer) desk.clear();
            // Not a single thing, and the next scan is there already: it would take the place of what the window says about this one
            if (newer && scan && hits.length !== 1 && !listOn())
                return name(code, found.gone ? t('This location no longer exists.') : hits.length ? t('Several matches. Scan it again.') : t('No item found.'), began);
            // The scan before opened the scan window meanwhile, and this one goes on there, but not over what was scanned or
            // done there since; over any other window nothing opens
            if ((held || modalEl.classList.contains('show')) && (listOn() || windowUsed <= began)) ours(function () { into(code); });
            else if (scan) name(code, t('Not taken. Scan it again.'), began);
            return;
        }
        if (!hits.length && scan && !isLocationLabel(code) && !(from && from.borrower)) passedAt = performance.now();
        if (from && (found.gone || !hits.length)) return unknown();
        if (found.gone) return missed(t('This location no longer exists.'));
        if (hits.length === 1) { led = true; return deskOpen(hits[0]!, code); }
        if (from) return scanWindowFor(code, null);
        if (hits.length) return newer ? missed(t('Several matches. Scan it again.')) : desk.show(put(code), { hits: hits, more: 0, rest: [] }, true);
        if (marked) { led = true; return deskOpen(marked); }
        if (found.row) {
            led = !!found.row.id;
            if (found.row.id === _currentItemId && itemView.isShown()) itemView.wide(); else if (found.row.id) deskOpen({ item: found.row as { id: number } });
            return;
        }
        var nobody = t('No item found: {0}', scan || text), add = deskAdd(scan || text, !!scan);
        // Only a code is unknown when nobody has it: words that were typed are searched, and these are their hits
        if (found.search!.hits.length) return newer ? missed(t('Several matches. Scan it again.')) : desk.show(put(text), found.search!, true, add, scan ? nobody : '');
        if (!scan) desk.code(null);
        missed(nobody, true);

        // Scanned in the view of an item: said there. A borrower need not be a client, and part of a name or a phone number finds one
        function unknown() {
            var message = found.gone ? t('This location no longer exists.') : t('No item found.'), borrower = from!.borrower;
            if (newer || !itemView.isShown()) return name(code, message, began);
            if (found.gone || !borrower || !borrower.isConnected) {
                desk.code(code);    // for F8 (desk-keys.js)
                return showAlert('modal-alert', code + ': ' + message, 'warning');
            }
            clientOf(borrower).value = '';
            borrower.value = code;
            window.servicePick?.check();
            borrower.focus();
            borrower.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        }

        // It stays in the field, so that the next scan replaces it. When the next scan is already there: a message of its own
        function missed(message: string, unknown?: boolean) {
            if (newer) { if (unknown) toast(message); else name(code, message, began); return; }
            if (scan) put(unknown ? scan : code);
            desk.say(message, unknown && add, unknown && found.search!.past, text);
            select();
        }
    }

    // With the cursor there, the next scan replaces the code, as after an Enter
    function into(code: string) {
        skuInput.value = code;
        if (document.activeElement === skuInput) skuInput.select();
        lookupBarcode(code);
    }
    // What the desk itself looks up in the scan window does not count as its use
    function ours(run: () => void) { var was = windowUsed; run(); windowUsed = was; }

    // Opens the scan window. While it is closing it cannot open, and beside another one that is closing it should not: then once
    // that is closed, and keys are held back from now on. The window of an item is closed for it; isItem: open shows one there.
    function whenClosed(open: () => void, isItem?: boolean) {
        var text = field.value;
        desk.clear();
        if (!isLeaving() && (isItem || !itemOpen())) { ours(open); return; }
        held = held || [];
        next = { open: open, text: text, isItem: isItem };
        if (isLeaving()) return;
        // A window that is still opening cannot be closed yet
        if (coming.has(win!)) win!.addEventListener('shown.bs.modal', function () { _detailModal!.hide(); }, { once: true }); else _detailModal!.hide();
    }
    // The keys held back until an item was shown: no scan window comes that takes them
    function letGo() {
        var come = spelled(held || []);
        held = null;
        come.codes.forEach(function (code) { entered(code, code, win ? {} : undefined); });
        if (!come.rest) return;
        if (win) { own = { code: come.rest, at: last }; return; }
        burst = { code: come.rest, at: last, list: searched() };
        field.value = come.rest;
        cursor(true);
    }
    // Another window opened in its place: the text is back in the field for later, and the scans that were held back are named
    function kept(text: string) {
        var codes = spelled(held || []).codes;
        held = null;
        field.value = text;
        codes.forEach(function (code) { name(code, t('Not taken. Scan it again.'), performance.now()); });
    }
    // Keys that were held back: the codes that Enter ended, and the beginning of one that goes on
    function spelled(keys: string[]) {
        var codes: string[] = [], code = '';
        keys.forEach(function (key) {
            if (key !== 'Enter') code += key;
            else { if (code.trim()) codes.push(code.trim()); code = ''; }
        });
        return { codes: codes, rest: code };
    }

    // Something of this field is still to come, or came into it since a window began to close and is still there, or a scan is
    // just being named over the page (3.5 s, showToast): the page must not be loaded anew now (afterAction, scanner.js)
    window.deskBusy = function () {
        return waiting > 0 || !!held || itemView.hasTyped() || performance.now() - typed < 1000 || typed > leftAt && !!field.value || performance.now() - toastAt < 4000;
    };

    // While scans are being looked up a promise of whether what they lead to is there: an item, for a key that means it
    // (desk-keys.js), else null. Without an answer, or with several matches to choose from, it is not: the item before stays
    window.deskScan = function () {
        return waiting ? turn.then(function () { var last = lastItemSeen(); return !waiting && led && !!last && !last.waits; }) : null;
    };

    // The scan window for a new item or a machine, not to look a code up
    function scanWindow() {
        resetScanner();
        lastItem = null;
        trail.end();
        unbooked = nothingUnbooked;
        opening(true);
        bsModal = bsModal || new bootstrap.Modal(modalEl);
        bsModal.show();
        if (scans) scans.held();
    }

    // A client's machine (#11) in the scan window
    function machineIn(hit: DeskHit) {
        scanWindow();
        skuInput.value = hit.machine!.number;
        lookUp(t('Loading…'), hit.machine!.number, function () { return Promise.resolve({ machine: hit.machine! }); });
    }

    // Opens a hit. code: what was scanned for it. An item is shown in its view. A client is kept for the items that come
    // (kept-client.js) and goes into the form that is open there, if it is meant for that one. Everything else is looked up by the
    // scan window. A promise if the next scan
    // has to wait for it.
    window.deskOpen = function (hit, code) {
        if (hit.item) { unit = hit.item.unit ? { of: hit.item.id, unit: hit.item.unit } : null; whenClosed(function () { openItemModal(hit.item!.id, hit.item!.unit && { unit: hit.item!.unit }); }, true); return; }
        if (hit.location) return scanWindowFor(code || hit.location.code, lastShown() as Promise<ItemStatus | null> | null);
        if (hit.machine) { leaveItem(function () { whenClosed(function () { machineIn(hit); }); }); return; }
        if (!mayBook) { desk.clear(); location.href = '/Clients?open=' + hit.client!.id; return; }    // nothing to book for the client
        return _itemReady.then(function () {
            var last = lastItemSeen();
            if (last && last.waits) { desk.clear(); goOnWith(last.id, hit, code); return; }
            if (code && keptClient.late(hit.since)) { desk.clear(); toast(t('{0}: ignored, the client was removed.', code)); return; }
            if (last && bookFor(hit.client!, !code)) { desk.clear(); return; }
            if (occupied()) { if (code) name(code, t('Not taken. Scan it again.'), performance.now()); return; }
            desk.clear();
            keptClient.next(hit.client!, !code);
        });
    };
    // The item scanned or chosen last, for the label or the customer number scanned next, unless a scan was lost since
    function lastItemSeen() { var last = itemView.last(); return last && last.at > passedAt ? last : null; }
    // It waits, as something is typed for the one that is shown: then the client scanned after it waits with it
    function goOnWith(id: number, hit: DeskHit, code?: string) {
        function go() {
            openItemModal(id, unit && unit.of === id ? { unit: unit.unit } : undefined).then(function () {
                if (_currentItemId === id) deskOpen(hit, code); else if (code) name(code, t('Not taken. Scan it again.'), performance.now());
            });
        }
        if (itemView.mayLeave(go, id)) go();
    }
    var unit: DeskPiece | null = null;    // its piece with a serial number, if that was scanned: { of: the item, unit }
    function lastShown() {
        var last = lastItemSeen();
        return last && itemStatus(last.id, unit && unit.of === last.id ? unit.unit : undefined).catch(function () { return null; });
    }
    // The scan window with a code, and with the item before it (a promise, or null)
    function scanWindowFor(code: string, before: Promise<ItemStatus | null> | null) {
        function open(item: ItemStatus | null) { leaveItem(function () { whenClosed(function () { openScannerModal(code, { item: item }); }); }); }
        if (!before) { open(null); return; }
        return before.then(function (item) {
            if (occupied()) name(code, t('Not taken. Scan it again.'), performance.now()); else open(item);
        });
    }
    // The window of an item closes for the scan window: what is typed in it is asked for first. Beside the list it stays
    function leaveItem(go: () => void) { if (itemView.inPanel || itemView.mayLeave(go)) go(); }

    // What "Add Item" does for a text that finds nothing, for those who may add one: the short form of the scan window with a code
    // as its SKU, any other text as its name. No label of a location becomes an item.
    window.deskAdd = function (text, scanned) {
        if (!window.canManage || isLocationLabel(text)) return null;
        return function () { whenClosed(function () { addForm(text, scanned || /^\S*\d\S*$/.test(text)); }); };
    };
    function addForm(typed: string, isCode: boolean) {
        scanWindow();
        skuInput.value = typed;
        currentScannedSku = isCode ? typed : null;
        showNotFound();
        showResult(true);
        showQuickAddForm();
        const newName = scanField('qa-name');
        if (!isCode) newName.value = typed;
        then = function () { newName.focus(); };
    }

    // "Scan several" in the field: the scan window with its list
    window.scanSeveralNow = () => whenClosed(() => {
        openScannerModal(null, { views: 'several' });
        if (!scans?.views && !listOn()) toggleScanList();
    });

    // The scan window from the view of an item, for what then happens in it (partsInto in modules/machines/js/install.ts)
    window.scanWindowThen = function (run) {
        leaveItem(function () { whenClosed(function () { openScannerModal(null); run(); }); });
    };

    document.addEventListener('show.bs.modal', function (e) {
        if (e.defaultPrevented) return;
        if (e.target === modalEl) held = held || []; else coming.add(e.target as Element);
    });
    document.addEventListener('hide.bs.modal', function (e) {
        if (e.defaultPrevented) return;
        leftAt = performance.now();
        leaving.add(e.target as Element);
    });
    document.addEventListener('hidden.bs.modal', function (e) {
        leaving.delete(e.target as Element);
        if (!next || isLeaving()) return;
        var after = next;
        next = null;
        if (windowOpen() || coming.size) { kept(after.text); return; }
        ours(after.open);
        if (after.isItem) letGo();
    });
    document.addEventListener('shown.bs.modal', function (e) {
        coming.delete(e.target as Element);
        if (e.target !== modalEl) return;
        var keys = held || [], come = spelled(keys), code = come.rest, after = then;
        held = then = null;
        if (keys.length) windowUsed = performance.now();
        come.codes.forEach(into);
        if (code.trim()) {
            // The rest of the code comes now, and is typed after its beginning
            skuInput.value = code;
            skuInput.focus();
            skuInput.setSelectionRange(code.length, code.length);
        } else if (after && !keys.length) after();
    });
}());
