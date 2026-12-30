// Machines in "Scan several" (#11): what a row will do when the list goes into a machine, and the texts of a part that comes out of one,
// by the rules of the server (server/src/stock/move-install.ts, move-unit.ts, check.ts). target.machine: { unitId or, one of a client,
// clientMachineId, text: Laptop T14 (S/N 5CG123), itemId: of an own one, client: { id, name } of whoever has it, or null,
// asks: parts that go in now need the answer whether they come back, comesBack: that answer (modules/machines/js/install.ts) }.
window.scanMachines = (function () {
    // One machine, in record.installed as in target.machine
    function key(machine: { unitId?: number; clientMachineId?: number }): string { return machine.unitId ? 'own ' + machine.unitId : 'client ' + machine.clientMachineId; }
    function here(machine: ScanMachine): (group: ScanGroup | CheckoutRecord) => boolean { return function (group) { return !!group.installed && key(group.installed) === key(machine); }; }
    function not(is: (group: ScanGroup) => boolean): (group: ScanGroup) => boolean { return function (group) { return !is(group); }; }

    // In "Where to": the machine and who has it
    function title(machine: ScanMachine): string { return machine.text + (machine.client ? ' · ' + machine.client.name : ''); }
    // The number of a client's machine was scanned: there is nothing to book on it
    function noRow(machine: ClientMachine): string {
        return t("{0} is a client's machine and cannot be in the list. To see what is inside, tap “{1}” and scan it again.",
            scanPieces.title({ name: machine.name, unit: { serialNumber: machine.number } }), t('One at a time'));
    }

    // Out of its machine; place: where it belongs from then on, if another shelf was scanned
    function outOf(record: ScanGroup | CheckoutRecord, place?: string | null): string {
        var text = t('Take out of {0}', record.installed!.machine);
        return place ? text + '. ' + t('Usual place: {0}', place) : text;
    }

    // Whom or what the pieces of a checkout come from
    function holder(record: ScanGroup | CheckoutRecord): string { return record.check && record.check.order ? t('Prepared order {0}', record.check.order.id) : record.installed ? record.installed.machine : record.check ? checkPlace(record) || t('In check') : record.checkedOutBy!; }
    function install(record: ScanGroup | CheckoutRecord | null, ask: ScanGroup[]): ScanMeaning {
        return { kind: 'install', record: record, ask: scanPieces.offered(ask), problem: null, text: !record || !record.id ? t('From the shelf')
            : record.installed ? t('From {0} into this machine', holder(record)) : t('Comes from {0}', holder(record)) };
    }
    function refused(problem: string): ScanMeaning { return { kind: 'refused', problem: problem }; }
    /** What a list for Parts is judged by before anybody scanned the device (#462) */
    var NONE: ScanMachine = { text: '', itemId: null, client: null };
    function already(what: string, machine: ScanMachine): ScanMeaning { return refused(t('{0} is already installed in {1}.', what, machine.text)); }

    // Pieces without a serial number: the shelf first, then the only other place they can be from
    // view (#462): in Parts nothing comes out of a check
    function byCount(row: ScanRow, machine: ScanMachine, view?: ScanView | null): ScanMeaning {
        var core = scanListCore, item = row.item, free = core.free(item), open = core.groupsOf(item).filter(function (g) { return !view || !g.check; }), all = open.filter(core.notAside), others = all.filter(not(here(machine)));
        var shelf: ScanGroup | null = free > 0 ? { id: 0, checkedOutBy: t('From the shelf'), quantity: free, checkedOutAt: null, jobNumber: null } : null;
        var ask = shelf ? others.concat([shelf]) : others, chosen = core.named(ask, row.recordId);
        if (!chosen && (free >= row.quantity || !others.length)) {
            if (view && item.serials && !free && item.availableQuantity < row.quantity) return { kind: 'missing', question: true, serial: true, problem: t('Scan the serial number') };
            if (!free && all.length) return already(item.name, machine);
            if (!free && open.length) return scanPieces.aside(item, open[0]!);
            chosen = shelf;
        } else if (!chosen) {
            var coming = others.filter(not(scanPieces.stays));
            if (coming.length !== 1) return core.whose(install(null, ask));
            // Neither the shelf nor that place has enough: the answer is what the shelf has
            chosen = row.quantity > coming[0]!.quantity && shelf ? shelf : coming[0]!;
        }
        var m = install(chosen, ask);
        if (!chosen || !chosen.id) return core.fromShelf(m, row);
        m.problem = core.tooMany(row, chosen);
        return m;
    }

    function isIn(parts: MachinePart[] | undefined, id: number): boolean { return (parts || []).some(function (part) { return part.unitId === id || isIn(part.inside, id); }); }

    // One piece with a serial number: from wherever it is
    function piece(row: ScanRow, machine: ScanMachine): ScanMeaning {
        var item = row.item, unit = item.unit!, what = scanPieces.title(item);
        if (unit.state === 'removed') return refused(t('S/N {0} was removed from this item.', unit.serialNumber));
        if (machine.unitId === unit.id) return refused(t('{0} cannot be installed in itself.', what));
        if (machine.unitId && isIn(unit.inside, machine.unitId)) return refused(t('{0} cannot be installed in {1}, because {1} is inside {0}.', what, machine.text));
        if (unit.state === 'lost') return refused(scanPieces.isLost(unit));
        if (unit.record && scanPieces.inOrder(unit.record)) return scanPieces.aside(item, unit.record);
        if (unit.record) return here(machine)(unit.record) ? already(what, machine) : install(unit.record, []);

        // Free. It is one of those that are out without a number, or it was on the shelf
        var groups = scanListCore.groupsOf(item), others = groups.filter(not(here(machine))).filter(function (g) { return scanPieces.fits(unit, g); }).map(scanPieces.choice);
        var shelf = scanPieces.shelfOf(item, item.availableQuantity > 0), ask = shelf ? others.concat([shelf]) : others;
        var chosen = scanListCore.named(ask, row.recordId), is = scanPieces.where(row, groups);
        if (chosen) return from(chosen);
        // Out of a prepared order it comes only there
        function from(group: ScanGroup): ScanMeaning { return scanPieces.inOrder(group) ? Object.assign(scanPieces.aside(item, group), { record: group, ask: scanPieces.offered(ask) }) : install(group, ask); }
        if (is.sure === null) {
            if (!shelf) return refused(scanPieces.notThere(item));
            var there = install(shelf, ask);
            there.unsaid = true;    // nobody chose it, so the request leaves it to the server
            return there;
        }
        if (is.held && here(machine)(is.held)) return already(what, machine);
        if (is.sure && (!scanPieces.stays(is.sure) || scanPieces.inOrder(is.sure))) return from(scanListCore.named(ask, is.sure.id) || scanPieces.choice(is.sure));
        if (!is.sure && !is.of) return refused(is.problem!);
        var open = install(null, ask);
        open.ask = ask.length ? ask : null;
        if (is.open) open.text = scanPieces.openText(ask, holder);
        else {
            open.question = true;
            open.problem = scanPieces.question(item);
        }
        return open;
    }

    // In Parts (#462) the device stays after a booking, but only as an offer (isOffer): a piece scanned then can be the next one, so that is asked (row.isNext)
    function inParts(row: ScanRow, machine: ScanMachine | null): ScanMeaning {
        var m = booked(row, machine || NONE, 'install');
        if (!machine && m.kind === 'use') m.text = t('Install parts');
        return !row.isNext || !machine || !machine.isOffer || m.problem && !m.question ? m : { kind: m.kind, text: m.text, problem: t('Is this a part or the next device?'), question: true, isNext: true };
    }

    // As meaning of scan-list-core.js, for a list that goes into a machine. A kit is refused, a consumable is used up.
    function meaning(row: ScanRow, machine: ScanMachine | null, view?: ScanView | null): ScanMeaning { return view ? inParts(row, machine) : booked(row, machine!); }
    function booked(row: ScanRow, machine: ScanMachine, view?: ScanView): ScanMeaning {
        var item = row.item;
        if (item.itemType === 2) return refused(t('{0} is a kit. Kits cannot be installed. Scan the single items instead.', item.name));
        if (item.unit) return piece(row, machine);
        if (item.itemType === 1) return byCount(row, machine, view);
        return { kind: 'use', text: t('Used up in {0}', machine.text), problem: row.quantity > item.quantity ? t('Only {0} in stock. Cannot consume {1}.', item.quantity, row.quantity) : null };
    }

    // How many pieces that are out without a serial number a row by SKU does not mean (lower in scan-pieces.js): those that stay
    // with a client, unless it names them, and those that are in this machine already, in Parts also what is in check
    function apart(row: ScanRow, machine: ScanMachine | null | undefined, view?: ScanView | null): number {
        var named = scanListCore.named(scanListCore.groupsOf(row.item), row.recordId);
        return scanListCore.groupsOf(row.item).reduce(function (sum, g) {
            return sum + (machine && here(machine)(g) || view && g.check || scanPieces.stays(g) && !(named && named.id === g.id) ? g.quantity : 0);
        }, 0);
    }

    function buttonText(n: number, machine: ScanMachine): string { return t('Install {0} in {1}', n, machine.text); }
    function doneText(n: number, machine: ScanMachine): string { return tn(n, '{0} part installed in {1}.', '{0} parts installed in {1}.', machine.text); }
    // The machine in the request of a list, and whether its parts come back, once that was asked
    function into(machine: ScanMachine): Pick<ScanRequest, 'intoUnitId' | 'intoClientMachineId' | 'comesBack'> {
        var sent: Pick<ScanRequest, 'intoUnitId' | 'intoClientMachineId' | 'comesBack'> = machine.unitId ? { intoUnitId: machine.unitId } : { intoClientMachineId: machine.clientMachineId };
        if (machine.asks && typeof machine.comesBack === 'boolean') sent.comesBack = machine.comesBack;
        return sent;
    }

    return { key: key, title: title, noRow: noRow, outOf: outOf, holder: holder, meaning: meaning, apart: apart, buttonText: buttonText, doneText: doneText, into: into };
}());
