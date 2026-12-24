// The serial numbers of an item in its view (#10, inventory-detail.js): where each piece is and who has it. A free one can be chosen for
// the form that hands out, and a lost checkout without a number gets the piece it was. An item without numbered pieces has
// nothing of this: no request, no element. A piece that was scanned (_currentUnit) stands first and is chosen at once, not only when
// the list is there: the form never hands out another one, or one without a number, in its place. If it is not free it is let go of again
// and the message says why.
(function () {
    const FIRST = 50;
    // shown: the item in the list; scanned: the Id of its piece that stands first; asked: that piece, until the list says how it is
    let reading = 0, shown = null, isAll = false, scanned = null, asked = null, refused = '';
    itemParts.push({ module: 'units', view });
    // scanned: a piece of the item that is open already, before the item is read again. booked: this one was handed out: that it is out
    // then is no news to say
    window.itemUnits = { scanned: take, booked(id) { if (asked?.id === id) asked = null; } };

    const section = () => document.getElementById('serials-section');
    const form = () => document.getElementById('co-form');

    async function view(s) {
        const mine = ++reading;
        if (shown !== s.id) { section().classList.add('d-none'); section().replaceChildren(); choose(s, null); shown = scanned = asked = null; isAll = false; }
        take(s);
        if (!s.serials) { section().classList.add('d-none'); section().replaceChildren(); settle(s, []); showForm(s); return; }
        shown = s.id;
        showForm(s);
        let units;
        try { units = await apiGet('/api/inventory/units/' + s.id); }
        catch (msg) {
            if (mine !== reading || s.id !== _currentItemId) return;
            section().innerHTML = `<h3>${t('Serial numbers')}</h3><p class="text-danger">${esc(msg)}</p>`;
            section().classList.remove('d-none');
            return;
        }
        if (mine !== reading || s.id !== _currentItemId || !units) return;
        settle(s, units.pieces);
        showList(s, units);
        askLost(s, units);
        keepCursor();
    }

    function take(s) {
        if (!_currentUnit) return;
        asked = _currentUnit;
        scanned = asked.id;
        _currentUnit = null;
        choose(s, asked);
    }

    // How the pieces are: the chosen one is let go of when it cannot be handed out. For the one just scanned the message says why
    function settle(s, pieces) {
        const isFree = id => pieces.some(u => u.id === id && u.state === 'free') && s.availableQuantity > 0;
        if (chosen() && !isFree(chosen())) choose(s, null);
        if (asked && _canBook) {
            const unit = pieces.find(u => u.id === asked.id) ?? { ...asked, state: 'removed' };
            const { problem } = scanPieces.meaning({ item: { ...s, unit } }, { person: '-' }, []);
            if (problem) showAlert('modal-alert', problem, 'warning');
            else if (refused && document.getElementById('modal-alert').textContent.includes(refused)) clearAlert('modal-alert');    // only what was said about the piece before
            refused = problem ?? '';
        }
        asked = null;
    }

    function showList(s, units) {
        const pieces = units.pieces.filter(u => u.id === scanned).concat(units.pieces.filter(u => u.id !== scanned));
        const rows = isAll ? pieces : pieces.slice(0, FIRST);
        section().innerHTML = `<h3>${t('Serial numbers')}</h3>` + rows.map(u => `<div class="il-out" data-piece="${u.id}"><div class="il-out-say">
            <p><b>${esc(serialText({ unit: u }))}</b> <span data-state="${u.state}">${unitState(u)}</span>
                ${u.record ? `<span>${esc(holderText(u.record))}</span>` : ''} <span class="text-muted">${esc(u.location || t('no location yet'))}</span></p>
            ${u.state === 'free' && _canBook && s.availableQuantity > 0 ? `<div class="il-out-do"><button type="button" class="btn il-btn" data-choose="${u.id}">${t('Check Out')}</button></div>` : ''}</div></div>`).join('') +
            (rows.length < pieces.length ? `<button type="button" class="btn btn-link px-0" data-all>${t('Show all {0}', pieces.length)}</button>` : '') +
            (units.outWithout > 0 ? `<p class="text-muted mt-2" data-without>${tn(units.outWithout, '{0} piece is out without a serial number.', '{0} pieces are out without a serial number.')}</p>` : '');
        section().classList.remove('d-none');
        section().querySelectorAll('[data-choose]').forEach(button => button.addEventListener('click', () => {
            choose(s, units.pieces.find(u => u.id === +button.dataset.choose));
            clearAlert('modal-alert');
            form().scrollIntoView({ block: 'nearest' });
            if (window.matchMedia('(pointer: fine)').matches) document.getElementById('co-by').focus(); else itemView.el.focus({ preventScroll: true });
        }));
        section().querySelector('[data-all]')?.addEventListener('click', () => {
            isAll = true;
            showList(s, units);
            (section().querySelectorAll('[data-piece]')[FIRST].querySelector('button') || itemView.el).focus();
        });
    }

    // ── The piece in the form that hands out ──
    const chosen = () => Number(document.getElementById('co-unit')?.value) || 0;

    function choose(s, unit) {
        if (!form()) return;
        document.getElementById('co-piece')?.remove();
        if (unit) {
            const field = document.createElement('div');
            field.id = 'co-piece';
            field.className = 'il-f il-full';
            field.innerHTML = `<label for="co-serial">${t('Serial number')}</label><div class="il-join">
                <input type="text" id="co-serial" class="form-control" readonly><input type="hidden" id="co-unit">
                <button type="button" class="btn il-btn il-btn-sq" aria-label="${esc(t('Remove {0}', serialText({ unit })))}"><i class="bi bi-x-lg"></i></button></div>`;
            form().prepend(field);
            document.getElementById('co-serial').value = serialText({ unit });
            document.getElementById('co-unit').value = unit.id;
            field.querySelector('button').addEventListener('click', () => { choose(s, null); itemView.el.focus({ preventScroll: true }); });
            document.getElementById('co-qty').value = '1';
            // For the next booking, if one is on its way: it stays when that one is done
            document.getElementById('co-unit').dispatchEvent(new Event('input', { bubbles: true }));
        }
        showForm(s);
    }

    // One piece with a number is one. With none chosen the form waits for one, if no other is left on the shelf.
    function showForm(s) {
        if (!form()) return;
        if (!chosen()) document.getElementById('co-piece')?.remove();    // emptied by a booking (resetFields)
        const qty = document.getElementById('co-qty'), isWaiting = !chosen() && needsSerial(s);
        qty.parentElement.querySelectorAll('button, input').forEach(el => { el.disabled = !!chosen(); });
        form().querySelector('[type=submit]').disabled = isWaiting;
        const note = document.getElementById('co-choose');
        if (!isWaiting) { note?.remove(); return; }
        if (note) return;
        const text = document.createElement('p');
        text.id = 'co-choose';
        text.className = 'il-note il-full mb-0';
        text.textContent = t('Choose a serial number from the list.');
        form().prepend(text);
    }

    // ── Lost without a number ──
    // Which piece it was, for Admin and Manager: until it is said, the checkout cannot be written off once every piece has a number
    // The first choice is marked as selected, or the item would count as one with something typed (isTyped in item-panel.js).
    function askLost(s, units) {
        const free = units.pieces.filter(u => u.state === 'free');
        document.querySelectorAll('#lost-checkouts-list [data-link]').forEach(el => el.remove());
        if (!_canWrite || !free.length) return;
        for (const lost of (s.lostCheckouts || []).filter(c => !c.unit)) {
            const row = document.getElementById('found-notes-' + lost.id)?.closest('.il-out');
            if (!row) continue;
            const ask = document.createElement('div');
            ask.className = 'il-out-do mt-2';
            ask.dataset.link = lost.id;
            ask.innerHTML = `<select class="form-control" id="link-unit-${lost.id}" aria-label="${esc(t('Which piece is it?'))}"><option value="" selected>${t('Which piece is it?')}</option>` +
                free.map(u => `<option value="${u.id}">${esc(serialText({ unit: u }))}</option>`).join('') + `</select>
                <button type="button" class="btn il-btn" disabled>${t('Save')}</button>`;
            const pick = ask.querySelector('select'), save = ask.querySelector('button');
            pick.addEventListener('change', () => { save.disabled = !pick.value; });
            save.addEventListener('click', () => link(lost.id, +pick.value));
            row.append(ask);
        }
    }

    function link(recordId, id) {
        return forItem(`link ${recordId}`, async item => {
            const res = await bookItem('units/link', { id, recordId });
            if (res.success) await item.done(t('Changes saved.')); else item.failed(res.error || t('Action failed.'));
        }, { lock: `record ${recordId}`, once: true, fields: { ['link-unit-' + recordId]: '' } });
    }
}());
