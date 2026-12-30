// Pieces in check (#9): a check place has them instead of a person until somebody releases them. The texts for them, on every
// page that shows checkouts.
// A location can be inside another one (#23). Where a person reads where something is, all of them are named, as in
// place-tree.ts: "Box 3, on Box 7, on Shelf A". at: { location, locationIn } of an answer, an item or one piece; '' for none.
window.placeText = function (at) {
    return !at.location ? '' : [at.location].concat(at.locationIn || []).reduceRight(function (outer, inner) { return t('{0}, on {1}', inner, outer); });
};
// The check place a record is at, with the places that is in; '' when it is gone
window.checkPlace = function (record) { return placeText({ location: record.check!.name, locationIn: record.check!.locationIn }); };
// Who has the pieces of a checkout, and what the button beside it says. What was set aside in a prepared order (#454) keeps only its number once it left that
window.holderText = function (record) {
    if (record.installed) return whereText(record);
    if (!record.check) return record.checkedOutBy;
    if (record.check.order) return orderText(record.check.order);
    var past = record.check.name ? null : /^Prepared order (\d{1,10})$/.exec(record.checkedOutBy);
    return past ? t('Prepared order {0}', past[1]!) : record.check.name ? t('In check: {0}', checkPlace(record)) : t('In check');
};
window.returnText = function (record) { return record.mustCheck ? t('Return, into check') : record.installed ? t('Take Out') : record.check ? t('OK, back to stock') : t('Check In'); };
// ── Prepared orders (#454) ── What is set aside in one is booked only there: every card says in which one it is and has a way to it instead of its buttons
window.orderText = function (order) {
    return order.location ? t('In prepared order {0} for {1}, {2}', order.id, order.name, order.location) : t('In prepared order {0} for {1}', order.id, order.name);
};
window.orderLink = function (order, look) {
    return '<a class="' + look + '" href="/Orders?open=' + order.id + '" data-order="' + order.id + '"><i class="bi bi-bag-check me-1" aria-hidden="true"></i>' + t('Open prepared order') + '</a>';
};
// How much of an item is set aside in all of them, and the lines of a consumable, one for each: it has no checkouts that could name them
window.asideCount = function (item) { return (item.prepared || 0) + (item.setAside || []).reduce(function (sum, held) { return sum + held.quantity; }, 0); };
window.asideLines = function (item, look) {
    return (item.setAside || []).map(function (held) {
        return '<div class="col-12 w-100 d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2 text-break" data-aside="' + held.order.id + '"><span>' +
            escHtml(t('Set aside: {0} in prepared order {1} for {2}', held.quantity, held.order.id, held.order.name)) + '</span>' + orderLink(held.order, look) + '</div>';
    }).join('');
};
// What is with people, without the pieces in check, in machines (#11) and in prepared orders, and the lines under the numbers that name those.
window.outCount = function (item) { return item.checkedOutCount - (item.inCheck || 0) - (item.installed || 0) - (item.prepared || 0); };
window.checkLine = function (item) {
    return (item.inCheck ? '<div class="col-12 w-100 text-muted small" data-in-check>' + t('In check: {0}', item.inCheck) + '</div>' : '') +
        (item.prepared ? '<div class="col-12 w-100 text-muted small" data-prepared>' + t('Set aside: {0}', item.prepared) + '</div>' : '') +
        (item.installed ? '<div class="col-12 w-100 text-muted small" data-installed>' + t('Installed: {0}', item.installed) + '</div>' : '');
};

