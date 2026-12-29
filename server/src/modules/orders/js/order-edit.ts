// What is entered about a prepared order (#454), for those who may book: the fields at the top of its window (order-view.js), "Save", the tick
// "Ready to hand over", which is saved at once, and "Put back" beside a line. Closing the window with something that is not saved asks first.
//
// Two people can have the same order open: a field that nobody typed into always shows what the order has now, also right before it is saved, so
// that saving one field never brings back what somebody else changed in another.
(function () {
    const part = (id: string) => document.getElementById(id)!;
    const field = (id: string) => document.getElementById(id) as HTMLInputElement;
    let { locations = [] } = JSON.parse(part('orders-page').textContent!) as OrdersPage;
    const seen = (id: string, isShown: boolean) => { part(id).classList.toggle('d-none', !isShown); };
    const { el, book, read, say, sayAt, hush } = orderWindow;

    // ── Shared with the scan field and the steps ─────────────────────────
    // A booking that got no answer may have been carried out. Sent again it has the same number, so that it is booked once, until the order was read
    // again and shows something new: whoever books then has seen what became of it and means another booking, also when it says the same.
    // What the checkouts belong to (#461) does not make it another one: the pieces would be handed over twice.
    const unanswered = new Map<string, OrderSent>();
    window.orderSend = async <Answer>(path: string, body: object) => {
        const key = JSON.stringify([path, { ...body, serviceId: undefined }]), order = orderWindow.order();
        const sent = unanswered.get(key) ?? { requestId: scanListCore.newId(), order: order && order.id, shown: JSON.stringify(order), isOut: true };
        unanswered.set(key, sent);
        sent.isOut = true;
        try {
            const booked = await book<Answer>(path, { requestId: sent.requestId, ...body });
            unanswered.delete(key);
            return booked;
        } finally { sent.isOut = false; }
    };
    orderWindow.onShow((order) => {
        for (const [key, sent] of unanswered) {
            const isNews = order ? order.id === sent.order && JSON.stringify(order) !== sent.shown : sent.order === null && orderWindow.id() === null;
            if (isNews && !sent.isOut) unanswered.delete(key);
        }
    });
    // Something else was booked since: the order may look as before and is not the same, such as with a piece that was put back and scanned again
    document.addEventListener('order-booked', () => { for (const sent of unanswered.values()) if (!sent.isOut) sent.shown = ''; });

    /** Says that a scan was not taken. */
    function refuse() {
        scanFeedback.play('bad');
        say(orderWindow.id() === null ? t('Save the prepared order first.') : t('Not taken. Scan it again.'), 'warning');
    }

    window.orderPlaceField = (input, own = () => null) => {
        const none = Promise.resolve(true);
        let looking = none;
        async function look(code: string) {
            const id = orderWindow.id();
            try {
                const found = await findLocation(code);
                if (!found) throw t('This location no longer exists.');
                // It may have another name than when the page was loaded
                locations = [...locations.filter((l) => l.id !== found.id && l.name !== found.name), { id: found.id, name: found.name, ...(found.check ? { check: true as const } : {}) }];
                if (orderWindow.id() !== id || !input.isConnected) { showToast(`${found.name}: ${t('Not taken. Scan it again.')}`, 'warning'); return false; }
                input.value = found.name;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                scanFeedback.play('ok');
                return true;
            } catch (why) {
                scanFeedback.play('bad');
                if (orderWindow.id() === id) say(why);
                return false;
            }
        }
        scanKeys.field(input, {
            state: () => ({ value: input.value }),
            back: ({ value }) => { input.value = value; },
            scan: (code, early, decided) => {
                decided?.(early.length);
                const whole = early + code;
                // Any other code was meant for the scan field, if that takes one now
                if (!isLocationLabel(whole)) { if (!window.orderScan?.code(whole)) refuse(); return; }
                const mine = look(whole);
                looking = mine;
                void mine.then(() => { if (looking === mine) looking = none; });
            }
        });
        return {
            settled: () => looking,
            chosen() {
                const name = input.value.trim(), same = (a: string, b: string) => a.localeCompare(b, APP_LOCALE, { sensitivity: 'accent' }) === 0;
                const mine = own(), all = mine ? [mine, ...locations] : locations;
                return name === '' ? null : all.find((l) => l.name === name) ?? all.find((l) => same(l.name, name));
            }
        };
    };

    // ── The fields ───────────────────────────────────────────────────────
    const NAMES = ['who', 'wanted', 'job', 'place', 'day'] as const;
    // The order knows its own location, also one that was made or renamed since the page was loaded
    const places = orderPlaceField(field('order-place'), () => orderWindow.order()?.location ?? null);
    let was: OrderEntered = entered(), saving: Promise<boolean> | null = null, leaves = false;

    clientField(field('order-for'), field('order-client'), part('order-clients'), { failed: (message) => say(message), chosen: drawDays });

    // The first key of a scan that is typed into "For" lets go of the client there (client-pick.js), which nobody sees. Whoever takes the scan gives the
    // field its name back, and taken() gives it the client. Which keys are one scan is as in scan-keys.js.
    const GAP = 50;
    let held: { client: string; name: string; at: number } | null = null;
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Shift') return;
        if (e.target !== field('order-for') || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) { held = null; return; }
        if (!held || e.timeStamp - held.at >= GAP) held = { client: field('order-client').value, name: field('order-for').value, at: 0 };
        held.at = e.timeStamp;
    }, true);
    function taken() {
        if (held && field('order-for').value === held.name) {
            field('order-client').value = held.client;
            field('order-for').dispatchEvent(new Event('scan-taken'));    // no search for the code
        }
        held = null;
    }

    // The customer number of a client scanned into "For" of a new order. Only the server knows whether a code is one, so "Save" waits for it. What
    // was typed there meanwhile counts, not the scan.
    let finding: Promise<void> | null = null;
    function scanned(code: string) {
        const before = entered().who, isSame = () => orderWindow.id() === null && el.classList.contains('show') && entered().who === before;
        const mine: Promise<void> = apiGet<ClientRow[]>(`/api/clients/search?q=${encodeURIComponent(code)}`).then((clients) => {
            if (!isSame() || finding !== mine) return;
            const client = clients.find((c) => c.number && c.number.toUpperCase() === code.toUpperCase());
            if (!client) { refuse(); return; }
            hush();
            write('who', JSON.stringify([String(client.id), client.displayName]));
            scanFeedback.play('ok');
        }, () => { if (isSame() && finding === mine) refuse(); }).finally(() => { if (finding === mine) finding = null; });
        finding = mine;
    }

    // Who gets it is one value: the client with the name, or a name alone
    function entered(): OrderEntered {
        return { who: JSON.stringify([field('order-client').value, field('order-for').value.trim()]), wanted: field('order-wanted').value.trim(), job: field('order-job').value.trim(),
            place: field('order-place').value.trim(), day: isWrongDate(field('order-day')) ? '?' : field('order-day').value };
    }
    const stored = (o: OrderFull): OrderEntered => ({ who: JSON.stringify([o.client ? String(o.client.id) : '', o.forName]), wanted: (o.wanted ?? '').trim(), job: o.jobNumber ?? '', place: o.location ? o.location.name : '', day: o.reviewOn });
    const isChanged = () => { const now = entered(); return NAMES.some((name) => now[name] !== was[name]); };
    function write(name: keyof OrderEntered, value: string) {
        if (name === 'who') [field('order-client').value, field('order-for').value] = JSON.parse(value) as [string, string];
        else field(`order-${name}`).value = value;
    }
    function fill(next: OrderEntered) {
        const now = entered();
        for (const name of NAMES) if (now[name] === was[name] && now[name] !== next[name]) write(name, next[name]);
        was = next;
        drawDays();
    }

    // ── The day of the review ────────────────────────────────────────────
    const text = (day: Date) => day.toISOString().slice(0, 10);
    // Counted from the day it is at the site, as UTC, so that no change of the clock moves it. A month after January 31 is the last day of February
    function later(days: number, months: number) {
        const [year, month, day] = orderWindow.today().split('-').map(Number) as [number, number, number];
        const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
        return text(new Date(Date.UTC(year, month - 1 + months, Math.min(day, last) + days)));
    }
    const days = [...el.querySelectorAll<HTMLElement>('.il-ord-days .il-chip')];
    const dayOf = (button: HTMLElement) => later(Number(button.dataset.days ?? 0), Number(button.dataset.months ?? 0));
    function drawDays() { for (const button of days) button.setAttribute('aria-pressed', String(dayOf(button) === field('order-day').value)); }
    for (const button of days) button.addEventListener('click', () => { field('order-day').value = dayOf(button); drawDays(); });
    field('order-day').addEventListener('input', drawDays);

    // ── Shown ────────────────────────────────────────────────────────────
    orderWindow.onShow((order) => {
        const isNew = orderWindow.id() === null, isWaiting = !!order && !order.endedAt;
        // Another order, or a new one: nothing typed before counts
        if (!order) {
            leaves = false;
            for (const name of NAMES) write(name, name === 'who' ? '["",""]' : name === 'day' && isNew ? later(7, 0) : '');
            was = entered();
        } else {
            // Ended meanwhile: there is nothing left to save
            if (order.endedAt) was = entered();
            fill(stored(order));
        }
        drawDays();
        seen('order-form', isNew || isWaiting);
        seen('order-ready-line', isWaiting);
        field('order-ready').checked = !!order && order.state === 'ready';
        seen('order-unsaved', false);
    });
    el.addEventListener('shown.bs.modal', () => { if (orderWindow.id() === null) field('order-for').focus(); });

    // ── Save ─────────────────────────────────────────────────────────────
    async function send(): Promise<boolean> {
        hush();
        const id = orderWindow.id();
        await finding;
        if (!await places.settled()) return false;
        // What somebody else changed meanwhile comes into the fields nobody typed into here
        if (id !== null && !await read()) return false;
        if (orderWindow.id() !== id || orderWindow.order()?.endedAt) return false;
        const place = places.chosen(), now = entered();
        const wrong = isWrongDate(field('order-day')) ? [t('The day of the review is not a valid date.'), 'order-day'] : place === undefined ? [t('There is no location with this name.'), 'order-place'] : null;
        if (wrong) { sayAt(field(wrong[1]!), wrong[0]!); return false; }
        const [client, forName] = JSON.parse(now.who) as [string, string];
        const body = { forName: forName || null, clientId: client ? Number(client) : null, wanted: now.wanted || null, jobNumber: now.job || null, locationId: place ? place.id : null, reviewOn: now.day || null };
        try {
            const { answer, error } = await orderSend<{ id: number }>(id === null ? '' : `/${id}`, body);
            // The window may be closed by now, or show another one
            if (orderWindow.id() !== id || !el.classList.contains('show')) { if (error !== undefined) showToast(error, 'danger'); return false; }
            if (error !== undefined) { say(error); if (id !== null) void read(); return false; }
            was = now;
            if (id === null) orderWindow.named(answer.id);
            if (id !== null) showToast(t('Saved.'));    // a new one shows it by its number and the scan field
            const isRead = !!await read();
            // On with the scans, as long as nobody went on in another field; without the keyboard of a phone (order-scan.js)
            const scan = document.getElementById('order-code');
            if (id === null && isRead && scan && (document.activeElement === document.body || document.activeElement === el || document.activeElement === part('order-save'))) {
                scan.inputMode = 'none';
                scan.focus();
            }
            return isRead;
        } catch (why) { say(why); return false; }
    }
    function save() {
        saving ??= send().finally(() => { saving = null; field('order-save').disabled = false; });
        field('order-save').disabled = true;
        return saving;
    }
    window.orderEdit = { isChanged, save, taken, scanned, refuse };
    part('order-form').addEventListener('submit', (e) => { e.preventDefault(); void save(); });

    field('order-ready').addEventListener('change', async () => {
        const id = orderWindow.id(), box = field('order-ready');
        if (id === null) return;
        hush();
        box.disabled = true;
        try {
            const { error } = await book(`/${id}/ready`, { ready: box.checked });
            if (error !== undefined && orderWindow.id() === id) say(error);
        } catch (why) { if (orderWindow.id() === id) say(why); }
        box.disabled = false;
        if (orderWindow.id() === id) void read();
    });

    // ── Put back ─────────────────────────────────────────────────────────
    part('order-lines').addEventListener('click', async (e) => {
        const button = (e.target as Element).closest<HTMLButtonElement>('[data-back]'), id = orderWindow.id(), order = orderWindow.order();
        if (!button || id === null || !order) return;
        const row = button.closest<HTMLElement>('[data-line]')!, line = order.lines[Number(row.dataset.line)]!, number = row.querySelector('input');
        const quantity = number ? piecesFrom(number.value) : 1;
        hush();
        if (quantity === null) { sayAt(number!, noQuantity()); return; }
        if (quantity > line.quantity) { sayAt(number!, t('Only {0} of {1} are set aside.', line.quantity, line.name)); return; }
        button.disabled = true;
        try {
            const { error } = await orderSend(`/${id}/putback`, { lines: [{ itemId: line.itemId, unitId: line.unitId, quantity }] });
            if (orderWindow.id() !== id) { if (error !== undefined) showToast(error, 'danger'); return; }
            if (error !== undefined) say(error); else showToast(t('Put back: {0}', line.serialNumber === null ? `${line.name}, ${tn(quantity, '{0} piece', '{0} pieces')}` : `${line.name}, S/N ${line.serialNumber}`));
        } catch (why) { if (orderWindow.id() === id) say(why); button.disabled = false; }
        if (orderWindow.id() === id) void read();
    });
    part('order-lines').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !(e.target as Element).matches('input')) return;
        e.preventDefault();
        (e.target as Element).closest('[data-line]')!.querySelector<HTMLButtonElement>('[data-back]')!.click();
    });

    // ── Closing with something that is not saved ─────────────────────────
    el.addEventListener('hide.bs.modal', (e) => {
        if (leaves || !isChanged()) return;
        e.preventDefault();
        seen('order-unsaved', true);
        part('order-unsaved-save').focus();
    });
    const close = () => { leaves = true; bootstrap.Modal.getOrCreateInstance(el).hide(); };
    part('order-unsaved-save').addEventListener('click', async () => { if (await save()) close(); else seen('order-unsaved', false); });
    part('order-unsaved-drop').addEventListener('click', close);
    part('order-unsaved-stay').addEventListener('click', () => { seen('order-unsaved', false); part('order-close').focus(); });
    window.addEventListener('beforeunload', (e) => {
        if (!el.classList.contains('show') || leaves || !isChanged()) return;
        e.preventDefault();
        e.returnValue = '';
    });
}());
