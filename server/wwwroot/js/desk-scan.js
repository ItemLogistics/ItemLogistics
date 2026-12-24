// Who gets the keys of a page with the desk field (#199), and what a scan or Enter in it does. A barcode scanner types like a
// keyboard, faster than a person, and ends with Enter. The one place that decides:
//   1. an open window has its own rule (scan-keys.js, sendScansTo), and the desk is silent;
//   2. any other field, list or open menu with the cursor keeps what is typed, a field that takes scans itself
//      (data-own-scans) too;
//   3. otherwise a key that types something goes into the desk field and replaces what was there. A space alone presses the
//      button with the cursor or scrolls.
// While the scan window is opening it has no cursor yet: keys that come then are held back and go into it once it is there.
// While it closes, the keys go to the desk already, and what they open waits until it is closed.
// Scans are looked up at once and dealt with in their order, and one that can no longer be shown is named: none is lost.
// scanner.js comes after this file; its names are used only when something is opened.
(function () {
    var GAP = 50, LEAST = 3;    // a scan: at least three keys less than 50 ms apart, then Enter (scan-keys.js)
    var SAME = 200;             // keys this close belong to the same code
    var AGAIN = 300;            // some scanners send Enter twice
    var WAIT = 300;             // ms before a slow answer is announced
    var field = document.getElementById('desk-q'), desk = window.deskField, mayBook = !!document.querySelector('.desk-several');
    var last = -Infinity;       // when a key last typed something
    var burst = null;           // the keys in the field that came as fast as a scanner sends them: { code, at }
    var taken = -Infinity;      // the last Enter in the field, until something is typed after it
    var enters = 0, enteredAt = -Infinity, typed = -Infinity;    // how often Enter was taken, when last, and when the text last changed (performance.now())
    var turn = Promise.resolve(), waiting = 0;                   // the Enters not dealt with yet
    var held = null;            // the keys held back while the scan window opens
    var then = null;            // what to do once it is open
    var leaving = false;        // the scan window is closing
    var leftAt = Infinity;      // when a window, this one or another, last began to close
    var next = null;            // what to open once it is closed

    function types(e) { return !!e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey; }
    function windowOpen() { return !!document.querySelector('.modal.show'); }
    function keeps(el) {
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
        if (windowOpen()) {
            burst = null;
            if (e.key === 'Enter' || types(e)) used(e);
            return;
        }
        if (e.target !== field) {
            if (!types(e) || !e.target.matches || keeps(e.target) || e.key === ' ' && now - before >= GAP) return;
            cursor(now - before < SAME);
        }
        if (e.isComposing) return;
        if (types(e)) {
            if (!burst || now - burst.at >= GAP) burst = { code: '' };
            burst.code += e.key;
            burst.at = now;
        } else if (e.key === 'Enter') {
            stop(e);
            taken = now;
            var scan = burst && now - burst.at < GAP && burst.code.length >= LEAST ? burst.code.trim() : null;
            burst = null;
            entered(field.value.trim(), scan);
        } else if (e.key !== 'Shift') burst = null;
    }, true);
    function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }
    // Somebody works in the scan window: a scan of before no longer takes the place of what it shows (windowUsed, scanner.js)
    function used(e) { if (modalEl.contains(e.target)) windowUsed = performance.now(); }
    window.addEventListener('pointerdown', used, true);

    // The keys come from a keyboard or a scanner, so the one on the screen of a phone stays closed until the field is tapped
    function cursor(append) {
        field.setAttribute('inputmode', 'none');
        field.focus();
        if (append) field.setSelectionRange(field.value.length, field.value.length); else field.select();
    }
    ['pointerdown', 'blur'].forEach(function (type) { field.addEventListener(type, function () { field.removeAttribute('inputmode'); }); });
    field.addEventListener('input', function () { typed = performance.now(); });

    // Everything a code stands for, as hits
    function ask(code) {
        return apiGet('/api/scan?code=' + encodeURIComponent(code)).then(function (found) {
            var hits = found.items.map(function (item) { return { item: item }; });
            if (found.client) hits.unshift({ client: found.client });
            if (found.location) hits.unshift({ location: found.location });
            return { code: code, hits: hits, gone: found.locationGone };
        });
    }

    // Enter: text is all of the field, scan the code at its end if a scanner typed it. Together they may be one code, whose
    // first keys came slowly; if nobody knows it, the scan counts alone, and what was typed before it goes.
    function entered(text, scan) {
        enteredAt = performance.now();
        if (!text) return;
        if (!scan && desk.picked() && desk.marked(text)) { deskOpen(desk.marked(text)); return; }
        var marked = scan ? undefined : desk.marked(text), mine = ++enters, began = enteredAt;
        waiting++;
        function alone() { return mine === enters && typed <= began; }    // nothing came after it
        desk.quiet();
        field.select();    // what comes next replaces it
        var slow = setTimeout(function () { if (alone() && !windowOpen() && !held) desk.say(t('Searching…')); }, WAIT);
        var known = ask(text).then(function (found) {
            return found.hits.length || found.gone || !scan || scan === text ? found
                : ask(scan).then(function (own) { return own.hits.length || own.gone ? own : found; });
        });
        var answer = known.then(function (found) {
            if (found.hits.length || found.gone || marked) return found;
            return desk.find(text, !!scan).then(function (search) { found.search = search; return found; });
        });
        answer.catch(function () {});    // dealt with in its turn
        turn = turn.then(function () { return answer; })
            .then(function (found) {
                return calm().then(function (on) {
                    if (on) deal(found, text, scan, marked, mine, began);
                    else if (scan) name(found.code, t('Not taken. Scan it again.'));
                });
            })
            .catch(function (message) {
                message = typeof message === 'string' ? message : t('Something went wrong ({0}).', message);
                if (alone() && !windowOpen() && !held) desk.say(message);
                else {
                    if (alone()) desk.quiet();
                    if (scan) name(scan, message);
                }
            })
            .then(function () { clearTimeout(slow); waiting--; });
    }

    // Before anything is opened, which empties the field: true once the scan window is closed, if it was closing, and no keys
    // are in the field that no Enter ended; false when somebody goes on typing, then only what is typed now counts
    function calm() {
        return new Promise(function (resolve) {
            (function look() {
                if (!leaving && typed <= enteredAt) resolve(true);
                else if (!leaving && performance.now() - typed >= SAME) resolve(false);
                else setTimeout(look, 20);
            }());
        });
    }

    // A scan that nothing is shown for, named where somebody looks: in the scan window, or over the page
    function name(code, message) {
        if (!held && modalEl.classList.contains('show') && !listOn()) showActionAlert(code + ': ' + message, 'warning');
        else showToast(code + ': ' + message, 'warning');
    }

    function deal(found, text, scan, marked, mine, began) {
        var newer = mine !== enters, code = found.code, hits = found.hits;
        if (windowOpen() || held) {
            if (!newer) desk.clear();
            // The scan before opened the scan window meanwhile, and this one goes on there, but not over what was scanned or
            // done there since; over any other window nothing opens
            if ((held || modalEl.classList.contains('show')) && (listOn() || windowUsed <= began)) ours(function () { into(code); });
            else if (scan) name(code, t('Not taken. Scan it again.'));
            return;
        }
        if (found.gone) return missed(t('This location no longer exists.'));
        if (hits.length === 1) return deskOpen(hits[0], code);
        if (hits.length) return newer ? missed(t('Several matches. Scan it again.')) : desk.show(code, { hits: hits, more: 0, rest: [] }, true);
        if (marked) return deskOpen(marked);
        var nobody = t('No item found: {0}', scan || text), add = deskAdd(scan || text, !!scan);
        if (found.search.hits.length) return newer ? missed(t('Several matches. Scan it again.')) : desk.show(text, found.search, true, add, nobody);
        missed(nobody, true);

        // It stays in the field, so that the next scan replaces it. When the next scan is already there: a message of its own
        function missed(message, unknown) {
            if (newer) { if (unknown) showToast(message, 'warning'); else name(code, message); return; }
            if (scan && field.value.trim() === text) field.value = unknown ? scan : code;
            desk.say(message, unknown && add, unknown && found.search.past, text);
            field.select();
        }
    }

    function into(code) { skuInput.value = code; lookupBarcode(code); }
    // What the desk itself looks up in the scan window does not count as its use
    function ours(run) { var was = windowUsed; run(); windowUsed = was; }

    // Opens the scan window. While it is closing it cannot open: then once it is closed, and keys are held back from now on.
    function whenClosed(open) {
        desk.clear();
        if (!leaving) { ours(open); return; }
        held = held || [];
        next = open;
    }

    // Something of this field is still to come, or was scanned while a window closed and is still in it: the page must not be
    // loaded anew now (afterAction, scanner.js)
    window.deskBusy = function () {
        return waiting > 0 || !!held || performance.now() - typed < 1000 || typed > leftAt && !!field.value;
    };

    // The scan window for something that is known already, not looked up by its code
    function scanWindow() {
        resetScanner();
        lastItem = null;
        unbooked = nothingUnbooked;
        opening(true);
        bsModal = bsModal || new bootstrap.Modal(modalEl);
        bsModal.show();
        if (scans) scans.held();
    }

    // Opens a hit. code: what was scanned for it, looked up by the scan window as ever
    window.deskOpen = function (hit, code) {
        if (hit.client && !mayBook) { desk.clear(); location.href = '/Clients?open=' + hit.client.id; return; }    // nothing to book for the client
        whenClosed(function () {
            if (code || hit.location) openScannerModal(code || hit.location.code);
            else if (hit.item) lookupById(hit.item.id, hit.item.unit);
            else { scanWindow(); takeClient(hit.client, ++lookupNo, nothingUnbooked); }
        });
    };

    // What "Add Item" does for a text that finds nothing, for those who may add one: the short form of the scan window with a code
    // as its SKU, any other text as its name. No label of a location becomes an item.
    window.deskAdd = function (text, scanned) {
        if (!window.canManage || isLocationLabel(text)) return null;
        return function () { whenClosed(function () { addForm(text, scanned || /^\S*\d\S*$/.test(text)); }); };
    };
    function addForm(text, code) {
        scanWindow();
        skuInput.value = text;
        currentScannedSku = code ? text : null;
        scannerIdle.classList.add('d-none');
        scannerResult.classList.remove('d-none');
        showNotFound(text);
        showQuickAddForm();
        if (!code) document.getElementById('qa-name').value = text;
        then = function () { document.getElementById('qa-name').focus(); };
    }

    // "Scan several" in the field: the scan window with its list
    window.scanSeveralNow = function () {
        whenClosed(function () {
            openScannerModal(null);
            if (!listOn()) toggleScanList();
        });
    };

    document.addEventListener('show.bs.modal', function (e) { if (e.target === modalEl && !e.defaultPrevented) held = held || []; });
    document.addEventListener('hide.bs.modal', function (e) {
        if (e.defaultPrevented) return;
        leftAt = performance.now();
        if (e.target === modalEl) leaving = true;
    });
    document.addEventListener('hidden.bs.modal', function (e) {
        if (e.target !== modalEl) return;
        var open = next;
        leaving = false;
        next = null;
        if (open) ours(open);
    });
    document.addEventListener('shown.bs.modal', function (e) {
        if (e.target !== modalEl) return;
        var keys = held || [], code = '', after = then;
        held = then = null;
        if (keys.length) windowUsed = performance.now();
        keys.forEach(function (key) {
            if (key !== 'Enter') code += key;
            else { if (code.trim()) into(code.trim()); code = ''; }
        });
        if (code.trim()) {
            // The rest of the code comes now, and is typed after its beginning
            skuInput.value = code;
            skuInput.focus();
            skuInput.setSelectionRange(code.length, code.length);
        } else if (after && !keys.length) after();
    });
}());