// What the Terminal and the scan window show for a scanned location label: its name, what is in it (a check place: what is in
// check there), and the offer to move the item that was scanned before, to put it into check or to release it. `item` can be null.
// A piece with a serial number (item.unit, #10) moves alone, and pieces with their own shelf here are listed by their number.
// look: the classes of the buttons. on.open(id, unit): an item of the list was chosen, or one piece of it. on.moved(message): done; without a message the item
// was moved. on.failed(message): not done. on.scans: "Scan several" of the page (scan-several.js), if it has it.
// on.box: the location scanned directly before, for the offer to put it here, and what that offer and the list of boxes need (box-card.js).
window.showLocationCard = function (box, location, item, look, on) {
    var unit = item && item.unit, place = unit ? unit.location : item && item.location, isPart = !!unit && unit.state === 'installed', isOpen = !!unit && !!unit.canBe;
    var isHere = item && !isPart && !isOpen && !location.check && place === location.name, isOut = unit ? unit.state === 'out' : item && outCount(item) > 0;
    var isIn = unit ? isPart : item && item.installed! > 0, isAside = !!unit && !!unit.record && !!unit.record.check && !!unit.record.check.order;
    var name = item && escHtml(unit ? item.name + ' (' + serialText(item) + ')' : item.name);
    var offer = '';
    if (isHere) {
        offer = '<div class="alert alert-info py-2 px-3 mb-3">' + t('{0} is already here.', name) + '</div>';
    } else if (item && location.canMove && !location.check && !isOpen && !isAside && !(unit && unit.state === 'removed') && !(isPart && place === location.name)) {
        offer = '<div class="alert alert-primary py-2 px-3 mb-3">' +
            '<div><span class="fw-semibold">' + name + '</span> ' +
            '<span class="small">(' + (isPart ? t('now: {0}', escHtml(whereText(unit!.record!))) : place ? t('now: {0}', escHtml(placeText(unit || item))) : t('no location yet')) + ')</span></div>' +
            (isIn ? '<div class="small">' + t('This changes its usual place. What is checked out or installed stays where it is.') + '</div>' :
                isOut ? '<div class="small">' + t('This changes its usual place. What is checked out stays checked out.') + '</div>' : '') +
            '<button type="button" class="' + look.move + ' mt-2" data-move><i class="bi bi-geo-alt me-1"></i>' +
            t('Move to {0}', escHtml(location.name)) + '</button></div>';
    }
    // What is only here with single pieces comes after the others, each piece on its own
    var single = location.check ? [] : location.contents.filter(function (r) { return r.pieces && r.location !== location.name; });
    var home = location.contents.filter(function (r) { return single.indexOf(r) < 0; });
    var pieces = ([] as LocationPiece[]).concat.apply([], single.map(function (r) { return r.pieces!.map(function (piece) { return { id: r.id, name: r.name, unit: piece }; }); }));
    var pieceRows = pieces.map(function (r, i) {
        return '<button type="button" class="' + look.row + '" data-piece="' + i + '"><span class="fw-semibold">' + escHtml(r.name) + '</span><span class="ms-2">' + escHtml(serialText(r)) + '</span>' + conditionHtml(r.unit) +
            (r.unit.installed ? '<span class="text-muted ms-2">' + escHtml(whereText(r.unit)) + '</span>' : '') + '</button>';
    }).join('');
    var rows = home.map(function (r) {
        return '<button type="button" class="' + look.row + '" data-item="' + r.id + '">' +
            '<span class="fw-semibold">' + escHtml(r.name) + '</span>' + (r.pieces ? '<span class="ms-2">' + r.pieces.map(function (piece) { return escHtml(serialText({ unit: piece }) + (piece.installed ? ' (' + whereText(piece) + ')' : '')) + conditionHtml(piece); }).join(', ') + '</span>' : '') + (location.check ? '<span class="badge bg-info text-dark ms-2">×' + r.inCheck + '</span></button>' :
            '<span class="badge bg-' + (r.availableQuantity > 0 ? 'success' : 'secondary') + ' ms-2">' + t('{0} avail', r.availableQuantity) + '</span></button>');
    }).join('');
    var n = home.length, orders = location.orders || [];
    var orderRows = orders.map(function (order) {
        return '<a class="' + look.row + ' d-flex flex-wrap justify-content-start align-items-center column-gap-3 row-gap-0 py-2 text-wrap text-break" href="/Orders?open=' + order.id + '" data-order="' + order.id + '"><span class="fw-semibold">' + t('Prepared order {0}', order.id) + '</span><span>' + escHtml(order.name) + '</span>' +
            '<span>' + tn(order.pieces, '{0} piece', '{0} pieces') + '</span><span class="text-muted">' + t('Review on') + ' ' + new Date(order.reviewOn + 'T00:00:00').toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) + '</span></a>';
    }).join('');
    var heading = location.check ? (n ? tn(n, '{0} item is in check here:', '{0} items are in check here:') : orders.length ? '' : t('Nothing is in check here.'))
        : n ? tn(n, '{0} item has its place here:', '{0} items have their place here:') : pieces.length || location.boxes || orders.length ? '' : t('Nothing has its place here.');
    var inside = location.inside && placeText({ location: location.inside[0]!.name, locationIn: location.inside.slice(1).map(function (place) { return place.name; }) });

    box.classList.add('text-break');
    box.innerHTML = '<div class="' + look.title + (inside ? '' : ' mb-2') + '"><i class="bi bi-geo-alt text-primary me-1"></i>' + escHtml(location.name) +
        (location.check ? ' <span class="badge bg-info text-dark fs-6">' + t('Check place') + '</span>' : '') + '</div>' +
        (inside ? '<div class="text-muted mb-2" data-inside>' + t('on {0}', escHtml(inside)) + '</div>' : '') +
        offer +
        '<div class="text-muted small mb-1' + (heading ? '' : ' d-none') + '" data-heading>' + heading + '</div>' +
        '<div class="d-grid gap-1">' + rows + '</div>' +
        (pieces.length ? '<div class="text-muted small mb-1' + (n ? ' mt-3' : '') + '">' + t('Single pieces here:') + '</div><div class="d-grid gap-1" data-pieces>' + pieceRows + '</div>' : '') +
        (orders.length ? '<div class="text-muted small mb-1' + (n || pieces.length ? ' mt-3' : '') + '">' + t('Prepared orders here:') + '</div><div class="d-grid gap-1" data-orders>' + orderRows + '</div>' : '');

    box.querySelectorAll<HTMLElement>('[data-item]').forEach(function (button) {
        var held = location.contents.find(function (r) { return r.id === +button.dataset.item!; })!;
        // In check here is just this one piece
        var one = held.pieces && held.pieces.length === 1 && held.inCheck === 1 ? held.pieces[0] : undefined;
        button.addEventListener('click', function () { on.open(held.id, one); });
    });
    box.querySelectorAll<HTMLElement>('[data-piece]').forEach(function (button) {
        button.addEventListener('click', function () { var r = pieces[+button.dataset.piece!]!; on.open(r.id, r.unit); });
    });
    var move = box.querySelector<HTMLButtonElement>('[data-move]');
    if (move) move.addEventListener('click', function () {
        move!.disabled = true;
        apiSend('/api/inventory/move', unit ? { itemId: item!.id, locationId: location.id, unitId: unit.id } : { itemId: item!.id, locationId: location.id })
            .then(function () { on.moved(isPart ? scanPieces!.title(item!) + ': ' + t('Usual place: {0}', location.name) : undefined); }, function (message) { move!.disabled = false; on.failed(message); });
    });
    if (item && location.canMove && (location.check || (unit ? unit.state === 'check' || isOpen : item.inCheck))) box.querySelector('[data-heading]')!.before(checkOffer(location, item, look, on));
    // Its pieces in a machine come out onto this shelf (parts-card.js)
    var parts = item && location.canMove && !location.check ? partsOffer(location, item, look, on) : null;
    if (parts) box.querySelector('[data-heading]')!.before(parts);
    // Below what is offered for the item that was scanned before both labels
    var into = boxOffer(location, look, on, !!box.querySelector('[data-move], [data-check], [data-choose], [data-take]')), boxes = boxList(location, look, on);
    if (into) box.querySelector('[data-heading]')!.before(into);
    if (boxes) box.append(boxes);
};

