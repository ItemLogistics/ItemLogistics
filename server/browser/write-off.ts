// "Write off" for what is of no use any more but was never lost (#455): a free piece with a serial number, and pieces in check, all or some of
// them. The button is on the card of a piece, on the rows in check of the scan window and the Terminal, and in the view of an item, for Admin and
// Manager only. It opens a box right below: how the quantity changes, that it is for good, a note, and where the server asks for it which piece it is
// (server/src/stock/write-off.ts). What is lost is written off in the view of its item (inventory-book.js), which asks in the same way.
(function () {
    // One whose number was removed since is like one without, as openGroups in server/src/stock/groups.ts
    function isNumbered(record: CheckoutRecord): boolean { return !!record.unit && !record.unit.removed; }

    // How many pieces are in check with this record, as nobody can tell those of one place apart. The server refuses when it is another number by then
    function inCheckWith(item: ItemFigures, record: CheckoutRecord): number {
        return isNumbered(record) ? record.quantity : (item.activeCheckouts || []).filter(function (r) { return !!r.check && !r.check.order && !isNumbered(r) && r.check.id === record.check!.id; })
            .reduce(function (sum, r) { return sum + r.quantity; }, 0);
    }

    // As apiSend of site.js, but a question of the server (409) is an answer, too
    window.sendAsking = function (url, body) {
        return apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            .then(function (r) { return r.status === 409 && r.headers.get('Content-Type')?.includes('json') ? r : throwIfFailed(r); });
    };

    // A booking that can ask about a seal (#460, seal-ask.js), at the buttons it was pressed with; without that script it is apiSend. null: it was cancelled there
    window.sendSealed = function (url, body, at, name) { return window.sealAsk ? sealAsk!.send(url, body, at, name) : apiSend(url, body); };
    // The buttons beside the one with this call
    window.besideCall = function (call) { var pressed = document.querySelector('[onclick^="' + call + '"]'); return pressed && pressed.parentElement; };

    function element(tag: string, className: string, text?: string): HTMLElement {
        var el = document.createElement(tag);
        el.className = className;
        if (text) el.textContent = text;
        return el;
    }
    function button(className: string, mark: string, text: string): HTMLButtonElement {
        var el = element('button', className, text) as HTMLButtonElement;
        el.type = 'button';
        el.setAttribute(mark, '');
        return el;
    }

    // what: the piece on the shelf, or the record in check. The cursor is on the box as a whole and in none of its fields: the keys of a scanner would end up there
    function askBox(item: ItemFigures, what: WriteOffWhat, look: WriteOffLook, on: WriteOffHandlers, close: () => void): HTMLElement {
        var record = what.record, unit = record ? isNumbered(record) ? record.unit! : null : what.unit!, most = record ? record.quantity : 1;
        var box = element('div', 'il-note il-note-alarm mt-2'), inner = element('div', 'flex-fill'), says = element('p', 'mb-2'), row = element('div', 'il-out-do il-off');
        var note = element('input', look.input) as HTMLInputElement, count = most > 1 ? element('input', look.input) as HTMLInputElement : null, which: HTMLSelectElement | null = null, asked = '', askedFor = 0;
        var go = button(look.risk, 'data-write-off-go', t('Write off')), no = button(look.btn, 'data-write-off-no', t('Cancel'));
        box.tabIndex = -1;
        box.setAttribute('role', 'group');
        box.setAttribute('data-write-off-box', '');
        says.id = 'write-off-says';
        box.setAttribute('aria-labelledby', says.id);
        note.type = 'text';
        note.maxLength = 1000;
        note.placeholder = t('Notes');
        note.setAttribute('aria-label', t('Notes'));
        if (count) {
            count.type = 'number';
            count.min = '1';
            count.max = String(most);
            count.setAttribute('value', '1');
            count.setAttribute('aria-label', t('Quantity'));
            count.addEventListener('input', changed);
            count.addEventListener('change', function () { count!.value = String(Math.min(piecesFrom(count!.value) || 1, most)); changed(); });
        }

        function quantity(): number { return count ? Math.min(piecesFrom(count.value) || 1, most) : 1; }
        function say(): void {
            var pieces = quantity(), left = Math.max(0, item.quantity - pieces);
            says.textContent = (unit ? t('Write off {0} for good? The quantity goes from {1} to {2}. This cannot be undone.', serialText({ unit: unit }), item.quantity, left)
                : tn(pieces, 'Write off {0} piece for good? The quantity goes from {1} to {2}. This cannot be undone.', 'Write off {0} pieces for good? The quantity goes from {1} to {2}. This cannot be undone.', item.quantity, left)) + asked;
        }
        // What the server asked was about the quantity that was sent: for another one it is asked again, as it can have another answer
        function changed(): void {
            if (which && quantity() !== askedFor) {
                which.remove();
                which = null;
                asked = '';
                go.disabled = false;
            }
            say();
        }
        // Which one it is, asked by the server because it may have a serial number. Of several pieces only the one that is named leaves then
        function ask(question: UnitQuestion): void {
            which?.remove();
            which = element('select', look.input) as HTMLSelectElement;
            which.setAttribute('data-write-off-which', '');
            which.setAttribute('aria-label', t('Which piece is it?'));
            // The first choice is marked as selected, or the item would count as one with something typed (isTyped in item-panel.js)
            which.innerHTML = '<option value="" selected>' + t('Which piece is it?') + '</option>' +
                (question.pieces || []).map(function (piece) { return '<option value="' + piece.id + '">' + escHtml(serialText({ unit: piece })) + '</option>'; }).join('') +
                (question.must ? '' : '<option value="0">' + t('None of these, or not known') + '</option>');
            which.addEventListener('change', function () {
                go.disabled = !which!.value;
                if (!count) return;
                count.disabled = +which!.value > 0;
                if (count.disabled) count.value = '1';
                say();
            });
            row.prepend(which);
            asked = ' ' + question.error;
            askedFor = quantity();
            say();
            go.disabled = true;
            if (count) count.disabled = false;
            box.focus({ preventScroll: true });
            box.scrollIntoView({ block: 'nearest' });
        }

        say();
        if (count) row.append(count);
        row.append(note, go, no);
        inner.append(says, row);
        if (!record) askThere(inner, what.unit);
        box.append(inner);
        no.addEventListener('click', close);
        go.addEventListener('click', function () {
            var parts = [note, count, which, go, no].filter(Boolean) as HTMLButtonElement[], were = parts.map(function (el) { return el.disabled; }), named = which && which.value ? +which.value : null;
            var body = record ? { recordId: record.id, quantity: quantity(), notes: note.value.trim() || null, unitId: named, placeId: record.check!.id, inCheck: inCheckWith(item, record) }
                : { unitId: unit!.id, recordId: saidThere(inner), notes: note.value.trim() || null };
            parts.forEach(function (el) { el.disabled = true; });
            on.book('/api/inventory/writeoff/' + (record ? 'check' : 'shelf'), body).then(function (answer) {
                if (answer === true) return;    // the page draws what is true now
                parts.forEach(function (el, i) { el.disabled = were[i]!; });
                if (answer) ask(answer);
            });
        });
        return box;
    }

    window.writeOffButton = function (item, what, look, after, on) {
        var name = what.unit || what.record!.unit, open = button(look.open, 'data-write-off', look.isIcon ? '' : t('Write off')), box: HTMLElement | null = null;
        if (look.isIcon) {
            open.innerHTML = '<i class="bi bi-dash-circle" aria-hidden="true"></i>';
            open.title = t('Write off');
            open.setAttribute('aria-label', t('Write off') + (name ? ': ' + serialText({ unit: name }) : ''));
        }
        function close(): void {
            box?.remove();
            box = null;
            open.setAttribute('aria-expanded', 'false');
            open.focus();
        }
        open.setAttribute('aria-expanded', 'false');
        open.addEventListener('click', function () {
            if (box) { close(); return; }
            document.querySelectorAll<HTMLElement>('[data-write-off-box]').forEach(function (other) { other.querySelector<HTMLElement>('[data-write-off-no]')!.click(); });    // one at a time
            box = askBox(item, what, look, on, close);
            open.setAttribute('aria-expanded', 'true');
            after().after(box);
            box.focus({ preventScroll: true });
            box.scrollIntoView({ block: 'nearest' });
        });
        return open;
    };

    // For the card of a piece (unit-card.js): the button, or for a piece that is out or in a machine what has to happen first; null where there is nothing to say
    window.writeOffRow = function (item, look, on) {
        var unit = item.unit!, row = element('div', 'mt-2');
        if (unit.record && unit.record.check && unit.record.check.order) return null;    // its prepared order has to let it go first, and the card has a way there
        if (unit.state === 'out' || unit.state === 'installed') {
            row.className += ' small text-muted';
            row.textContent = unit.state === 'out' ? t('It has to come back before it can be written off.') : t('It has to be taken out before it can be written off.');
        } else if (unit.state === 'check' || canTake(unit) && item.availableQuantity > 0) {
            row.className += ' text-end';
            row.append(writeOffButton(item, unit.state === 'check' ? { record: unit.record! } : { unit: unit }, look, function () { return row; }, on));
        } else return null;
        row.setAttribute('data-write-off-row', '');
        return row;
    };
}());
