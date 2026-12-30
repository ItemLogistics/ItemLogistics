// "Scan several": items scanned one after the other, one "Where to" for all of them, and one button that books them
// together. Nothing is booked if one row is refused, and that row turns red. Used by the Terminal; the scan window can use
// it the same way (#8). How it is sent, kept on the device and discarded is in scan-sending.js, which comes before this file.
//
// box: the element for the list. look: the classes of its parts { btn, chosen, remove, input, big, close }.
// on.done(message, kitsBack): booked, the list is empty again. kitsBack: [{ kitId, name }], kits whose parts are all
// back. on.failed(message): nothing was booked, or the list cannot be changed now. on.kit(item): a kit was scanned, it
// cannot be in the list. on.canSend(): optional, false stops the booking. on.scan(code, early, decided): optional, a
// scanner typed a code into one of the fields; the field gets back what it had and the code is looked up like any scan
// (scanKeys.field); decided gives back true if "Where to" was typed over or emptied by hand before; into: it was typed there.
// on.into(find, text): text was typed there by hand and Enter pressed; find: as partsInto.numbered gives it (#11). on.person(client):
// optional, the person in "Where to" was changed by hand: the client chosen, or null for a typed name or an empty field.
// on.typed(): optional, each key in it; what it gives back is undone for a scan. on.notice(message): optional, news that
// is not an error. on.twice(message): optional, a piece with a serial number was scanned that is in the list; it counts
// once. options.jobs: with the field for the job number. options.keep: the key under which the bookings on
// their way or without an answer are kept on this device (see keeping in scan-list-core.js).
// What the list is for (#462) is its view: null for everything, as described here, else begin(view) says so while it is empty. Then
// "Where to" is only what that view uses, and a row that does not fit the view any more goes: on.unfit(row). A row has the button
// "Details": on.details(item). on.holds(): true while the list is not to be booked. on.drawn(): after each change. In Check In the target is the check
// place, with what a row is that nobody has answered (aim, answer): on.start() gives the one an empty list begins with. on.outdated(): the server refused
// the list as a whole. All optional.
// options.account, options.name: the account the page is for and its name. Every request about a list names the account;
// the server refuses it (409) when another account signed in on this device meanwhile.
(function () {
    var core = window.scanListCore, MAX = core.MAX;
    var meaning = core.meaning, count = core.count, isCounted = core.isCounted, buttonText = core.buttonText, newId = core.newId, h = core.h, icon = core.icon;
    var pieces = window.scanPieces;    // pieces with a serial number (#10)

    window.scanList = function (box, look, on, options) {
        var rows: ScanRow[] = [], drawn: ScanRow[] = [], target: ScanTarget | null = null, requestId = newId();    // drawn: the rows as drawn
        var base: ScanTarget | null = null;        // the client picked for everything: where the list goes when no shelf is set
        var refused: string | null = null;     // why the last booking was refused, under the button
        var emptied: ScanRow[] | null = null, emptiedTimer: number | null = null;    // the rows before "Empty the list", for a short while
        var again: ScanRow | null = null;       // the row scanned once more, shown for a moment
        var sender = scanSending({ rows: function () { return rows; }, build: build, booked: booked, emptyList: emptyList, fill: fill, anew: anew, refused: refuse, changed: changed, draw: draw, renew: renew }, on, options);
        var view: ScanView | null = null;      // what the list is for (#462); null: everything
        var answer: boolean | null = null;     // Check In: what somebody chose for the rows still to come, true for back in stock
        var busy = sender.busy;    // why the list cannot be changed now, or '' when it can

        var countBadge = h('span', { class: 'badge bg-secondary' }, '0');
        var empty = h('div', { class: 'text-muted mb-2' }, t('Scan items one after the other. They are booked together.'));
        var undoBox = h('div', { class: 'alert alert-secondary d-flex align-items-center justify-content-between gap-2 py-2 px-3 d-none', role: 'status' },
            h('span', null, t('The list was emptied.')), h('button', { type: 'button', class: look.btn + ' px-3', 'data-act': 'undo' }, t('Undo')));
        var rowsBox = h('div');
        var placeName = h('div', { class: 'flex-grow-1 text-break' }), placeIcon = icon('bi-geo-alt-fill');    // a shelf, or a machine (#11)
        var placeBar = h('div', { class: 'alert alert-primary d-flex align-items-center gap-2 py-2 px-3 fs-5 d-none' }, placeIcon, placeName,
            h('button', { type: 'button', class: look.close, 'data-act': 'unplace', title: t('Remove'), 'aria-label': t('Remove') }, icon('bi-x-lg')));
        var whereTo = h('label', { class: 'form-label fs-6 fw-semibold mb-1 mt-2' }, t('Where to'));
        var who = h('input', { type: 'text', class: look.input, placeholder: t('Name, customer number or shelf label…'), 'aria-label': t('Where to'), autocomplete: 'off' });
        var whoId = h('input', { type: 'hidden' });
        var found = h('div', { class: 'client-list d-none' });
        var personBox = h('div', { class: 'position-relative mb-2' }, who, whoId, found);
        // What is agreed with the client (#461): a list for somebody without an entry has none, and the page without that module neither
        var serviceBox = h('div');
        serviceBox.innerHTML = window.servicePick ? servicePick!.html('scan-list-service', { box: 'mb-2', label: 'form-label fs-6 fw-semibold mb-1', select: look.input.replace('form-control', 'form-select') }) : '';
        var service = serviceBox.querySelector('select');
        var job = options && options.jobs
            ? h('input', { type: 'text', class: look.input + ' mb-2', maxlength: '50', placeholder: t('Job number (optional)'), 'aria-label': t('Job number'), autocomplete: 'off' })
            : null;
        var label = h('span', { class: 'text-break' });
        var sendButton = h('button', { type: 'button', class: look.big, 'data-act': 'send' }, icon('bi-check2-all me-1'), label);
        var discardButton = h('button', { type: 'button', class: look.remove + ' w-100 mt-2 d-none', 'data-act': 'discard' }, t('Discard'));
        var note = h('div', { class: 'd-none', role: 'status', 'data-note': true });

        var head = h('div', { class: 'd-flex align-items-center justify-content-between gap-2 mb-2' },
            h('div', { class: 'fw-semibold fs-5' }, t('Scanned items'), ' ', countBadge),
            h('button', { type: 'button', class: look.btn + ' px-3', 'data-act': 'clear' }, t('Empty the list')));
        box.replaceChildren(
            head, undoBox, empty, rowsBox,
            whereTo, placeBar, personBox, service ? serviceBox : '', job || '', sendButton, note, discardButton);

        // A scanner types fast and ends with Enter. In these fields that is a scan, not a name or a job number: the field
        // gets back what it had (scanKeys.field). While a booking is on its way or open, nothing in them changes.
        function catchScans<State extends { value: string }>(field: HTMLInputElement, state: () => State, putBack: (before: State) => void, typed: () => (() => void) | void, left?: () => boolean) {
            return scanKeys.field(field, { scan: on.scan && function (text, early, decided) { on.scan!(text, early, decided, field === who); }, state: state, left: left, typed: function () { return !busy() && typed(); },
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
        if (job) catchScans(job, function () { return { value: job!.value }; }, function (before) { job!.value = before.value; changed(); }, changed);

        // A shelf label typed or scanned into the field is a shelf, not the name of a client to create
        who.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || !isLocationLabel(who.value)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (busy()) { on.failed(busy()); return; }
            // In a view it is a scan like any other, as only the view knows whether it is used there
            if (view && on.scan) { var text = who.value.trim(); setTarget(null); on.scan(text, '', undefined, false); return; }
            findLocation(who.value.trim()).then(function (location) {
                if (location) { list.setPlace(location); who.blur(); } else on.failed(t('This location no longer exists.'));
            }).catch(on.failed);
        });
        // A machine there (#11), once the module is on: its number typed by hand, and the form for one that is not in the inventory
        var machines = window.machineForm && on.into ? machineForm!.whereTo({ who: who, whoId: whoId, label: whereTo, person: personBox, look: look, into: on.into, byHand: function () { if (on.typed) on.typed(true); }, failed: on.failed, busy: busy, draw: draw,
            target: function () { return target; }, set: function (machine) { list.setMachine(machine); }, search: function () { whoField.search(); },
            rows: function () { return rows; }, send: sendButton, changed: changed, off: function () { return !!view; } }) : null;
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
            if (busy() && (e.target as Element).matches('input') && e.key && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) on.failed(busy());
        });

        box.addEventListener('click', function (e) {
            var button = (e.target as Element).closest<HTMLButtonElement>('[data-act]');
            if (!button || button.disabled) return;
            var at = button.closest<HTMLElement>('[data-i]'), row = at ? rows[+at.dataset.i!] : null;
            if (seals && row && seals.isDouble(row, e)) return;
            if (button.dataset.act === 'send') { sender.send(); return; }
            if (button.dataset.act === 'discard') { sender.discard(); return; }
            if (busy()) { on.failed(busy()); return; }
            switch (button.dataset.act) {
                case 'unplace': setTarget(base); return;
                case 'clear': emptyList(); return;
                case 'undo': undo(); return;
                case 'remove': rows.splice(rows.indexOf(row!), 1); break;
                case 'minus': core.setQuantity(row!, Math.max(1, row!.quantity - 1)); break;
                case 'plus': row!.quantity++; row!.typed = null; break;
                case 'whose': row!.recordId = +button.dataset.record!; break;
                case 'moveall': row!.moveAll = !row!.moveAll; break;
                case 'check': row!.toStock = pieces.toStock(row!, target) === false; break;
                case 'into': list.setMachine(partsInto!.target(row!.item)!); return;
                // It goes into the device that stayed after the booking (#462), and so does what was scanned after it
                case 'part': rows.slice(rows.indexOf(row!)).forEach(function (r) { r.isNext = false; }); break;
                case 'details': if (on.details) on.details(row!.item); return;
                default: if (seals) seals.act(button, row || null, e); return;
            }
            changed();
        });
        box.addEventListener('change', function (e) {
            if (!(e.target as Element).matches('[data-qty]') || busy() || (e.target as Element).hasAttribute('data-settled')) return;
            core.setQuantity(drawn[+(e.target as Element).closest<HTMLElement>('[data-i]')!.dataset.i!]!, (e.target as HTMLInputElement).value);
            changed();
        });

        // The list is another request with another choice
        if (service) servicePick!.add(service, function () { return target && target.clientId || null; }, { field: on.field, changed: changed, scan: on.scan && function (code) { on.scan!(code, '', undefined, false); } });

        // What was sealed (#460): the check place for what comes back with a broken seal. What it does later changes no list that is on its way
        var seals = window.scanSeal ? scanSeal!.list({ box: box, rows: function () { return rows; }, target: function () { return target; }, view: function () { return view; }, draw: draw,
            changed: function () { if (!busy()) changed(); }, renew: function (row, item) { if (!busy()) renew(row, item); },
            remove: function (row) { if (rows.indexOf(row) < 0 || busy()) return; rows.splice(rows.indexOf(row), 1); changed(); }, say: function (message) { (on.notice || on.failed)(message); }, failed: on.failed }) : null;
        if (seals) sendButton.before(seals.box);

        // In Check Out the first thing to say is who gets it, so those fields come before the list, else right after it. In Check In there are none of them, and in Parts
        // only the job number of what is installed: the device has a place of its own there (modules/scan-views/js/scan-parts.ts)
        var arranged: ScanView | null = null;
        function arrange() {
            var label = view === 'out' ? t('Client') : t('Where to'), fields = [machines ? whereTo.parentElement! : whereTo, placeBar, personBox, service && serviceBox, job];
            if (arranged === view) return;
            arranged = view;
            whereTo.textContent = label;
            who.setAttribute('aria-label', label);
            who.setAttribute('placeholder', view === 'out' ? t('Name or customer number…') : t('Name, customer number or shelf label…'));
            if (view) fields.forEach(function (field) { if (field && (view === 'out' || view === 'install' && field === job)) head.before(field); else if (field) field.remove(); });
            else fields.reverse().forEach(function (field) { if (field) rowsBox.after(field); });
        }
        // The view of a list that was kept ends with it when the page has no views (their module was switched off)
        function ends() {
            if (!view || 'scanSwitch' in window || rows.length || emptied) return;
            var wasOut = view === 'out';
            view = null;
            arrange();
            if (!wasOut) setTarget(null);    // its check place or device is not where the next list goes
        }

        // typing: the field already shows what was typed
        function setTarget(next: ScanTarget | null, typing?: boolean) {
            target = next;
            var machine = target && target.machine, place = target && target.place || machine;
            placeBar.classList.toggle('d-none', !place);
            personBox.classList.toggle('d-none', !!place);
            placeIcon.className = machine ? 'bi bi-pc-display' : 'bi bi-geo-alt-fill';
            placeName.textContent = machine ? scanMachines.title(machine) : place ? (place as { name: string }).name : '';
            if (!typing) {
                who.value = target && target.person ? target.person : '';
                whoId.value = target && target.clientId ? target.clientId as /* a field writes it as text */ never : '';    // a client stays a client when a scan is put back
            }
            window.servicePick?.check();
            changed();
        }

        // Every change makes it another request. Nothing changes while a request has no answer, so sending it again is the same.
        function changed() {
            sift();
            ends();
            requestId = newId();
            refused = null;
            rows.forEach(function (row) { row.error = null; delete row.opens; if (!row.recordId && !core.takesShelf(row, target, view)) row.recordId = null; });
            draw();
        }

        // The rows that do not fit the view any more go. One that is only a line under its pieces (isCounted) stays with them
        function sift() {
            if (!view || !on.unfit || busy()) return false;
            var all = rows.length;
            rows = rows.filter(function (row) { return !isCounted(row) || !on.unfit!(row); });
            return rows.length < all;
        }

        // What is known of the item of a row now: another request only when the row does not fit the view any more
        function renew(row: ScanRow, item: ItemStatus) {
            if (rows.indexOf(row) < 0) return;
            if (window.scanSeal) scanSeal!.renewed(row, item);
            row.item = item;
            // It says itself what is to be asked about its seal (#460), but not of a piece that can be one of those that are out without a number
            if (!item.unit || !item.unit.canBe) delete row.sealAsked;
            if (sift()) changed(); else draw();
        }

        // Whether the list could be booked: nothing is missing and no row has a problem
        function isReady() {
            return rows.length > 0 && !(machines && machines.isOpen()) && !core.isOpen(target, view) && count(rows, target, view) > 0 && !rows.some(function (row) { return !!meaning(row, target, view).problem; });
        }

        // lasting: the undo stays until the next scan, for a tab that is not looked at
        function emptyList(lasting?: boolean) {
            if (!rows.length) return;
            emptied = rows;
            rows = [];
            clearTimeout(emptiedTimer!);
            if (!lasting) emptiedTimer = setTimeout(function () { emptied = null; ends(); draw(); }, 10000);
            changed();
        }

        function undo() {
            if (!emptied) return;
            rows = emptied;
            emptied = null;
            clearTimeout(emptiedTimer!);
            answerOpen();
            changed();
        }

        // Check In: the first choice counts for every row that has no answer yet
        function answerOpen() { if (answer !== null) rows.forEach(function (row) { if (row.toStock === undefined) row.toStock = answer!; }); }
        // Where an empty list goes: in Check In and Take Out as the setting says, in Parts into the device that stayed, again after every booking
        function startOf(next: ScanView | null): ScanTarget | null { answer = null; return next && next !== 'out' && on.start ? on.start() : null; }

        function draw() {
            empty.classList.toggle('d-none', rows.length > 0 || !!emptied);
            undoBox.classList.toggle('d-none', !emptied);
            // The last scan on top, where it is seen. A quantity still being typed is kept.
            core.settle(rowsBox, drawn, !!busy());
            pieces.lower(rows, target, view);
            countBadge.textContent = rows.filter(isCounted).length as /* written as text */ never;
            drawn = rows.slice();
            rowsBox.replaceChildren.apply(rowsBox, rows.map(function (row, i) { return core.rowNode(row, i, target, look, !!busy(), view); }).reverse());
            rowsBox.classList.toggle('opacity-75', !!busy());
            label.textContent = sender.isOpen() ? t('Send again') : buttonText(rows, target, view);
            label.className = 'text-break' + (target && target.machine ? ' text-wrap' : '');    // the name of a machine can be long
            if (machines) machines.draw();
            if (seals) seals.draw();
            sendButton.disabled = sender.isOut() || !sender.isOpen() && (!isReady() || !!on.holds && on.holds());
            discardButton.classList.toggle('d-none', !sender.isOpen());
            discardButton.disabled = sender.isOut();
            who.readOnly = !!busy();
            if (job) job.readOnly = !!busy();
            if (service) service.disabled = !!busy();

            // Under the button, where it was tapped: why nothing was booked, or what to do about the open booking
            note.className = sender.isOpen() ? 'alert alert-warning py-2 px-3 mt-2 mb-0' : refused ? 'text-danger fw-semibold mt-2' : 'd-none';
            note.textContent = sender.isOpen()
                ? (sender.isReopened() ? t('This booking was still open when the page was closed.') + ' ' : '') + t('No answer from the server. The booking may have been saved. “Send again” books it only once. “Discard” asks the server first: if it was saved, the list is emptied; if not, the list can be changed again.')
                : refused || '';

            if (again) {
                var node = rowsBox.querySelector<HTMLElement>('[data-i="' + rows.indexOf(again) + '"]');
                again = null;
                if (node) core.flash(node);
            }
            if (on.drawn) on.drawn();
        }

        // at: when it was first sent
        function build(): ScanListBooking { rows = rows.filter(isCounted); return { at: Date.now(), n: count(rows, target, view), target: target, body: core.request(requestId, rows, target, job ? job.value.trim() : null, window.servicePick?.value(service), view) }; }

        // Booked: the list is empty again. back: to the client picked for everything, else it goes nowhere
        function booked(back: boolean) {
            rows = [];
            if (seals) seals.begin();
            if (job) job.value = '';
            setTarget(view && view !== 'out' ? startOf(view) : back ? base : null);
        }

        // A booking of an earlier page: the list as it was sent, and as the same request
        function fill(booking: ScanListBooking, sent: ScanRow[]) {
            rows = sent;
            view = booking.body.view || null;
            arrange();
            if (job) job.value = booking.body.jobNumber || '';
            setTarget(booking.target);
            if (service) servicePick!.set(service, booking.body.serviceId || null);
            if (seals) seals.begin(booking.body.sealPlaceId);
            requestId = booking.body.requestId;
        }

        // The whole list was refused, not one row: nothing was saved, so it is a new request. asks: the machine went to a client meanwhile
        function anew(asks?: boolean) {
            requestId = newId();
            if (asks && target && target.machine) target.machine.asks = true;
            if (on.outdated) on.outdated();
        }

        // Nothing was booked: why, under the button too. at: the row it is about, which is brought into view
        function refuse(why: string, at?: number | null) {
            refused = why;
            draw();
            var node = at === null || at === undefined ? null : rowsBox.querySelector('[data-i="' + at + '"]');
            if (node) node.scrollIntoView({ block: 'center' });
            on.failed(why);
        }

        var list: ScanList = {
            // An item with its status. The same item again counts one more; a piece with a serial number is there only once.
            // from: how many, and which group of it, for a new row
            add: function (item, scan, from) {
                if (busy()) { on.failed(busy()); return false; }
                if (item.itemType === 2) { on.kit(item); return false; }
                core.settle(rowsBox, drawn, false);    // before it counts one more
                emptied = null;
                ends();
                var row = rows.find(function (r) { return pieces.same(r, item); }), twice = !!row && !!item.unit;
                if (row) {
                    // Scanned again it is released from check, once the row has said that it is there (#460)
                    if (row.isReturned) delete row.isReturned; else if (window.scanSeal) scanSeal!.renewed(row, item);
                    row.item = item;
                    delete row.sealAsked;
                    if (!twice) { if (row.less || meaning(row, target, view).kind !== 'move') row.quantity++; else { row.moved = (row.moved || 0) + 1; if (scan) scan.isIdle = true; } }
                    // On top again, where it is seen
                    rows.splice(rows.indexOf(row), 1);
                    rows.push(row);
                    again = row;
                } else {
                    if (rows.length >= MAX) { on.failed(t('At most {0} items fit in one list. Book these first.', MAX)); return false; }
                    // The first piece after a booking can be the next device (#462), until something is there for the one that stayed. The other label of its box is nothing of that
                    var isNext = view === 'install' && !!item.unit && !!target && !!target.machine && !!target.machine.isOffer
                        && rows.every(function (r) { return r.isNext || !isCounted(r) || !r.item.unit && r.item.id === item.id && r.quantity === 1; });
                    rows.push({ item: item, quantity: from ? from.quantity : 1, recordId: from ? from.recordId : null, moveAll: false, error: null, isNext: isNext });
                    answerOpen();
                }
                changed();
                if (twice && on.twice) on.twice(t('S/N {0} is already in the list.', item.unit!.serialNumber));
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
            // What was scanned does not fit the view any more, so its row goes. One that is only a line under its pieces stays
            without: function (item) {
                var all = rows.length;
                rows = rows.filter(function (row) { return !isCounted(row) || !pieces.same(row, item); });
                if (rows.length < all) changed();
            },
            setPlace: function (location) {
                if (view) return false;    // no list for a view goes there
                if (busy()) { on.failed(busy()); return false; }
                setTarget({ place: { id: location.id, name: location.name, check: !!location.check } });
                return true;
            },
            // What was typed into "Where to" by hand is looked up (#11). False if the field shows something else by now. A number of a
            // machine leaves the field, one that nobody has stays there for ask; any other text is looked for among the clients, as without the module
            typedIn: function (text, found) {
                if (!target || target.person !== text || target.clientId) return false;
                if (!found) whoField.search(); else if (!found.unknown) { setTarget(null); who.blur(); }
                return true;
            },
            // The form for a client's machine with this number (isTyped: by hand). False if it cannot be asked for now
            ask: function (number, isTyped) { return !view && !!machines && machines.ask(number, isTyped); },
            has: function (item) { return rows.some(function (row) { return pieces.same(row, item); }); },
            // A machine to be filled (target.machine, scan-machines.js). It is no part of itself, so its own row goes
            setMachine: function (machine) {
                if (view && view !== 'install') return false;
                if (busy()) { on.failed(busy()); return false; }
                if (machine.unitId) rows = pieces.without(rows, machine.unitId, view);
                setTarget({ machine: machine });
                return true;
            },
            // The client picked for everything: the list goes to them. Released, the list goes nowhere. Removing a shelf
            // goes back to them. keep: only remember them, the list keeps where it goes.
            // In a view only in Check Out: whoever is picked stays picked, and is there again then
            setClient: function (client, keep) {
                if (view && view !== 'out') return;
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
            lockedScan: sender.busyScan,
            // The oldest booking earlier pages left open on this device (scan-sending.js)
            reopen: sender.reopen,
            view: function () { return view; },
            // Another view, for an empty list only. Nothing of the one before stays: no place, no name, no job number, and no rows to bring back
            begin: function (next) {
                if (rows.length || busy()) return;
                emptied = null;
                clearTimeout(emptiedTimer!);
                view = next;
                base = null;
                if (job) job.value = '';
                arrange();
                whoField.close();
                setTarget(startOf(next));
            },
            // Check In and Take Out: the check place and what a row without an answer is, and the answer for these rows and those still to come. Install: no device
            aim: function (next) { if (view && view !== 'out' && !busy()) setTarget(next); },
            answer: function (toStock) {
                if (busy()) { on.failed(busy()); return; }
                answer = toStock;
                answerOpen();
                changed();
            },
            answered: function () { return answer; },
            isChecking: function () { return rows.some(function (row) { return isCounted(row) && pieces.toStock(row, target) === false; }); },
            // The rows of this item are read again, as something was done with it on its card
            renew: function (id) {
                rows.forEach(function (row) {
                    if (row.item.id === id) itemStatus(row.item.id, row.item.unit).then(function (item) { if (item && !busy()) { delete row.sealAsked; renew(row, item); } }).catch(function () { /* the row stays as it is, and the server checks it */ });
                });
            },
            count: function () { return count(rows, target, view); },
            isReady: isReady,
            send: sender.send,
            draw: draw
        };
        draw();
        return list;
    } as /* the rest is put on it below */ typeof scanList;

    Object.assign(window.scanList, { meaning: meaning, buttonText: buttonText, MAX: MAX });
}());
