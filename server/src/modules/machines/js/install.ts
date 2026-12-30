// "Install parts" (#11): a machine becomes the place "Scan several" books into, and what is scanned then are its parts. Only while the
// module is on, and for those who may book: without this file no page makes a machine a target. A machine is a piece with a serial
// number, or a client's machine. What is in it is shown everywhere, and comes out again, without it (parts-card.js).
window.partsInto = (function () {
    function text() { return t('Install parts'); }

    // One piece of a reusable item that is not lost and still has its number
    function fits(item: ItemFigures) { return !!item && !!item.unit && item.itemType === 1 && item.unit.state !== 'removed' && item.unit.state !== 'lost'; }

    // Who has it, for the line in "Where to". The machine it is in says where that is
    function clientOf(record: CheckoutRecord | null) {
        if (!record) return null;
        if (record.installed) return record.installed.client || null;
        return record.clientId ? { id: record.clientId, name: record.checkedOutBy } : null;
    }
    function own(itemId: number, name: string, unit: UnitName & { record: CheckoutRecord | null; asks?: true }) {
        return { unitId: unit.id, text: scanPieces.title({ name: name, unit: unit }), itemId: itemId, client: clientOf(unit.record), asks: unit.asks };
    }

    // The machine of target.machine (scan-machines.js) that was found, or null: an item, a client or a shelf is none. One that is lost
    // or has no number any more is thrown as the reason
    function target(found: Found | FoundNothing | null): ScanMachine | null {
        if (!found) return null;
        var machine = found.machine;
        if (machine) return { clientMachineId: machine.id, text: scanPieces.title({ name: machine.name, unit: { serialNumber: machine.number } }), itemId: null, client: machine.client || null, asks: machine.asks };
        if (!found.unit || found.itemType !== 1) return null;
        if (found.unit.state === 'removed') throw t('S/N {0} was removed from this item.', found.unit.serialNumber);
        if (found.unit.state === 'lost') throw scanPieces.isLost(found.unit);
        return own(found.id, found.name, found.unit);
    }

    // What was typed into "Where to" by hand and Enter pressed: what findItems gives for it if it is the number of a machine, { unknown } if
    // it is a number nobody has (machine-form.js), else null. A customer number goes first, as the field was for clients before
    function numbered(code: string) {
        return apiGet<ScanAnswer>('/api/scan?code=' + encodeURIComponent(code)).then(function (found): Promise<Found | FoundNothing | null> | null {
            var own = found.items.filter(function (item) { return item.unit; }), clients = found.machines || [];
            return !found.client && (own.length || clients.length) ? findItems(code) : machineForm.unknown(found, code);
        });
    }
    // Whether a scan found nothing at all
    function none(found: Found | FoundNothing | null) { return !found || Array.isArray(found) && (!found.length || !!found[0]!.similar); }

    // Not while a booking waits for its answer: the list is that booking then
    function button(classes: string, go: () => void) {
        if (!window.scans || scans!.open()) return null;
        var el = document.createElement('button'), icon = document.createElement('i');
        el.type = 'button';
        el.className = classes;
        el.setAttribute('data-into', '');
        icon.className = 'bi bi-pc-display me-1';
        icon.setAttribute('aria-hidden', 'true');
        el.appendChild(icon);
        el.appendChild(document.createTextNode(text()));
        el.addEventListener('click', go);
        return el;
    }

    // "Scan several" with this machine. A booking that waits since the button was drawn is shown instead
    function start(machine: ScanMachine | null) {
        if (scans!.open()) { if (!scans!.on()) scans!.toggle(); scans!.start(); return; }
        if (scans!.views) { scans!.views.install(machine!); return; }    // in the view Parts (#462)
        if (!scans!.on()) scans!.toggle();
        scans!.list.setMachine(machine!);
    }

    // Above the button that books: whether the parts stay with the client who has the machine or come back. Asked once for the whole list,
    // and nothing is chosen beforehand. Only when the machine says so (asks), and not for what is used up. list: as for whereTo of
    // machine-form.js. The answer is kept in target.machine.comesBack, so another machine asks anew
    var questions = 0;
    function question(list: MachineFormList) {
        var h = scanListCore.h, id = 'comes-back-' + (++questions), fields: { el: HTMLInputElement; value: boolean }[] = [];
        function choice(value: boolean, text: string) {
            var field = h('input', { type: 'radio', class: 'form-check-input m-0 flex-shrink-0', name: id, id: id + '-' + value, 'data-comes-back': String(value) });
            field.addEventListener('change', function () {
                var machine = (list.target() || {}).machine;
                if (!machine || list.busy()) return;
                machine.comesBack = value;
                list.changed();
            });
            fields.push({ el: field, value: value });
            return h('label', { class: 'il-answer', for: id + '-' + value }, field, text);
        }
        var box = h('div', { class: 'il-answers', role: 'radiogroup', 'aria-labelledby': id }, h('div', { class: 'fw-semibold', id: id }, t('Do the parts stay there or come back?')),
            choice(false, t('Stays there')), choice(true, t('Comes back')));
        list.send.before(box);
        function asking() {
            var machine = (list.target() || {}).machine;
            return machine && machine.asks && list.rows().some(function (row) { return row.item.itemType === 1 && scanListCore.isCounted(row); }) ? machine : null;
        }
        return {
            // Whether the answer is still missing
            isOpen: function () { var machine = asking(); return !!machine && typeof machine.comesBack !== 'boolean'; },
            draw: function () {
                var machine = asking();
                box.classList.toggle('d-none', !machine);
                fields.forEach(function (field) {
                    field.el.checked = !!machine && machine.comesBack === field.value;
                    field.el.disabled = !!list.busy();
                });
            }
        };
    }

    // What goes in opens the seal of the machine (#460): that is asked first, at the button it was pressed with, and go runs once it is open
    function whenOpen(machine: ScanMachine, seal: UnitSeal | undefined, at: Element, go: () => void) {
        if (!window.sealAsk || !seal || seal.state === 'broken') { go(); return; }
        void sealAsk!.open(seal, at, t('{0} is sealed ({1}). Open the seal first.', machine.text, seal.number)).then(function (isOpen) { if (isOpen) go(); });
    }

    // The pieces in the view of an item (item-units.js)
    function rows(section: Element, item: ItemFigures, pieces: UnitRow[]) {
        pieces.forEach(function (unit) {
            if (unit.state === 'removed' || unit.state === 'lost') return;
            var machine = own(item.id, item.name, unit), el = button('btn il-btn il-btn-quiet', function () { whenOpen(machine, unit.seal, el!, function () { scanWindowThen!(function () { start(machine); }); }); });
            if (!el) return;
            var say = section.querySelector('[data-piece="' + unit.id + '"] .il-out-say')!, box = say.querySelector('.il-out-do');
            if (!box) {
                box = document.createElement('div');
                box.className = 'il-out-do';
                say.append(box);
            }
            box.append(el);
        });
    }

    return { text: text, fits: fits, target: target, numbered: numbered, none: none, button: button, start: start, whenOpen: whenOpen, question: question, rows: rows };
}());
