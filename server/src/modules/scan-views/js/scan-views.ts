// What a scan means in a scan view (#462): the rule of tests/fixtures/scan-views.json, which the server is held to as well
// (server/src/stock/scan-view.ts). It only says which places fit a view. Whether a quantity is too high, a serial number is missing or a
// question is open is judged as ever (meaning in scan-list-core.js): such a row stays in the list and keeps its button off.
//
// judge(view, found): what was scanned is a row of the list, a line in "Not in the list", a note, whom or which place the list is for, or one of several
// to choose from first. unfit(view, row): the same for a row that is there: the line it becomes, or null while it fits. says: why;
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

    // Check In: only what somebody has comes back
    function broughtBack(row: ScanRow): ScanJudged | null {
        var item = row.item, unit = item.unit, groups = scanListCore.groupsOf(item), isLoan = scanPieces.isLoan;
        if (item.itemType !== 1) return line(item.itemType === 2 ? t('{0} is a kit. Open the kit to check it out or return it.', item.name) : t('Consumables are not returned here.'));
        var no = t('{0} is not checked out.', scanPieces.title(item));
        if (!unit) {
            if (item.serials || groups.some(isLoan)) return null;
            // Nothing is left but what a prepared order has
            if (scanListCore.free(item) < 1 && groups.length && groups.every(scanPieces.inOrder)) return line(scanPieces.aside(item, groups[0]!).problem!, held(groups[0]));
            return { ...line(no), isOnShelf: scanListCore.free(item) > 0 };
        }
        var m = scanPieces.meaning(row, null, groups), where = scanPieces.where(row, groups), at = unit.record || (m.record && m.record.id ? m.record : null) || where.held;
        if (unit.state === 'lost' || unit.state === 'removed') return line(m.problem!);
        if (at) return isLoan(at) ? null : line(scanPieces.heldBy(item, at), held(at));
        // On the shelf: for certain, or somebody has just said so
        if (where.sure === null || m.record) return { ...line(no), isOnShelf: !unit.canBe && item.availableQuantity > 0 };
        // It can be at several places, and is asked about if somebody can have it
        return where.of ? where.of.some(isLoan) ? null : line(no) : line(where.problem!);
    }

    // A list for a view that is not here comes from a newer page, and is sent as it was kept
    function unfit(view: ScanView, row: ScanRow): ScanJudged | null { return view === 'out' ? handedOut(row) : view === 'in' ? broughtBack(row) : null; }

    function judge(view: ScanView, found: Found | FoundNothing | null): ScanJudged {
        if (!found || found.unknown || found.length === 0) return line(t('No item found.'), { opens: 'everything' });
        if (found.length) return { is: 'choice' };
        if (found.displayName) return view === 'out' ? { is: 'chosen' } : { is: 'note', says: t('Clients are not used in this view.') };
        if (found.contents) return view === 'in' && found.check ? { is: 'chosen' } : { is: 'note', says: t('This location is not used in this view.') };
        if (found.machine) return line(t("This is a client's machine."));
        return unfit(view, { item: found as FoundItem, quantity: 1 }) || { is: 'row' };
    }

    return { judge: judge, unfit: unfit };
}());
