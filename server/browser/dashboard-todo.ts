// The list "To do today" of the overview (server/src/modules/dashboard/view/todo.ts): checks a piece in or releases it from
// check, and takes that back again (check-in-undo.js), opens an item where there is something to do, and moves between the rows
// with the keys. After dashboard.js.
//
// A row that is booked says so and stays where it is, so that nothing moves under the finger; then the page is read again for
// every part with data-fresh. When a booking fails, the list itself is drawn anew as well: somebody else may have been faster, or
// the answer got lost. What was typed and the cursor stay.
//
// A check of software or a licence (#459) is reported in the same way, but cannot be taken back.
(function () {
    const todo = document.getElementById('todo');
    if (!todo) return;
    const BRAKE = 700;    // ms in which a second click belongs to the first one
    const booking = new Set<string>(), failed = new Map<string, { name: string; message: unknown }>();    // the records on their way, and what went wrong with others; that of software has an s before its Id
    const done = new Map<string, { offer: UndoOffer; row: Element }>();    // the records booked here: { offer, row: as it was before }
    let pressed: { row: Element | null; at: number } = { row: null, at: -Infinity };       // the booking pressed last; without a row: the list was drawn anew
    let reads = 0, whole = false;
    const CALM = 300;     // ms without a character before an Enter in a note books (as holdScans, inventory-book.js)
    let lastKey = -Infinity;
    const keys = window.scanKeys && scanKeys.reader();

    const BOOKS = '[data-book], [data-checked]', idOf = ({ dataset }: HTMLElement) => dataset.book ?? `s${dataset.checked!}`;
    const buttonOf = (id: string) => todo.querySelector<HTMLButtonElement>(id.startsWith('s') ? `[data-checked="${id.slice(1)}"]` : `[data-book="${id}"]`);
    const noteOf = (id: string) => document.getElementById(`note-${id}`) as HTMLInputElement | null;
    const rowOf = (el: Element) => el.closest('.il-job')!;
    const names = () => [...todo.querySelectorAll<HTMLElement>('.il-open')];
    const free = () => document.activeElement === document.body;

    // ── Booking ──────────────────────────────────────────────────────────
    function begin(button: HTMLButtonElement, id: string) {
        booking.add(id);
        failed.delete(id);
        rowOf(button).querySelector('.il-wrong')?.remove();
        pressed = { row: rowOf(button), at: performance.now() };
    }
    /** at: the place of its row in the list */
    async function notBooked(id: string, name: string, message: unknown, at: number, byKey: boolean) {
        booking.delete(id);
        failed.set(id, { name, message });
        await readAgain(true);
        if (byKey && free()) (buttonOf(id) ?? names()[Math.min(at, names().length - 1)])?.focus();
    }
    /** The day it was due goes along: when somebody else reported that one already, nothing changes. */
    async function markChecked(button: HTMLButtonElement, byKey: boolean) {
        const id = idOf(button), way = rowOf(button).querySelector<HTMLElement>('.il-open')!, at = names().indexOf(way), name = way.querySelector('b')!.textContent!;
        if (button.disabled || booking.has(id)) return;
        begin(button, id);
        button.disabled = true;
        try { await apiSend('/api/software/checked', { id: Number(button.dataset.checked), dueOn: button.dataset.due }); } catch (message) {
            await notBooked(id, name, message, at, byKey);
            return;
        }
        booking.delete(id);
        booked(id, name, undefined, byKey);
        await readAgain(false);
    }
    async function book(button: HTMLButtonElement, byKey: boolean) {
        const id = button.dataset.book!;
        if (button.disabled || booking.has(id)) return;
        const at = names().indexOf(rowOf(button).querySelector<HTMLElement>('.il-open')!), item = rowOf(button).querySelector('.il-open b')!.textContent!;
        const name = button.dataset.piece ?? item;    // with the serial number of a piece
        const note = noteOf(id), notes = note?.hidden ? '' : note?.value.trim();    // one that was put away is not sent
        begin(button, id);
        const row = rowOf(button).cloneNode(true) as Element, before = row.querySelector('.il-open i')?.textContent;
        button.disabled = true;
        let offer, other = false, said: string | null = null;
        try {
            // Without a note none is sent, so that the record keeps the one it has
            const sent = await sendSealed('/api/inventory/checkin', notes || window.sealAsk ? { recordId: Number(id), notes: notes || null } : { recordId: Number(id) }, button.parentElement, name);
            if (sent === null) { booking.delete(id); button.disabled = false; return; }    // the question about its seal was cancelled (#460)
            const answer = await sent.json().catch(() => null) as CheckedInRecord | null;
            said = window.sealAsk?.said(sent) ?? null;
            other = Boolean(answer) && String(answer!.id) !== id;
            offer = undoOffer(answer, { name: item, check: 'check' in button.dataset, typed: notes, before });
        } catch (message) {
            await notBooked(id, name, message, at, byKey);
            return;
        }
        booking.delete(id);
        // Nobody can tell the pieces in one check place apart: another record of it ended (server/src/stock/groups.ts), so this row stays
        if (other) {
            if (offer) offerUndo(offer, false);
            await readAgain(true);
            if (byKey && free()) names()[Math.min(at, names().length - 1)]?.focus();
            return;
        }
        if (offer) done.set(id, { offer, row });
        booked(id, name, notes, byKey, said);
        if (offer) offerUndo(offer, true);
        await readAgain(false);
    }

    /** said: what came of the question about its seal; it names the piece itself */
    function booked(id: string, name: string, notes: string | undefined, byKey: boolean, said: string | null = null) {
        const button = buttonOf(id);
        if (!button) return;
        const row = rowOf(button), text = said !== null ? said.replace(`${name}: `, '') : 'checked' in button.dataset ? t('Marked as checked.') : 'check' in button.dataset ? t('Back in stock.') : t('Checked in.');
        row.classList.add('il-done');
        row.querySelector('.il-much')!.innerHTML = '<i class="bi bi-check-lg il-ok" aria-hidden="true"></i>';
        row.querySelector('.il-open b')!.textContent = name;    // with the serial number of a piece, which the line below had
        row.querySelector('.il-open small')!.textContent = notes ? `${text} · ${notes}` : text;
        noteOf(id)?.remove();
        if (done.has(id)) row.querySelector('.il-act')!.innerHTML = `<button type="button" class="btn il-btn" data-undo="${id}" aria-label="${escHtml(t('Undo'))}: ${escHtml(name)}"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>${escHtml(t('Undo'))}</button>`;
        else row.querySelector('.il-act')!.remove();
        pressed = { row, at: performance.now() };    // a click too many is not for "Undo"
        row.querySelector('.il-wrong')?.remove();    // the hint of an Enter in the note meanwhile
        document.getElementById('todo-said')!.textContent = `${name}: ${text}`;
        if (byKey && free()) row.querySelector<HTMLElement>('.il-open')!.focus();
    }

    // ── Taken back ───────────────────────────────────────────────────────
    async function takeBack(button: HTMLButtonElement, byKey: boolean) {
        const id = button.dataset.undo!, row = rowOf(button);
        row.querySelector('.il-wrong')?.remove();
        button.disabled = true;
        try { await undoCheckIn(done.get(id)!.offer); } catch (message) {
            button.disabled = false;
            if (row.isConnected) sayAt(row, message, 'il-bad'); else showToast(message as string, 'danger');
            if (byKey && free()) button.focus();
            return;
        }
        if (byKey && free()) (buttonOf(id) ? rowOf(buttonOf(id)!).querySelector<HTMLElement>('.il-open') : names()[0])?.focus();
    }
    // By the button of the row or of the message: the row is as it was; without one the list is drawn anew
    document.addEventListener('checkin-undone', e => {
        e.preventDefault();
        const id = String((e as CustomEvent<UndoOffer>).detail.recordId), now = todo.querySelector(`[data-undo="${id}"]`), was = done.get(id)?.row;
        done.delete(id);
        if (!now || !was) { readAgain(true); return; }
        rowOf(now).replaceWith(was);
        pressed = { row: was, at: performance.now() };
        readAgain(false);
    });
    // Refused: the row stays and says why, the rest of the page may have changed
    document.addEventListener('checkin-not-undone', () => { readAgain(false); });

    // Says at each row what went wrong with it; one that is gone by now says it as a note of the page
    function tell() {
        for (const [id, { name, message }] of failed) {
            const button = buttonOf(id);
            if (!button) { failed.delete(id); showToast(`${name}: ${message}`, 'danger'); continue; }
            button.disabled = false;
            sayAt(rowOf(button), message, 'il-bad');
        }
    }
    function sayAt(row: Element, message: unknown, tone: string) {
        row.querySelector('.il-wrong')?.remove();
        const line = document.createElement('p');
        line.className = `il-wrong ${tone}`;
        line.setAttribute('role', 'alert');
        fillAlert(line, message);
        row.append(line);
    }

    // ── The page read again ──────────────────────────────────────────────
    // Only the last answer counts; whoever needed the whole list gets it with that one. The address says which chip is chosen (?todo=, #454)
    async function readAgain(all: boolean) {
        const mine = ++reads;
        whole ||= all;
        let page: Document | null = null;
        try {
            const answer = await apiFetch('/' + location.search, { cache: 'no-store' });
            if (answer.ok) page = new DOMParser().parseFromString(await answer.text(), 'text/html');
        } catch { /* what is shown stays */ }
        if (mine !== reads) return;
        if (page?.getElementById('todo-list')) {
            for (const part of document.querySelectorAll<HTMLElement>('[data-fresh]')) {
                const now = page.querySelector(`[data-fresh="${part.dataset.fresh}"]`);
                if (part.closest('#todo-list')) part.textContent = now ? now.textContent : '0';    // the number of a group
                else if (now) part.replaceWith(now);
            }
            if (whole) drawList(page!.getElementById('todo-list')!);    // after the numbers, which are read from it
            hydrateDates();
            turnPages();
            loadAvailableItems();
        }
        whole = false;
        tell();
    }

    function drawList(now: HTMLElement) {
        const typed = [...todo!.querySelectorAll<HTMLInputElement>('.il-remark:not([hidden])')].map((field): [string, string] => [field.id, field.value]);
        const on = document.activeElement, was = todo!.contains(on) ? on as HTMLInputElement : null, at = was && rowOf(was) ? names().indexOf(rowOf(was).querySelector<HTMLElement>('.il-open')!) : -1;
        const books = was && rowOf(was)?.querySelector<HTMLElement>(BOOKS), record = books && idOf(books), marks = was?.matches('.il-remark') ? [was.selectionStart, was.selectionEnd] as const : null;
        const chip = was?.matches('.il-chip') ? was.getAttribute('href') : null;
        const which = was && ['.il-remark', '[data-note]', BOOKS, '.il-open'].find(kind => was.matches(kind));
        document.getElementById('todo-list')!.replaceWith(now);
        pressed = { row: null, at: performance.now() };
        chosenInSight();
        for (const [id, value] of typed) {
            const field = document.getElementById(id) as HTMLInputElement | null;
            if (field) { showNote(field, true); field.value = value; }
        }
        for (const id of booking) if (buttonOf(id)) buttonOf(id)!.disabled = true;
        if (!was) return;
        const row = record && buttonOf(record) ? rowOf(buttonOf(record)!) : null;
        const place = chip ? todo!.querySelector<HTMLElement>(`.il-chip[href="${chip}"]`) : row ? row.querySelector<HTMLInputElement>(which ?? '.il-open') : names()[Math.min(Math.max(at, 0), names().length - 1)];
        place?.focus();
        if (row && marks) (place as HTMLInputElement).setSelectionRange(...marks);
    }

    // On a phone the chips are one line that scrolls: the chosen one is in sight
    function chosenInSight() {
        const chips = todo!.querySelector<HTMLElement>('.il-chips'), chosen = chips?.querySelector<HTMLElement>('[aria-current]');
        if (chips && chosen) chips.scrollLeft = chosen.offsetLeft - chips.offsetLeft - (chips.clientWidth - chosen.offsetWidth) / 2;
    }
    chosenInSight();

    // ── The note, and the ways into the item window ──────────────────────
    function showNote(field: HTMLInputElement, on: boolean) {
        field.hidden = !on;
        if (!on) rowOf(field).querySelector('.il-wrong.il-info')?.remove();
        rowOf(field).querySelector('[data-note]')!.setAttribute('aria-expanded', String(on));
    }

    // Opens the item and then the place in its window, unless that was closed or shows another item by then. The window takes the
    // cursor once it is open, so this waits for both
    async function openAt(id: number, place: () => void) {
        const win = document.getElementById('itemDetailModal')!;
        const open = new Promise(resolve => { win.addEventListener('shown.bs.modal', resolve, { once: true }); });
        await Promise.all([openItemModal(id), open]);
        if (_currentItemId === id) place();
    }
    const refill = () => { const field = document.getElementById('adjust-qty') as HTMLInputElement | null; field?.focus(); field?.select(); };
    const service = () => { activateTab('view-tab-maintenance-btn'); document.getElementById('view-tab-maintenance-btn')?.focus(); };

    // ── Clicks and keys ──────────────────────────────────────────────────
    // The second click of a double click does nothing, whatever stands there by then
    todo.addEventListener('click', e => {
        if (e.timeStamp - pressed.at >= BRAKE || pressed.row && pressed.row !== rowOf(e.target as Element)) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);
    todo.addEventListener('click', e => {
        const button = (e.target as Element).closest('button');
        if (!button) return;
        const { book: record, undo, refill: low, service: due } = button.dataset;
        if (record) book(button, e.detail === 0);
        else if ('checked' in button.dataset) markChecked(button, e.detail === 0);
        else if (undo) takeBack(button, e.detail === 0);
        else if (low) openAt(Number(low), refill);
        else if (due) openAt(Number(due), service);
        else if ('note' in button.dataset) {
            const field = document.getElementById(button.getAttribute('aria-controls')!) as HTMLInputElement;
            showNote(field, field.hidden as boolean);
            if (!field.hidden) field.focus();
        }
    });

    todo.addEventListener('keydown', e => {
        if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; }    // a key held down books and opens once
        if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
        if ((e.target as Element).matches('.il-remark')) { noteKey(e); return; }
        if (e.shiftKey) return;
        const all = names(), at = all.indexOf(rowOf(e.target as Element)?.querySelector<HTMLElement>('.il-open')!);
        const to = ({ ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: all.length - 1 } as Record<string, number>)[e.key];
        if (at < 0 || to === undefined) return;
        e.preventDefault();
        all[to]?.focus();
    });

    // Enter in a note books, Escape puts it away. The Enter of a scanner books nothing: its code is no note, it goes to the desk
    // field. An Enter less than CALM after a character may be that of a slow scanner or a short code: it books nothing either, and
    // a person who types that fast is told to press it again. So does one less than CALM after an Enter held back: some scanners
    // send two
    function noteKey(e: KeyboardEvent) {
        const field = e.target as HTMLInputElement, isCalm = e.timeStamp - lastKey >= CALM;
        if (e.key?.length === 1) { lastKey = e.timeStamp; keys?.key(e.key, e.timeStamp, field, field.value); return; }
        if (e.key === 'Escape') { showNote(field, false); rowOf(field).querySelector<HTMLElement>('[data-note]')!.focus(); }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const scan = keys?.enter(e.timeStamp), desk = document.getElementById('desk-q') as HTMLInputElement;
        if (!scan && isCalm) { book(rowOf(field).querySelector<HTMLButtonElement>('[data-book]')!, true); return; }
        lastKey = e.timeStamp;
        if (!scan) { sayAt(rowOf(field), t('Press Enter again to book.'), 'il-info'); return; }
        field.value = scan.before!;
        rowOf(field).querySelector('.il-wrong.il-info')?.remove();
        desk.focus();
        desk.value = scan.code;
        desk.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }

    // Who opened a window from the page with a key gets the cursor back there. After a click with the mouse it stays away
    let opener: HTMLElement | null = null;
    document.addEventListener('click', e => {
        if (!(e.target as Element).closest('.modal')) opener = e.detail === 0 ? (e.target as Element).closest<HTMLElement>('main button') : null;
    }, true);
    document.addEventListener('hidden.bs.modal', () => {
        if (!opener || document.querySelector('.modal.show')) return;
        if (opener.isConnected && (free() || document.activeElement!.closest('.modal'))) opener.focus();
        opener = null;
    });
}());
