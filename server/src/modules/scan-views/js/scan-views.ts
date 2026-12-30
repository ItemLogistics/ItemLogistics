// What a scan means in a scan view (#462): the rule of tests/fixtures/scan-views.json, which the server is held to as well
// (server/src/stock/scan-view.ts). It only says which places fit a view. Whether a quantity is too high, a serial number is missing or a
// question is open is judged as ever (meaning in scan-list-core.js): such a row stays in the list and keeps its button off.
//
// judge(view, found, machine): what was scanned is a row of the list, a line in "Not in the list", a note, whom or which place the list is for, or one of several
// to choose from first; in Parts also the device that is filled, or one whose parts are shown. machine: the device that is set there. unfit(view, row, machine): the same for a row that is there: the line it becomes, or null while it fits. says: why;
// opens: the view that helps, or "order" with the prepared order the piece is set aside in. isOnShelf: it could go from there into check.
window.scanViews = (function () {
    /** Where something is when it is not on the shelf, and what helps then */
    function held(record: ScanGroup | CheckoutRecord | null | undefined): Pick<ScanJudged, 'opens' | 'order'> {
        if (!record) return {};
        if (record.check) return record.check.order ? { opens: 'order', order: record.check.order } : { opens: 'review' };
        return { opens: record.installed ? 'takeout' : 'in' };
    }
    function line(says: string, helps?: Pick<ScanJudged, 'opens' | 'order'>): ScanJudged { return { is: 'line', says: says, ...helps }; }

    // Check Out: only what is on the shelf is handed out or used up
    function handedOut(row: ScanRow): ScanJudged | null {
        var item = row.item, groups = scanListCore.groupsOf(item);
        // Whoever gets it changes nothing about where it is. A question stays in the row, whose answers have the shelf among them
        if (item.unit) {
            var unit = item.unit, m = scanPieces.meaning(row, { person: '-' }, groups), chosen = m.record && m.record.id ? m.record : null;
            if (!m.problem || m.question) return null;
            if (unit.state === 'lost' || unit.state === 'removed') return line(m.problem);
            if (unit.record || chosen) return line(m.problem, held(unit.record || chosen));
            // It can only be at one other place: that says more than that nothing is available
            return line(scanPieces.away(item) || m.problem, held(scanPieces.where(row, groups).held));
        }
        if (item.itemType === 2) return line(t('{0} is a kit. Open the kit to check it out or return it.', item.name));
        return item.itemType === 0 || item.availableQuantity > 0 ? null : line(t('Only {0} available. Cannot check out {1}.', 0, row.quantity));
    }

    // Check In: only what somebody has comes back. Take Out: only what is installed
    function broughtBack(row: ScanRow, isIn: boolean): ScanJudged | null {
        var item = row.item, unit = item.unit, groups = scanListCore.groupsOf(item), fits = isIn ? scanPieces.isLoan : scanPieces.isPart;
        if (item.itemType !== 1) return line(item.itemType === 2 ? t('{0} is a kit. Open the kit to check it out or return it.', item.name) : t('Consumables are not returned here.'));
        var no = isIn ? t('{0} is not checked out.', scanPieces.title(item)) : t('{0} is not installed.', scanPieces.title(item));
        if (!unit) {
            if (item.serials || groups.some(fits)) return null;
            // Nothing is left but what a prepared order has
            if (scanListCore.free(item) < 1 && groups.length && groups.every(scanPieces.inOrder)) return line(scanPieces.aside(item, groups[0]!).problem!, held(groups[0]));
            return { ...line(no), isOnShelf: isIn && scanListCore.free(item) > 0 };
        }
        var m = scanPieces.meaning(row, null, groups), where = scanPieces.where(row, groups), at = unit.record || (m.record && m.record.id ? m.record : null) || where.held;
        if (unit.state === 'lost' || unit.state === 'removed') return line(m.problem!);
        if (at) return fits(at) ? null : isIn || scanPieces.inOrder(at) ? line(scanPieces.heldBy(item, at), held(at)) : line(no);
        // On the shelf: for certain, or somebody has just said so
        if (where.sure === null || m.record) return { ...line(no), isOnShelf: isIn && !unit.canBe && item.availableQuantity > 0 };
        // It can be at several places, and is asked about if somebody can have it
        return where.of ? where.of.some(fits) ? null : line(no) : line(where.problem!);
    }

    // ── Parts ──
    // Certainly a device and no part: something is in it, it has software or may have some, or it is one of the same kind as the device that is set. Neither lost nor removed
    function isDevice(item: ItemStatus, machine?: ScanMachine | null): boolean {
        var unit = item.unit;
        return !!unit && item.itemType === 1 && unit.state !== 'lost' && unit.state !== 'removed'
            && (!!(unit.inside && unit.inside.length) || !!(unit.software && unit.software.length) || !!unit.maySoftware || !!machine && machine.itemId === item.id);
    }
    // Install: from anywhere but a check into the device
    function putIn(row: ScanRow, machine: ScanMachine | null | undefined): ScanJudged | null {
        var item = row.item, unit = item.unit, groups = scanListCore.groupsOf(item), m = scanMachines.meaning(row, machine || null, 'install');
        function isHere(group: ScanGroup | CheckoutRecord) { return !!machine && !!group.installed && scanMachines.key(group.installed) === scanMachines.key(machine); }
        if (item.itemType === 2) return line(m.problem!);
        if (item.itemType !== 1) return null;
        if (!unit) {
            // One of the same kind as the device is another device, and that one has a number
            if (machine && machine.itemId === item.id) return line(t('Scan the serial number'));
            if (item.serials || scanListCore.free(item) > 0 || groups.some(function (g) { return !g.check && !isHere(g); })) return null;
            if (groups.some(function (g) { return !!g.check && !scanPieces.inOrder(g); })) return line(t('{0} is in check. Release it first.', item.name), { opens: 'review' });
            var order = groups.find(scanPieces.inOrder);
            return order && !groups.some(isHere) ? line(scanPieces.aside(item, order).problem!, held(order)) : line(m.problem!);
        }
        if (unit.state === 'lost' || unit.state === 'removed') return line(m.problem!);
        // Another one of the same kind was scanned before the device was: it is no part of it
        if (machine && machine.itemId === item.id && machine.unitId !== unit.id) return line(t('Not taken. Scan it again.'));
        var where = scanPieces.where(row, groups), at = unit.record || (m.record && m.record.id ? m.record : null) || where.held;
        if (at) return at.check ? line(scanPieces.heldBy(item, at), held(at)) : isHere(at) ? line(m.problem!) : null;
        if (where.sure === null || m.record) return m.problem && !m.question ? line(m.problem) : null;
        // It can be at several places, and is asked about if one of them fits
        if (!where.of) return line(where.problem!);
        return unit.canBe!.there || where.of.some(function (g) { return !g.check; }) ? null : line(t('S/N {0} is in check. Release it first.', unit.serialNumber), { opens: 'review' });
    }
    // Take Out: a device that is in no other one shows what is in it
    function partsOf(item: ItemStatus, is: ScanJudged): ScanJudged {
        var unit = item.unit;
        if (is.opens || !unit || unit.state === 'lost' || unit.state === 'removed') return is;
        return unit.inside && unit.inside.length ? { is: 'parts' } : isDevice(item) ? line(t('Nothing is installed in {0}.', scanPieces.title(item))) : is;
    }

    function unfit(view: ScanView, row: ScanRow, machine?: ScanMachine | null): ScanJudged | null { return view === 'out' ? handedOut(row) : view === 'install' ? putIn(row, machine) : broughtBack(row, view === 'in'); }

    function judge(view: ScanView, found: Found | FoundNothing | null, machine?: ScanMachine | null): ScanJudged {
        if (!found || found.unknown || found.length === 0) return line(t('No item found.'), { opens: 'everything' });
        if (found.length) return { is: 'choice' };
        if (found.displayName) return view === 'out' ? { is: 'chosen' } : { is: 'note', says: t('Clients are not used in this view.') };
        if (found.contents) return scanPieces.isBack(view) && found.check ? { is: 'chosen' } : { is: 'note', says: t('This location is not used in this view.') };
        if (found.machine) {
            if (view === 'install') return { is: 'device' };
            if (view === 'takeout') return found.machine.parts ? { is: 'parts' } : line(t('Nothing is installed in {0}.', scanPieces.title({ name: found.machine.name, unit: { serialNumber: found.machine.number } })));
            return line(t("This is a client's machine."));
        }
        var item = found as FoundItem;
        if (view === 'install' && isDevice(item, machine)) return { is: 'device' };
        var is = unfit(view, { item: item, quantity: 1 }, machine);
        return !is ? { is: 'row' } : view === 'takeout' ? partsOf(item, is) : is;
    }

    // With only Software on nothing is installed, so every piece with a number is a device and all else is told so
    function judgeSoftware(found: Found | FoundNothing | null): ScanJudged {
        var is = judge('install', found);
        if (is.is !== 'device' && is.is !== 'row' && (is.is !== 'line' || !found || !found.id)) return is;
        if (found!.machine) return line(t("This is a client's machine."));
        var item = found as FoundItem, unit = item.unit;
        if (!unit || item.itemType !== 1) return line(t('Only a piece with a serial number can have software.'));
        return unit.state === 'lost' || unit.state === 'removed' ? is : { is: 'device' };
    }

    return { judge: judge, judgeSoftware: judgeSoftware, unfit: unfit };
}());
