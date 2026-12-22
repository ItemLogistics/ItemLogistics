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

    function isBooking(kept) { return !!kept && typeof kept.at === 'number' && !!kept.body && typeof kept.body.requestId === 'string' && Array.isArray(kept.rows); }
    function parse(value) {
        var kept = null;
        try { kept = JSON.parse(value); } catch (e) { return []; }
        return Array.isArray(kept) ? kept : [kept];
    }
    function load(key) {
        try { return parse(localStorage.getItem(key)).filter(isBooking); } catch (e) { return []; }
    }
    // False if the device does not keep it (private window, full)
    function store(key, bookings) {
        try {
            if (bookings.length) localStorage.setItem(key, JSON.stringify(bookings)); else localStorage.removeItem(key);
            return true;
        } catch (e) { return false; }
    }
    function keptKeys() {
        var keys = [];
        try { for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)); } catch (e) { return []; }
        return keys.filter(function (key) { return typeof key === 'string' && key.indexOf(PREFIX) === 0; });
    }

    var keeping = {
        // When the page opens: the oldest booking of the account, to be reopened, how many more wait, and those too old to
        // send again, which are removed. Too old ones of other accounts on this device are removed without being shown.
        open: function (key, now) {
            var fresh = function (kept) { return now - kept.at < AGE; };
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
                try { localStorage.setItem(key, JSON.stringify(left.concat([{ news: news, requestId: requestId, reason: reason || null }]))); } catch (e) { /* not told */ }
                store(key, left);
            } else if (left.length !== all.length) store(key, left);
        },
        // The news about requestId in a new value of the key (from the storage event), or null
        heard: function (value, requestId) {
            return parse(value).filter(function (n) { return !!n && typeof n.news === 'string' && n.requestId === requestId; })[0] || null;
        },
        // Signed out: all of the account
        forgetAll: function (key) {
            try { localStorage.removeItem(key); } catch (e) { /* nothing kept */ }
        }
    };

    // Where the list goes: { place: { id, name } }, { person: name, clientId }, or null for back to the usual place.
    // What a row will do there. text: what it means; problem: why it cannot be booked yet; question: the problem is a question
    // to answer, not an error; ask: the checkouts to choose from.
    function meaning(row, target) {
        var item = row.item, place = target && target.place, person = target && target.person;
        if (item.itemType === 2) return { kind: 'refused', problem: t('{0} is a kit. Open the kit to check it out or return it.', item.name) };
        if (person) {
            if (item.itemType === 1) return { kind: 'out', text: t('Check out to {0}', person),
                problem: row.quantity > item.availableQuantity ? t('Only {0} available. Cannot check out {1}.', item.availableQuantity, row.quantity) : null };
            return { kind: 'use', text: t('Used up for {0}', person),
                problem: row.quantity > item.quantity ? t('Only {0} in stock. Cannot consume {1}.', item.quantity, row.quantity) : null };
        }

        // What is out comes back, also onto a shelf
        var open = item.itemType === 1 ? item.activeCheckouts || [] : [];
        if (open.length) {
            var record = open.find(function (r) { return r.id === row.recordId; }) || (open.length === 1 ? open[0] : null);
            var m = { kind: 'return', record: record, ask: open.length > 1 ? open : null };
            if (!record) { m.problem = t('Several people have it. Whose is it?'); m.question = true; return m; }
            m.text = t('Return from {0}', record.checkedOutBy);
            if (row.quantity > record.quantity) m.problem = t('{0} has only {1} of them.', record.checkedOutBy, record.quantity);
            // The same rule as on the server: pieces in stock keep their place, unless all of them move
            var keeps = !!item.location && item.availableQuantity > 0;
            if (place && item.location !== place.name) {
                m.canMoveAll = keeps;
                m.text = row.moveAll && keeps ? t('Return from {0}. All pieces move to {1}', record.checkedOutBy, place.name)
                    : keeps ? t('Return from {0}. Usual place stays {1}', record.checkedOutBy, item.location)
                    : t('Return from {0}. Usual place becomes {1}', record.checkedOutBy, place.name);
            }
            return m;
        }
        if (place) {
            var here = item.location === place.name;
            return { kind: 'move', here: here, text: here ? t('{0} is already here.', item.name) : tn(item.quantity, 'Moves {0} piece', 'Moves all {0}') };
        }
        return { kind: 'missing', problem: t('Not checked out. Scan a shelf or enter who gets it.'), question: true };
    }

    // A move counts once, it takes all pieces. What is already there does not move.
    function count(rows, target) {
        return rows.reduce(function (sum, row) {
            var m = meaning(row, target);
            return sum + (m.kind !== 'move' ? row.quantity : m.here ? 0 : 1);
        }, 0);
    }

    function buttonText(rows, target) {
        var n = count(rows, target);
        if (!rows.length) return t('Scan the first item');
        if (target && target.place) return t('Put {0} on {1}', n, target.place.name);
        if (target && target.person) return t('Check out {0} to {1}', n, target.person);
        if (rows.some(function (row) { return meaning(row, target).kind === 'missing'; })) return t('Scan a shelf or enter who gets it');
        return t('Return {0}', n);
    }

    function doneText(n, target) {
        if (target && target.place) return tn(n, '{0} item put on {1}.', '{0} items put on {1}.', target.place.name);
        if (target && target.person) return tn(n, '{0} item checked out to {1}.', '{0} items checked out to {1}.', target.person);
        return tn(n, '{0} item returned.', '{0} items returned.');
    }

    // What is sent: the rows as the server books them
    function request(requestId, rows, target, jobNumber) {
        return {
            requestId: requestId,
            rows: rows.map(function (row) {
                var m = meaning(row, target);
                return { itemId: row.item.id, quantity: m.kind === 'move' ? 1 : row.quantity, recordId: m.record ? m.record.id : null, moveAll: !!row.moveAll };
            }),
            locationId: target && target.place ? target.place.id : null,
            to: target && target.person ? target.person : null,
            clientId: target && target.clientId || null,
            jobNumber: jobNumber
        };
    }

    // What the Terminal says when it opens (keeping.open): the bookings too old to send again, which were removed, and
    // how many more wait. { text, warning }, or null.
    function openText(open) {
        var said = [];
        if (open.old.length) {
            var names = [].concat.apply([], open.old.map(function (kept) { return kept.rows.map(function (row) { return row.item && row.item.name; }); })).filter(Boolean);
            said.push(tn(open.old.length, 'An open booking older than {1} days was removed from this device: {2}. Check whether it was saved.',
                '{0} open bookings older than {1} days were removed from this device: {2}. Check whether they were saved.',
                DAYS, names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '')));
        }
        if (open.more) said.push(tn(open.more, '{0} more open booking is waiting on this device. Send this one again or discard it; the next one opens when the Terminal is opened again.',
            '{0} more open bookings are waiting on this device. Send this one again or discard it; the next one opens when the Terminal is opened again.'));
        return said.length ? { text: said.join(' '), warning: open.old.length > 0 } : null;
    }

    // An element with its attributes and children. Text is set as text, so names cannot become markup.
    function h(tag, attributes) {
        var node = document.createElement(tag);
        Object.keys(attributes || {}).forEach(function (name) {
            var value = attributes[name];
            if (value === null || value === undefined || value === false) return;
            if (name === 'class') node.className = value;
            else node.setAttribute(name, value === true ? '' : value);
        });
        for (var i = 2; i < arguments.length; i++) {
            var child = arguments[i];
            if (child === null || child === undefined || child === '') continue;
            node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
        }
        return node;
    }

    // The quantity typed into a row: at least 1, at most what the server can read (an unreadable one is an empty 400)
    function quantity(value) { return Math.min(Math.max(1, parseInt(value, 10) || 1), 999999999); }

    // A quantity typed into a row of rowsBox and not confirmed yet (no Enter, no Tab) when the rows change or are drawn
    // again, after a scan or the camera: its row (drawn: the rows as drawn) takes it, unless the list is locked, and the
    // field loses the cursor, as when it is left. A scan being typed into it is not part of it, nor a key that came
    // less than 50 ms before, the first of a code (scan-keys.js). Marked, so that the change the browser may report then
    // is not taken again.
    function settle(rowsBox, drawn, locked) {
        var field = document.activeElement;
        if (!field || !field.matches || !field.matches('[data-qty]') || !rowsBox.contains(field)) return;
        var row = drawn[+field.closest('[data-i]').dataset.i];
        var before = field.hasAttribute('data-scan-before') ? field.getAttribute('data-scan-before')
            : window.scanKeys ? scanKeys.before(field, performance.now()) : null;
        var typed = before !== null ? before : field.value;
        if (row && !locked) row.quantity = quantity(typed);
        field.setAttribute('data-settled', '');
        field.blur();
    }

    // The request id: the same list sent again, after a double tap or a lost answer, is booked once
    function newId() {
        var bytes = new Uint8Array(16);
        if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
        else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    }

    window.scanListCore = { MAX: MAX, DAYS: DAYS, PREFIX: PREFIX, keeping: keeping, meaning: meaning, count: count, buttonText: buttonText, doneText: doneText,
        request: request, openText: openText, h: h, newId: newId, quantity: quantity, settle: settle };
}());
