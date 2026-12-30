// The parts of "Scan several" (scan-list.js) that need no list on the page: what a row will do, the texts of the button,
// the request, its id, the booking kept on this device, and the element maker.
(function () {
    var MAX = 200;    // as many as the server takes at once
    var DAYS = 30;    // as long as the server knows a booked list (KEEP_MS in server/src/stock/scan-requests.ts)

    // The bookings on their way or without an answer, kept on this device until each is answered: a reload, a closed tab
    // or a phone that ended the installed app does not lose them, nor their ids, which book each only once. Never sent by
    // themselves. Under the key of the account (the page gives it; another account never sees them), one per request id,
    // so that a second tab does not replace the first. Signing out on the Terminal forgets them. Each is
    // { at, n, target, body, rows }. For a moment the key also holds news for the other tabs: { news, requestId, reason }.
    var PREFIX = 'it-scan-open-';
    var AGE = DAYS * 864e5;

    function isBooking(kept: ScanStored): kept is ScanKept & Partial<ScanNews> { return !!kept && typeof kept.at === 'number' && !!kept.body && typeof kept.body.requestId === 'string' && Array.isArray(kept.rows); }
    function parse(value: string | null): ScanStored[] {
        var kept: unknown = null;
        try { kept = JSON.parse(value!); } catch (e) { return []; }
        return Array.isArray(kept) ? kept : [kept] as ScanStored[];
    }
    function load(key: string): ScanKept[] {
        try { return parse(localStorage.getItem(key)).filter(isBooking); } catch (e) { return []; }
    }
    // False if the device does not keep it (private window, full)
    function store(key: string, bookings: ScanKept[]): boolean {
        try {
            if (bookings.length) localStorage.setItem(key, JSON.stringify(bookings)); else localStorage.removeItem(key);
            return true;
        } catch (e) { return false; }
    }
    function keptKeys(): string[] {
        var keys: (string | null)[] = [];
        try { for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)); } catch (e) { return []; }
        return keys.filter(function (key): key is string { return typeof key === 'string' && key.indexOf(PREFIX) === 0; });
    }

    var keeping: ScanKeeping = {
        // When the page opens: the oldest booking of the account, to be reopened, how many more wait, and those too old to
        // send again, which are removed. Too old ones of other accounts on this device are removed without being shown.
        open: function (key, now) {
            var fresh = function (kept: ScanKept) { return now - kept.at < AGE; };
            keptKeys().forEach(function (other) {
                if (other === key) return;
                var all = load(other), left = all.filter(fresh);
                if (left.length !== all.length) store(other, left);
            });
            var all = load(key), left = all.filter(fresh).sort(function (a, b) { return a.at - b.at; });
            if (left.length !== all.length) store(key, left);
            return { booking: left[0] || null, more: Math.max(0, left.length - 1), old: all.filter(function (kept) { return !fresh(kept); }) };
        },
        // Added, or put in place of the one with the same id. False if the device does not keep it.
        save: function (key, kept) {
            if (!isBooking(kept)) return false;
            return store(key, load(key).filter(function (b) { return b.body.requestId !== kept.body.requestId; }).concat([kept]));
        },
        has: function (key, requestId) {
            return load(key).some(function (b) { return b.body.requestId === requestId; });
        },
        // How many the account keeps on this device
        size: function (key) { return load(key).length; },
        // Only this booking: another page may keep others. news: what became of it ('booked', 'discarded' or 'refused',
        // with the reason), told to the other tabs of the account through the storage event of the key, so that a tab that
        // still holds it drops its copy (see heard).
        forget: function (key, requestId, news, reason) {
            var all = load(key), left = all.filter(function (b) { return b.body.requestId !== requestId; });
            if (news) {
                try { localStorage.setItem(key, JSON.stringify((left as ScanStored[]).concat([{ news: news, requestId: requestId, reason: reason || null }]))); } catch (e) { /* not told */ }
                store(key, left);
            } else if (left.length !== all.length) store(key, left);
        },
        // The news about requestId in a new value of the key (from the storage event), or null
        heard: function (value, requestId) {
            return parse(value).filter(function (n) { return !!n && typeof n.news === 'string' && n.requestId === requestId; })[0] as ScanNews | undefined || null;
        },
        // Signed out: all of the account
        forgetAll: function (key) {
            try { localStorage.removeItem(key); } catch (e) { /* nothing kept */ }
        }
    };

    // What of an item is out, as the server groups it (server/src/stock/check.ts): each checkout of a person alone, and all pieces in
    // check at one place (#9) as one, with the id and the date of the oldest and the ids of them all, and so all in one machine (#11), but
    // those that stay with a client apart from those that come back, and so all in one prepared order (#454), which no row books. The status has the newest first.
    // A checkout of a piece with a serial number (#10) is left out: only a row about that piece books it (scan-pieces.js). One
    // whose number was removed since is like one without.
    function older(a: ScanGroup, b: ScanGroup): boolean { return (Date.parse(a.checkedOutAt!) - Date.parse(b.checkedOutAt!) || a.id - b.id) < 0; }
    function groupsOf(item: ItemFigures): ScanGroup[] {
        var groups: ScanGroup[] = [];
        (item.activeCheckouts || []).forEach(function (r) {
            if (r.unit && !r.unit.removed) return;
            var place = r.check ? (r.check.order ? 'order ' + r.check.order.id : 'check ' + r.check.id) : r.installed ? scanMachines.key(r.installed) + ' ' + r.installed.stays : null;
            var held = place && groups.find(function (g) { return g.place === place; });
            if (held) {
                held.ids!.push(r.id);
                held.quantity += r.quantity;
                if (older(r, held)) { held.id = r.id; held.checkedOutAt = r.checkedOutAt; }
            }
            else groups.push(place ? { id: r.id, ids: [r.id], place: place, check: r.check, installed: r.installed, checkedOutBy: holderText(r), quantity: r.quantity, checkedOutAt: r.checkedOutAt, newest: r.checkedOutAt, jobNumber: null } : r);
        });
        return groups;
    }
    function named(groups: ScanGroup[], id: number | null | undefined): ScanGroup | null { return groups.find(function (g) { return g.id === id || !!g.ids && g.ids.indexOf(id!) >= 0; }) || null; }

    // Several checkouts to choose from, and none chosen yet
    function whose(m: ScanMeaning): ScanMeaning {
        m.problem = m.ask!.some(function (g) { return g.check || g.installed || !g.id; }) ? t('Which pieces are meant?') : t('Several people have it. Whose is it?');
        m.question = true;
        return m;
    }

    // How many are on the shelf without a serial number
    function free(item: ItemStatus): number { return item.serials ? item.serials.withoutNumber : item.availableQuantity; }

    // From the shelf: no more than there are, and of an item with numbered pieces (#10) no more than have no number. Then the
    // others wait for the scan of their serial number (serial), which is no error.
    function fromShelf(m: ScanMeaning, row: ScanRow): ScanMeaning {
        var item = row.item, without = free(item);
        if (row.quantity > item.availableQuantity) m.problem = t('Only {0} available. Cannot check out {1}.', item.availableQuantity, row.quantity);
        else if (row.quantity > without) {
            m.problem = without ? t('Only {0} available without a serial number. Scan the serial numbers of the others.', without)
                : t('Every available piece of {0} has a serial number. Scan the serial number.', item.name);
            m.question = m.serial = true;
        }
        return m;
    }

    function tooMany(row: ScanRow, record: ScanGroup | CheckoutRecord): string | null {
        if (row.quantity <= record.quantity) return null;
        return record.check ? t('Only {0} in check at {1}.', record.quantity, record.check.name || '-')
            : record.installed ? t('Only {0} installed in {1}.', record.quantity, record.installed.machine) : t('{0} has only {1} of them.', record.checkedOutBy, record.quantity);
    }

    // Onto a check place: from the person who has it, out of a machine, from the shelf (id 0) or from another check place
    function intoCheck(row: ScanRow, place: NonNullable<ScanTarget['place']>): ScanMeaning {
        var item = row.item;
        if (item.itemType !== 1) return { kind: 'refused', problem: t('{0} is a consumable. Only reusable items can go into check.', item.name) };
        var open = groupsOf(item), all = open.filter(notAside), others = all.filter(function (g) { return !g.check || g.check.id !== place.id; });
        var shelf: ScanGroup | null = free(item) > 0 ? { id: 0, checkedOutBy: t('From the shelf into check'), quantity: free(item), checkedOutAt: null, jobNumber: null } : null;
        var ask = shelf ? others.concat([shelf]) : others;
        if (!ask.length && !all.length && open.length) return scanPieces.aside(item, open[0]!);
        if (!ask.length && !all.length && item.availableQuantity > 0) return fromShelf({ kind: 'check', record: null, ask: null }, row);
        var record = named(ask, row.recordId), back = others.filter(comes);
        // Not chosen: the only one, or the only person or machine, whose pieces come back also when others are on the shelf
        if (!record) record = back.length ? (back.length === 1 && !(shelf && back[0]!.check) ? back[0]! : null) : shelf;
        // What stays with a client is a choice, but no reason to ask what else is meant
        if (!record && !back.length && (all.length > others.length || !ask.length)) return { kind: 'refused', ask: scanPieces.offered(ask),
            problem: all.length ? t('{0} is already in check at {1}.', item.name, place.name) : t('Only {0} available. Cannot check out {1}.', 0, row.quantity) };
        var m: ScanMeaning = { kind: 'check', record: record, ask: scanPieces.offered(ask) };
        if (!record) return whose(m);
        m.text = !record.id ? record.checkedOutBy : record.check ? t('Put into check')
            : record.installed ? t('Take out of {0}, then into check', record.installed.machine) : t('Return from {0}, then into check', record.checkedOutBy);
        m.problem = null;
        if (!record.id) return fromShelf(m, row);
        m.problem = tooMany(row, record);
        return m;
    }

    // What is set aside in a prepared order (#454) is no answer to whose pieces a row by SKU means: it only says why nothing else is left
    function notAside(group: ScanGroup): boolean { return !scanPieces.inOrder(group); }
    // Its pieces come back without being chosen: not those that stay with a client in a machine, which are out for years
    function comes(group: ScanGroup): boolean { return !scanPieces.stays(group); }

    // Where the list goes: { place: { id, name, check } }, { person: name, clientId }, { machine } (scan-machines.js), or null for back
    // to the usual place.
    // What a row will do there. text: what it means; problem: why it cannot be booked yet; question: the problem is a question
    // to answer, not an error; ask: the checkouts to choose from; serial: serial numbers have to be scanned first (#10).
    // A quantity that is none (row.typed) comes before every other problem.
    // view (#462), here and below: what the list is for. Missing: everything, as described here
    function meaning(row: ScanRow, target: ScanTarget | null, view?: ScanView | null): ScanMeaning {
        if (!isCounted(row)) return { kind: 'return' };    // in the list by serial number altogether (lower in scan-pieces.js): it asks nothing more, and is not sent
        var m = view === 'out' ? handedOut(row, target) : view === 'install' ? scanMachines.meaning(row, target && target.machine || null, view) : view ? scanPieces.comesBack(row, target, view) : booked(row, target);
        if (window.scanSeal) m = scanSeal!.meaning(row, m, target, view);    // a sealed piece that comes back (#460)
        return typeof row.typed === 'string' && hasQuantity(row, m) ? Object.assign(m, { problem: noQuantity(), question: false, serial: false }) : m;
    }
    // Whether the row asks how many: not what moves as a whole, nor a piece with a serial number, nor a row that is only a line (isCounted)
    function hasQuantity(row: ScanRow, m: ScanMeaning): boolean { return isCounted(row) && m.kind !== 'move' && m.kind !== 'refused' && !row.item.unit; }
    // In Check Out nobody chosen yet never means a return: the row is judged as if somebody were. In Parts the device can be scanned after its parts
    function isOpen(target: ScanTarget | null, view?: ScanView | null): boolean { return view === 'out' && !(target && target.person) || view === 'install' && !(target && target.machine); }
    function handedOut(row: ScanRow, target: ScanTarget | null): ScanMeaning {
        if (!isOpen(target, 'out')) return booked(row, target);
        var m = booked(row, { person: '-' });
        if (m.text) m.text = t('Check Out');
        return m;
    }
    function booked(row: ScanRow, target: ScanTarget | null): ScanMeaning {
        var item = row.item, place = target && target.place, person = target && target.person;
        if (target && target.machine) return scanMachines.meaning(row, target.machine);
        if (item.itemType === 2) return { kind: 'refused', problem: t('{0} is a kit. Open the kit to check it out or return it.', item.name) };
        if (item.unit) return scanPieces.meaning(row, target, groupsOf(item));
        if (person) {
            if (item.itemType === 1) return fromShelf({ kind: 'out', text: t('Check out to {0}', person), problem: null }, row);
            return { kind: 'use', text: t('Used up for {0}', person),
                problem: row.quantity > item.quantity ? t('Only {0} in stock. Cannot consume {1}.', item.quantity, row.quantity) : null };
        }

        if (place && place.check) return intoCheck(row, place);

        // What is out comes back, also onto a shelf. With an installed part the row can also mean what is on the shelf (id 0).
        var open = item.itemType === 1 ? groupsOf(item) : [], back = open.filter(comes);
        var rest: ScanGroup | null = place && item.installed && item.availableQuantity > 0
            ? { id: 0, checkedOutBy: t('The pieces on the shelf'), quantity: item.availableQuantity, checkedOutAt: null, jobNumber: null } : null;
        var others = open.filter(notAside), ask: ScanGroup[] | null = rest ? others.concat([rest]) : others;
        var record = named(ask, row.recordId) || (back.length === 1 ? back[0]! : !back.length && open.length && free(item) > 0 ? rest : null);
        if (record ? record !== rest : back.length || open.length && free(item) < 1) {
            if (!record && !others.length) return scanPieces.aside(item, open[0]!);
            var m: ScanMeaning = { kind: 'return', record: record, ask: scanPieces.offered(ask) };
            if (!record) return whose(m);
            if (tooMany(row, record)) m.problem = tooMany(row, record);
            if (record.check) {
                // Released: the usual place stays, unless there is none or all pieces move
                var other = place && item.location !== place.name;
                m.canMoveAll = !!(other && item.location);
                m.text = other && (row.moveAll || !item.location) ? t('Check finished. Usual place becomes {0}', place!.name)
                    : item.location ? t('Check finished. Usual place stays {0}', item.location) : t('OK, back to stock');
                return m;
            }
            m.text = record.installed ? scanMachines.outOf(record) : t('Return from {0}', record.checkedOutBy);
            // The same rule as on the server: pieces in stock keep their place, unless all of them move
            var keeps = !!item.location && item.availableQuantity > 0;
            if (place && item.location !== place.name) {
                m.canMoveAll = keeps;
                m.text = record.installed ? scanMachines.outOf(record, row.moveAll || !keeps ? place.name : item.location)
                    : row.moveAll && keeps ? t('Return from {0}. All pieces move to {1}', record.checkedOutBy, place.name)
                    : keeps ? t('Return from {0}. Usual place stays {1}', record.checkedOutBy, item.location)
                    : t('Return from {0}. Usual place becomes {1}', record.checkedOutBy, place.name);
            }
            return m;
        }
        // Only numbered pieces are out, and no other is on the shelf: one of them is meant
        var numbered = !open.length && item.serials && item.serials.withoutNumber < 1 && item.activeCheckouts.length;
        ask = numbered && rest ? [rest] : scanPieces.offered(ask);
        if (numbered && !record)
            return { kind: 'missing', problem: t('Only pieces of {0} with a serial number are out. Scan the serial number.', item.name), question: true, serial: true, ask: ask };
        if (place) {
            var here = item.location === place.name;
            // What is in a machine does not move
            return { kind: 'move', here: here, record: record, ask: ask,
                text: here ? t('{0} is already here.', item.name) : tn(item.installed ? item.availableQuantity : item.quantity, 'Moves {0} piece', 'Moves all {0}') };
        }
        return { kind: 'missing', problem: t('Not checked out. Scan a shelf or enter who gets it.'), question: true, ask: ask };
    }

    // Whether 0, from the shelf, is an answer to whose pieces a row means: of one piece, into check, into a machine, and onto a shelf
    // beside an installed part. In Parts (#462) also before the device is known
    function takesShelf(row: ScanRow, target: ScanTarget | null, view?: ScanView | null): boolean {
        return !!row.item.unit || view === 'install' || !!target && !!(target.machine || target.place && (target.place.check || row.item.installed));
    }

    // A move counts once, it takes all pieces. What is already there does not move, nor what is in the list by serial number.
    function count(rows: ScanRow[], target: ScanTarget | null, view?: ScanView | null): number {
        return rows.reduce(function (sum, row) {
            var m = meaning(row, target, view);
            return sum + (m.kind !== 'move' ? row.quantity : m.here || !row.quantity ? 0 : 1);
        }, 0);
    }

    function buttonText(rows: ScanRow[], target: ScanTarget | null, view?: ScanView | null): string {
        var n = count(rows, target, view);
        if (isOpen(target, view)) return view === 'install' ? t('Scan the device') : t('Scan or enter who gets it');
        if (!rows.length) return t('Scan the first item');
        if (rows.some(function (row) { return meaning(row, target, view).serial; })) return t('Scan the serial number');
        var does = window.scanSeal ? rows.map(function (row) { return meaning(row, target, view); }) : [], seals = window.scanSeal && scanSeal!.buttonText(does), apart = window.scanSeal ? scanSeal!.apart(does) : null;
        if (seals) return seals;
        // Without a view only what comes back with its seal intact goes past the check place of a list (#460)
        var intact = view ? 0 : rows.reduce(function (sum, row) { var m = meaning(row, target); return sum + (m.seal && m.seal.canCheck && row.toStock !== false ? row.quantity : 0); }, 0);
        if (intact) return bothText(intact, n - intact, target);
        if (scanPieces.isBack(view)) {
            var all = rows.map(function (row) { return { m: meaning(row, target, view), quantity: row.quantity }; }), checks = all.reduce(function (sum, row) { return sum + (row.m.kind === 'check' ? row.quantity : 0); }, 0);
            return all.some(function (row) { return row.m.isOpen; }) ? t('Choose where the items go') : bothText(n - checks, checks, target);
        }
        if (!target && rows.some(function (row) { return meaning(row, target).kind === 'missing'; })) return t('Scan a shelf or enter who gets it');
        // What has to go into check instead (#460) is not counted with the others
        if (apart) return [n > apart.n ? target ? t('Put {0} on {1}', n - apart.n, target.place!.name) : t('{0} back in stock', n - apart.n) : '', apart.text].filter(Boolean).join(', ');
        if (target && target.machine) return scanMachines.buttonText(n, target.machine);
        if (target && target.place) return target.place.check ? t('Put {0} into check at {1}', n, target.place.name) : t('Put {0} on {1}', n, target.place.name);
        if (target && target.person) return t('Check out {0} to {1}', n, target.person);
        return t('Return {0}', n);
    }

    // What comes back in one list: to the usual places, and into check
    function bothText(stock: number, checks: number, target: ScanTarget | null): string {
        return [stock ? t('{0} back in stock', stock) : '', checks ? t('{0} to check at {1}', checks, target!.place!.name) : ''].filter(Boolean).join(', ');
    }

    // body: the list as it was sent, which says how much of it went into check
    function doneText(n: number, target: ScanTarget | null, body?: ScanRequest): string {
        if (body && (scanPieces.isBack(body.view) || body.rows.some(function (row) { return row.toStock; }))) {
            var checks = body.locationId === null ? 0 : body.rows.reduce(function (sum, row) { return sum + (row.toStock ? 0 : row.quantity); }, 0);
            return bothText(n - checks, checks, target) + '.';
        }
        if (target && target.machine) return scanMachines.doneText(n, target.machine);
        if (target && target.place && target.place.check) return tn(n, '{0} item is in check at {1}.', '{0} items are in check at {1}.', target.place.name);
        if (target && target.place) return tn(n, '{0} item put on {1}.', '{0} items put on {1}.', target.place.name);
        if (target && target.person) return tn(n, '{0} item checked out to {1}.', '{0} items checked out to {1}.', target.person);
        return tn(n, '{0} item returned.', '{0} items returned.');
    }

    // What is sent: the rows as the server books them. check: whether the page took the place for a check place; the server
    // refuses the list when that is no longer so. unsaid: from the shelf without having been chosen. Only a row about a piece with a serial number has unitId, and only a list into
    // a machine names one. A list of Check In or Take Out (#462) names the check place only when something goes there, and then which rows do not (toStock); nothing of the client or the job
    // that another view may have left is in it, nor of the client in one of Install.
    function request(requestId: string, rows: ScanRow[], target: ScanTarget | null, jobNumber: string | null, serviceId?: number | null, view?: ScanView | null): ScanRequest {
        var isBack = scanPieces.isBack(view), place = target && target.place && (!isBack || rows.some(function (row) { return scanPieces.toStock(row, target) === false; })) ? target.place : null;
        return Object.assign({
            requestId: requestId,
            rows: rows.map(function (row) {
                var m = meaning(row, target, view);
                var sent: ScanRequest['rows'][number] = { itemId: row.item.id, quantity: m.kind === 'move' ? 1 : row.quantity, recordId: m.record && !m.unsaid ? m.record.id : null, moveAll: !!row.moveAll };
                if (row.item.unit) sent.unitId = row.item.unit.id;
                if (isBack && place && scanPieces.toStock(row, target)) sent.toStock = true;
                return window.scanSeal ? Object.assign(sent, scanSeal!.sent(row, m)) : sent;
            }),
            locationId: place ? place.id : null,
            check: place ? !!place.check : null,
            to: target && target.person ? target.person : null,
            clientId: target && target.clientId || null,
            jobNumber: isBack ? null : jobNumber
        }, serviceId && !isBack && view !== 'install' ? { serviceId: serviceId } : null, target && target.machine ? scanMachines.into(target.machine) : null, view ? { view: view } : null,
            window.scanSeal ? scanSeal!.place(rows.map(function (row) { return meaning(row, target, view); })) : null);
    }

    // The two requests about a list. Each names the account the page is for; the server refuses it (409) when another account signed in on this device
    // meanwhile (in another tab): the list is not its own, and stays as it is
    function requests(account: string, accountName: string): ScanRequests {
        var headers: Record<string, string> = account ? { 'X-Scan-Account': account } : {};
        function signedOut() { return t('You have been signed out. Nothing was saved.'); }
        function otherAccount() { return t('This list belongs to another sign-in. Sign in as {0} to send or discard it.', accountName); }
        function refuseOther(r: Response) { if (r.status === 409) throw otherAccount(); return r; }
        return {
            signedOut: signedOut,
            otherAccount: otherAccount,
            // Known not to have reached the booking: no network, signed out, another account, not allowed
            savedNothing: function (message) {
                return message === noConnection() || message === signedOut() || message === otherAccount() || message === t('You do not have permission to do that.');
            },
            send: function (body) {
                return apiFetch('/api/scan/move', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) })
                    .then(refuseOther)
                    .then(function (r): Promise<ScanMoved> {
                        if (r.ok) return r.json() as Promise<ScanMoved>;
                        if (r.status !== 400) return (throwIfFailed(r) as Promise<Response>).then(function () { throw t('Action failed.'); });
                        return r.text().then(function (text) { throw text.trim() ? JSON.parse(text) : t('This page is out of date. Reload it and try again.'); })
                            .catch(function (e) { throw e instanceof SyntaxError ? { error: t('Something went wrong ({0}).', r.status) } : e; });
                    });
            },
            discard: function (requestId) {
                return apiFetch('/api/scan/move/' + encodeURIComponent(requestId), { headers: headers }).then(refuseOther).then(throwIfFailed)
                    .then(function (r) { return r.json() as Promise<ScanBooking | null>; });
            }
        };
    }

    // What the Terminal says when it opens (keeping.open): the bookings too old to send again, which were removed, and
    // how many more wait. { text, warning }, or null.
    function openText(open: Pick<ScanOpen, 'more' | 'old'>): ScanOpenText | null {
        var said: string[] = [];
        if (open.old.length) {
            var names = ([] as string[]).concat.apply([], open.old.map(function (kept) { return kept.rows.map(function (row) { return row.item && row.item.name; }); })).filter(Boolean);
            said.push(tn(open.old.length, 'An open booking older than {1} days was removed from this device: {2}. Check whether it was saved.',
                '{0} open bookings older than {1} days were removed from this device: {2}. Check whether they were saved.',
                DAYS, names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '')));
        }
        if (open.more) said.push(tn(open.more, '{0} more open booking is waiting on this device. Send this one again or discard it; the next one opens when the Terminal is opened again.',
            '{0} more open bookings are waiting on this device. Send this one again or discard it; the next one opens when the Terminal is opened again.'));
        return said.length ? { text: said.join(' '), warning: open.old.length > 0 } : null;
    }

    // An element with its attributes and children. Text is set as text, so names cannot become markup.
    function h<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, attributes?: ElementAttributes | null, ...children: ElementChild[]): HTMLElementTagNameMap[Tag];
    function h(tag: string, attributes?: ElementAttributes | null): HTMLElement {
        var node = document.createElement(tag);
        Object.keys(attributes || {}).forEach(function (name) {
            var value = attributes![name];
            if (value === null || value === undefined || value === false) return;
            if (name === 'class') node.className = value as string;
            else node.setAttribute(name, value === true ? '' : value as string);
        });
        for (var i = 2; i < arguments.length; i++) {
            var child = arguments[i] as ElementChild;
            if (child === null || child === undefined || child === '') continue;
            node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
        }
        return node;
    }

    // The buttons to choose which checkout is meant. look: as for scanList. A piece with a serial number is one of them (label).
    function choices(m: ScanMeaning, look: Pick<ScanLook, 'btn' | 'chosen'>): HTMLElement {
        return h.apply(null, (['div', { class: 'd-grid gap-1 my-1' }] as unknown[]).concat(m.ask!.map(function (r) {
            var chosen = m.record === r;
            return h('button', { type: 'button', class: (chosen ? look.chosen || look.btn + ' active' : look.btn) + ' text-start text-wrap', 'data-act': 'whose', 'data-record': r.id, 'aria-pressed': String(chosen) },
                chosen ? h('i', { class: 'bi bi-check-circle-fill me-2' }) : null,
                h('span', { class: 'fw-semibold' }, r.label || r.checkedOutBy), r.label ? null : h('span', { class: 'ms-1' }, '×' + r.quantity),
                h('span', { class: 'small ms-2' + (chosen ? '' : ' text-muted') }, (r.checkedOutAt ? fmtUtc(r.checkedOutAt, 'date') : '') + (r.jobNumber ? ' · ' + r.jobNumber : '') + (serviceText(r) && ' · ' + serviceText(r))));
        })) as ['div', ElementAttributes, ...HTMLElement[]]);
    }

    // The quantity typed into a row: at most what the server can read (an unreadable one is an empty 400). What is no number of pieces
    // stays in the field, and the row says so (meaning).
    // Set by hand: the row has that many now, so what was taken off it for the pieces in the list (row.less) is not given back
    function setQuantity(row: ScanRow, value: string | number): void {
        var typed = piecesFrom(String(value)), n = Math.min(typed || row.quantity, 999999999);
        row.typed = typed === null ? String(value) : null;
        if (n !== row.quantity) { row.quantity = n; row.less = 0; }
    }

    // A quantity typed into a row of rowsBox and not confirmed yet (no Enter, no Tab) when the rows change or are drawn
    // again, after a scan or the camera: its row (drawn: the rows as drawn) takes it, unless the list is locked, and the
    // field loses the cursor, as when it is left. A scan being typed into it is not part of it, nor a key that came
    // less than 50 ms before, the first of a code (scan-keys.js). Marked, so that the change the browser may report then
    // is not taken again.
    function settle(rowsBox: Element, drawn: ScanRow[], locked: boolean): void {
        var field = document.activeElement as HTMLInputElement | null;
        if (!field || !field.matches || !field.matches('[data-qty]') || !rowsBox.contains(field)) return;
        var row = drawn[+field.closest<HTMLElement>('[data-i]')!.dataset.i!];
        var before = field.hasAttribute('data-scan-before') ? field.getAttribute('data-scan-before')
            : (window.scanKeys as ScanKeys | undefined) ? scanKeys.before(field, performance.now()) : null;
        var typed = before !== null ? before : field.value;
        if (row && !locked) setQuantity(row, typed);
        field.setAttribute('data-settled', '');
        field.blur();
    }

    function icon(name: string): HTMLElement { return h('i', { class: 'bi ' + name }); }

    // Not a row that is in the list by serial number altogether: one line says so
    function isCounted(row: ScanRow): boolean { return row.quantity > 0; }
    // The condition of a piece (#455) and its seal (#460), hints for whoever hands it out or puts it back
    function conditionNode(unit: ItemUnit | undefined): HTMLElement | null {
        var seal = window.unitSeal ? unitSeal!.badge(unit) : '', old = unit && window.sealAsk ? sealAsk!.hint(unit, true) : '';
        if (!unit || !unit.condition && !seal && !old) return null;
        var node = h('div', { class: 'small mt-1' }, unit.condition ? t('Condition') + ':' : '');
        node.insertAdjacentHTML('beforeend', (unit.condition ? conditionHtml(unit) + ' ' : '') + seal);
        if (old) node.append(h('div', { class: 'il-seal-hint' }, old));
        return node;
    }
    // One row, as it is drawn: what it is about, what it will do, and its buttons. locked: the list cannot be changed now
    function rowNode(row: ScanRow, i: number, target: ScanTarget | null, look: ScanLook, locked: boolean, view?: ScanView | null): HTMLElement {
        if (!isCounted(row)) return h('div', { class: 'text-muted small mb-2', 'data-i': i, 'data-less': true }, row.item.name + ': ' + scanPieces.lessText(row));
        var item = row.item, m = meaning(row, target, view), problem = row.error || m.problem, failed = !!row.error || !!m.problem && !m.question;
        var maintenance = maintenanceWarning(item);
        var whose = m.ask ? choices(m, look) : null, less = scanPieces.lessText(row);
        var moveAll = m.canMoveAll ? h('button', { type: 'button', class: look.btn + ' w-100 my-1', 'data-act': 'moveall' },
            row.moveAll ? t('Keep usual place {0}', item.location) : t('Move all pieces to {0} instead', target!.place!.name)) : null;
        var quantity = !hasQuantity(row, m) ? null : h('div', { class: 'd-flex align-items-center gap-2 mt-1' },
            h('button', { type: 'button', class: look.btn + ' px-4', 'data-act': 'minus', 'aria-label': '−' }, '−'),
            h('input', { type: 'number', min: '1', class: look.input + ' text-center', style: 'max-width:7rem', value: typeof row.typed === 'string' ? row.typed : String(row.quantity), 'data-qty': true, readonly: locked, 'aria-label': t('Quantity') }),
            h('button', { type: 'button', class: look.btn + ' px-4', 'data-act': 'plus', 'aria-label': '+' }, '+'));
        // A piece can be the machine that is filled instead (#11, modules/machines/js/install.ts). In Parts (#462) also after a booking, where that is asked
        var into = !locked && (!view || view === 'install') && (m.isNext || !(target && target.machine)) && window.partsInto && partsInto!.fits(item)
            ? h('button', { type: 'button', class: look.btn + ' w-100 mt-1', 'data-act': 'into' }, icon('bi-pc-display me-1'), view ? t('This is the device') : partsInto!.text()) : null;
        var part = into && m.isNext ? h('button', { type: 'button', class: look.btn + ' w-100 mt-1 text-wrap', 'data-act': 'part' }, icon('bi-box-arrow-in-down-right me-1'), t('Install {0} in {1}', scanPieces.title(item), target!.machine!.text)) : null;
        // In a view the card stands over the list, for all that is not done in it
        var details = !locked && view ? h('button', { type: 'button', class: 'btn btn-link p-0', 'data-act': 'details', 'aria-label': t('Details') + ': ' + scanPieces.title(item) }, t('Details')) : null;
        // Check In and Take Out: whether this row needs a check, which nothing but a press changes. Without any check place there is no such question
        // It waits for the answer about a seal (#460), and what has a broken one always needs it
        var isFixed = !!m.seal && m.seal.isIntact !== true;
        var checks = scanPieces.isBack(view) && (m.kind === 'check' || m.kind === 'return' && !!target) || m.seal && m.seal.canCheck ? h('div', { class: 'scan-row-do' }, h('button', { type: 'button', disabled: isFixed, class: m.kind === 'check' ? look.chosen || look.btn : look.btn, 'data-act': 'check',
            'aria-pressed': String(m.kind === 'check'), 'aria-label': t('Needs a check') + ': ' + scanPieces.title(item) }, icon((m.kind === 'check' ? 'bi-check-square' : 'bi-square') + ' me-1'), t('Needs a check'))) : null;
        var colour = failed ? ' border-danger bg-danger-subtle' : problem ? ' border-warning bg-warning-subtle' : '';
        return h('div', { class: 'border rounded-3 p-2 mb-2' + colour, 'data-i': i },
            h('div', { class: 'd-flex align-items-start gap-2' },
                h('div', { class: 'flex-grow-1 text-break' },
                    h('div', { class: 'fw-semibold fs-5 lh-sm' }, item.name),
                    h('div', { class: 'text-muted small' }, [item.unit && 'S/N ' + item.unit.serialNumber, item.sku, placeText(item.unit || item)].filter(Boolean).join(' · ')), conditionNode(item.unit)),
                h('button', { type: 'button', class: look.remove, 'data-act': 'remove', title: t('Remove'), 'aria-label': t('Remove {0} from the list', scanPieces.title(item)) }, icon('bi-x-lg'))),
            item.scanWarning ? h('div', { class: 'alert alert-warning py-1 px-2 my-1' }, icon('bi-exclamation-triangle-fill me-1'), item.scanWarning) : null,
            maintenance ? h('div', { class: 'alert ' + maintenance.cls + ' py-1 px-2 my-1' }, icon('bi-tools me-1'), maintenance.text) : null,
            h('div', { class: 'fw-semibold ' + (failed ? 'text-danger' : problem ? 'text-warning-emphasis' : 'text-primary-emphasis'), 'data-meaning': true }, problem || m.text),
            problem && m.text && (scanPieces.isBack(view) || m.seal) ? h('div', { class: 'text-muted small', 'data-held': true }, m.text) : null,
            less ? h('div', { class: 'text-muted small', 'data-less': true }, less) : null, whose, window.scanSeal ? scanSeal!.node(row, m, look) : null, moveAll, quantity, checks, part, into, details);
    }

    // A row scanned once more, shown for a moment
    function flash(node: HTMLElement): void {
        node.setAttribute('data-again', '');
        node.style.boxShadow = '0 0 0 .3rem rgba(var(--bs-primary-rgb), .45)';
        setTimeout(function () { node.style.boxShadow = ''; node.removeAttribute('data-again'); }, 1500);
    }

    // The request id: the same list sent again, after a double tap or a lost answer, is booked once
    function newId() {
        var bytes = new Uint8Array(16);
        if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
        else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    }

    window.scanListCore = { MAX: MAX, DAYS: DAYS, PREFIX: PREFIX, keeping: keeping, meaning: meaning, count: count, buttonText: buttonText, isOpen: isOpen, doneText: doneText,
        request: request, requests: requests, openText: openText, h: h, icon: icon, isCounted: isCounted, rowNode: rowNode, choices: choices, flash: flash, newId: newId, setQuantity: setQuantity, settle: settle,
        groupsOf: groupsOf, named: named, notAside: notAside, whose: whose, free: free, fromShelf: fromShelf, tooMany: tooMany, takesShelf: takesShelf };
}());
