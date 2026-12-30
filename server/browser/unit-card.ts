// The card of one piece with a serial number (#10), for the scan window, the Terminal and the view of an item: its number, where
// it belongs, who has it, who had it, and what can be said about it. Built from the status that was asked for with the piece
// (item.unit, itemStatus in site.js). Every page has this file, also that of a Viewer, who has no scan-pieces.js and no buttons.

// What a checkout belongs to of what is agreed with its client (#461), under the name of the module; '' without one, and on a page from before the module was on
window.serviceText = function (record) { return record.service && window.serviceNames ? t('{0}: {1}', serviceNames.one, record.service.name) : ''; };
// The serial number of a checkout, '' without one
window.serialText = function (record) { return record.unit ? 'S/N ' + record.unit.serialNumber : ''; };

// The additional number of a piece (#457) under the name an admin gave it, '' without one. The server sends it only while the module is on. A page
// that was open before that, such as the Terminal, does not know the name yet and says that of the app
window.assetText = function (unit) { return unit && unit.assetNumber ? (window.assetNumberName || t('Inventory number')) + ': ' + unit.assetNumber : ''; };
window.assetHtml = function (unit) { return unit.assetNumber ? ' <span data-asset>' + escHtml(assetText(unit)) + '</span>' : ''; };

// ── The condition of a piece (#455) ── A word an admin or a manager chose, such as "Broken", in the colour chosen for it or that of its name. The server sends it only
// while there is a condition at all, and beside the pieces what they can get (conditions)
window.conditionHtml = function (unit) {
    return unit.condition ? ' <span class="il-condition" data-condition title="' + t('Condition') + '">' + conditionPillHtml(unit.condition) + '</span>' : '';
};

// The button that opens what the piece can get, right behind the element after(), and closes it again. They are buttons and no list to choose from: a code that is
// scanned while such a list has the cursor would choose in it. set(id): one was pressed, null for "No condition". The one the piece has only closes it.
// kept: an element with the note which piece is open, so that a list that is drawn anew shows it again. waiting(): what was chosen last and is not stored yet,
// undefined without such: that is the chosen one of the box and what one more press is compared with, or the old condition, also none, could not be chosen again
function conditionButton(unit: UnitName, conditions: ConditionChoice[], look: { btn: string; choice: string; isIcon?: boolean }, after: () => Element, set: (id: number | null) => void, kept?: HTMLElement, waiting?: () => number | null | undefined): HTMLButtonElement {
    var button = document.createElement('button'), box: HTMLElement | null = null, now = unit.condition ? unit.condition.id : null;
    var words = now === null ? t('Set condition') : t('Change condition');
    button.type = 'button';
    button.className = look.btn;
    button.setAttribute('data-set-condition', '');
    button.innerHTML = '<i class="bi bi-bandaid' + (look.isIcon ? '' : ' me-1') + '" aria-hidden="true"></i>' + (look.isIcon ? '' : escHtml(words));
    if (look.isIcon) { button.title = words; button.setAttribute('aria-label', words + ': ' + serialText({ unit: unit })); }
    function chosen(): number | null { var waits = waiting && waiting(); return waits === undefined ? now : waits; }
    function isKept(): boolean { return !!kept && kept.getAttribute('data-condition-of') === String(unit.id); }
    function show(isOpen: boolean): void {
        button.setAttribute('aria-expanded', String(isOpen));
        if (kept && isOpen) kept.setAttribute('data-condition-of', String(unit.id)); else if (kept && isKept()) kept.removeAttribute('data-condition-of');
        if (box) box.remove();
        box = null;
        if (!isOpen) return;
        var choices: { id: number | null; html: string }[] = conditions.map(function (c) { return { id: c.id, html: conditionPillHtml(c) }; });
        var is = chosen();
        if (now !== null || is !== null) choices.push({ id: null, html: escHtml(t('No condition')) });
        box = document.createElement('div');
        box.className = 'il-conditions';
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', t('Condition') + ': ' + serialText({ unit: unit }));
        box.innerHTML = choices.map(function (choice, i) {
            return '<button type="button" class="' + look.choice + '" data-set="' + i + '" aria-pressed="' + (choice.id === is) + '">' + choice.html + '</button>';
        }).join('');
        box.addEventListener('click', function (e) {
            var pressed = (e.target as Element).closest<HTMLElement>('[data-set]');
            if (!pressed) return;
            var id = choices[+pressed.dataset.set!]!.id;
            if (id === chosen()) { show(false); button.focus(); return; }
            if (kept) kept.removeAttribute('data-condition-of');
            set(id);
            if (!waiting || !box) return;
            show(true);    // with what was chosen: the list is drawn anew only with the answer, and the box is closed then
            if (kept) kept.removeAttribute('data-condition-of');
        });
        after().after(box);
    }
    button.addEventListener('click', function () { show(!box); });
    if (isKept()) show(true); else button.setAttribute('aria-expanded', 'false');
    return button;
}