// The offer for one item on the label of a check place, or on any other label for its pieces in check and for a numbered one that may be out: what a row of "Scan
// several" would do (scan-list-core.js), as one button. Whose pieces are meant is chosen in that list.
function checkOffer(location: LocationFound, item: ItemStatus, look: LocationLook, on: LocationHandlers): HTMLElement {
    var core = scanListCore!, h = core.h, row: ScanRow = { item: item, quantity: 1, recordId: null, moveAll: false, isAlone: true };
    var target = { place: { id: location.id, name: location.name, check: !!location.check } }, m = core.meaning(row, target);
    var offer = h('div', { class: 'alert alert-primary py-2 px-3 mb-3', 'data-check-offer': true },
        h('div', { class: 'fw-semibold' }, scanPieces!.title(item)), m.problem ? h('div', { class: 'small' }, m.problem) : null);

    if (m.record && !m.problem) {
        var requestId = core.newId();    // the same until the quantity changes: a second tap after a lost answer books once
        var field = m.record.quantity > 1 ? h('input', { type: 'number', min: '1', max: String(m.record.quantity), value: '1', class: 'form-control text-center', style: 'max-width:7rem', 'data-check-qty': true }) : null;
        if (field) {
            offer.appendChild(h('label', { class: 'd-flex align-items-center gap-2 mt-2' }, t('Quantity'), field));
            field.addEventListener('change', function () {
                var typed = piecesFrom(field!.value);
                if (typed === null) return;    // said when it is sent
                row.quantity = Math.min(typed, m.record!.quantity);
                field!.value = String(row.quantity);
                requestId = core.newId();
            });
        }
        var send = h('button', { type: 'button', class: look.move + ' mt-2', 'data-check': true }, h('i', { class: 'bi bi-clipboard-check me-1' }), shelfText(item, location, m.text));
        offer.appendChild(send);
        send.addEventListener('click', function () {
            if (field && piecesFrom(field.value) === null) { on.failed(noQuantity()); return; }
            send.disabled = true;
            if (field) field.disabled = true;
            function again() { send.disabled = false; if (field) field.disabled = false; }
            var body = core.request(requestId, [row], target, null);
            sendSealed('/api/scan/move', body, send, scanPieces!.title(item)).then(function (answer) {
                if (answer !== null) on.moved(window.sealAsk?.said(answer) || (location.check ? core.doneText(row.quantity, target) : t('Back in stock.'))); else again();
            }, function (message) { again(); on.failed(message); });
        });
    }
    if (m.ask && on.scans) {
        var choose = h('button', { type: 'button', class: (m.record ? 'btn btn-link w-100' : look.move) + ' mt-2', 'data-choose': true }, t('Choose in the list'));
        offer.appendChild(choose);
        offIfBarred(choose, offer, on.scans);
        choose.addEventListener('click', function () { chooseInList(Promise.resolve(location as FoundLocation), location.name, item, on.scans!); });
    }
    return offer;
}

