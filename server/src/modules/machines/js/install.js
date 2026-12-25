// "Install parts" (#11): a machine becomes the place "Scan several" books into, and what is scanned then are its parts. Only while the
// module is on, and for those who may book: without this file no page makes a machine a target. A machine is a piece with a serial
// number, or a client's machine. What is in it is shown everywhere, and comes out again, without it (parts-card.js).
window.partsInto = (function () {
    function text() { return t('Install parts'); }

    // One piece of a reusable item that is not lost and still has its number
    function fits(item) { return !!item && !!item.unit && item.itemType === 1 && item.unit.state !== 'removed' && item.unit.state !== 'lost'; }

    // Who has it, for the line in "Where to". The machine it is in says where that is
    function clientOf(record) {
        if (!record) return null;
        if (record.installed) return record.installed.client || null;
        return record.clientId ? { id: record.clientId, name: record.checkedOutBy } : null;
    }
    function own(itemId, name, unit) {
        return { unitId: unit.id, text: scanPieces.title({ name: name, unit: unit }), itemId: itemId, client: clientOf(unit.record) };
    }

    // The machine of target.machine (scan-machines.js) that was found, or null: an item, a client or a shelf is none. One that is lost
    // or has no number any more is thrown as the reason
    function target(found) {
        if (!found) return null;
        var machine = found.machine;
        if (machine) return { clientMachineId: machine.id, text: scanPieces.title({ name: machine.name, unit: { serialNumber: machine.number } }), itemId: null, client: machine.client || null };
        if (!found.unit || found.itemType !== 1) return null;
        if (found.unit.state === 'removed') throw t('S/N {0} was removed from this item.', found.unit.serialNumber);
        if (found.unit.state === 'lost') throw scanPieces.isLost(found.unit);
        return own(found.id, found.name, found.unit);
    }

    // What was typed into "Where to" by hand and Enter pressed: what findItems gives for it if it is the number of a machine, { unknown } if
    // it is a number nobody has (machine-form.js), else null. A customer number goes first, as the field was for clients before
    function numbered(code) {
        return apiGet('/api/scan?code=' + encodeURIComponent(code)).then(function (found) {
            var own = found.items.filter(function (item) { return item.unit; }), clients = found.machines || [];
            return !found.client && (own.length || clients.length) ? findItems(code) : machineForm.unknown(found, code);
        });
    }
    // Whether a scan found nothing at all
    function none(found) { return !found || Array.isArray(found) && (!found.length || !!found[0].similar); }

    // Not while a booking waits for its answer: the list is that booking then
    function button(classes, go) {
        if (!window.scans || scans.open()) return null;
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
    function start(machine) {
        if (scans.open()) { if (!scans.on()) scans.toggle(); scans.start(); return; }
        if (!scans.on()) scans.toggle();
        scans.list.setMachine(machine);
    }

    // The pieces in the view of an item (item-units.js)
    function rows(section, item, pieces) {
        pieces.forEach(function (unit) {
            if (unit.state === 'removed' || unit.state === 'lost') return;
            var el = button('btn il-btn il-btn-quiet', function () { scanWindowThen(function () { start(own(item.id, item.name, unit)); }); });
            if (!el) return;
            var say = section.querySelector('[data-piece="' + unit.id + '"] .il-out-say'), box = say.querySelector('.il-out-do');
            if (!box) {
                box = document.createElement('div');
                box.className = 'il-out-do';
                say.append(box);
            }
            box.append(el);
        });
    }

    return { text: text, fits: fits, target: target, numbered: numbered, none: none, button: button, start: start, rows: rows };
}());