// The rows of a list of pieces (item-units.js), each with data-piece: its button beside the others
// offer(unit): what is proposed for the row in which a condition was chosen last (putOffer). It stays while the list is drawn anew and goes for good once
// that piece is somewhere else, is with somebody else or has another condition: nothing is proposed twice. list keeps which piece that is, what was chosen, and
// where the piece was when it was proposed (is). It is forgotten when the item is opened anew (emptyView in inventory-detail.js)
function isProposed(list: HTMLElement, unit: UnitRow): boolean {
    var kept = list.getAttribute('data-condition-set'), chosen = kept ? JSON.parse(kept) as { id: number; to: number | null; is?: string } : null;
    if (!chosen || chosen.id !== unit.id) return false;
    var is = JSON.stringify([unit.state, unit.record && unit.record.id, unit.location]), isSet = (unit.condition ? unit.condition.id : null) === chosen.to;
    if (chosen.is === undefined && !isSet) return false;    // read before it was stored: the next list has it
    if (!isSet || chosen.is !== undefined && chosen.is !== is) { list.removeAttribute('data-condition-set'); return false; }
    list.setAttribute('data-condition-set', JSON.stringify({ id: chosen.id, to: chosen.to, is: is }));
    return true;
}
window.conditionRows = function (list, pieces, conditions, set, waiting, offer) {
    if (!conditions) return;
    pieces.forEach(function (unit) {
        var say = list.querySelector('[data-piece="' + unit.id + '"] .il-out-say'), box = say && say.querySelector('.il-out-do');
        if (!say) return;
        if (!box) {
            box = document.createElement('div');
            box.className = 'il-out-do';
            say.append(box);
        }
        box.prepend(conditionButton(unit, conditions, { btn: 'btn il-btn il-btn-sq', choice: 'btn il-btn', isIcon: true }, function () { return say!; }, function (id) {
            set(unit, id, function () { list.setAttribute('data-condition-set', JSON.stringify({ id: unit.id, to: id })); });
        }, list, waiting && function () { return waiting(unit); }));
        var put = offer && isProposed(list, unit) ? offer(unit) : null;
        if (put) say.after(put);
    });
};

// Whether two answers are about the same: the item and, if any, the same piece of it
window.samePiece = function (a, b) {
    return !!a && !!b && a.id === b.id && (a.unit ? a.unit.id : 0) === (b.unit ? b.unit.id : 0);
};

// The item that waits for the client scanned next (unbookedAfter in client-pick.js) once the condition of its piece is set: that is no booking, so it goes
// on waiting, with what the server says about it then. now: that answer, which can still be on its way when the client is scanned
window.unbookedStill = function (before, item, now) {
    return before.then(function (was) { return samePiece(was, item) ? now.then(function (is) { return is || was; }, function () { return was; }) : was; });
};

