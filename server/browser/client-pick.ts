// A field that finds clients by name, phone or customer number, and the client who is picked for everything scanned next.

// input: the visible field, idField: gets the id of the chosen client, list: the box for what was found.
// on.chosen(client) is optional, on.failed(message) shows why a new client could not be created. on.scan(), optional, for a field
// whose page keeps a scanned client for the next items (#200): called when a scanner has typed a code into it, it returns the function
// that takes the client once found, and the field is emptied. The code replaces what was in the field before. If no client has it, it
// stays there with the hits for it. A client chosen by hand while the scan is looked up counts, not the scan.
// By keyboard: the arrows mark a row of the box, also "Create", Enter takes it, Escape closes the box. No row is marked before
// an arrow is pressed: Enter then looks for a customer number, so that a scan is never taken for a choice. Once a client is
// chosen, Enter sends the form the field is in.
window.clientField = function (input, idField, list, on) {
    var timer: number | undefined | null = null, no = 0;    // the answer to an earlier search is ignored
    var left = false;            // the cursor went on: the box does not open over the next field
    var GAP = 50, LEAST = 3, SAME = 200, AGAIN = 300, MOST = 6;    // a scan, as in scan-keys.js and desk-scan.js
    var keys: ClientFieldScan | null = null, endedAt = -Infinity;    // the keys that came as fast as a scanner's, its last Enter
    var scans = 0, scanned = '';             // goes up with each scan and each change by hand after it; the text of the last scan
    var rows: HTMLElement[] = [], marked = -1, found: { query: string; clients: ClientChosen[] } | null = null;    // the rows of the box, the marked one, and the text they were found for

    if (!list.id) list.id = 'client-list-' + (window.clientField.count = (window.clientField.count || 0) + 1);
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('Clients'));
    [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-expanded', 'false'], ['aria-controls', list.id]].forEach(function (pair) {
        input.setAttribute(pair[0]!, pair[1]!);
    });

    function isOpen() { return !list.classList.contains('d-none'); }

    function hide() {
        list.classList.add('d-none');
        input.setAttribute('aria-expanded', 'false');
        mark(-1);
    }

    function mark(i: number) {
        if (rows[marked]) rows[marked]!.setAttribute('aria-selected', 'false');
        marked = i;
        if (!rows[i]) { input.removeAttribute('aria-activedescendant'); return; }
        rows[i].setAttribute('aria-selected', 'true');
        rows[i].scrollIntoView({ block: 'nearest' });
        input.setAttribute('aria-activedescendant', rows[i].id);
    }

    function close() {
        clearTimeout(timer!);
        no++;
        hide();
    }

    function choose(client: ClientChosen) {
        close();
        scans++;
        idField.value = client.id as /* a field writes it as text */ never;
        input.value = client.displayName;
        if (on.chosen) on.chosen(client);
        window.servicePick?.check(client);
    }

    // The field was closed, emptied for the next item or changed while the answer was on its way
    function isLate(mine: number, query: string) { return mine !== no || !input.isConnected || input.value.trim() !== query; }

    function create(name: string) {
        close();
        var mine = no;
        apiSend('/api/clients/quick-create', { name: name })
            .then(function (answer) { return answer.json() as Promise<ClientChosen>; })
            .then(function (client) { if (!isLate(mine, name)) choose(client); })
            .catch(function (msg) { on.failed(typeof msg === 'string' ? msg : t('Failed to create client.')); });
    }

    function show(clients: ClientRow[], query: string) {
        list.innerHTML = clients.map(function (c, i) {
            var details = [c.number, c.phone].filter(Boolean).join(' · ');
            return '<div class="client-row" role="option" data-index="' + i + '">' + escHtml(c.displayName) +
                (details ? '<span class="text-muted ms-2">' + escHtml(details) + '</span>' : '') + '</div>';
        }).join('') +
            '<div class="client-row text-primary border-top" role="option" data-create><i class="bi bi-person-plus me-1"></i>' + t('Create “{0}”', escHtml(query)) + '</div>';
        list.querySelectorAll<HTMLElement>('[data-index]').forEach(function (row) {
            row.addEventListener('mousedown', function () { choose(clients[+row.dataset.index!]!); });
        });
        list.querySelector('[data-create]')!.addEventListener('mousedown', function () { create(query); });
        rows = [].slice.call<unknown, [], HTMLElement[]>(list.children);
        rows.forEach(function (row, i) { row.id = list.id + '-' + i; row.setAttribute('aria-selected', 'false'); });
        marked = -1;
        input.removeAttribute('aria-activedescendant');
        found = { query: query, clients: clients };
        list.classList.remove('d-none');
        input.setAttribute('aria-expanded', 'true');
    }

    function ask(query: string) { return apiGet<ClientRow[]>('/api/clients/search?q=' + encodeURIComponent(query)); }
    function withNumber(clients: ClientRow[], code: string) { return clients.find(function (c) { return c.number && c.number.toUpperCase() === code.toUpperCase(); }); }

    function search(entered?: boolean) {
        clearTimeout(timer!);
        var query = input.value.trim(), mine = ++no;
        if (!query) { close(); return; }
        ask(query).then(function (clients) {
            if (isLate(mine, query) || left && !entered) return;
            var client = entered && withNumber(clients, query);
            if (client) choose(client); else show(clients, query);
        }).catch(function () { if (mine === no) close(); });
    }

    // The scan this key ends, or null. early: what came right before it, which may be its first keys sent slowly, or it is all typed by
    // hand by somebody quick
    function scanOf(e: KeyboardEvent): ClientFieldScan | null {
        if (e.key === 'Enter') {
            var scan = keys && e.timeStamp - keys.at < GAP && keys.code.trim().length >= LEAST ? keys : null;
            keys = null;
            return scan;
        }
        if (!e.key || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return null;
        endedAt = -Infinity;
        if (!keys || e.timeStamp - keys.at >= GAP) keys = { code: '', early: keys && e.timeStamp - keys.at < SAME ? (keys.early + keys.code).slice(-MOST) : '' } as ClientFieldScan;
        keys!.code += e.key;
        keys!.at = e.timeStamp;
        return null;
    }

    function takeScan(scan: ClientFieldScan) {
        var code = scan.code.trim();
        clearTimeout(timer!);
        if (!scan.early) input.value = code;
        var query = scanned = input.value.trim(), mine = ++no, turn = ++scans, take = on.scan!(), codes = [query];
        // The number may begin with any of the early keys: only the server knows (as slowStart in scan-several.js)
        for (var i = 0; i <= scan.early.length; i++) if (codes.indexOf((scan.early.slice(i) + code).trim()) < 0) codes.push((scan.early.slice(i) + code).trim());
        Promise.all(codes.map(ask)).then(function (hits) {
            var known = codes.map(function (c, i) { return withNumber(hits[i]!, c); }).filter(Boolean) as ClientRow[];
            // Two clients whose numbers end alike: a person chooses, as the wrong one would be kept for all that follows
            if (known.length !== 1) { if (!isLate(mine, query)) show(known.length ? known : hits[0]!, query); return; }
            if (!isLate(mine, query)) { close(); input.value = idField.value = ''; }
            // Also if the field is gone or a key was typed behind the code, but not over the scan after it or a change by hand
            if (turn === scans) take(known[0]!);
        }).catch(function () { if (mine === no) close(); });
    }

    input.addEventListener('input', function () {
        idField.value = '';
        left = false;
        no++;
        if (input.value.trim().indexOf(scanned) !== 0) scans++;    // emptied or typed over
        clearTimeout(timer!);
        if (input.value.trim()) timer = setTimeout(search, 200); else close();
        window.servicePick?.check();
    });
    input.addEventListener('keydown', function (e) {
        if (e.isComposing) return;
        if (on.scan) {
            var again = e.key === 'Enter' && e.timeStamp - endedAt < AGAIN, scan = scanOf(e);    // some scanners send Enter twice
            if (again || scan) e.preventDefault();
            if (scan) { endedAt = e.timeStamp; takeScan(scan); }
            if (again || scan) return;
        }
        var open = isOpen();
        if (e.key === 'Escape' && open) {
            // Only the box, not the window it is in
            e.preventDefault();
            e.stopPropagation();
            close();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!input.value.trim() || idField.value) return;
            e.preventDefault();
            if (!open) search();
            else mark((marked + (e.key === 'ArrowDown' ? 1 : marked < 0 ? rows.length : rows.length - 1)) % rows.length);
        } else if (e.key === 'Enter') {
            if (idField.value && input.form) { hide(); return; }
            e.preventDefault();
            if (idField.value) return;
            if (!open || marked < 0 || found!.query !== input.value.trim()) { search(true); return; }    // a complete customer number is taken at once
            if (marked < found!.clients.length) choose(found!.clients[marked]!); else create(found!.query);
        }
    });
    // A row is taken on mousedown, before the field loses the cursor. The bar of a long box moves it and takes no cursor.
    list.addEventListener('mousedown', function (e) { if (e.target === list) e.preventDefault(); });
    input.addEventListener('blur', function () { left = true; hide(); });
    input.addEventListener('focus', function () { left = false; });
    // A scan was typed into the field, which has again what it had before (desk-scan.js)
    input.addEventListener('scan-taken', close);
    // close(): forget a search on its way, after the page put back what was in the field. search(): as Enter
    return { close: close, search: function () { search(true); } };
};

