// "Scan several": items scanned one after the other, one "Where to" for all of them, and one button that books them
// together. Nothing is booked if one row is refused, and that row turns red. Used by the Terminal; the scan window can use
// it the same way (#8).
//
// box: the element for the list. look: the classes of its parts { btn, chosen, remove, input, big, close }.
// on.done(message, kitsBack): booked, the list is empty again. kitsBack: [{ kitId, name }], kits whose parts are all
// back. on.failed(message): nothing was booked, or the list cannot be changed now. on.kit(item): a kit was scanned, it
// cannot be in the list. on.canSend(): optional, false stops the booking. on.scan(code, early, decided): optional, a
// scanner typed a code into one of the fields; the field gets back what it had and the code is looked up like any scan
// (scanKeys.field); decided gives back true if "Where to" was typed over or emptied by hand before. on.person(client):
// optional, the person in "Where to" was changed by hand: the client chosen, or null for a typed name or an empty field.
// on.typed(): optional, each key in it; what it gives back is undone for a scan. on.notice(message): optional, news that
// is not an error. on.twice(message): optional, a piece with a serial number was scanned that is in the list; it counts
// once. options.jobs: with the field for the job number. options.keep: the key under which the bookings on
// their way or without an answer are kept on this device (see keeping).
// options.account, options.name: the account the page is for and its name. Every request about a list names the account;
// the server refuses it (409) when another account signed in on this device meanwhile.
(function () {
    var core = window.scanListCore, MAX = core.MAX, keeping = core.keeping;
    var meaning = core.meaning, count = core.count, buttonText = core.buttonText, doneText = core.doneText, newId = core.newId, h = core.h;
    var pieces = window.scanPieces;    // pieces with a serial number (#10)
    function icon(name) { return h('i', { class: 'bi ' + name }); }

    window.scanList = function (box, look, on, options) {
        var rows = [], drawn = [], target = null, requestId = newId(), sending = false, checking = false;    // drawn: the rows as drawn
        var base = null;        // the client picked for everything: where the list goes when no shelf is set
        var pending = null;     // a booking without an answer: { at, n, target, body }. The list stays as it is until it is sent again or discarded.
        var keepKey = options && options.keep || null, kept = null;    // the booking kept on this device
        var account = options && options.account || '', accountName = options && options.name || '';
        var reopened = false;   // the open booking is from an earlier page
        var heard = null;       // what another tab learned about the open booking while this page asked about it itself
        var refused = null;     // why the last booking was refused, under the button
        var emptied = null, emptiedTimer = null;    // the rows before "Empty the list", for a short while
        var again = null;       // the row scanned once more, shown for a moment
        // Why the list cannot be changed now, or '' when it can. Nothing is dropped without saying so.
        function busy() {
            return checking ? t('Checking whether the booking was saved. Wait a moment.')
                : sending ? t('A booking is being sent. Wait a moment.')
                : pending ? t('The open booking has to be sent again or discarded first.') : '';
        }
        // The same for a scan, which is not kept
        function busyScan() {
            return checking ? t('Checking whether the booking was saved. Scan it again afterwards.')
                : sending ? t('A booking is being sent. Scan it again afterwards.')
                : pending ? t('The open booking has to be sent again or discarded first. Scan it again afterwards.') : '';
        }

        var countBadge = h('span', { class: 'badge bg-secondary' }, '0');
        var empty = h('div', { class: 'text-muted mb-2' }, t('Scan items one after the other. They are booked together.'));
        var undoBox = h('div', { class: 'alert alert-secondary d-flex align-items-center justify-content-between gap-2 py-2 px-3 d-none', role: 'status' },
            h('span', null, t('The list was emptied.')), h('button', { type: 'button', class: look.btn + ' px-3', 'data-act': 'undo' }, t('Undo')));
        var rowsBox = h('div');
        var placeName = h('div', { class: 'flex-grow-1 text-break' }), placeIcon = icon('bi-geo-alt-fill');    // a shelf, or a machine (#11)
        var placeBar = h('div', { class: 'alert alert-primary d-flex align-items-center gap-2 py-2 px-3 fs-5 d-none' }, placeIcon, placeName,
            h('button', { type: 'button', class: look.close, 'data-act': 'unplace', title: t('Remove'), 'aria-label': t('Remove') }, icon('bi-x-lg')));
        var who = h('input', { type: 'text', class: look.input, placeholder: t('Name, customer number or shelf label…'), 'aria-label': t('Where to'), autocomplete: 'off' });
        var whoId = h('input', { type: 'hidden' });
        var found = h('div', { class: 'client-list d-none' });
        var personBox = h('div', { class: 'position-relative mb-2' }, who, whoId, found);
        var job = options && options.jobs
            ? h('input', { type: 'text', class: look.input + ' mb-2', maxlength: '50', placeholder: t('Job number (optional)'), 'aria-label': t('Job number'), autocomplete: 'off' })
            : null;
        var label = h('span', { class: 'text-break' });
        var sendButton = h('button', { type: 'button', class: look.big, 'data-act': 'send' }, icon('bi-check2-all me-1'), label);
        var discardButton = h('button', { type: 'button', class: look.remove + ' w-100 mt-2 d-none', 'data-act': 'discard' }, t('Discard'));
        var note = h('div', { class: 'd-none', role: 'status', 'data-note': true });

        box.replaceChildren(
            h('div', { class: 'd-flex align-items-center justify-content-between gap-2 mb-2' },
                h('div', { class: 'fw-semibold fs-5' }, t('Scanned items'), ' ', countBadge),
                h('button', { type: 'button', class: look.btn + ' px-3', 'data-act': 'clear' }, t('Empty the list'))),
            undoBox, empty, rowsBox,
            h('label', { class: 'form-label fs-6 fw-semibold mb-1 mt-2' }, t('Where to')),
            placeBar, personBox, job, sendButton, note, discardButton);

        // A scanner types fast and ends with Enter. In these fields that is a scan, not a name or a job number: the field
        // gets back what it had (scanKeys.field). While a booking is on its way or open, nothing in them changes.
        function catchScans(field, state, putBack, typed, left) {
            return scanKeys.field(field, { scan: on.scan, state: state, left: left, typed: function () { return !busy() && typed(); },
                back: function (before) { if (!busy()) putBack(before); } });
        }
        // "Where to" was changed by hand and on.person has not been told yet: the number of that change, else 0
        var untold = 0, changes = 0;
        var whoScans = catchScans(who, function () { return { value: who.value, target: target, id: whoId.value, untold: untold }; }, function (before) {
            whoField.close();
            who.value = before.value;
            whoId.value = before.id;
            setTarget(before.target, true);
            untold = before.untold;
        }, function () {
            var undo = on.typed && on.typed(), before = untold, mine = ++changes;
            setTarget(who.value.trim() ? { person: who.value.trim(), clientId: null } : null, true);
            untold = mine;
            // Also when the field is not put back, as a shelf was set meanwhile; not over a later change by hand
            return function () { if (undo) undo(); if (untold === mine) untold = before; };
        }, function () { var was = !!untold && !whoId.value && !busy(); untold = 0; return was; });
        if (job) catchScans(job, function () { return { value: job.value }; }, function (before) { job.value = before.value; changed(); }, changed);

        // A shelf label typed or scanned into the field is a shelf, not the name of a client to create
        who.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || !isLocationLabel(who.value)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (busy()) { on.failed(busy()); return; }
            findLocation(who.value.trim()).then(function (location) {
                if (location) { list.setPlace(location); who.blur(); } else on.failed(t('This location no longer exists.'));
            }).catch(on.failed);
        });
        var whoField = clientField(who, whoId, found, {
            // Chosen: the cursor leaves the field, so that the next scan is not typed into it
            chosen: function (client) {
                setTarget({ person: client.displayName, clientId: client.id });
                who.blur();
                if (on.person) on.person(client);
            },
            failed: on.failed
        });
        // Typed over or emptied: no client is picked any more. Left by a scan whose first keys are still in it: decided()
        // of on.scan tells it, once those keys are out.
        who.addEventListener('change', function () { if (!busy() && !whoId.value && !whoScans.undecided() && on.person) on.person(null); });
        // A choice is taken on mousedown, before the field loses the cursor. Afterwards the matches must not cover the button.
        who.addEventListener('blur', function () {
            found.classList.add('d-none');
            if (!whoScans.undecided()) untold = 0;
        });
        // While a booking is on its way or open, typing changes nothing; say why
        box.addEventListener('keydown', function (e) {
            if (busy() && e.target.matches('input') && e.key && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) on.failed(busy());
        });

        box.addEventListener('click', function (e) {
            var button = e.target.closest('[data-act]');
            if (!button || button.disabled) return;
            var at = button.closest('[data-i]'), row = at ? rows[+at.dataset.i] : null;
            if (button.dataset.act === 'send') { send(); return; }
            if (button.dataset.act === 'discard') { discard(); return; }
            if (busy()) { on.failed(busy()); return; }
            switch (button.dataset.act) {
                case 'unplace': setTarget(base); return;
                case 'clear': emptyList(); return;
                case 'undo': undo(); return;
                case 'remove': rows.splice(rows.indexOf(row), 1); break;
                case 'minus': core.setQuantity(row, row.quantity - 1); break;
                case 'plus': row.quantity++; break;
                case 'whose': row.recordId = +button.dataset.record; break;
                case 'moveall': row.moveAll = !row.moveAll; break;
                default: return;
            }
            changed();
        });
        box.addEventListener('change', function (e) {
            if (!e.target.matches('[data-qty]') || busy() || e.target.hasAttribute('data-settled')) return;
            core.setQuantity(drawn[+e.target.closest('[data-i]').dataset.i], e.target.value);
            changed();
        });

        // A reload or leaving the page would lose the list, unless it is kept on the device. Signing out here forgets every
        // booking the device keeps for the account, also those of other tabs, so it asks first.
        window.addEventListener('beforeunload', function (e) {
            var out = !!(window.signingOut && window.signingOut());
            var lost = (rows.length || pending) && (out || !(kept && keeping.has(keepKey, kept.body.requestId)));
            if (!lost && !(out && keepKey && keeping.size(keepKey))) return;
            e.preventDefault();
            e.returnValue = '';
        });

        // Another tab of the account learned what became of the open booking: this copy goes, so that it is not booked
        // twice. A request of this page about it that is on its way answers for itself.
        window.addEventListener('storage', function (e) {
            var news = pending && keepKey && e.key === keepKey ? keeping.heard(e.newValue, pending.body.requestId) : null;
            if (news && (sending || checking)) heard = news;
            else if (news) dropped(news);
        });

        // typing: the field already shows what was typed
        function setTarget(next, typing) {
            target = next;
            var machine = target && target.machine, place = target && target.place || machine;
            placeBar.classList.toggle('d-none', !place);
            personBox.classList.toggle('d-none', !!place);
            placeIcon.className = machine ? 'bi bi-pc-display' : 'bi bi-geo-alt-fill';
            placeName.textContent = machine ? scanMachines.title(machine) : place ? place.name : '';
            if (!typing) {
                who.value = target && target.person ? target.person : '';
                whoId.value = target && target.clientId ? target.clientId : '';    // a client stays a client when a scan is put back
            }
            changed();
        }

        // Every change makes it another request. Nothing changes while a request has no answer, so sending it again is the same.
        function changed() {
            requestId = newId();
            refused = null;
            rows.forEach(function (row) { row.error = null; if (!row.recordId && !core.takesShelf(row, target)) row.recordId = null; });
            draw();
        }

        // lasting: the undo stays until the next scan, for a tab that is not looked at
        function emptyList(lasting) {
            if (!rows.length) return;
            emptied = rows;
            rows = [];
            clearTimeout(emptiedTimer);
            if (!lasting) emptiedTimer = setTimeout(function () { emptied = null; draw(); }, 10000);
            changed();
        }

        // Booked, discarded or refused in another tab: sent, the list is empty again; otherwise it can be brought back
        function dropped(news) {
            pending = null;
            kept = null;
            reopened = false;
            heard = null;
            if (news.news === 'booked') {
                rows = [];
                if (job) job.value = '';
                setTarget(base);
            } else emptyList(true);
            draw();
            (on.notice || on.failed)(news.news === 'booked' ? t('This list was sent in another tab.')
                : news.news === 'discarded' ? t('This list was discarded in another tab.') : t('This list was refused in another tab: {0}', news.reason));
        }

        function undo() {
            if (!emptied) return;
            rows = emptied;
            emptied = null;
            clearTimeout(emptiedTimer);
            changed();
        }

        // The server is asked first. Saved: as after an answer. Not saved: the list can be changed again, and sending it
        // books it. No answer: it stays open.
        function discard() {
            if (!pending || sending || checking) return;
            var booking = pending;
            checking = true;
            draw();
            apiFetch('/api/scan/move/' + encodeURIComponent(booking.body.requestId), { headers: accountHeader() })
                .then(refuseOtherAccount).then(throwIfFailed)
                .then(function (r) { return r.json(); })
                .then(function (answer) {
                    checking = false;
                    if (answer && answer.booked) { finish(booking, answer.result, t('The booking had been saved after all.') + ' '); return; }
                    // Not booked, and the server will not book it any more. Another tab may have said so first: then it is its list.
                    var news = heard;
                    pending = null;
                    unkeep(booking, 'discarded');
                    if (news) { dropped(news); return; }
                    (on.notice || on.failed)(t('Not saved. The list can be changed again.'));
                    // Show what is out now, in case something changed meanwhile
                    rows.forEach(function (row) {
                        itemStatus(row.item.id, row.item.unit).then(function (item) {
                            if (!item || rows.indexOf(row) < 0) return;
                            row.item = item;
                            draw();
                        }).catch(function () {});
                    });
                    changed();
                })
                .catch(function (e) {
                    checking = false;
                    if (heard) { dropped(heard); return; }    // another tab knows meanwhile
                    draw();
                    on.failed(e === signedOut() ? t('Signed out. Sign in again in a new tab; the list stays here.')
                        : e === otherAccount() ? e
                        : t('Whether the booking was saved cannot be checked now, so the list stays locked. {0}', typeof e === 'string' ? e : t('Action failed.')));
                });
        }

        // Booked: the list is empty again
        function finish(booking, result, before) {
            pending = null;
            unkeep(booking, 'booked');
            rows = [];
            if (job) job.value = '';
            // Like the card of one item: the next list is for someone or somewhere new, unless the page sets it again
            setTarget(null);
            on.done((before || '') + doneText(booking.n, booking.target), result && result.kitsBack || []);
        }

        function draw() {
            empty.classList.toggle('d-none', rows.length > 0 || !!emptied);
            undoBox.classList.toggle('d-none', !emptied);
            // The last scan on top, where it is seen. A quantity still being typed is kept.
            core.settle(rowsBox, drawn, !!busy());
            pieces.lower(rows, target);
            countBadge.textContent = rows.filter(isCounted).length;
            drawn = rows.slice();
            rowsBox.replaceChildren.apply(rowsBox, rows.map(rowNode).reverse());
            rowsBox.classList.toggle('opacity-75', !!busy());
            label.textContent = pending ? t('Send again') : buttonText(rows, target);
            sendButton.disabled = sending || checking || !pending && (!rows.length || !count(rows, target) || rows.some(function (row) { return !!meaning(row, target).problem; }));
            discardButton.classList.toggle('d-none', !pending);
            discardButton.disabled = sending || checking;
            who.readOnly = !!busy();
            if (job) job.readOnly = !!busy();

            // Under the button, where it was tapped: why nothing was booked, or what to do about the open booking
            note.className = pending ? 'alert alert-warning py-2 px-3 mt-2 mb-0' : refused ? 'text-danger fw-semibold mt-2' : 'd-none';
            note.textContent = pending
                ? (reopened ? t('This booking was still open when the page was closed.') + ' ' : '') + t('No answer from the server. The booking may have been saved. “Send again” books it only once. “Discard” asks the server first: if it was saved, the list is emptied; if not, the list can be changed again.')
                : refused || '';

            if (again) {
                var node = rowsBox.querySelector('[data-i="' + rows.indexOf(again) + '"]');
                again = null;
                if (node) core.flash(node);
            }
        }

        // Not a row that is in the list by serial number altogether: one line says so
        function isCounted(row) { return row.quantity > 0; }
        function rowNode(row, i) {
            if (!isCounted(row)) return h('div', { class: 'text-muted small mb-2', 'data-i': i, 'data-less': true }, row.item.name + ': ' + pieces.lessText(row));
            var item = row.item, m = meaning(row, target), problem = row.error || m.problem, failed = !!row.error || !!m.problem && !m.question;
            var maintenance = maintenanceWarning(item);
            var whose = m.ask ? core.choices(m, look) : null, less = pieces.lessText(row);
            var moveAll = m.canMoveAll ? h('button', { type: 'button', class: look.btn + ' w-100 my-1', 'data-act': 'moveall' },
                row.moveAll ? t('Keep usual place {0}', item.location) : t('Move all pieces to {0} instead', target.place.name)) : null;
            var quantity = m.kind === 'move' || m.kind === 'refused' || item.unit ? null : h('div', { class: 'd-flex align-items-center gap-2 mt-1' },
                h('button', { type: 'button', class: look.btn + ' px-4', 'data-act': 'minus', 'aria-label': '−' }, '−'),
                h('input', { type: 'number', min: '1', class: look.input + ' text-center', style: 'max-width:7rem', value: String(row.quantity), 'data-qty': true, readonly: !!busy(), 'aria-label': t('Quantity') }),
                h('button', { type: 'button', class: look.btn + ' px-4', 'data-act': 'plus', 'aria-label': '+' }, '+'));
            var colour = failed ? ' border-danger bg-danger-subtle' : problem ? ' border-warning bg-warning-subtle' : '';
            return h('div', { class: 'border rounded-3 p-2 mb-2' + colour, 'data-i': i },
                h('div', { class: 'd-flex align-items-start gap-2' },
                    h('div', { class: 'flex-grow-1 text-break' },
                        h('div', { class: 'fw-semibold fs-5 lh-sm' }, item.name),
                        h('div', { class: 'text-muted small' }, [item.unit && 'S/N ' + item.unit.serialNumber, item.sku, placeText(item.unit || item)].filter(Boolean).join(' · '))),
                    h('button', { type: 'button', class: look.remove, 'data-act': 'remove', title: t('Remove'), 'aria-label': t('Remove {0} from the list', pieces.title(item)) }, icon('bi-x-lg'))),
                item.scanWarning ? h('div', { class: 'alert alert-warning py-1 px-2 my-1' }, icon('bi-exclamation-triangle-fill me-1'), item.scanWarning) : null,
                maintenance ? h('div', { class: 'alert ' + maintenance.cls + ' py-1 px-2 my-1' }, icon('bi-tools me-1'), maintenance.text) : null,
                h('div', { class: 'fw-semibold ' + (failed ? 'text-danger' : problem ? 'text-warning-emphasis' : 'text-primary-emphasis'), 'data-meaning': true }, problem || m.text),
                less ? h('div', { class: 'text-muted small', 'data-less': true }, less) : null, whose, moveAll, quantity);
        }

        function signedOut() { return t('You have been signed out. Nothing was saved.'); }
        // Another account signed in on this device meanwhile (in another tab): the list is not its own, and stays as it is
        function otherAccount() { return t('This list belongs to another sign-in. Sign in as {0} to send or discard it.', accountName); }
        function accountHeader() { return account ? { 'X-Scan-Account': account } : {}; }
        function refuseOtherAccount(r) { if (r.status === 409) throw otherAccount(); return r; }

        // Known not to have reached the booking: no network, signed out, another account, not allowed
        function savedNothing(message) {
            return message === noConnection() || message === signedOut() || message === otherAccount() || message === t('You do not have permission to do that.');
        }

        function keep(booking) {
            if (!keepKey) return;
            kept = keeping.save(keepKey, { at: booking.at, n: booking.n, target: booking.target, body: booking.body,
                rows: rows.map(function (row) { return { item: row.item, quantity: row.quantity, recordId: row.recordId, moveAll: row.moveAll }; }) }) ? booking : null;
        }

        // news: what became of it, for the other tabs (see keeping.forget)
        function unkeep(booking, news, reason) {
            if (keepKey) keeping.forget(keepKey, booking.body.requestId, news, reason);
            kept = null;
            reopened = false;
            heard = null;
        }

        // at: when it was first sent
        function build() { rows = rows.filter(isCounted); return { at: Date.now(), n: count(rows, target), target: target, body: core.request(requestId, rows, target, job ? job.value.trim() : null) }; }

        function send() {
            if (sending || checking) return;
            // The open booking goes again as it was, with its id: booked at most once
            if (!pending && on.canSend && !on.canSend()) return;
            var booking = pending || build();
            sending = true;
            keep(booking);
            draw();
            apiFetch('/api/scan/move', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, accountHeader()), body: JSON.stringify(booking.body) })
                .then(refuseOtherAccount)
                .then(function (r) {
                    if (r.ok) return r.json();
                    if (r.status !== 400) return throwIfFailed(r).then(function () { throw t('Action failed.'); });
                    return r.text().then(function (text) { throw text.trim() ? JSON.parse(text) : t('This page is out of date. Reload it and try again.'); })
                        .catch(function (e) { throw e instanceof SyntaxError ? { error: t('Something went wrong ({0}).', r.status) } : e; });
                })
                .then(function (result) {
                    sending = false;
                    finish(booking, result);
                })
                .catch(function (e) {
                    sending = false;
                    if (e && typeof e === 'object' && 'error' in e) {
                        // Refused: nothing was saved. The red row is brought into view, the reason is under the button too.
                        pending = null;
                        var row = e.row !== null && e.row !== undefined ? rows[e.row] : null;
                        unkeep(booking, e.discarded ? 'discarded' : row ? 'refused' : null, e.error);
                        if (e.discarded) {
                            // Discarded before (another tab, another device, a Discard whose answer was lost): it may have
                            // been booked as another list, so it is not offered to send again, only to bring back
                            emptyList(true);
                            refused = t('This list was discarded, perhaps in another tab or on another device. Check before scanning it again.');
                            draw();
                            on.failed(refused);
                            return;
                        }
                        if (row) row.error = e.error;
                        // The whole list refused: nothing was saved, so it is a new request
                        else requestId = newId();
                        refused = t('Nothing was saved: {0}', e.error);
                        draw();
                        var node = row && rowsBox.querySelector('[data-i="' + e.row + '"]');
                        if (node) node.scrollIntoView({ block: 'center' });
                        on.failed(refused);
                        return;
                    }
                    var message = typeof e === 'string' ? e : t('Action failed.');
                    // Without an answer the list stays as it is until it is sent again or discarded, so it cannot be booked twice
                    if (!savedNothing(message)) pending = booking;
                    if (pending === booking && heard) { dropped(heard); return; }    // another tab knows meanwhile
                    if (pending !== booking) unkeep(booking);
                    // Sent again: whether the first one was saved is still not known
                    else if (message === signedOut()) message = t('Signed out. Sign in again in a new tab; the list stays here.');
                    draw();
                    on.failed(message);
                });
        }

        var list = {
            // An item with its status. The same item again counts one more; a piece with a serial number is there only once.
            add: function (item, scan) {
                if (busy()) { on.failed(busy()); return false; }
                if (item.itemType === 2) { on.kit(item); return false; }
                core.settle(rowsBox, drawn, false);    // before it counts one more
                emptied = null;
                var row = rows.find(function (r) { return pieces.same(r, item); }), twice = !!row && !!item.unit;
                if (row) {
                    row.item = item;
                    if (!twice) { if (row.less || meaning(row, target).kind !== 'move') row.quantity++; else { row.moved = (row.moved || 0) + 1; if (scan) scan.isIdle = true; } }
                    // On top again, where it is seen
                    rows.splice(rows.indexOf(row), 1);
                    rows.push(row);
                    again = row;
                } else {
                    if (rows.length >= MAX) { on.failed(t('At most {0} items fit in one list. Book these first.', MAX)); return false; }
                    rows.push({ item: item, quantity: 1, recordId: null, moveAll: false, error: null });
                }
                changed();
                if (twice && on.twice) on.twice(t('S/N {0} is already in the list.', item.unit.serialNumber));
                return true;
            },
            // The label with the SKU on the box of a piece that is in the list: it was the same scan, so it counts one less, or
            // nothing if that scan added none (scan: the camera's count of it, as add got it). row.moved: how many such scans the row has, one of them keeps it
            uncount: function (item, scan) {
                var row = rows.find(function (r) { return r.item.id === item.id && !r.item.unit; });
                if (!row || busy()) return;
                if (!scan.isIdle && row.quantity + (row.less || 0) > 1) row.quantity--; else if (row.moved) row.moved--; else rows.splice(rows.indexOf(row), 1);
                changed();
            },
            setPlace: function (location) {
                if (busy()) { on.failed(busy()); return false; }
                setTarget({ place: { id: location.id, name: location.name, check: !!location.check } });
                return true;
            },
            // The client picked for everything: the list goes to them. Released, the list goes nowhere. Removing a shelf
            // goes back to them. keep: only remember them, the list keeps where it goes.
            setClient: function (client, keep) {
                base = client ? { person: client.displayName, clientId: client.id } : null;
                if (busy() || keep) return;
                if (client) setTarget(base);
                else if (target && target.clientId) setTarget(null);
            },
            target: function () { return target; },
            // A promise for when no scan is being typed into "Where to" (scanKeys.field)
            typed: whoScans.ended,
            size: function () { return rows.length; },
            // Why the list cannot be changed now: a booking on its way, or one without an answer that waits to be sent
            // again or discarded. '' when it can. lockedScan: the same for a scan.
            locked: busy,
            lockedScan: busyScan,
            // The oldest booking earlier pages left open on this device: locked again, to be sent again or discarded. Says
            // which were too old to send again (removed) and how many more wait: { text, warning }, or null.
            reopen: function () {
                var open = keepKey && !rows.length && !pending ? keeping.open(keepKey, Date.now()) : null;
                if (!open) return null;
                if (open.booking) {
                    var booking = open.booking;
                    rows = booking.rows.map(function (row) { return { item: row.item, quantity: row.quantity, recordId: row.recordId, moveAll: !!row.moveAll, error: null }; });
                    if (job) job.value = booking.body.jobNumber || '';
                    setTarget(booking.target);
                    kept = pending = { at: booking.at, n: booking.n, target: booking.target, body: booking.body };
                    requestId = booking.body.requestId;
                    reopened = true;
                    draw();
                }
                return core.openText(open);
            }
        };
        draw();
        return list;
    };

    Object.assign(window.scanList, { meaning: meaning, buttonText: buttonText, MAX: MAX });
}());
