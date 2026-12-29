// The two steps that end a prepared order (#454), or a part of it: "Hand over" and "Cancel prepared order". Each takes the place of the fields and the
// lines in the window (order-view.js) until it is booked or left. What is typed is saved first and the order is read again, so a step always shows
// what is booked; if somebody else changes the order after that, the server refuses it, and the window shows the order as it is now.
(function () {
    const part = (id: string) => document.getElementById(id)!;
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
    const box = part('order-step'), { el, read, say, sayAt, hush, list } = orderWindow;
    const seen = (id: string, isShown: boolean) => { part(id).classList.toggle('d-none', !isShown); };

    let step: OrderStep | null = null, isBusy = false;
    const nameOf = ({ handedOverAt }: OrderFull) => (handedOverAt ? t('Finish prepared order') : t('Cancel prepared order'));

    function draw() {
        const order = orderWindow.order(), isWaiting = !!order && !order.endedAt;
        // While something is on its way or shown in its place, the button is not there to be pressed twice
        seen('order-main', !step && (isWaiting || orderWindow.id() === null || !!order));
        seen('order-step', !!step);
        seen('order-hand', !step && isWaiting && order.lines.length > 0);
        seen('order-cancel', !step && isWaiting);
        if (isWaiting) button('order-cancel').textContent = nameOf(order);
        for (const id of ['order-back', 'order-do']) seen(id, !!step);
        seen('order-close', !step);
        if (!step) box.innerHTML = '';
    }
    function leave() {
        step = null;
        draw();
        window.servicePick?.check();
    }
    orderWindow.onShow(leave);

    // ── Into a step ──────────────────────────────────────────────────────
    async function begin(kind: OrderStep['kind']) {
        const id = orderWindow.id();
        if (id === null || isBusy) return;
        isBusy = true;
        for (const it of ['order-hand', 'order-cancel']) button(it).disabled = true;
        try {
            hush();
            // The scans that are still on their way belong to it, and one that waits for an answer may
            const scan = window.orderScan, open = scan ? await scan.settled() : '';
            if (orderWindow.id() !== id) return;
            if (open) { say(open, 'warning'); return; }
            if (orderEdit.isChanged() && !await orderEdit.save()) return;
            const order = await read();
            if (!order || order.endedAt || kind === 'hand' && !order.lines.length) return;
            step = { kind, order };
            document.dispatchEvent(new Event('order-step'));    // the camera goes off
            box.innerHTML = kind === 'hand' ? handHtml(order) : cancelHtml(order);
            if (kind === 'cancel') {
                const field = box.querySelector<HTMLInputElement>('#order-to');
                if (field) {
                    step.place = orderPlaceField(field);
                    field.addEventListener('input', sayWhere);
                    sayWhere();
                }
            }
            const service = document.getElementById('order-service') as HTMLSelectElement | null, forClient = order.client?.id ?? null;
            if (service) window.servicePick?.add(service, () => (service.isConnected ? forClient : null));
            window.servicePick?.check();
            const go = button('order-do');
            go.textContent = kind === 'hand' ? t('Hand over') : nameOf(order);
            go.classList.toggle('il-btn-go', kind === 'hand' || !!order.handedOverAt);
            go.classList.toggle('il-btn-risk', kind === 'cancel' && !order.handedOverAt);
            draw();
            el.querySelector('.modal-body')!.scrollTop = 0;
            box.querySelector<HTMLElement>('h3')!.focus();
        } finally {
            isBusy = false;
            for (const it of ['order-hand', 'order-cancel']) button(it).disabled = false;
        }
    }
    button('order-hand').addEventListener('click', () => { void begin('hand'); });
    button('order-cancel').addEventListener('click', () => { void begin('cancel'); });
    button('order-back').addEventListener('click', () => { if (!isBusy) { hush(); leave(); } });

    const head = (text: string) => `<h3 tabindex="-1">${escHtml(text)}</h3>`;
    const para = (text: string) => `<p>${escHtml(text)}</p>`;
    function handHtml(order: OrderFull) {
        const job = window.modules?.jobs && order.jobNumber ? `<p class="fw-semibold">${escHtml(t('Job {0}', order.jobNumber))}</p>` : '';
        const service = order.client ? window.servicePick?.html('order-service', { box: 'il-f mb-3', label: '', select: 'form-select' }) ?? '' : '';
        return head(t('Hand over')) + para(t('Goes to {0}. What is not ticked stays in the prepared order.', order.forName)) + job + service +
            list(order.lines, (line, i) => `<span class="il-ord-end">${line.quantity > 1 ? `<input type="number" inputmode="numeric" min="1" max="${line.quantity}" value="${line.quantity}" class="form-control" aria-label="${escHtml(t('Quantity'))}">` : ''}` +
                `<input type="checkbox" class="form-check-input" checked id="order-tick-${i}" aria-label="${escHtml(line.serialNumber === null ? line.name : `${line.name}, S/N ${line.serialNumber}`)}"></span>`);
    }
    function cancelHtml(order: OrderFull) {
        const notes = [order.lines.some((line) => line.installed) && t('Installed parts stay installed.'), order.handedOverAt && t('What was handed over stays with {0}.', order.forName)].filter((note) => !!note);
        const where = `<div class="il-f"><label for="order-to">${escHtml(t('Location for what comes back'))} <span class="text-muted">${escHtml(t('(optional)'))}</span></label><input type="text" id="order-to" class="form-control" list="order-places" autocomplete="off"></div><p id="order-to-say" role="status"></p>`;
        return head(nameOf(order)) + (order.lines.length ? where : para(t('Nothing is set aside in it.'))) + (notes as string[]).map(para).join('') + list(order.lines);
    }
    function sayWhere() {
        const place = step?.place?.chosen();
        part('order-to-say').textContent = !place ? t('Everything goes back to its usual place.')
            : place.check ? t('Reusable items go into check there. Consumables go back to their usual place.')
            : t('Only pieces with a serial number get this location. Everything else goes back to its usual place.');
    }

    // ── Booked ───────────────────────────────────────────────────────────
    const named = ({ itemId, unitId, quantity }: OrderLine): OrderLineName => ({ itemId, unitId, quantity });
    /** What is ticked, with the numbers typed; null: a number is wrong, and the field with it has the cursor. */
    function ticked(order: OrderFull): OrderLineName[] | null {
        const lines: OrderLineName[] = [];
        for (const row of box.querySelectorAll<HTMLElement>('[data-line]')) {
            if (!row.querySelector<HTMLInputElement>('[type="checkbox"]')!.checked) continue;
            const line = order.lines[Number(row.dataset.line)]!, number = row.querySelector<HTMLInputElement>('[type="number"]'), quantity = number ? piecesFrom(number.value) : 1;
            if (quantity === null || quantity > line.quantity) {
                sayAt(number!, quantity === null ? noQuantity() : t('Only {0} of {1} are set aside.', line.quantity, line.name));
                return null;
            }
            lines.push({ ...named(line), quantity });
        }
        return lines;
    }
    // Enter in a number leaves its tick on and books nothing: that takes the button
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target as Element).matches('input')) e.preventDefault(); });

    /** null: something typed is wrong, and the window says what. */
    function handBody(order: OrderFull) {
        const lines = ticked(order);
        if (lines?.length === 0) say(t('Nothing is chosen to hand over.'));
        return lines?.length ? { lines, clientId: order.client ? order.client.id : null, forName: order.forName, jobNumber: order.jobNumber,
            serviceId: window.servicePick?.value(document.getElementById('order-service')) || undefined } : null;
    }
    function cancelBody(order: OrderFull, place?: OrderPlaceField) {
        const to = place ? place.chosen() : null;
        if (to === undefined) { sayAt(part('order-to'), t('There is no location with this name.')); return null; }
        return { lines: order.lines.map(named), locationId: to ? to.id : null };
    }

    async function send() {
        if (!step || isBusy) return;
        const { kind, order, place } = step, id = order.id;
        hush();
        isBusy = true;
        for (const it of ['order-do', 'order-back']) button(it).disabled = true;
        try {
            // The label of the location may still be looked up
            if (place && !await place.settled() || orderWindow.id() !== id || step?.order !== order) return;
            const body = kind === 'hand' ? handBody(order) : cancelBody(order, place);
            if (!body) return;
            // As sent: without an answer it may have been booked with this choice, so it stays until the order was read again
            const service = document.getElementById('order-service') as HTMLSelectElement | null;
            if (service) service.disabled = true;
            const { answer, error } = await orderSend<{ id: number; ended?: boolean; outcome?: OrderFull['state'] }>(`/${id}/${kind === 'hand' ? 'handover' : 'cancel'}`, body);
            const done = error ?? (kind === 'hand' ? t('Handed over.') : answer.outcome === 'cancelled' ? t('The prepared order is cancelled.') : t('The prepared order is finished.'));
            if (orderWindow.id() !== id) { showToast(done, error === undefined ? 'success' : 'danger'); return; }
            // Refused: the order is shown as it is now, with the reason above it
            leave();
            if (error === undefined) showToast(done); else say(error);
            await read();
        } catch (why) {
            // Without an answer the step stays, and pressing again sends the same booking
            if (orderWindow.id() === id) say(why); else showToast(typeof why === 'string' ? why : noAnswer(), 'danger');
        } finally {
            isBusy = false;
            for (const it of ['order-do', 'order-back']) button(it).disabled = false;
        }
    }
    button('order-do').addEventListener('click', () => { void send(); });

    // ── A scan where no scan is taken ────────────────────────────────────
    // In a step, before the order is saved, and in the whole window while nothing can be set aside, a scan would press the button that has the
    // cursor or stay in a field
    const AGAIN = 1000;    // some scanners send Enter twice
    const keys = scanKeys.reader();
    let caught = -Infinity;
    window.addEventListener('keydown', (e) => {
        const order = orderWindow.order(), isTaken = !step && window.orderScan && order;
        if (!el.classList.contains('show') || isTaken || e.ctrlKey || e.altKey || e.metaKey) { keys.reset(); return; }
        const target = e.target as HTMLInputElement, kind = scanKeys.kind(target);
        if (kind === 'own') { keys.reset(); return; }
        if (e.key !== 'Enter') {
            if (e.key.length === 1) keys.key(e.key, e.timeStamp, kind === 'field' ? target : null, kind === 'field' ? target.value : null);
            return;
        }
        const scan = keys.enter(e.timeStamp);
        if (!scan && e.timeStamp - caught >= AGAIN) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        caught = e.timeStamp;
        if (!scan) return;
        if (scan.place && scan.before !== null) scan.place.value = scan.before;
        orderEdit.taken();
        if (!step && orderWindow.id() === null && target.id === 'order-for') orderEdit.scanned(scan.code.trim()); else orderEdit.refuse();
    }, true);
}());