// While rows of a scan view (#462) wait, a button to the list of everything is off, and says why below it
function offIfBarred(button: HTMLButtonElement, box: HTMLElement, scans: ScanSeveral): void {
    var why = scans.views && scans.views.barred();
    if (!why) return;
    button.disabled = true;
    box.append(scanListCore!.h('div', { class: 'text-muted small' }, why));
}

// Both in "Scan several", where the pieces that are meant can be chosen. location: what the label with this name stands for
function chooseInList(location: Promise<FoundLocation | null>, name: string, item: ItemStatus, scans: ScanSeveral): void {
    if (scans.views && !scans.views.everything()) return;    // rows of another view wait, and it says so
    if (!scans.on()) scans.toggle();
    scans.take(Promise.resolve(item as FoundItem), scanPieces!.title(item), { chosen: true });
    scans.take(location, name, { chosen: true });
}

// What a button to a shelf says that it does. A piece whose seal was opened while it was away (#460) goes into check from there
function shelfText(item: ItemStatus, place: { check?: unknown }, text: string | undefined): string | undefined {
    var unit = item.unit;
    return !place.check && unit && unit.record && unit.seal && unit.seal.mustCheck ? returnText(Object.assign({}, unit.record, { mustCheck: true })) : text;
}

// The button that puts a piece where its condition is kept (#455), for its card (unit-card.js) and its row in the view of an item. A piece on the shelf
// gets another one as with "Move to" on the label of that location. All else is booked as a row of "Scan several" is: a check place takes the piece into
// check, and whoever has it gives it back, also onto any other location, which becomes its shelf. The second line of the button says so, and nothing
// that it does not say is booked: when the piece was handed out since, "From the shelf into check" is refused and a new shelf leaves the loan as it is.
// Only a proposal: every other label can be scanned as ever. null: there is nothing to propose, as the condition has no such location, the piece is there, is lost or in
// a machine or set aside in a prepared order, or cannot be booked. look: the classes of the button.
window.putOffer = function (item, look, on) {
    var unit = item.unit!, has = unit.condition && (unit.conditions || []).find(function (c) { return c.id === unit.condition!.id; }), place = has && has.place;
    if (!place || ['free', 'out', 'check'].indexOf(unit.state) < 0 || unit.record && unit.record.check && unit.record.check.order) return null;
    // There already. One that may be out without a number is not, whatever its shelf is
    if (unit.state === 'check' ? !!unit.record!.check && unit.record!.check.id === place.id : unit.state === 'free' && !unit.canBe && !place.check && unit.location === place.name) return null;
    var core = scanListCore!, h = core.h, row: ScanRow = { item: item, quantity: 1, recordId: null, moveAll: false, isAlone: true };
    var target = { place: { id: place.id, name: place.name, check: !!place.check } }, m = core.meaning(row, target), isMove = m.kind === 'move';
    var isKnown = !m.problem && (isMove || !!m.record), name = place.name, code = 'LOC' + String(place.id).padStart(5, '0');
    // Where it was has to be said first: that is asked in the list, as after a scan of the label
    if (!isKnown && !(m.question && m.ask && on.scans)) return null;
    var body = isKnown && !isMove ? core.request(core.newId(), [row], target, null) : null;    // the same id as long as the button is there: pressed again after a lost answer it books once
    // It was on the shelf, as the button says. Left open (null), the server would end whatever loan the piece has by now
    if (body && !m.record!.id) body.rows[0]!.recordId = 0;
    var why = !isKnown && on.scans!.views ? on.scans!.views.barred() : '';    // rows of a scan view wait (#462)
    var button = h('button', { type: 'button', class: look, 'data-put': isKnown ? 'book' : 'ask', disabled: !!why }, h('span', { class: 'il-put' },
        h('span', { class: 'fw-semibold' }, core.icon('bi-geo-alt me-1'), t('Put at {0}', name)),
        h('span', { class: 'small' }, !isKnown ? why || t('Choose in the list') : isMove ? t('Usual place: {0}', name) : shelfText(item, place, m.text))));
    button.addEventListener('click', function () {
        if (isMove) on.put('/api/inventory/move', { itemId: item.id, locationId: place!.id, unitId: unit.id }, scanPieces!.title(item) + ': ' + t('Usual place: {0}', name), button);
        else if (body) on.put('/api/scan/move', body, core.doneText(1, target), button);
        else chooseInList(findLocation(code), name, item, on.scans!);
    });
    return button;
};
