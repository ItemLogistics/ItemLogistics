// The card of one piece with a serial number (#10), for the scan window, the Terminal and the view of an item: its number, where
// it belongs, who has it, who had it, and what can be said about it. Built from the status that was asked for with the piece
// (item.unit, itemStatus in site.js). Every page has this file, also that of a Viewer, who has no scan-pieces.js and no buttons.

// The serial number of a checkout, '' without one
window.serialText = function (record) { return record.unit ? 'S/N ' + record.unit.serialNumber : ''; };

// The additional number of a piece (#457) under the name an admin gave it, '' without one. The server sends it only while the module is on. A page
// that was open before that, such as the Terminal, does not know the name yet and says that of the app
window.assetText = function (unit) { return unit && unit.assetNumber ? (window.assetNumberName || t('Inventory number')) + ': ' + unit.assetNumber : ''; };
window.assetHtml = function (unit) { return unit.assetNumber ? ' <span data-asset>' + escHtml(assetText(unit)) + '</span>' : ''; };

// Whether two answers are about the same: the item and, if any, the same piece of it
window.samePiece = function (a, b) {
    return !!a && !!b && a.id === b.id && (a.unit ? a.unit.id : 0) === (b.unit ? b.unit.id : 0);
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
    window.unitState = function (unit) { return !unit.canBe ? STATES[unit.state]! : unit.canBe.there ? t('Maybe on the shelf') : t('Not on the shelf'); };
    // Whether a piece can be handed out: it is on the shelf, or may be. A piece that is somewhere else for certain has no form for it
    window.canTake = function (unit) { return unit.state === 'free' && (!unit.canBe || unit.canBe.there); };
    // Why a piece in a machine cannot be handed out, as the server refuses it (unit-write.ts)
    window.installedProblem = function (unit) { return t('S/N {0} is installed in {1}. Take it out first.', unit.serialNumber, unit.record!.installed!.machine); };

    function day(at: string | null): string { return at ? fmtUtc(at, 'date') : ''; }    // imported data may have no day
    function line(parts: string[]): string { return parts.filter(Boolean).map(escHtml).join(' · '); }
    function withJob(record: CheckoutRecord, parts: string[]): string { return line(parts.concat(record.jobNumber ? [t('Job {0}', record.jobNumber)] : [])); }

    // What is out without a number and can be this piece: each checkout of a person, and one in check for each place, the oldest
    function mayBe(item: ItemFigures): CheckoutRecord[] {
        var places: (number | null)[] = [];
        return (item.activeCheckouts || []).filter(function (r) { return (!r.unit || r.unit.removed) && scanPieces!.fits(item.unit!, r); })
            .sort(function (a, b) { return Date.parse(a.checkedOutAt) - Date.parse(b.checkedOutAt) || a.id - b.id; })
            .filter(function (r) { return !r.check || places.indexOf(r.check.id) < 0 && places.push(r.check.id); });
    }

    // A piece that may be on the shelf or out without a number: a checkout is asked for it, unless it says that the piece was on the
    // shelf. askThere puts that answer into the box where it is handed out, saidThere is what the checkout says then
    var THERE = '<label class="d-flex align-items-center gap-2 mt-2"><input type="checkbox" class="form-check-input m-0" data-there>' + t('It was on the shelf') + '</label>';
    window.askThere = function (box, unit) {
        if (unit && unit.canBe && unit.canBe.there && !box.querySelector('[data-there]')) box.insertAdjacentHTML('beforeend', THERE);
    };
    window.saidThere = function (box) { return box.querySelector('[data-there]:checked') ? 0 : null; };

    // can: { book, manage }, what the role may do. look: { btn, risk, row }, the classes of the buttons. on: what they do, each with the
    // record it is about: back(record, isLinked): it comes back; isLinked: the record does not name the piece yet; found; link:
    // this lost record is about the piece; lost: only where the card has that button; open(id, unit): a part in it was chosen.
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
            (unit.state === 'removed' ? '' : ' <span class="ms-2" data-state="' + unit.state + '">' + unitState(unit) + '</span>') + '</div>'];
        if (unit.assetNumber) parts.push('<div data-asset>' + escHtml(assetText(unit)) + '</div>');
        if (unit.state === 'removed') parts.push('<div class="mt-1">' + t('This number was removed from the item.') + '</div>');
        else if (unit.state !== 'installed') parts.push('<div class="text-muted" data-place><i class="bi bi-geo-alt me-1"></i>' + escHtml(usualPlace(unit)) + '</div>');

        if (unit.state === 'out' || unit.state === 'check' || unit.state === 'installed')
            parts.push(row('<span data-holder><b>' + escHtml(holderText(record!)) + '</b> <span class="text-muted">' + withJob(record!, [day(record!.checkedOutAt)]) + '</span></span>',
                can.book ? (on.lost && can.manage ? button('lost', record!, t('Mark Lost'), '', true) : '') + button('back', record!, returnText(record!), 'box-arrow-in-down') : ''));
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
                parts.push('<div data-one>' + row(escHtml(r.check ? t('It was in check at {0}', checkPlace(r) || '-') : t('This is the one from {0}', r.installed ? machineChoice(r.installed) : r.checkedOutBy)) +
                    ' <span class="text-muted">' + withJob(r, [day(r.checkedOutAt)]) + '</span>', button('link-back', r, returnText(r), 'box-arrow-in-down')) + '</div>');
            });
            var lost = can.manage ? (item.lostCheckouts || []).filter(function (r) { return !r.unit; }) : [];
            if (lost.length) parts.push('<div class="mt-2" data-lost>' + t('This is one of the lost pieces') + '<div class="d-flex flex-wrap gap-2 mt-1">' +
                lost.map(function (r) { return button('link', r, [holderText(r), day(r.checkedInAt)].filter(Boolean).join(' · ')); }).join('') + '</div></div>');
        }

        if (unit.history.length) parts.push('<details class="mt-2"><summary>' + t('Checkout History') + ' (' + unit.history.length + ')</summary>' +
            unit.history.map(function (r) { return '<div class="small mt-1"><b>' + escHtml(holderText(r)) + '</b> <span class="text-muted">' +
                withJob(r, [day(r.checkedOutAt) + ' – ' + day(r.checkedInAt)]) + '</span></div>'; }).join('') + '</details>');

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
            var into = partsInto!.button(look.row + ' mt-3', function () { partsInto!.start(partsInto!.target(item)); }), before = box.querySelector('details');
            if (into && before) before.before(into); else if (into) box.append(into);
        }
        box.addEventListener('click', function (e) {
            var pressed = (e.target as Element).closest<HTMLElement>('[data-act]');
            if (!pressed) return;
            var act = pressed.dataset.act as UnitCardAct, r = records[+pressed.dataset.at!]!;
            if (act === 'back' || act === 'link-back') on.back(r, act === 'link-back'); else on[act]!(r);
        });
        return box;
    };
}());
