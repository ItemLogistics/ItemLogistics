// Pieces with a serial number in "Scan several" (#10): what a row about one piece will do, by the rules of the server
// (server/src/stock/move-unit.ts), and when a scan of the SKU and one of a serial number were the same piece. A row about a piece
// has the status asked for with it, item.unit (itemStatus in site.js); an item with numbered pieces has item.serials, how
// many there are and what is there without a number. An item without either is never changed here.
window.scanPieces = (function () {
    // How an item is called in a message: Drill (S/N FXC)
    function title(item: { name: string; unit?: { serialNumber: string } | null }): string { return item.unit ? item.name + ' (S/N ' + item.unit.serialNumber + ')' : item.name; }

    // Whether a row is about the same: the item and, if any, the same piece of it
    function same(row: ScanRow, item: { id: number; unit?: { id: number } | null }): boolean {
        return row.item.id === item.id && (row.item.unit ? row.item.unit.id : 0) === (item.unit ? item.unit.id : 0);
    }

    function refused(problem: string): ScanMeaning { return { kind: 'refused', problem: problem }; }

    // What is set aside in a prepared order (#454) is booked only there: a row about it says which one, as the server does (setAsideIn in unit-write.ts)
    function inOrder(group: ScanGroup | CheckoutRecord): boolean { return !!group.check && !!group.check.order; }
    function aside(item: { name: string; unit?: { serialNumber: string } | null }, group: ScanGroup | CheckoutRecord): ScanMeaning {
        return refused(t('{0} belongs to prepared order {1}. Open it to book it.', title(item), group.check!.order!.id));
    }

    // Whether the piece can be one of these without a number: not if it came back since the last of them went out
    function fits(unit: ItemUnit, group: ScanGroup): boolean {
        var since = Date.parse(group.newest || group.checkedOutAt!);
        return !(unit.history || []).some(function (r) { return Date.parse(r.checkedInAt!) >= since; });
    }
    function choice(group: ScanGroup): ScanGroup {
        return { id: group.id, ids: group.ids, check: group.check, installed: group.installed, checkedOutBy: group.checkedOutBy, checkedOutAt: group.checkedOutAt, jobNumber: group.jobNumber, service: group.service, quantity: 1,
            label: inOrder(group) ? t('This is the one from {0}', t('Prepared order {0}', group.check!.order!.id)) : group.check ? t('It was in check at {0}', checkPlace(group) || '-') : t('This is the one from {0}', group.installed ? machineChoice(group.installed) : group.checkedOutBy) };
    }
    // Parts that stay with a client in a machine (#11): they are out for years, so a row means them only when they are chosen. And what is set aside, which is refused then
    function stays(group: ScanGroup): boolean { return inOrder(group) || !!group.installed && group.installed.stays; }
    // The checkouts to choose from: several, or one that is taken only so
    function offered(ask: ScanGroup[]): ScanGroup[] | null { return ask.length > 1 || ask.some(stays) ? ask : null; }

    // It comes back from this checkout, out of a machine, or from the check: into check, or to its place, which a shelf changes for it alone
    function back(item: ItemStatus, record: ScanGroup | CheckoutRecord, place: ScanTarget['place'] | null): ScanMeaning {
        if (inOrder(record)) return aside(item, record);
        if (place && place.check) return { kind: 'check', record: record,
            text: record.check ? t('Put into check') : record.installed ? t('Take out of {0}, then into check', record.installed.machine) : t('Return from {0}, then into check', record.checkedOutBy),
            problem: record.check && record.check.id === place.id ? t('{0} is already in check at {1}.', title(item), place.name) : null };
        var home = item.unit!.location, other = place && home !== place.name;
        return { kind: 'return', record: record,
            text: record.check ? (other ? t('Check finished. Usual place becomes {0}', place!.name) : home ? t('Check finished. Usual place stays {0}', home) : t('OK, back to stock'))
                : record.installed ? scanMachines.outOf(record, other ? place!.name : '')
                : other ? t('Return from {0}. Usual place becomes {1}', record.checkedOutBy, place!.name) : t('Return from {0}', record.checkedOutBy) };
    }

    // Why a free piece cannot be handed out while nothing of its item is available, as the server says it (notOnShelf in unit-write.ts): in a prepared order for certain, or
    // it helps to return what may be this piece
    function notThere(item: ItemFigures): string {
        var only = where({ item: item as ItemStatus }, scanListCore.groupsOf(item)).sure;
        if (only && inOrder(only)) return aside(item, only).problem!;
        return item.serials!.outWithout > 0
            ? t('S/N {0} cannot be handed out: nothing of {1} is available. Return the piece first.', item.unit!.serialNumber, item.name)
            : t('S/N {0} cannot be handed out: nothing of {1} is available.', item.unit!.serialNumber, item.name);
    }

    // It was on the shelf
    function fromShelf(item: ItemStatus, shelf: ScanGroup | null, place: ScanTarget['place'] | null): ScanMeaning {
        if (!place) return { kind: 'missing', problem: t('Not checked out. Scan a shelf or enter who gets it.'), question: true };
        if (place.check) return shelf ? { kind: 'check', record: shelf, text: t('From the shelf into check') } : refused(notThere(item));
        var here = item.unit!.location === place.name;
        return { kind: 'move', here: here, text: here ? t('{0} is already here.', title(item)) : tn(1, 'Moves {0} piece', 'Moves all {0}') };
    }

    // Why a piece that is on this checkout cannot be handed out, as the server says it (heldBy in unit-write.ts)
    function heldBy(item: ItemFigures, group: ScanGroup | CheckoutRecord): string {
        var unit = item.unit!;
        return inOrder(group) ? aside(item, group).problem! : group.check ? t('S/N {0} is in check. Release it first.', unit.serialNumber)
            : group.installed ? t('S/N {0} is installed in {1}. Take it out first.', unit.serialNumber, group.installed.machine)
            : t('S/N {0} is already checked out to {1}.', unit.serialNumber, group.checkedOutBy);
    }
    function isLost(unit: UnitName): string { return t('S/N {0} is marked as lost. Mark it as found first.', unit.serialNumber); }

    // Where a free piece is when nobody has chosen it. Only the server knows it (server/src/stock/unit-places.ts): unit.canBe
    // { there, records, lost } is every place it can be, and without that it is certainly on the shelf. sure: the group of its only place, or
    // null for the shelf; not there when it can be at several. held: the same, also when it is in one machine for certain, but either one of the
    // parts that stay there or one of those that come back. problem: it can only be lost, or which is it? open: the other rows
    // of the list say where some pieces come from (row.told), so only the server can say what is left for this one, and it asks if it must
    function where(row: Pick<ScanRow, 'item' | 'told'>, groups: ScanGroup[]): ScanPieceWhere {
        var item = row.item, unit = item.unit!, can = unit.canBe;
        if (!can) return { sure: null };
        var of = groups.filter(function (g) { return can!.records.some(function (id) { return id === g.id || !!g.ids && g.ids.indexOf(id) >= 0; }); });
        if (of.length === 1 && !can.there && !can.lost) return { sure: of[0], held: of[0], of: of };
        if (!of.length && !can.there && can.lost) return { problem: isLost(unit) };
        var isOne = of.length && !can.there && !can.lost && of.every(function (g) { return g.installed && of[0]!.installed && scanMachines.key(g.installed) === scanMachines.key(of[0]!.installed); });
        return { of: of, held: isOne ? of[0] : null, open: !!row.told, problem: question(item) };
    }
    // Why a free piece is not on the shelf, when there is only one other place for it: nothing is asked then. null: it may be there, or at several
    function away(item: ItemFigures): string | null | undefined {
        var is = where({ item: item as ItemStatus }, scanListCore.groupsOf(item));
        return is.held ? heldBy(item, is.held) : is.sure === undefined && !is.of ? is.problem : null;
    }
    function question(item: ItemFigures): string { return t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, item.unit!.serialNumber); }
    // What a row says when only the server knows where its piece comes from. holder: of the only other place, if there is just one
    function openText(ask: ScanGroup[], holder: (record: ScanGroup) => string): string {
        var others = ask.filter(function (g) { return g.id !== 0; });
        return others.length === 1 && ask.length === 2 ? t('It was on the shelf or is the one from {0}', holder(others[0]!)) : t('The other rows say where it was, or it is asked when it is booked.');
    }
    function shelfOf(item: ItemStatus, isFree: boolean): ScanGroup | null { return isFree ? { id: 0, quantity: 1, label: t('It was on the shelf') } : null; }

    // A person gets it only from the shelf, so whatever else is chosen or certain is the reason why not
    function toPerson(row: Omit<ScanRow, 'quantity'>, person: string, groups: ScanGroup[]): ScanMeaning {
        var item = row.item, unit = item.unit!, out: ScanMeaning = { kind: 'out', text: t('Check out to {0}', person), problem: item.availableQuantity > 0 ? null : notThere(item) };
        if (out.problem || !unit.canBe) return out;
        var fit = groups.filter(function (g) { return fits(unit, g); }), ask = fit.map(choice).concat([shelfOf(item, true)!]);
        var chosen = scanListCore.named(ask, row.recordId), is = where(row, groups);
        out.ask = ask;
        out.record = chosen;
        if (chosen && !chosen.id) return out;
        if (chosen) out.problem = heldBy(item, chosen);
        else if (is.held) out.problem = heldBy(item, is.held);
        else if (is.open) out.text = openText(ask, scanMachines.holder);
        else {
            out.problem = is.problem;
            out.question = !!is.of;
        }
        return out;
    }

    // As meaning of scan-list-core.js, for a row about a piece. groups: what of the item is out without a serial number.
    function meaning(row: Omit<ScanRow, 'quantity'>, target: ScanTarget | null, groups: ScanGroup[]): ScanMeaning {
        var item = row.item, unit = item.unit!, place = target && target.place, person = target && target.person;
        if (unit.state === 'removed') return refused(t('S/N {0} was removed from this item.', unit.serialNumber));
        if (unit.state === 'lost') return refused(isLost(unit));
        if (person) return unit.record ? refused(heldBy(item, unit.record)) : toPerson(row, person, groups);
        if (unit.record) return back(item, unit.record, place);

        // Free. It may be one of those that are out without a number, or it was on the shelf
        var ask = groups.filter(function (g) { return fits(unit, g); }).map(choice);
        var shelf = shelfOf(item, item.availableQuantity > 0 || !!place && !place.check && !groups.length);
        if (!ask.length && !unit.canBe) return Object.assign(fromShelf(item, shelf, place), { unsaid: true });
        if (shelf) ask.push(shelf);
        var chosen = scanListCore.named(ask, row.recordId), is = where(row, groups), kind: ScanMeaning['kind'] = place && place.check ? 'check' : 'return', m: ScanMeaning;
        if (chosen) m = chosen === shelf ? fromShelf(item, shelf, place) : back(item, chosen, place);
        else if (is.sure && (!stays(is.sure) || inOrder(is.sure))) {
            chosen = scanListCore.named(ask, is.sure.id) || choice(is.sure);
            m = back(item, chosen, place);
        } else if (is.sure === null) {
            m = fromShelf(item, shelf, place);
            m.unsaid = true;    // nobody chose it, so the request leaves it to the server
            chosen = shelf;
        } else if (is.open) m = { kind: kind, text: openText(ask, scanMachines.holder), problem: null };
        else m = { kind: is.of ? kind : 'refused', problem: is.problem || question(item), question: !!is.of };
        m.record = chosen;
        m.ask = is.of && !chosen && ask.length ? ask : offered(ask);
        return m;
    }

    // How much without a number is in check already at the place the list goes to
    function checkedAt(item: ItemStatus, target: ScanTarget | null): number {
        var place = target && target.place;
        return !place || !place.check ? 0 : scanListCore.groupsOf(item).reduce(function (sum, g) { return sum + (g.check && !inOrder(g) && g.check.id === place!.id ? g.quantity : 0); }, 0);
    }

    // A box often has the label of its item and the sticker of its serial number, and a scanner reads both. What the rows by
    // SKU have more than there are without a number was meant by the pieces of the item in the list: that many fewer
    // (row.less), and none at 0. Counted again at every change, as "Where to" is often filled in last: a person can only
    // get what is there, a return may also bring what is out without a number, but not the parts in machines the row does not mean, nor what is in check there already.
    // row.told: another row of the item says where its pieces come from (where). In a view (#462) a piece asks for itself all the same.
    // In Check In only what somebody has comes back, and in Take Out only what is installed.
    function lower(rows: ScanRow[], target: ScanTarget | null, view?: ScanView | null): void {
        var toPerson = view === 'out' || !!target && !!target.person;
        rows.forEach(function (row) {
            var item = row.item, less = row.less || 0, all = row.quantity + less;
            if (item.unit || !item.serials && !less) return;
            var pieces = rows.filter(function (r) { return r.item.unit && r.item.id === item.id; }).length;
            var most = !item.serials ? all : isBack(view) ? scanListCore.groupsOf(item).filter(view === 'in' ? isLoan : isPart).reduce(function (sum, g) { return sum + g.quantity; }, 0) : item.serials.withoutNumber + (toPerson ? 0
                : item.serials.outWithout - (item.installed || item.prepared || view ? scanMachines.apart(row, target && target.machine, view) : 0) - checkedAt(item, target));
            row.less = Math.min(pieces, Math.max(0, all - most));
            row.quantity = all - row.less;
        });
        var telling = view ? [] : rows.filter(function (r) {
            if (r.item.unit) return r.item.unit.state === 'free' && r.recordId !== null && r.recordId !== undefined;
            return !!r.item.serials && !toPerson && !!scanListCore.meaning(r, target).record;
        });
        rows.forEach(function (row) { if (row.item.unit) row.told = telling.some(function (r) { return r !== row && r.item.id === row.item.id; }); });
    }

    // ── Check In and Take Out (#462) ── What somebody has comes back, or in Take Out what is installed, to its usual place or into check, and nothing else: not what is in check or set aside
    function isBack(view: ScanView | null | undefined): boolean { return view === 'in' || view === 'takeout'; }
    function isLoan(group: ScanGroup | CheckoutRecord): boolean { return !!group.id && !group.check && !group.installed; }
    function isPart(group: ScanGroup | CheckoutRecord): boolean { return !!group.id && !!group.installed; }
    // Whether a row goes back to its usual place: what was said about it, else what the list is set to. Undefined: nobody has said it. A list without a
    // target has no check place it could go to
    // What is sealed (#460) says it by its seal: broken into check, and nothing is chosen before that is known
    function toStock(row: ScanRow, target: ScanTarget | null): boolean | undefined { var bySeal = window.scanSeal?.toStock(row); return bySeal !== undefined ? bySeal : row.toStock !== undefined ? row.toStock : target ? target.toStock : true; }
    function lentByCount(row: ScanRow, loans: ScanGroup[], view: ScanView): ScanMeaning {
        var item = row.item, record = scanListCore.named(loans, row.recordId) || (loans.length === 1 ? loans[0]! : null);
        if (loans.length) return record ? { kind: 'return', record: record, ask: offered(loans), problem: scanListCore.tooMany(row, record) } : scanListCore.whose({ kind: 'return', ask: loans });
        if (!item.serials) return { kind: 'missing', problem: view === 'in' ? t('{0} is not checked out.', item.name) : t('{0} is not installed.', item.name) };
        return { kind: 'missing', question: true, serial: true, problem: (item.activeCheckouts || []).some(view === 'in' ? isLoan : isPart) ? t('Only pieces of {0} with a serial number are out. Scan the serial number.', item.name) : t('Scan the serial number') };
    }
    // As meaning of scan-list-core.js, for a row of Check In or Take Out. Whose it was, or which machine it is in, is asked first, then whether it needs a check, and where. text says who had it and since when, or what it comes out of, also while something is asked
    function comesBack(row: ScanRow, target: ScanTarget | null, view: ScanView): ScanMeaning {
        var item = row.item, groups = scanListCore.groupsOf(item), fits = view === 'in' ? isLoan : isPart, m = item.unit ? meaning(row, null, groups) : lentByCount(row, groups.filter(fits), view), record = m.record;
        if (record ? !fits(record) : !m.ask) return m;
        var isStock = toStock(row, target);
        m.kind = isStock === false ? 'check' : 'return';
        m.isOpen = isStock === undefined || !isStock && !(target && target.place);
        if (record && record.installed) m.text = isStock === false ? t('Take out of {0}, then into check', scanMachines.holder(record)) : t('Take out of {0}', scanMachines.holder(record));
        else if (record) m.text = (isStock === false ? t('Return from {0}, then into check', record.checkedOutBy) : t('Return from {0}', record.checkedOutBy)) + ' · ' + t('since {0}', fmtUtc(record.checkedOutAt!, 'date'));
        if (!m.isOpen || m.problem) return m;
        m.problem = target ? t('Choose where the items go') : t('There is no check place for {0}. An administrator can add one under Settings > Locations.', title(item));
        m.question = true;
        return m;
    }

    // The rows without the one about this piece, which is the machine to be filled now (#11). What was taken off for it (row.less) was
    // the label on its own box, so that does not come back as a part. In a view (#462) the label read right before or after it was that one as well, when others lie there without a number
    function without(rows: ScanRow[], unitId: number, view?: ScanView | null): ScanRow[] {
        var own = rows.find(function (r) { return r.item.unit && r.item.unit.id === unitId; });
        if (!own) return rows;
        var at = rows.indexOf(own), label = view && [rows[at - 1], rows[at + 1]].find(function (r) { return r && !r.item.unit && r.item.id === own!.item.id && !r.less; });
        if (label) label.quantity--;
        var others = rows.filter(function (r) { return r !== own; }), left = others.filter(function (r) { return r.item.unit && r.item.id === own!.item.id; }).length;
        return others.filter(function (r) {
            if (r.item.unit || r.item.id !== own!.item.id || !r.less) return r !== label || r.quantity > 0;
            r.less = Math.min(r.less, left);
            return r.quantity + r.less > 0;
        });
    }
    function lessText(row: ScanRow): string { return row.less ? t('Less by {0}: in the list by serial number.', row.less) : ''; }

    return { title: title, same: same, inOrder: inOrder, aside: aside, fits: fits, choice: choice, stays: stays, offered: offered, notThere: notThere, isLost: isLost, heldBy: heldBy, isLoan: isLoan, isPart: isPart, isBack: isBack, toStock: toStock, comesBack: comesBack, where: where, away: away, openText: openText, shelfOf: shelfOf, question: question, meaning: meaning, lower: lower, without: without, lessText: lessText };
}());
