// Parts in machines (#11), on every page and the Terminal: where a part is, what is in a machine, and how a part comes out again.
// record.installed names the machine of a record and where that is, item.installed is how many of its pieces are installed
// (server/src/stock/machine-status.ts). While nothing is installed there is nothing of it.
(function () {
    var FIRST = 20;    // rows of a machine shown at once
    var GROUPS = 5;    // machines of one item a scanned shelf offers

    // The one text for where a part is, the same as whereText in server/src/stock/where-text.ts
    window.whereText = function (record) {
        var at = record.installed!, machine = [at.machine].concat(at.in).reduceRight(function (outer, inner) { return t('{0}, in {1}', inner, outer); });
        return record.isLost ? t('Last installed in {0}', machine) : expected(at, placeOf(at, machine));
    };
    // Behind the machine of a part that the client gives back (comesBack in server/src/stock/machines.ts)
    function expected(at: Pick<InstalledIn, 'comesBack'>, text: string): string { return at.comesBack ? text + ' · ' + t('Expected back') : text; }
    // The machine in a list to choose from. Of one with a client what stays there and what comes back are told apart
    window.machineChoice = function (at) { return expected(at, at.machine); };
    function placeOf(at: InstalledIn, machine: string): string {
        var place = placeText(at);
        if (at.state === 'lost') return t('Installed in {0} (lost)', machine);
        if (at.state === 'maintenance') return t('Installed in {0}, in maintenance', machine);
        if (at.order) return t('Installed in {0}, in prepared order {1}', machine, at.order.id);
        if (at.state === 'check') return place ? t('Installed in {0}, in check at {1}', machine, place) : t('Installed in {0}, in check', machine);
        if (at.state === 'out' && at.client) return t('Installed in {0}, with client {1}', machine, at.client.name);
        if (at.state === 'out' && at.holder) return t('Installed in {0}, with {1}', machine, at.holder);
        return place ? t('Installed in {0}, {1}', machine, place) : t('Installed in {0}', machine);
    }
    // Where a piece belongs. While it is in a machine that is not where it is
    window.usualPlace = function (unit) {
        return unit.state !== 'installed' ? placeText(unit) || t('no location yet') : unit.location ? t('Usual place: {0}', placeText(unit)) : '';
    };

    // The records in the order they are listed: people and check, then machines. And the one of a part, or undefined
    window.partsLast = function (records) {
        return records.filter(function (r) { return !r.installed; }).concat(records.filter(function (r) { return r.installed; }));
    };
    window.installedRecord = function (item, id) {
        return ([] as CheckoutRecord[]).concat(item!.unit && item!.unit.record || [], item!.activeCheckouts || []).find(function (r) { return r.id === id && r.installed; });
    };
    // A client's machine in a list to choose from, beside its name
    window.machineSays = function (machine) {
        return [t("Client's machine"), serialText({ unit: { serialNumber: machine.number } }), machine.client && machine.client.name].filter(Boolean).join(' · ');
    };

    // What is in a machine, at any depth. A row can stand for several records, so it books nothing and opens the part.
    // on: { row: the classes of its button, open(id, unit) }
    window.insideList = function (parts, on) {
        var all: MachinePart[] = [], box = document.createElement('div');
        function list(some: MachinePart[]): string {
            return '<ul>' + some.map(function (part) {
                var at = all.push(part) - 1;
                return '<li' + (at < FIRST ? '' : ' class="d-none"') + '><button type="button" class="' + on.row + '" data-part="' + at + '"><span class="fw-semibold">' + escHtml(part.name) + '</span>' +
                    (part.unitId ? '<span>' + escHtml(serialText({ unit: part as { serialNumber: string } })) + '</span>' : '') + (part.quantity > 1 ? '<span>×' + part.quantity + '</span>' : '') +
                    (part.lost ? '<span class="il-st il-st-bad"><i class="bi bi-x-circle" aria-hidden="true"></i>' + t('Lost') + '</span>' : '') +
                    (part.comesBack ? '<span class="il-st il-st-info"><i class="bi bi-arrow-return-left" aria-hidden="true"></i>' + t('Expected back') + '</span>' : '') + '</button>' +
                    (part.inside ? list(part.inside) : '') + '</li>';
            }).join('') + '</ul>';
        }
        box.className = 'il-inside';
        box.innerHTML = list(parts);
        if (all.length > FIRST) box.innerHTML += '<button type="button" class="btn btn-link px-0" data-all>' + t('Show all {0}', all.length) + '</button>';
        box.addEventListener('click', function (e) {
            var row = (e.target as Element).closest<HTMLElement>('[data-part]'), more = (e.target as Element).closest('[data-all]');
            if (row) { var part = all[+row.dataset.part!]!; on.open(part.itemId, part.unitId ? { id: part.unitId, serialNumber: part.serialNumber } : undefined); }
            if (!more) return;
            box.querySelectorAll('li.d-none').forEach(function (hidden) { hidden.classList.remove('d-none'); });
            more.remove();
            box.querySelector<HTMLElement>('[data-part="' + FIRST + '"]')!.focus();
        });
        return box;
    };

    // What is in a filled piece, below its button (data-parts) in the view of an item (item-units.js)
    window.partsBelow = async function (itemId, button, on) {
        const isOpen = button.getAttribute('aria-expanded') === 'true';
        button.parentElement!.querySelector('.il-inside')?.remove();
        button.setAttribute('aria-expanded', String(!isOpen));
        if (isOpen) return;
        try {
            const { unit } = (await itemStatus(itemId, { id: Number(button.dataset.parts) }))!;
            if (!button.isConnected || button.getAttribute('aria-expanded') !== 'true' || button.parentElement!.querySelector('.il-inside')) return;
            button.after(insideList(unit?.inside || [], { row: 'btn il-btn', open: on.open }));
        } catch (message) {
            button.setAttribute('aria-expanded', 'false');
            on.failed(message as string);
        }
    };

    // The card of a client's machine (GET /api/machines/client/{id}), which is not in the inventory. look: { title, row }. on.open: a part was chosen
    window.machineCard = function (box, machine, look, on) {
        box.classList.add('text-break');
        box.innerHTML = '<div class="' + look.title + '"><i class="bi bi-pc-display text-primary me-2" aria-hidden="true"></i>' + escHtml(machine.name) + '</div>' +
            '<div class="text-muted" data-machine="' + machine.id + '">' + t("Client's machine") + ' · ' + escHtml(serialText({ unit: { serialNumber: machine.number } })) + '</div>' +
            (machine.client ? '<a class="' + look.row + ' mt-2" href="/Clients?open=' + machine.client.id + '"><i class="bi bi-person me-1" aria-hidden="true"></i>' + escHtml(machine.client.name) + '</a>' : '') +
            '<h4 class="fs-6 mt-3 mb-2">' + t('Installed parts') + '</h4>' + (machine.inside!.length ? '' : '<div class="text-muted">' + tn(0, '{0} part', '{0} parts') + '</div>');
        if (machine.inside!.length) box.append(insideList(machine.inside!, { row: look.row, open: on.open }));
        var into = window.partsInto && partsInto!.button(look.row + ' mt-3', function () { partsInto!.start(partsInto!.target({ machine: machine })); });
        if (into) box.append(into);
    };

    // One whose number was removed since is like one without, as openGroups in server/src/stock/check.ts
    function numbered(record: CheckoutRecord): boolean { return !!record.unit && !record.unit.removed; }

    // The list that takes pieces of one record out, onto a shelf or to where they were (POST /api/scan/move)
    function listOf(requestId: string, record: CheckoutRecord, quantity: number, location: LocationFound | null): ScanRequest {
        var row: ScanRequest['rows'][number] = { itemId: record.inventoryItemId, quantity: quantity, recordId: record.id, moveAll: false };
        if (numbered(record)) row.unitId = record.unit!.id;
        return { requestId: requestId, rows: [row], locationId: location ? location.id : null, check: location ? false : null, to: null, clientId: null, jobNumber: null };
    }
    // How many of these come out: the field, and the list for what is in it, null when that is no number of pieces. Its id stays until
    // the quantity changes, so that a second press after a lost answer books once
    function howMany(record: CheckoutRecord, most: number, location: LocationFound | null, id?: string): { field: HTMLInputElement; body(): ScanRequest | null } {
        var field = document.createElement('input'), requestId = scanListCore!.newId(), last = 1;
        field.type = 'number';
        if (id) field.id = id;
        field.min = '1';
        field.max = String(most);
        field.setAttribute('value', '1');
        field.className = 'form-control text-center';
        field.setAttribute('aria-label', t('Quantity'));
        field.setAttribute('data-take-qty', '');
        function read() {
            var typed = piecesFrom(field.value), now = Math.min(typed || 0, most);
            if (typed === null) return null;
            field.value = String(now);
            if (now !== last) requestId = scanListCore!.newId();
            return last = now;
        }
        field.addEventListener('change', read);
        return { field: field, body: function () { var quantity = read(); return quantity === null ? null : listOf(requestId, record, quantity, location); } };
    }
    function button(className: string, mark: string, text: string): HTMLButtonElement {
        var el = document.createElement('button');
        el.type = 'button';
        el.className = className;
        el.setAttribute(mark, '');
        el.textContent = text;
        return el;
    }

    // "Take Out" on a record, the same in the view of an item, the scan window and the Terminal. One piece comes out at once; of more it
    // asks how many. on: { at: the row of the record, where it asks, notes, look: { go, btn }, buttons: where
    // it was pressed. book(url, body, at): books and says so, a promise that ends in any case; at: where a seal is asked about (#460), failed(message): nothing was sent }
    window.takeOut = function (record, on) {
        if (record.quantity === 1) return on.book('/api/inventory/checkin', { recordId: record.id, notes: on.notes || null }, on.buttons);
        var open = on.at.querySelector<HTMLElement>('[data-take-qty]');
        if (open) { open.focus(); return Promise.resolve(); }
        var ask = howMany(record, record.quantity, null, 'take-qty-' + record.id), box = document.createElement('div'), label = document.createElement('label');
        var go = button(on.look.go, 'data-take', t('Take Out')), no = button(on.look.btn, 'data-take-no', t('Cancel'));
        box.className = 'il-take mt-2';
        label.append(t('Quantity'), ask.field);
        box.append(label, no, go);
        on.at.append(box);
        no.addEventListener('click', function () { box.remove(); });
        go.addEventListener('click', function () {
            var parts = [ask.field, no, go], body = ask.body();
            if (!body) { on.failed(noQuantity()); return; }
            parts.forEach(function (el) { el.disabled = true; });
            on.book('/api/scan/move', body, box).finally(function () { parts.forEach(function (el) { el.disabled = false; }); });
        });
        if (window.matchMedia('(pointer: fine)').matches) ask.field.select();
        return Promise.resolve();
    };

    // The installed pieces of an item by machine; a lost one is not there any more, though its record still names the machine. Those that stay with a client and those that come back are not one group, and a piece
    // with a serial number is alone: { record: the oldest, quantity }
    function groupsOf(item: ItemStatus): PartsGroup[] {
        var groups: PartsGroup[] = [], records = !item.unit ? item.activeCheckouts || [] : item.unit.state === 'installed' ? [item.unit.record!] : [];
        records.filter(function (r) { return r.installed; }).sort(function (a, b) { return Date.parse(a.checkedOutAt) - Date.parse(b.checkedOutAt) || a.id - b.id; }).forEach(function (r) {
            var at = r.installed!, key = numbered(r) ? 'r' + r.id : [at.unitId || '', at.clientMachineId || '', at.stays].join();
            var same = groups.find(function (g) { return g.key === key; });
            if (same) same.quantity += r.quantity; else groups.push({ key: key, record: r, quantity: r.quantity });
        });
        return groups;
    }

    // For the card of a shelf (location-card.js): the item scanned before it can come out of its machines onto it. null: nothing is installed
    window.partsOffer = function (location, item, look, on) {
        var groups = groupsOf(item), box = document.createElement('div');
        if (!groups.length) return null;
        box.className = 'alert alert-primary py-2 px-3 mb-3';
        box.setAttribute('data-parts-offer', '');
        box.innerHTML = '<div class="fw-semibold">' + escHtml(scanPieces!.title(item)) + '</div>';
        groups.slice(0, GROUPS).forEach(function (group) {
            var record = group.record, ask = howMany(record, group.quantity, location), row = document.createElement('div');
            // Its seal was opened while it was in there (#460)
            var toCheck = record.mustCheck || item.unit && item.unit.seal && item.unit.seal.mustCheck, from = machineChoice(record.installed!);
            var go = button(look.second, 'data-take', (toCheck ? t('Take out of {0}, then into check', from) : t('Take out of {0}', from)) + (numbered(record) && !item.unit ? ' (' + serialText(record) + ')' : ''));
            row.className = 'il-take mt-2';
            if (group.quantity > 1) row.append(ask.field);
            row.append(go);
            box.append(row);
            go.addEventListener('click', function () {
                var all = box.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input'), body = ask.body();
                if (!body) { on.failed(noQuantity()); return; }
                all.forEach(function (el) { el.disabled = true; });
                function again() { all.forEach(function (el) { el.disabled = false; }); }
                sendSealed('/api/scan/move', body, row, scanPieces!.title(numbered(record) ? { name: item.name, unit: record.unit! } : item)).then(function (answer) {
                    if (answer !== null) on.moved(window.sealAsk?.said(answer) || t('Taken out.')); else again();
                }, function (message) { again(); on.failed(message); });
            });
        });
        if (groups.length > GROUPS && on.scans) {
            var more = button('btn btn-link w-100 mt-2', 'data-take-more', t('Choose in the list'));
            box.append(more);
            offIfBarred(more, box, on.scans);
            more.addEventListener('click', function () { chooseInList(Promise.resolve(location as FoundLocation), location.name, item, on.scans!); });
        }
        return box;
    };
}());