// Only pieces with a serial number are left on the shelf: the label of the item alone hands out nothing
window.needsSerial = function (item) {
    return !item.unit && !!item.serials && item.serials.withoutNumber < 1 && item.availableQuantity > 0;
};
window.needsSerialText = function (item) { return t('Every available piece of {0} has a serial number. Scan the serial number.', item.name); };

(function () {
    // How a state of a piece is called, as markup
    var STATES: Partial<Record<UnitState, string>> = { free: t('On the shelf'), out: t('Checked Out'), check: t('In check'), lost: t('Lost'),
        installed: '<i class="bi bi-pc-display me-1" aria-hidden="true"></i>' + t('Installed') };

    // A free one can be with others that are out without a number (canBe, unit-places.ts of the server)
    window.unitState = function (unit) { return unit.record && unit.record.check && unit.record.check.order ? t('Prepared') : !unit.canBe ? STATES[unit.state]! : unit.canBe.there ? t('Maybe on the shelf') : t('Not on the shelf'); };
    // Whether a piece can be handed out: it is on the shelf, or may be. A piece that is somewhere else for certain has no form for it
    window.canTake = function (unit) { return unit.state === 'free' && (!unit.canBe || unit.canBe.there); };
    // Why a piece in a machine cannot be handed out, as the server refuses it (unit-write.ts)
    window.installedProblem = function (unit) { return t('S/N {0} is installed in {1}. Take it out first.', unit.serialNumber, unit.record!.installed!.machine); };

    function day(at: string | null): string { return at ? fmtUtc(at, 'date') : ''; }    // imported data may have no day
    function line(parts: string[]): string { return parts.filter(Boolean).map(escHtml).join(' · '); }
    function withJob(record: CheckoutRecord, parts: string[]): string { return line(parts.concat(record.jobNumber ? [t('Job {0}', record.jobNumber)] : [], serviceText(record))); }

    // What is out without a number and can be this piece: each checkout of a person, and one in check for each place or prepared order, the oldest
    function mayBe(item: ItemFigures): CheckoutRecord[] {
        var places: string[] = [];
        return (item.activeCheckouts || []).filter(function (r) { return (!r.unit || r.unit.removed) && scanPieces!.fits(item.unit!, r); })
            .sort(function (a, b) { return Date.parse(a.checkedOutAt) - Date.parse(b.checkedOutAt) || a.id - b.id; })
            .filter(function (r) { var place = r.check && (r.check.order ? 'order ' + r.check.order.id : 'check ' + r.check.id); return !place || places.indexOf(place) < 0 && places.push(place); });
    }

    // A piece that may be on the shelf or out without a number: a checkout is asked for it, unless it says that the piece was on the
    // shelf. askThere puts that answer into the box where it is handed out, saidThere is what the checkout says then
    var THERE = '<label class="d-flex align-items-center gap-2 mt-2"><input type="checkbox" class="form-check-input m-0" data-there>' + t('It was on the shelf') + '</label>';
    window.askThere = function (box, unit) {
        if (unit && unit.canBe && unit.canBe.there && !box.querySelector('[data-there]')) box.insertAdjacentHTML('beforeend', THERE);
    };
    window.saidThere = function (box) { return box.querySelector('[data-there]:checked') ? 0 : null; };

    // can: { book, manage }, what the role may do. look: { btn, risk, set, put, row, off }, the classes of the buttons; set: those for the condition; off: as in write-off.js.
    // on: what they do. With the record they are about, and the buttons it was pressed with: back(record, isLinked): it comes back; isLinked: the record does not name the piece
    // yet; found; link: this lost record is about the piece; lost: only where the card has that button. Without one: condition(id): the piece
    // gets this condition, null for none; writeOff(url, body): it is written off without being lost, as book in write-off.js; put(url, body, said) and scans: as for putOffer (location-card.js); software: changes what is on it (unit-software.js); seal: its seal (unit-seal.js); open(id, unit): a part in it was chosen.
    window.unitCard = function (item, can, look, on) {
        var unit = item.unit!, record = unit.record, records: CheckoutRecord[] = [], box = document.createElement('div');
        function button(act: UnitCardAct, r: CheckoutRecord, text: string, icon?: string, risk?: boolean): string {
            records.push(r);
            return '<button type="button" class="' + (risk ? look.risk : look.btn) + '" data-act="' + act + '" data-at="' + (records.length - 1) + '">' +
                (icon ? '<i class="bi bi-' + icon + ' me-1"></i>' : '') + escHtml(text) + '</button>';
        }
        function row(text: string, buttons: string): string {
            return '<div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2"><div>' + text + '</div>' +
                (buttons ? '<div class="d-flex flex-wrap gap-2 ms-auto">' + buttons + '</div>' : '') + '</div>';
        }

        var parts = ['<div><span class="fw-bold fs-5">' + escHtml(serialText({ unit: unit })) + '</span>' +
            (unit.state === 'removed' ? '' : ' <span class="ms-2" data-state="' + (unit.record && unit.record.check && unit.record.check.order ? 'aside' : unit.state) + '">' + unitState(unit) + '</span>') + '</div>'];
        if (unit.assetNumber) parts.push('<div data-asset>' + escHtml(assetText(unit)) + '</div>');
        if (unit.state === 'removed') parts.push('<div class="mt-1">' + t('This number was removed from the item.') + '</div>');
        else if (unit.state !== 'installed') parts.push('<div class="text-muted" data-place><i class="bi bi-geo-alt me-1"></i>' + escHtml(usualPlace(unit)) + '</div>');

        if (unit.state === 'out' || unit.state === 'check' || unit.state === 'installed')
            parts.push(row('<span data-holder><b>' + escHtml(holderText(record!)) + '</b> <span class="text-muted">' + withJob(record!, [day(record!.checkedOutAt)]) + '</span></span>',
                record!.check && record!.check.order ? orderLink(record!.check.order, look.set) : can.book ? (on.lost && can.manage ? button('lost', record!, t('Mark Lost'), '', true) : '') + button('back', record!, returnText(unit.seal && unit.seal.mustCheck ? Object.assign({}, record!, { mustCheck: true }) : record!), 'box-arrow-in-down') : ''));
        if (unit.condition || unit.conditions && can.book) parts.push('<div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2" data-condition-row><div>' +
            (unit.condition ? t('Condition') + ':' + conditionHtml(unit) : '') + '</div></div>');
        // In a machine: where it belongs comes second, and it cannot be handed out
        if (unit.state === 'installed') {
            if (unit.location) parts.push('<div class="text-muted" data-place><i class="bi bi-geo-alt me-1"></i>' + escHtml(usualPlace(unit)) + '</div>');
            if (can.book) parts.push('<div class="mt-2" data-problem>' + escHtml(installedProblem(unit)) + '</div>');
        }
        if (unit.state === 'lost')
            parts.push(row('<span data-holder><b>' + escHtml(holderText(record!)) + '</b> <span class="text-muted">' +
                withJob(record!, [record!.checkedInAt ? t('lost {0}', day(record!.checkedInAt)) : '']) + '</span></span>',
                can.manage ? button('found', record!, t('Mark Found'), 'check-circle') : '') +
                (can.manage ? '' : '<div class="small text-muted mt-1">' + t('An admin or manager has to mark it as found.') + '</div>'));

        if (unit.state === 'free' && can.book) {
            if (item.availableQuantity < 1) parts.push('<div class="mt-2" data-problem>' + escHtml(scanPieces!.notThere(item)) + '</div>');
            else if (unit.canBe) parts.push('<div class="mt-2" data-problem>' + escHtml(scanPieces!.away(item) || scanPieces!.question(item)) + '</div>', unit.canBe.there ? THERE : '');
            mayBe(item).forEach(function (r) {
                if (r.check && r.check.order) { parts.push('<div data-one>' + row(escHtml(holderText(r)), orderLink(r.check.order, look.set)) + '</div>'); return; }
                parts.push('<div data-one>' + row(escHtml(r.check ? t('It was in check at {0}', checkPlace(r) || '-') : t('This is the one from {0}', r.installed ? machineChoice(r.installed) : r.checkedOutBy)) +
                    ' <span class="text-muted">' + withJob(r, [day(r.checkedOutAt)]) + '</span>', button('link-back', r, returnText(r), 'box-arrow-in-down')) + '</div>');
            });
            var lost = can.manage ? (item.lostCheckouts || []).filter(function (r) { return !r.unit; }) : [];
            if (lost.length) parts.push('<div class="mt-2" data-lost>' + t('This is one of the lost pieces') + '<div class="d-flex flex-wrap gap-2 mt-1">' +
                lost.map(function (r) { return button('link', r, [holderText(r), day(r.checkedInAt)].filter(Boolean).join(' · ')); }).join('') + '</div></div>');
        }

        if (unit.history.length) parts.push('<details class="mt-2"><summary>' + t('Checkout History') + ' (' + unit.history.length + ')</summary>' +
            unit.history.map(function (r) {
                // Written off without being lost: nobody had it on the shelf (#455)
                var who = r.direct ? t('Written off') : holderText(r), about = r.direct ? line([r.checkedOutBy ? holderText(r) : t('On the shelf'), day(r.writtenOffAt)]) : withJob(r, [day(r.checkedOutAt) + ' – ' + day(r.checkedInAt)]);
                return '<div class="small mt-1"><b>' + escHtml(who) + '</b> <span class="text-muted">' + about + '</span></div>';
            }).join('') + '</details>');

        box.className = 'border rounded p-3 mb-3 text-break';
        box.setAttribute('data-unit', String(unit.id));
        box.innerHTML = parts.join('');
        if (unit.inside) {
            var inside = document.createElement('div'), history = box.querySelector('details');
            inside.className = 'mt-3';
            inside.setAttribute('data-parts', '');
            inside.innerHTML = '<div class="fw-semibold mb-1">' + t('Installed parts') + '</div>';
            inside.append(insideList(unit.inside, { row: look.row, open: on.open }));
            if (history) history.before(inside); else box.append(inside);
        }
        if (window.partsInto && partsInto!.fits(item)) {
            var into = partsInto!.button(look.row + ' mt-3', function () { var machine = partsInto!.target(item)!; partsInto!.whenOpen(machine, unit.seal, into!, function () { partsInto!.start(machine); }); }), before = box.querySelector('details');
            if (into && before) before.before(into); else if (into) box.append(into);
        }
        if (unit.conditions && can.book) {
            var its = box.querySelector('[data-condition-row]')!;
            its.append(conditionButton(unit, unit.conditions, { btn: look.set, choice: look.set }, function () { return its; }, on.condition));
            var put = putOffer(item as ItemStatus, look.put, on);
            if (put) its.after(put);
        }
        var seal = window.unitSeal && unitSeal!.card(unit, can.book ? on.seal : null), above = box.querySelector('[data-put]') || box.querySelector('[data-condition-row]'), below = box.querySelector('[data-problem], [data-one], [data-lost], [data-parts], [data-into], details');
        if (seal && above) above.after(seal); else if (seal && below) below.before(seal); else if (seal) box.append(seal);
        var software = window.unitSoftware && unitSoftware!.card(unit, can.book ? on.software : null), late = box.querySelector('details');
        if (software && late) late.before(software); else if (software) box.append(software);
        var off = can.manage && writeOffRow(item, look.off, { book: on.writeOff }), past = box.querySelector('details');
        if (off && past) past.before(off); else if (off) box.append(off);
        box.addEventListener('click', function (e) {
            var pressed = (e.target as Element).closest<HTMLElement>('[data-act]');
            if (!pressed) return;
            var act = pressed.dataset.act as UnitCardAct, r = records[+pressed.dataset.at!]!;
            if (act === 'back' || act === 'link-back') on.back(r, act === 'link-back', pressed.parentElement!); else on[act]!(r, pressed.parentElement!);
        });
        return box;
    };
}());
