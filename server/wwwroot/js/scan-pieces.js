// Pieces with a serial number in "Scan several" (#10): what a row about one piece will do, by the rules of the server
// (server/src/stock/move-unit.ts), and when a scan of the SKU and one of a serial number were the same piece. A row about a piece
// has the status asked for with it, item.unit (itemStatus in site.js); an item with numbered pieces has item.serials, how
// many there are and what is there without a number. An item without either is never changed here.
window.scanPieces = (function () {
    // How an item is called in a message: Drill (S/N FXC)
    function title(item) { return item.unit ? item.name + ' (S/N ' + item.unit.serialNumber + ')' : item.name; }

    // Whether a row is about the same: the item and, if any, the same piece of it
    function same(row, item) {
        return row.item.id === item.id && (row.item.unit ? row.item.unit.id : 0) === (item.unit ? item.unit.id : 0);
    }

    function refused(problem) { return { kind: 'refused', problem: problem }; }

    // Whether the piece can be one of these without a number: not if it came back since the last of them went out
    function fits(unit, group) {
        var since = Date.parse(group.newest || group.checkedOutAt);
        return !(unit.history || []).some(function (r) { return Date.parse(r.checkedInAt) >= since; });
    }
    function choice(group) {
        return { id: group.id, ids: group.ids, check: group.check, installed: group.installed, checkedOutBy: group.checkedOutBy, checkedOutAt: group.checkedOutAt, jobNumber: group.jobNumber, quantity: 1,
            label: group.check ? t('It was in check at {0}', checkPlace(group) || '-') : t('This is the one from {0}', group.installed ? group.installed.machine : group.checkedOutBy) };
    }
    // Parts that stay with a client in a machine (#11): they are out for years, so a row means them only when they are chosen
    function stays(group) { return !!group.installed && group.installed.stays; }
    // The checkouts to choose from: several, or one that is taken only so
    function offered(ask) { return ask.length > 1 || ask.some(stays) ? ask : null; }

    // It comes back from this checkout, out of a machine, or from the check: into check, or to its place, which a shelf changes for it alone
    function back(item, record, place) {
        if (place && place.check) return { kind: 'check', record: record,
            text: record.check ? t('Put into check') : record.installed ? t('Take out of {0}, then into check', record.installed.machine) : t('Return from {0}, then into check', record.checkedOutBy),
            problem: record.check && record.check.id === place.id ? t('{0} is already in check at {1}.', title(item), place.name) : null };
        var home = item.unit.location, other = place && home !== place.name;
        return { kind: 'return', record: record,
            text: record.check ? (other ? t('Check finished. Usual place becomes {0}', place.name) : home ? t('Check finished. Usual place stays {0}', home) : t('OK, back to stock'))
                : record.installed ? scanMachines.outOf(record, other ? place.name : '')
                : other ? t('Return from {0}. Usual place becomes {1}', record.checkedOutBy, place.name) : t('Return from {0}', record.checkedOutBy) };
    }

    // Why a free piece cannot be handed out while nothing of its item is available
    function notThere(item) {
        return item.serials.outWithout > 0
            ? t('S/N {0} cannot be handed out: nothing of {1} is available. Return the piece first.', item.unit.serialNumber, item.name)
            : t('S/N {0} cannot be handed out: nothing of {1} is available.', item.unit.serialNumber, item.name);
    }

    // It was on the shelf
    function fromShelf(item, shelf, place) {
        if (!place) return { kind: 'missing', problem: t('Not checked out. Scan a shelf or enter who gets it.'), question: true };
        if (place.check) return shelf ? { kind: 'check', record: shelf, text: t('From the shelf into check') } : refused(notThere(item));
        var here = item.unit.location === place.name;
        return { kind: 'move', here: here, text: here ? t('{0} is already here.', title(item)) : tn(1, 'Moves {0} piece', 'Moves all {0}') };
    }

    // As meaning of scan-list-core.js, for a row about a piece. groups: what of the item is out without a serial number.
    function meaning(row, target, groups) {
        var item = row.item, unit = item.unit, place = target && target.place, person = target && target.person;
        if (unit.state === 'removed') return refused(t('S/N {0} was removed from this item.', unit.serialNumber));
        if (unit.state === 'lost') return refused(t('S/N {0} is marked as lost. Mark it as found first.', unit.serialNumber));
        if (person) return unit.state === 'check' ? refused(t('S/N {0} is in check. Release it first.', unit.serialNumber))
            : unit.state === 'installed' ? refused(installedProblem(unit))
            : unit.state === 'out' ? refused(t('S/N {0} is already checked out to {1}.', unit.serialNumber, unit.record.checkedOutBy))
            : { kind: 'out', text: t('Check out to {0}', person), problem: item.availableQuantity > 0 ? null : notThere(item) };
        if (unit.record) return back(item, unit.record, place);

        // Free. It may be one of those that are out without a number, or it was on the shelf
        var ask = groups.filter(function (g) { return fits(unit, g); }).map(choice);
        var shelf = item.availableQuantity > 0 ? { id: 0, quantity: 1, label: t('It was on the shelf') } : null;
        if (!ask.length) return fromShelf(item, shelf, place);
        if (shelf) ask.push(shelf);
        var chosen = row.recordId === null || row.recordId === undefined ? null
            : ask.find(function (g) { return g.id === row.recordId || !!g.ids && g.ids.indexOf(row.recordId) >= 0; }) || null;
        var coming = ask.filter(function (g) { return g !== shelf && !stays(g); });
        if (!chosen) chosen = shelf ? (unit.maybeOut && coming.length ? null : shelf) : coming.length === 1 ? coming[0] : null;
        var m = !chosen ? { kind: place && place.check ? 'check' : 'return', record: null, question: true,
                problem: t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, unit.serialNumber) }
            : chosen === shelf ? fromShelf(item, shelf, place) : back(item, chosen, place);
        m.record = chosen;
        m.ask = offered(ask);
        return m;
    }

    // A box often has the label of its item and the sticker of its serial number, and a scanner reads both. What the rows by
    // SKU have more than there are without a number was meant by the pieces of the item in the list: that many fewer
    // (row.less), and none at 0. Counted again at every change, as "Where to" is often filled in last: a person can only
    // get what is there, a return may also bring what is out without a number, but not the parts in machines the row does not mean.
    // row.free: how many free pieces of its item are in the list (isThere in scan-machines.js).
    function lower(rows, target) {
        rows.forEach(function (row) {
            if (row.item.unit) row.free = rows.filter(function (r) { return r.item.id === row.item.id && !!r.item.unit && r.item.unit.state === 'free'; }).length;
            var item = row.item, less = row.less || 0, all = row.quantity + less;
            if (item.unit || !item.serials && !less) return;
            var pieces = rows.filter(function (r) { return r.item.unit && r.item.id === item.id; }).length;
            var most = !item.serials ? all : item.serials.withoutNumber + (target && target.person ? 0
                : item.serials.outWithout - (item.installed ? scanMachines.apart(row, target && target.machine) : 0));
            row.less = Math.min(pieces, Math.max(0, all - most));
            row.quantity = all - row.less;
        });
    }
    function lessText(row) { return row.less ? t('Less by {0}: in the list by serial number.', row.less) : ''; }

    return { title: title, same: same, fits: fits, choice: choice, stays: stays, offered: offered, notThere: notThere, meaning: meaning, lower: lower, lessText: lessText };
}());
