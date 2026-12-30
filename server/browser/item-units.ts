// The serial numbers of an item in its view (#10, inventory-detail.js): where each piece is and who has it. A free one can be chosen for
// the form that hands out, and a lost checkout without a number gets the piece it was. An item without numbered pieces has
// nothing of this: no request, no element. A piece that was scanned (_currentUnit) stands first and is chosen at once, not only when
// the list is there: the form never hands out another one, or one without a number, in its place. If it is not free it is let go of again
// and the message says why.
(function () {
    const FIRST = 50;
    // shown: the item in the list; scanned: the Id of its piece that stands first; asked: that piece, until the list says how it is
    let reading = 0, shown: number | null = null, isAll = false, scanned: number | null = null, asked: ItemUnitsPiece | null = null, refused = '';
    itemParts.push({ module: 'units', view });
    // scanned: a piece of the item that is open already, before the item is read again. booked: this one was handed out: that it is out
    // then is no news to say
    window.itemUnits = { scanned: take, booked(id) { if (asked?.id === id) asked = null; } };

    const section = () => document.getElementById('serials-section')!, form = () => document.getElementById('co-form');

    async function view(s: ItemDetails) {
        const mine = ++reading;
        if (shown !== s.id) { section().classList.add('d-none'); section().replaceChildren(); choose(s, null); shown = scanned = asked = null; isAll = false; }
        take(s);
        if (!s.serials) { section().classList.add('d-none'); section().replaceChildren(); settle(s, []); showForm(s); return; }
        shown = s.id;
        showForm(s);
        let units: UnitList | null;
        try { units = await apiGet<UnitList | null>('/api/inventory/units/' + s.id); }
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

    function take(s: ItemDetails) {
        if (!_currentUnit) return;
        asked = _currentUnit;
        scanned = asked.id;
        _currentUnit = null;
        choose(s, asked);
    }

    // How the pieces are: the chosen one is let go of when it cannot be handed out. For the one just scanned the message says why
    function settle(s: ItemDetails, pieces: UnitRow[]) {
        const isFree = (id: number) => pieces.some(u => u.id === id && canTake(u)) && s.availableQuantity > 0;
        if (chosen() && !isFree(chosen())) choose(s, null);
        if (chosen()) askThere(document.getElementById('co-piece')!, pieces.find(u => u.id === chosen()));
        if (asked && _canBook) {
            const unit = pieces.find(u => u.id === asked!.id) as ItemUnit | undefined ?? { ...asked, state: 'removed' } as ItemUnit;
            const { problem } = scanPieces!.meaning({ item: { ...s, unit } as ItemFigures as ItemStatus }, { person: '-' }, scanListCore!.groupsOf(s));
            if (problem) showAlert('modal-alert', problem, 'warning');
            else if (refused && document.getElementById('modal-alert')!.textContent.includes(refused)) clearAlert('modal-alert');    // only what was said about the piece before
            refused = problem ?? '';
        }
        asked = null;
    }

    function showList(s: ItemDetails, units: UnitList) {
        const pieces = units.pieces.filter(u => u.id === scanned).concat(units.pieces.filter(u => u.id !== scanned));
        const rows = isAll ? pieces : pieces.slice(0, FIRST);
        section().innerHTML = `<h3>${t('Serial numbers')}</h3>` + rows.map(u => `<div class="il-out" data-piece="${u.id}"><div class="il-out-say">
            <p><b>${esc(serialText({ unit: u }))}</b>${assetHtml(u)} <span data-state="${u.state}">${unitState(u)}</span>${conditionHtml(u)}
                ${u.record ? `<span>${esc(holderText(u.record))}</span>` : ''} <span class="text-muted">${esc(usualPlace(u))}</span></p>
            ${canTake(u) && _canBook && s.availableQuantity > 0 ? `<div class="il-out-do"><button type="button" class="btn il-btn" data-choose="${u.id}">${t('Check Out')}</button></div>` : ''}</div>
            ${u.parts ? `<button type="button" class="btn btn-link px-0" data-parts="${u.id}" aria-expanded="false">${tn(u.parts, '{0} part', '{0} parts')}</button>` : ''}</div>`).join('') +
            (rows.length < pieces.length ? `<button type="button" class="btn btn-link px-0" data-all>${t('Show all {0}', pieces.length)}</button>` : '') +
            (units.outWithout > 0 ? `<p class="text-muted mt-2" data-without>${tn(units.outWithout, '{0} piece is out without a serial number.', '{0} pieces are out without a serial number.')}</p>` : '');
        window.partsInto?.rows(section(), s, rows); writeOffRows(s, rows);
        window.unitSoftware?.rows(section(), rows, _canBook ? software : null); window.unitSeal?.rows(section(), rows, _canBook ? { ...changes('seal'), manages: _canWrite } : null);
        if (_canBook) conditionRows(section(), rows, units.conditions, (u, id, saved) => save(`condition ${u.id} ${id}`, 'units/condition', { id: u.id, conditionId: id }, { lock: `condition ${u.id}` }, saved), undefined, u => offerPlace(s, u, units.conditions!));
        section().classList.remove('d-none');
        section().querySelectorAll<HTMLElement>('[data-choose]').forEach(button => button.addEventListener('click', () => {
            choose(s, units.pieces.find(u => u.id === +button.dataset.choose!));
            clearAlert('modal-alert');
            form()!.scrollIntoView({ block: 'nearest' });
            if (window.matchMedia('(pointer: fine)').matches) document.getElementById('co-by')!.focus(); else itemView.el!.focus({ preventScroll: true });
        }));
        section().querySelectorAll<HTMLElement>('[data-parts]').forEach(button => button.addEventListener('click', () => partsBelow(s.id, button, { open: (part, piece) => openItemModal(part, piece && { unit: piece }), failed: message => { if (s.id === _currentItemId) showAlert('modal-alert', message, 'danger'); } })));
        section().querySelector('[data-all]')?.addEventListener('click', () => {
            isAll = true;
            showList(s, units);
            (section().querySelectorAll('[data-piece]')[FIRST]!.querySelector('button') || itemView.el!).focus();
        });
    }

    // ── The piece in the form that hands out ──
    const chosen = () => Number((document.getElementById('co-unit') as HTMLInputElement | null)?.value) || 0;

    function choose(s: ItemDetails, unit: ItemUnitsPiece | null | undefined) {
        if (!form()) return;
        document.getElementById('co-piece')?.remove();
        if (unit) {
            const field = document.createElement('div');
            field.id = 'co-piece';
            field.className = 'il-f il-full';
            field.innerHTML = `<label for="co-serial">${t('Serial number')}</label><div class="il-join">
                <input type="text" id="co-serial" class="form-control" readonly><input type="hidden" id="co-unit">
                <button type="button" class="btn il-btn il-btn-sq" aria-label="${esc(t('Remove {0}', serialText({ unit } as { unit: UnitName })))}"><i class="bi bi-x-lg"></i></button></div>`;
            form()!.prepend(field);
            (document.getElementById('co-serial') as HTMLInputElement).value = serialText({ unit } as { unit: UnitName });
            (document.getElementById('co-unit') as HTMLInputElement).value = String(unit.id);
            field.querySelector('button')!.addEventListener('click', () => { choose(s, null); itemView.el!.focus({ preventScroll: true }); });
            (document.getElementById('co-qty') as HTMLInputElement).value = '1';
            askThere(field, unit);
            // For the next booking, if one is on its way: it stays when that one is done
            document.getElementById('co-unit')!.dispatchEvent(new Event('input', { bubbles: true }));
        }
        showForm(s);
    }

    // One piece with a number is one. With none chosen the form waits for one, if no other is left on the shelf.
    function showForm(s: ItemDetails) {
        if (!form()) return;
        if (!chosen()) document.getElementById('co-piece')?.remove();    // emptied by a booking (resetFields)
        const qty = document.getElementById('co-qty')!, isWaiting = !chosen() && needsSerial(s);
        qty.parentElement!.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input').forEach(el => { el.disabled = !!chosen(); });
        form()!.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = isWaiting;
        const note = document.getElementById('co-choose');
        if (!isWaiting) { note?.remove(); return; }
        if (note) return;
        const text = document.createElement('p');
        text.id = 'co-choose';
        text.className = 'il-note il-full mb-0';
        text.textContent = t('Choose a serial number from the list.');
        form()!.prepend(text);
    }

    // ── Lost without a number ──
    // Which piece it was, for Admin and Manager: until it is said, the checkout cannot be written off once every piece has a number
    // The first choice is marked as selected, or the item would count as one with something typed (isTyped in item-panel.js).
    function askLost(s: ItemDetails, units: UnitList) {
        const free = units.pieces.filter(u => u.state === 'free');
        document.querySelectorAll('#lost-checkouts-list [data-link]').forEach(el => el.remove());
        if (!_canWrite || !free.length) return;
        for (const lost of (s.lostCheckouts || []).filter(c => !c.unit)) {
            const row = document.getElementById('found-notes-' + lost.id)?.closest('.il-out');
            if (!row) continue;
            const ask = document.createElement('div');
            ask.className = 'il-out-do mt-2';
            ask.dataset.link = String(lost.id);
            ask.innerHTML = `<select class="form-control" id="link-unit-${lost.id}" aria-label="${esc(t('Which piece is it?'))}"><option value="" selected>${t('Which piece is it?')}</option>` +
                free.map(u => `<option value="${u.id}">${esc(serialText({ unit: u }))}</option>`).join('') + `</select>
                <button type="button" class="btn il-btn" disabled>${t('Save')}</button>`;
            const pick = ask.querySelector('select')!, button = ask.querySelector('button')!;
            pick.addEventListener('change', () => { button.disabled = !pick.value; });
            button.addEventListener('click', () => link(lost.id, +pick.value));
            row.append(ask);
        }
    }

    const link = (recordId: number, id: number) => save(`link ${recordId}`, 'units/link', { id, recordId }, { lock: `record ${recordId}`, once: true, fields: { ['link-unit-' + recordId]: '' } });
    // What is on a piece (#459): unit-software.js sends it, and the item is read again
    // null: it was cancelled (unit-seal.js)
    const changes = (lock: string) => ({
        run: (what: string, send: () => Promise<string | null>) => forItem(what, async item => {
            let said;
            try { said = await send(); } catch (message) { item.failed(typeof message === 'string' ? message : t('Action failed.')); return; }
            if (said !== null) await item.done(said);
        }, { lock }),
        left: () => itemView.askNoMore()
    });
    const software: UnitSoftwareHandlers = { ...changes('software'), scan: code => deskTake(code) };
    const save = (what: string, path: string, body: Record<string, unknown>, options: BookingOptions, saved?: () => void) => forItem(what, async item => {
        const res = await bookItem(path, body);
        if (res.success) saved?.();
        if (res.success) await item.done(t('Changes saved.')); else item.failed(res.error || t('Action failed.'));
    }, options);
}());

// ── In the edit window, for Admin and Manager (inventory-edit.js) ──
// One field takes the numbers: Enter saves one at once and the cursor stays, so that a scanner can enter one after the other. What is entered
// is sent in order, one request at a time. A question of the server holds the rest back. It is answered with its buttons only,
// which never have the cursor by themselves, so that the Enter of the next scan answers nothing. A number that was refused stays named below
// the field until the window is closed. The window does not close over a question or a number that is on its way, nor when that one is refused.
(function () {
    const FIRST = 50, UNITS = '/api/inventory/units/';
    const el = <Kind extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as Kind;
    // The item in the window, null for one that has no such numbers. item: its data, as inventory-edit.js keeps it up to date; pieces: what
    // was added here first, then by serial number; offers: by piece, the checkouts without a number that may be about it; said: by piece, a message;
    // open: the piece being changed or removed, { id, is, text }; jobs: what waits, the first one is on its way or has the question `asked`;
    // failed: the reasons of all that were refused
    let now: ItemUnitsEdit | null = null;
    Object.assign(itemParts.find(part => part.module === 'units')!, { edit, beforeSave });    // the same part as in the view

    function edit(item: EditedItem) {
        now = null;
        const isOn = item.itemType === 'Reusable' && _canWrite;
        el('edit-units-block').classList.toggle('d-none', !isOn);
        if (!isOn) return;
        el<HTMLInputElement>('edit-serial').value = '';
        now = { item, pieces: [], added: [], offers: new Map(), said: new Map(), refused: new Map(), open: null, isAll: false,
            jobs: [], asked: null, isBusy: false, waiting: [], isRaising: false, isUsed: false, isClosing: false, failed: [] };
        showQuestion(now); showRefused(now); draw(now);
        if (item.serials) push(now, { read: true });
    }

    // ── Sending ──
    const isSending = (w: ItemUnitsEdit) => w.isBusy && w.jobs.some(job => !job.read);
    const idle = async (w: ItemUnitsEdit) => { while (isSending(w)) await new Promise<void>(done => { w.waiting.push(done); }); };
    // Why the window cannot be saved or closed once everything is sent; nothing if it can
    async function problemOf(w: ItemUnitsEdit) {
        const before = w.failed.length;
        await idle(w);
        return w.asked ? firstTheQuestion(w) : w.failed.slice(before).at(-1);
    }
    const sound = (kind: ScanSound) => window.scanFeedback?.play(kind);

    function push(w: ItemUnitsEdit, job: ItemUnitsReading | Omit<ItemUnitsSending, 'answers'>) {
        if (job.id && job.path !== 'condition' && w.jobs.some(other => other.id === job.id && other.path === job.path && other.body.serialNumber === job.body.serialNumber && other.body.number === job.body.number)) return;    // pressed twice; of a condition the last choice counts (waiting, below)
        w.jobs.push({ answers: {}, ...job });
        work(w);
    }

    async function work(w: ItemUnitsEdit) {
        if (w.isBusy || w.asked) return;
        w.isBusy = true;
        try {
            while (w.jobs.length && !w.asked) {
                if (w.jobs[0]!.read) await read(w); else await send(w, w.jobs[0] as ItemUnitsSending);
                if (!w.asked) w.jobs.shift();
            }
        } finally {
            w.isBusy = false;
            w.waiting.splice(0).forEach(done => done());
        }
    }

    // After one Yes the quantity goes up with every further number, and up to a higher one that is typed and not saved yet
    const mayRaise = (w: ItemUnitsEdit) => w.isRaising || Number(el<HTMLInputElement>('edit-quantity').value) > w.item.quantity;

    async function send(w: ItemUnitsEdit, job: ItemUnitsSending) {
        const isAdd = job.path === 'add', body: ItemUnitsBody = { ...job.body, ...(isAdd && mayRaise(w) ? { raise: true } : {}), ...job.answers };
        let answer: unknown;
        try {
            const res = await apiFetch(UNITS + job.path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (res.status === 409) {
                const question = await res.json() as UnitQuestion;
                if (!question.ask) throw question.error;
                if (job.path === 'rename' && w.open?.id === job.id && w.open!.is === 'rename' && w.open!.text !== job.body.serialNumber) return;    // typed anew meanwhile
                w.asked = { ...question, job } as ItemUnitsAsked;
                if (isAdd) sound('bad');
                showQuestion(w);
                return;
            }
            answer = await (await throwIfFailed(res)).json();
        } catch (msg) {
            const text = typeof msg === 'string' ? msg : t('Action failed.');
            w.failed.push(`${job.name}: ${text}`);
            if (isAdd) { w.refused.set(job.name, text); showRefused(w); sound('bad'); } else w.said.set(job.id!, { text, isBad: true });
            await read(w);    // somebody else may have changed them, or the answer was lost
            if (!isAdd && !w.pieces.some(u => u.id === job.id)) { w.refused.set(job.name, text); showRefused(w); }    // it has no row any more
            return;
        }
        if (itemView.inPanel) window.inventoryList?.noRefusal(); else itemView.changed(w.item.id);    // the panel reads its item again when this window closes
        await job.done(answer, body);
        if (isAdd) sound('ok');
    }

    // Without an answer the list stays as it is, or says why there is none. The window does not wait: it can show another item by then
    async function read(w: ItemUnitsEdit) {
        try {
            const units = await apiGet<UnitList | null>(UNITS + w.item.id);
            if (w !== now) return;
            w.pieces = units ? units.pieces : []; w.conditions = units?.conditions;
            w.problem = null;
            if (units && (units.quantity !== w.item.quantity || units.pieces.length !== (w.item.serials?.active || 0))) editPiecesChanged(units.quantity, units.pieces.length, [w.item.quantity]);
        } catch (msg) { if (w !== now) return; if (!w.pieces.length) w.problem = String(msg); }
        draw(w);
    }

    // ── The field ──
    function enter() {
        const w = now, field = el<HTMLInputElement>('edit-serial'), serial = field.value.trim();
        field.value = '';
        if (!w || !serial) return;
        w.isUsed = true;
        window.scanFeedback?.wake();
        if (w.asked) sound('bad');    // it waits: somebody has to look at the question first
        push(w, { path: 'add', name: 'S/N ' + serial, body: { itemId: w.item.id, serialNumber: serial }, done: (answer, body) => added(w, answer as UnitAdded, body) });
    }

    function added(w: ItemUnitsEdit, answer: UnitAdded, { raise }: ItemUnitsBody) {
        const { id, serialNumber, assetNumber, condition } = answer, { quantity } = w.item, active = (w.item.serials?.active || 0) + 1;
        // What the server raises the quantity to when it is asked to (unit-edit.ts): to the number of numbers, or by a piece that had left it
        const own = !raise ? [quantity] : active > quantity ? [active] : answer.restored ? [quantity, quantity + 1] : [quantity];
        w.pieces.push({ id, serialNumber, assetNumber, condition, state: 'free', location: w.item.location, locationIn: w.item.locationIn, record: null });
        w.added = [id, ...w.added.filter(other => other !== id)];
        w.refused.delete('S/N ' + serialNumber);
        if (answer.restored) w.said.set(id, { text: t('S/N {0} is back with its history.', serialNumber) }); else w.said.delete(id);
        if (answer.outWithout) w.offers.set(id, answer.outWithout);
        editPiecesChanged(answer.quantity, answer.active, own);
        showRefused(w); draw(w);
        if (condition !== undefined && !w.conditions) push(w, { read: true });    // the first number of the item: what its pieces can get is not known yet
    }

    function showRefused(w: ItemUnitsEdit) {
        el('edit-serial-refused').innerHTML = [...w.refused].map(([name, text]) => `<p class="il-err mb-0" data-refused><b class="text-break">${esc(name)}</b> <span></span></p>`).join('');
        [...w.refused.values()].forEach((text, i) => fillAlert(el('edit-serial-refused').children[i]!.querySelector('span')!, text));
    }

    // ── A question ──
    const ANSWERS = {
        product: () => [t('Add anyway'), t('Do not add')],
        quantity: () => [t('Raise the quantity'), t('Do not add')],
        back: () => [t('Raise the quantity'), t('Do not raise')],
    };

    function showQuestion(w: ItemUnitsEdit) {
        const box = el('edit-serial-ask');
        if (!w.asked) { box.replaceChildren(); return; }
        const { ask, error, job } = w.asked, [yes, no] = ANSWERS[ask]();
        box.innerHTML = `<div class="il-note il-note-alarm mt-2"><div><p class="mb-2"><b class="text-break">${esc(job.about || job.name)}</b> ${esc(error)}</p>
            <div class="d-flex flex-wrap gap-2"><button type="button" class="btn il-btn" data-yes>${yes}</button><button type="button" class="btn il-btn" data-no>${no}</button></div></div></div>`;
        box.querySelector('[data-yes]')!.addEventListener('click', () => answer(w, true));
        box.querySelector('[data-no]')!.addEventListener('click', () => answer(w, false));
        box.scrollIntoView({ block: 'nearest' });
    }

    // The same request again with every answer so far, or the number is left out
    function answer(w: ItemUnitsEdit, isYes: boolean) {
        const { ask, job } = w.asked!;
        w.asked = null;
        if (ask === 'product') job.answers.sameOnEvery = true; else job.answers.raise = isYes;
        if (ask !== 'product' && isYes) w.isRaising = true;
        if (!isYes && ask !== 'back') w.jobs.shift();
        showQuestion(w);
        clearAlert('edit-alert'); keepField(); work(w);
    }
    const firstTheQuestion = (w: ItemUnitsEdit) => t('Answer the question about {0} first.', w.asked!.job.about || w.asked!.job.name);

    // The number a question is about was typed anew, or stays as it was: nothing is left to answer
    function withdraw(w: ItemUnitsEdit, id: number) {
        if (w.asked?.job.path !== 'rename' || w.asked.job.id !== id) return;
        w.asked = null;
        w.jobs.shift();
        showQuestion(w);
        clearAlert('edit-alert');
        work(w);
    }

    // The next scan goes into the field in any case (sendScansTo). On a touch screen the cursor would open the keyboard.
    function keepField() { (window.matchMedia('(pointer: fine)').matches ? el('edit-serial') : el('editItemModal')).focus({ preventScroll: true }); }

    // ── The list ──
    function draw(w: ItemUnitsEdit) {
        const isNew = (u: UnitRow) => w.added.includes(u.id), field = document.activeElement as HTMLInputElement | null, at = field?.id;
        const cursor = at === 'edit-serial-rename' && [field!.selectionStart, field!.selectionEnd, field!.selectionDirection!] as const;
        if (w.open && !w.pieces.some(u => u.id === w.open!.id)) w.open = null;
        const rows = (w.added.map(id => w.pieces.find(u => u.id === id)).filter(Boolean) as UnitRow[]).concat(w.pieces.filter(u => !isNew(u)));
        const shown = w.isAll ? rows : rows.slice(0, FIRST);
        el('edit-serials').innerHTML = (w.problem ? `<p class="text-danger mt-2">${esc(w.problem)}</p>` : '') +
            (rows.length ? `<div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2 mb-1">
                <p class="text-muted mb-0" data-count>${t('With a serial number: {0} of {1}', rows.length, w.item.quantity)}</p>${labelsLink(w)}</div>` : '') +
            shown.map(u => rowHtml(w, u)).join('') +
            (shown.length < rows.length ? `<button type="button" class="btn btn-link px-0" data-act="all">${t('Show all {0}', rows.length)}</button>` : '');
        conditionRows(el('edit-serials'), shown.filter(u => u.id !== w.open?.id), w.conditions, (u, conditionId) => {
            push(w, { path: 'condition', id: u.id, name: serialText({ unit: u }), body: { id: u.id, conditionId }, done(answer: UnitConditionSet) { Object.assign(w.pieces.find(piece => piece.id === u.id) || u, answer); w.said.delete(u.id); draw(w); } });
            keepField();
        }, u => w.jobs.filter(job => job.path === 'condition' && job.id === u.id).at(-1)?.body!.conditionId);
        el('edit-serials').querySelectorAll('[data-said]').forEach(line => fillAlert(line, w.said.get(+line.closest<HTMLElement>('[data-piece]')!.dataset.piece!)!.text));
        if (!cursor || !w.open) return;
        el(at)?.focus({ preventScroll: true });    // somebody is typing in it: the cursor and what is selected stay
        el<HTMLInputElement>(at)?.setSelectionRange(...cursor);
    }

    // The labels of all of them (Reports > Barcode Sheet). In a tab of its own, so that nothing typed here is lost
    const labelsLink = (w: ItemUnitsEdit) => (window.modules?.reports && window.modules.labels ? `<a class="btn il-btn il-btn-quiet" data-labels target="_blank" rel="noopener"
        href="/Reports?tab=barcodes&amp;show=serials&amp;pick=${w.item.id}"><i class="bi bi-printer" aria-hidden="true"></i>${t('Print labels')}</a>` : '');

    function rowHtml(w: ItemUnitsEdit, u: UnitRow): string {
        const name = esc(serialText({ unit: u })), said = w.said.get(u.id), open = w.open?.id === u.id ? w.open : null;
        const button = (act: string, text: string, more = '') => `<button type="button" class="btn il-btn" data-act="${act}"${more}>${text}</button>`;
        const offers = (u.state === 'free' && w.offers.get(u.id) || []).map(o => button('link', `${esc(o.check ? t('It was in check at {0}', o.holder) : t('This is the one from {0}', machineChoice({ machine: o.holder, comesBack: o.comesBack })))}${o.quantity > 1 ? ` (x${o.quantity})` : ''}`, ` data-record="${o.recordId}"`));
        if (offers.length && w.item.availableQuantity > 0) offers.unshift(button('shelf', t('It was on the shelf')));
        return `<div class="il-out" data-piece="${u.id}"><div class="il-out-say">
            <p><b>${name}</b>${assetHtml(u)} <span data-state="${u.state}">${unitState(u)}</span>${conditionHtml(u)}
                ${u.record ? `<span>${esc(holderText(u.record))}</span>` : ''} <span class="text-muted">${esc(usualPlace(u))}</span></p>
            ${open ? '' : `<div class="il-out-do">
                <button type="button" class="btn il-btn il-btn-sq" data-act="rename" title="${t('Edit')}" aria-label="${t('Edit')}: ${name}"><i class="bi bi-pencil"></i></button>${window.assetNumberName ? `
                <button type="button" class="btn il-btn il-btn-sq" data-act="asset" title="${esc(assetNumberName)}" aria-label="${t('Edit')}: ${esc(assetNumberName)}, ${name}"><i class="bi bi-tag"></i></button>` : ''}
                ${u.state === 'free' ? `<button type="button" class="btn il-btn il-btn-sq" data-act="remove" title="${t('Remove')}" aria-label="${esc(t('Remove {0}', serialText({ unit: u })))}"><i class="bi bi-x-lg"></i></button>` : ''}</div>`}</div>
            ${said ? `<p class="${said.isBad ? 'il-err' : 'text-muted'} mb-1" data-said role="status"></p>` : ''}
            ${offers.length ? `<div class="il-out-do justify-content-start" data-offers>${offers.join('')}</div>` : ''}
            ${open && open.is !== 'remove' ? `<div class="il-out-do mt-1"><input type="text" id="edit-serial-rename" class="form-control" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(open.text)}" aria-label="${open.is === 'asset' ? esc(assetNumberName) : t('Serial number')}">
                ${button('save', t('Save'))}${button('cancel', t('Cancel'))}</div>` : ''}
            ${open?.is === 'remove' ? `<div class="il-out-do mt-1">${button('gone', t('Piece is gone (quantity -1)'))}${button('only', t('Only remove the number'))}${button('cancel', t('Cancel'))}</div>` : ''}</div>`;
    }

    const act = {
        all(w: ItemUnitsEdit) { w.isAll = true; draw(w); el('edit-serials').querySelectorAll('[data-piece]')[FIRST]!.querySelector('button')?.focus(); },
        rename(w: ItemUnitsEdit, u: UnitRow) { type(w, { id: u.id, is: 'rename', text: u.serialNumber }); },
        asset(w: ItemUnitsEdit, u: UnitRow) { type(w, { id: u.id, is: 'asset', text: u.assetNumber || '' }); },
        remove(w: ItemUnitsEdit, u: UnitRow) {
            w.open = { id: u.id, is: 'remove' };
            w.said.delete(u.id);
            draw(w);
            el('edit-serials').querySelector<HTMLElement>('[data-act=cancel]')!.focus();
        },
        cancel(w: ItemUnitsEdit, u: { id: number }) { const isAsset = w.open?.is === 'asset'; w.open = null; draw(w); keepField(); if (!isAsset) withdraw(w, u.id); },
        save(w: ItemUnitsEdit) { saveRename(w); },
        gone(w: ItemUnitsEdit, u: UnitRow) { remove(w, u, true); },
        only(w: ItemUnitsEdit, u: UnitRow) { remove(w, u, false); },
        shelf(w: ItemUnitsEdit, u: UnitRow) { w.offers.delete(u.id); draw(w); keepField(); },
        // The piece is the one somebody has: that checkout (of a check place or machine, the one the server took) has one less for the other new numbers
        link(w: ItemUnitsEdit, u: UnitRow, record: number) {
            push(w, { path: 'link', id: u.id, name: serialText({ unit: u }), body: { id: u.id, recordId: record }, async done(answer: { recordId: number }) {
                const taken = w.offers.get(u.id)?.some(o => o.recordId === answer.recordId) ? answer.recordId : record;
                w.offers.delete(u.id);
                for (const [id, offers] of w.offers) {
                    const left = offers.map(o => (o.recordId === taken ? { ...o, quantity: o.quantity - 1 } : o)).filter(o => o.quantity > 0);
                    if (left.length) w.offers.set(id, left); else w.offers.delete(id);
                }
                await read(w);
            } });
            keepField();
        },
    };

    // A number of a piece in a field of its row: its serial number, or its additional one (#457)
    function type(w: ItemUnitsEdit, open: ItemUnitsRename) { w.open = open; w.said.delete(open.id); draw(w); el<HTMLInputElement>('edit-serial-rename').select(); }

    function saveRename(w: ItemUnitsEdit) {
        const { id, is, text } = w.open as ItemUnitsRename, piece = w.pieces.find(u => u.id === id)!, name = serialText({ unit: piece });
        push(w, { path: is, id, name, about: `${name} → ${text.trim()}`, body: is === 'asset' ? { id, number: text } : { id, serialNumber: text }, done(answer: UnitName | UnitAssetSet) {
            Object.assign(piece, answer);
            w.said.delete(id);
            const isDone = w.open?.id === id && w.open.is === is && w.open.text === text;    // not when it was typed anew in the meantime
            if (isDone) w.open = null;
            draw(w);
            if (isDone) keepField();
        } });
        const field = document.activeElement as HTMLInputElement;
        if (field.id === 'edit-serial-rename') field.select();    // if it is refused, the next one is typed or scanned over it
    }

    function remove(w: ItemUnitsEdit, u: UnitRow, gone: boolean) {
        w.open = null; draw(w); keepField();
        push(w, { path: 'remove', id: u.id, name: serialText({ unit: u }), body: { id: u.id, gone }, done(answer: { quantity: number; active: number }) {
            w.pieces = w.pieces.filter(piece => piece.id !== u.id);
            w.offers.delete(u.id);
            editPiecesChanged(answer.quantity, answer.active, [w.item.quantity - (gone ? 1 : 0)]);
            draw(w);
        } });
    }

    // ── The window ──
    // Save takes along what was typed and not entered yet. Anything it cannot save keeps the window open
    async function beforeSave() {
        const w = now;
        if (!w) return;
        const piece = w.pieces.find(u => u.id === w.open?.id), stored = w.open?.is === 'asset' ? piece?.assetNumber || '' : piece?.serialNumber;
        if (w.open && w.open.is !== 'remove' && w.open.text !== stored) saveRename(w);
        if (el<HTMLInputElement>('edit-serial').value.trim()) enter();
        const problem = await problemOf(w);
        if (problem) throw problem;
    }

    function listen() {
        const field = el<HTMLInputElement>('edit-serial'), list = el('edit-serials'), win = el('editItemModal');
        if (!field) return;
        field.addEventListener('focus', () => { if (now) now.isUsed = true; });
        field.addEventListener('keydown', e => {
            if (e.key !== 'Enter' || e.isComposing) return;
            e.preventDefault();
            if (!e.repeat) enter();
        });
        el('edit-serial-add').addEventListener('click', () => { enter(); field.focus(); });
        // Without the cursor in a field, or while it is in the quantity, a scan goes there too, once the field was used for this item
        sendScansTo(field, () => !!now?.isUsed && win.classList.contains('show') && field.checkVisibility() && !document.querySelector('#upcLookupModal.show'));
        list.addEventListener('click', e => {
            const button = (e.target as Element).closest<HTMLElement>('[data-act]'), row = button?.closest<HTMLElement>('[data-piece]');
            if (button && now) (act as Record<string, ItemUnitsAct>)[button.dataset.act!]!(now, (row && now.pieces.find(u => u.id === +row.dataset.piece!))!, +button.dataset.record!);
        });
        list.addEventListener('input', e => { if (!now?.open || (e.target as Element).id !== 'edit-serial-rename') return; now.open.text = (e.target as HTMLInputElement).value; if (now.open.is !== 'asset') withdraw(now, now.open.id); });
        list.addEventListener('keydown', e => {
            if ((e.target as Element).id !== 'edit-serial-rename' || e.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) saveRename(now!); }
            if (e.key === 'Escape') { e.stopPropagation(); act.cancel(now!, now!.open!); }    // not the window
        });
        win.addEventListener('hide.bs.modal', e => {
            const w = now;
            if (!w || !isSending(w) && !w.asked) return;
            e.preventDefault();
            if (w.asked) { showEditAlert(firstTheQuestion(w), 'warning'); return; }
            if (w.isClosing) return;
            w.isClosing = true;
            problemOf(w).then(problem => { w.isClosing = false; if (problem) showEditAlert(problem, 'warning'); else _editModal!.hide(); });
        });
    }
    document.addEventListener('DOMContentLoaded', listen);
}());