// The item a customer number scanned next belongs to, as a promise, because the number can be scanned before the answer
// about the item is here. before: the same for the scan before, it still counts after a customer number or a location.
window.nothingUnbooked = Promise.resolve(null);
window.unbookedAfter = function (find, before) {
    return find.then(function (found): ItemStatus | null | Promise<ItemStatus | null> {
        if (!found) return null;
        if (found.displayName || found.contents) return before;
        return found.id ? found as FoundItem : null;
    }, function () { return before; });
};

// The bar "For: Müller GmbH". It is empty again after 10 minutes without a scan, so that nobody books on the client of the
// person before.
// box, look, on: its first place, null for none; view(box, look, on) shows the same client in one more.
// look: the classes of the parts; isQuiet: nothing is shown while nobody is picked, else a button that asks for a client.
// changed(client): after every change, null if nobody is picked, and at once if somebody is. failed(message).
// store: where the client is kept beyond the open page: { read(), write({ id, displayName, number, at } or null) }
window.clientPick = function (box, look, on, store) {
    var IDLE = window.clientPick.IDLE;
    var views: { draw(): void; changed: ClientPickHandlers['changed'] }[] = [];
    var client: ClientChosen | null = null, lastUse = 0, timer: number | undefined | null = null, scanned = Date.now();
    var hand = 0;    // the last time the client was picked or let go of by hand that was not undone (byHand), counted by hands
    var hands = 0;   // never goes back, so that a scan during keys that are undone later is not late for them (#68)
    var gone = -1;   // hand when a client was last let go of by hand

    // byHand: picked or let go of by a person, not by a scan, the timer or a closed window. Also when nobody was picked:
    // "Where to" of a list may still show a client released meanwhile, and emptying it lets go of that one (#51).
    function set(next: ClientChosen | null, byHand?: boolean) {
        if (byHand) hand = ++hands;
        if (byHand && client && !next) gone = hand;
        client = next;
        touch();
        show();
    }
    function show() {
        views.forEach(function (one) { one.draw(); one.changed(client); });
        window.servicePick?.check(client);
    }
    function redraw() { views.forEach(function (one) { one.draw(); }); }

    function touch() {
        lastUse = Date.now();
        wait();
        if (store) store.write(client && { id: client.id, displayName: client.displayName, number: client.number, at: lastUse });
    }
    function wait() {
        clearTimeout(timer!);
        if (client) timer = setTimeout(expire, Math.max(0, lastUse + IDLE - Date.now()));
    }

    // The timer stands still while a tablet sleeps, therefore the clock decides
    function expire() { if (client && Date.now() - lastUse >= IDLE) set(null); }
    document.addEventListener('visibilitychange', expire);

    // The client of the page before, for the rest of the 10 minutes
    function restore() {
        var kept = store && store.read(), age = kept ? Date.now() - kept.at : -1;
        client = age >= 0 && age < IDLE ? { id: kept!.id, displayName: kept!.displayName, number: kept!.number } : null;
        lastUse = client ? kept!.at : 0;
        if (store && !client) store.write(null);
        wait();
    }
    // "Back" can show a page as it was left
    if (store) window.addEventListener('pageshow', function (e) { if (e.persisted) { restore(); show(); } });

    function view(box: Element, look: ClientPickLook, on: ClientPickHandlers) {
        function draw() {
            if (!client) {
                if (look.isQuiet) { box.innerHTML = ''; return; }
                box.innerHTML = '<button type="button" class="client-pick-link ' + look.button + '"><i class="bi bi-person me-1"></i>' + t('Pick a client first') + '</button>';
                box.querySelector('button')!.addEventListener('click', ask);
                return;
            }
            box.innerHTML = '<div class="' + (look.isQuiet ? '' : 'alert alert-primary d-flex align-items-center gap-2 ') + look.bar + '" role="status">' +
                '<i class="bi bi-person-check-fill"></i><div class="flex-grow-1 text-break">' +
                t('For: {0}', '<strong>' + escHtml(client.displayName) + '</strong>') +
                (client.number ? ' <span class="small">' + escHtml(client.number) + '</span>' : '') + '</div>' +
                '<button type="button" class="' + look.close + '" title="' + escHtml(t('Release client')) + '" aria-label="' + escHtml(t('Release client')) + '">' +
                '<i class="bi bi-x-lg"></i></button></div>';
            box.querySelector('button')!.addEventListener('click', function () { set(null, true); });
        }

        function ask() {
            box.innerHTML = '<div class="' + look.ask + '"><div class="position-relative flex-grow-1">' +
                '<input type="text" class="' + look.input + '" placeholder="' + escHtml(t('Name or customer number…')) + '" aria-label="' + escHtml(t('Client')) + '" autocomplete="off">' +
                '<div class="client-list d-none"></div></div>' +
                '<button type="button" class="' + look.close + '" title="' + escHtml(t('Cancel')) + '" aria-label="' + escHtml(t('Cancel')) + '"><i class="bi bi-x-lg"></i></button></div>';
            var input = box.querySelector('input')!;
            clientField(input, {}, box.querySelector<HTMLElement>('.client-list')!, { chosen: function (c) { set(c, true); }, failed: on.failed! });
            box.querySelector('button')!.addEventListener('click', draw);
            input.focus();
        }
        views.push({ draw: draw, changed: on.changed });
        draw();
        if (client) on.changed(client);
    }

    restore();
    if (box) view(box, look!, on!);
    return {
        view: view,
        get: function () { expire(); return client; },
        set: set,
        // True if the client shown until now is released by this call. Then nothing may be booked.
        expired: function () { var was = client; expire(); return !!was && !client; },
        // Something was scanned or booked
        touch: function () { expire(); scanned = Date.now(); touch(); },
        // When something was last scanned or booked, also with nobody picked (since the page opened)
        scanned: function () { return scanned; },
        // When the client picked was last scanned for, picked or booked for (Date.now())
        used: function () { return client ? lastUse : 0; },
        // A customer number scanned when hand() was `since` and answered now is too late if the client was picked or let
        // go of by hand meanwhile: the one by hand wins, a client let go of is not picked again (#51)
        hand: function () { return hands; },
        late: function (since) { return since !== undefined && hand > since; },
        // Late because a client was let go of meanwhile, not only changed
        removed: function (since) { return gone > since; },
        // Changed by hand elsewhere, as when "Where to" of a list is typed in: a customer number on its way is late. left: a
        // client it showed was let go of so. Gives back how to undo it, for keys that were a scan (scan-list.js).
        byHand: function (left) {
            var mine = ++hands, before = hand, was = gone;
            hand = mine;
            if (left) gone = hand;
            return function () { if (hand === mine) { hand = before; gone = was; } };
        },
        release: function () { if (client) set(null); else redraw(); },
        // Whoever was asked for a client and went away is asked no more
        redraw: redraw
    };
} as /* IDLE and forget are set right below */ typeof clientPick;
// Without a scan for this long, the client is released (scan-several.js does the same for the client of its list)
window.clientPick.IDLE = 10 * 60 * 1000;

// The clients kept for one tab (kept-client.js), one for each account: forgets those of other accounts, or without `mine`, the key
// of the account signed in (clientKeepKey in pages/layout/flags.ts), all of them, as signing out does, also on the Terminal. With each goes what was
// chosen for it (service-pick.js).
window.clientPick.forget = function (mine) {
    try {
        Object.keys(sessionStorage).forEach(function (key) { if (key.startsWith('it-client-') && (!mine || key !== mine && key !== mine + '-service')) sessionStorage.removeItem(key); });
    } catch (x) { /* no storage */ }
};
document.addEventListener('pwa-release', function (e) {
    if ((e.target as Element).getAttribute && (e.target as Element).getAttribute('action') === '/Auth/Logout') window.clientPick.forget();
});
