// Machines in "Scan several" (#11): what a row will do when the list goes into a machine, and the texts of a part that comes out of one,
// by the rules of the server (server/src/stock/move-install.ts, move-unit.ts, check.ts). target.machine: { unitId or, one of a client,
// clientMachineId, text: Laptop T14 (S/N 5CG123), itemId: of an own one, client: { id, name } of whoever has it, or null }.
window.scanMachines = (function () {
    // One machine, in record.installed as in target.machine
    function key(machine) { return machine.unitId ? 'own ' + machine.unitId : 'client ' + machine.clientMachineId; }
    function here(machine) { return function (group) { return !!group.installed && key(group.installed) === key(machine); }; }
    function not(is) { return function (group) { return !is(group); }; }

    // In "Where to": the machine and who has it
    function title(machine) { return machine.text + (machine.client ? ' · ' + machine.client.name : ''); }
    // The number of a client's machine was scanned: there is nothing to book on it
    function noRow(machine) {
        return t("{0} is a client's machine and cannot be in the list. To see what is inside, tap “{1}” and scan it again.",
            scanPieces.title({ name: machine.name, unit: { serialNumber: machine.number } }), t('One at a time'));
    }

    // Out of its machine; place: where it belongs from then on, if another shelf was scanned
    function outOf(record, place) {
        var text = t('Take out of {0}', record.installed.machine);
        return place ? text + '. ' + t('Usual place: {0}', place) : text;
    }

    // Whom or what the pieces of a checkout come from
    function holder(record) { return record.installed ? record.installed.machine : record.check ? checkPlace(record) || t('In check') : record.checkedOutBy; }
    function install(record, ask) {
        return { kind: 'install', record: record, ask: scanPieces.offered(ask), problem: null, text: !record || !record.id ? t('From the shelf')
            : record.installed ? t('From {0} into this machine', holder(record)) : t('Comes from {0}', holder(record)) };
    }
    function refused(problem) { return { kind: 'refused', problem: problem }; }
    function already(what, machine) { return refused(t('{0} is already installed in {1}.', what, machine.text)); }

    // Pieces without a serial number: the shelf first, then the only other place they can be from
    function byCount(row, machine) {
        var core = scanListCore, item = row.item, free = core.free(item), all = core.groupsOf(item), others = all.filter(not(here(machine)));
        var shelf = free > 0 ? { id: 0, checkedOutBy: t('From the shelf'), quantity: free, checkedOutAt: null, jobNumber: null } : null;
        var ask = shelf ? others.concat([shelf]) : others, chosen = core.named(ask, row.recordId);
        if (!chosen && (free >= row.quantity || !others.length)) {
            if (!free && all.length) return already(item.name, machine);
            chosen = shelf;
        } else if (!chosen) {
            var coming = others.filter(not(scanPieces.stays));
            if (coming.length !== 1) return core.whose(install(null, ask));
            // Neither the shelf nor that place has enough: the answer is what the shelf has
            chosen = row.quantity > coming[0].quantity && shelf ? shelf : coming[0];
        }
        var m = install(chosen, ask);
        if (!chosen || !chosen.id) return core.fromShelf(m, row);
        m.problem = core.tooMany(row, chosen);
        return m;
    }

    function isIn(parts, id) { return (parts || []).some(function (part) { return part.unitId === id || isIn(part.inside, id); }); }

    // Whether the free piece of a row comes from the shelf whatever else is known: there is room for each free piece of its item, and
    // enough there for all of them in the list (row.free). If not, only the server can say it (divide in move-unit.ts): the status
    // does not tell that a kit took pieces by count, which may be numbered ones.
    function isThere(row) {
        var item = row.item, numbered = function (r) { return !!r.unit && !r.unit.removed; };
        var free = item.serials.active - (item.activeCheckouts || []).concat(item.lostCheckouts || []).filter(numbered).length;
        return item.availableQuantity >= (row.free || 1) && item.availableQuantity + (item.outForMaintenanceCount || 0) >= free;
    }

    // One piece with a serial number: from wherever it is
    function piece(row, machine) {
        var item = row.item, unit = item.unit, what = scanPieces.title(item);
        if (unit.state === 'removed') return refused(t('S/N {0} was removed from this item.', unit.serialNumber));
        if (machine.unitId === unit.id) return refused(t('{0} cannot be installed in itself.', what));
        if (machine.unitId && isIn(unit.inside, machine.unitId)) return refused(t('{0} cannot be installed in {1}, because {1} is inside {0}.', what, machine.text));
        if (unit.state === 'lost') return refused(t('S/N {0} is marked as lost. Mark it as found first.', unit.serialNumber));
        if (unit.record) return here(machine)(unit.record) ? already(what, machine) : install(unit.record, []);

        // Free. It is one of those that are out without a number, or it was on the shelf
        var groups = scanListCore.groupsOf(item).filter(function (g) { return scanPieces.fits(unit, g); });
        var others = groups.filter(not(here(machine))).map(scanPieces.choice), coming = others.filter(not(scanPieces.stays));
        var shelf = item.availableQuantity > 0 ? { id: 0, quantity: 1, label: t('It was on the shelf') } : null;
        var ask = shelf ? others.concat([shelf]) : others, chosen = scanListCore.named(ask, row.recordId);
        if (chosen) return install(chosen, ask);
        if (!shelf && !others.length) return groups.length ? already(what, machine) : refused(scanPieces.notThere(item));
        if (shelf && (!groups.length || isThere(row))) {
            var there = install(shelf, ask);
            there.unsaid = true;    // nobody chose it, so the request leaves it to the server
            return there;
        }
        // Not known here. The server books it from the shelf unless it is certainly the only other one, and asks if it must: of several
        // that may be this piece, and also if a kit took it
        if (coming.length === 1) {
            if (!shelf) return install(coming[0], ask);
            var m = install(null, ask);
            m.text = t('It was on the shelf or is the one from {0}', holder(coming[0]));
            return m;
        }
        if (shelf && !(coming.length && unit.maybeOut)) return install(null, ask);
        var open = install(null, ask);
        open.question = true;
        open.problem = t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, unit.serialNumber);
        return open;
    }

    // As meaning of scan-list-core.js, for a list that goes into a machine. A kit is refused, a consumable is used up.
    function meaning(row, machine) {
        var item = row.item;
        if (item.itemType === 2) return refused(t('{0} is a kit. Kits cannot be installed. Scan the single items instead.', item.name));
        if (item.unit) return piece(row, machine);
        if (item.itemType === 1) return byCount(row, machine);
        return { kind: 'use', text: t('Used up in {0}', machine.text), problem: row.quantity > item.quantity ? t('Only {0} in stock. Cannot consume {1}.', item.quantity, row.quantity) : null };
    }

    // How many pieces that are out without a serial number a row by SKU does not mean (lower in scan-pieces.js): those that stay
    // with a client, unless it names them, and those that are in this machine already
    function apart(row, machine) {
        var named = scanListCore.named(scanListCore.groupsOf(row.item), row.recordId);
        return scanListCore.groupsOf(row.item).reduce(function (sum, g) {
            return sum + (machine && here(machine)(g) || scanPieces.stays(g) && !(named && named.id === g.id) ? g.quantity : 0);
        }, 0);
    }

    function buttonText(n, machine) { return t('Install {0} in {1}', n, machine.text); }
    function doneText(n, machine) { return tn(n, '{0} part installed in {1}.', '{0} parts installed in {1}.', machine.text); }
    // The machine in the request of a list
    function into(machine) { return machine.unitId ? { intoUnitId: machine.unitId } : { intoClientMachineId: machine.clientMachineId }; }

    return { key: key, title: title, noRow: noRow, outOf: outOf, meaning: meaning, apart: apart, buttonText: buttonText, doneText: doneText, into: into };
}());
