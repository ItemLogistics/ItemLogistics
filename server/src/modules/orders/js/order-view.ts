// The window of a prepared order (#454) on the page Prepared Orders: it reads the order and shows its state, what is entered for those who may not
// change it, and what is in it by item. The fields are filled by order-edit.js, the scan field is order-scan.js, handing over and cancelling is
// order-steps.js; each asks for the order here (orderWindow). After every booking, and after every one that was refused, the order is read again:
// somebody else may have changed it.
(function () {
    const part = (id: string) => document.getElementById(id)!;
    const el = part('orderModal'), windowOf = () => bootstrap.Modal.getOrCreateInstance(el);
    const mayBook = !!document.getElementById('order-form');
    let id: number | null = null, order: OrderFull | null = null;
    // Goes up with each window and each reading: an answer that comes late is not shown
    let opened = 0, reads = 0;
    const shows: ((order: OrderFull | null) => void)[] = [];

    const seen = (name: string, isShown: boolean) => { part(name).classList.toggle('d-none', !isShown); };
    const day = (text: string) => new Date(`${text}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    // The day in the time zone of the site
    function today() {
        const parts = new Intl.DateTimeFormat('en', { timeZone: APP_TZ || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
        const of = (type: string) => parts.find((p) => p.type === type)!.value;
        return `${of('year')}-${of('month')}-${of('day')}`;
    }

    function say(message: unknown, type: 'danger' | 'warning' | 'info' = 'danger') {
        const box = part('order-alert');
        box.className = `alert alert-${type} mb-3`;
        fillAlert(box, message);
        box.scrollIntoView({ block: 'nearest' });
    }
    /** Says what is wrong with a field, which gets the cursor. The message is brought into view after it: on a phone the field may be far below. */
    function sayAt(field: HTMLElement, message: string) {
        field.focus({ preventScroll: true });
        say(message);
    }
    function hush() { part('order-alert').className = 'alert d-none mb-3'; }

    // ── What is in it ────────────────────────────────────────────────────
    const pieces = (n: number) => tn(n, '{0} piece', '{0} pieces');
    function lineText(line: OrderLine) {
        const notes = [
            line.installed && escHtml(t('Installed: {0}', line.installed)),
            line.expiry && escHtml(`${t('Expires')} ${day(line.expiry)}`),
            line.at && escHtml(fmtUtc(line.at, 'date'))
        ].filter(Boolean).join(' · ');
        return `<span>${line.serialNumber === null ? pieces(line.quantity) : `S/N ${escHtml(line.serialNumber)}`} ${conditionHtml(line)}${notes ? ` <small>${notes}</small>` : ''}</span>`;
    }
    // The server sorts the lines by item. A consumable that was made reusable can stand beside pieces of the same item
    function list(lines: readonly OrderLine[], end: (line: OrderLine, i: number) => string = () => '') {
        let html = '', last: number | null = null;
        lines.forEach((line, i) => {
            if (line.itemId !== last) {
                const all = lines.filter((l) => l.itemId === line.itemId).reduce((sum, l) => sum + l.quantity, 0);
                html += `${last === null ? '' : '</div>'}<div class="il-ord-item" data-item="${line.itemId}"><div class="il-ord-name"><span><b>${escHtml(line.name)}</b>${line.sku ? ` <small>${escHtml(line.sku)}</small>` : ''}</span><span class="il-ord-sum">${all}</span></div>`;
                last = line.itemId;
            }
            html += `<div class="il-ord-row" data-line="${i}">${lineText(line)}${end(line, i)}</div>`;
        });
        return html && `${html}</div>`;
    }

    const sign = (tone: string, icon: string, text: string) => `<span class="il-st${tone && ` il-st-${tone}`}"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(text)}</span>`;
    function stateHtml(o: OrderFull) {
        const by = (text: string, name: string | null) => `<span class="text-muted">${escHtml(name ? `${text}, ${name}` : text)}</span>`;
        if (o.state === 'handedOver') return sign('ok', 'bi-check-circle', t('Handed over')) + by(t('Handed over on {0}', fmtUtc(o.endedAt, 'date')), o.endedBy);
        if (o.state === 'cancelled') return sign('', 'bi-x-circle', t('Cancelled')) + by(t('Cancelled on {0}', fmtUtc(o.endedAt, 'date')), o.endedBy);
        const due = !o.isOverdue ? '' : o.isDueToday ? sign('warn', 'bi-calendar-event', t('Review today')) : sign('bad', 'bi-exclamation-triangle', t('Overdue'));
        return due + (!o.lines.length ? sign('', 'bi-bag', t('Nothing set aside yet')) : o.state === 'ready' ? sign('ok', 'bi-bag-check', t('Ready to hand over')) : sign('info', 'bi-hourglass-split', t('In preparation'))) +
            by(`${t('Created')}: ${fmtUtc(o.createdAt, 'date')}`, o.createdBy);
    }
    // What is entered, as text: for a Viewer, and for everybody once the order has ended
    function factsHtml(o: OrderFull) {
        const fact = (name: string, value: string | null) => (value ? `<dt>${escHtml(name)}</dt><dd>${escHtml(value)}</dd>` : '');
        return `<dl class="il-kv">${fact(t('For'), o.forName)}${fact(t('Wanted'), o.wanted)}${window.modules?.jobs ? fact(t('Job number'), o.jobNumber) : ''}` +
            `${fact(t('Location'), o.location && placeText({ location: o.location.name, locationIn: o.locationIn }))}${fact(t('Review on'), day(o.reviewOn))}</dl>`;
    }
    const PUT_BACK = (line: OrderLine) => `<span class="il-ord-end">${line.quantity > 1 ? `<input type="number" inputmode="numeric" min="1" max="${line.quantity}" value="${line.quantity}" class="form-control" aria-label="${escHtml(t('Quantity'))}">` : ''}` +
        `<button type="button" class="btn il-btn" data-back aria-label="${escHtml(`${t('Put back')}: ${line.name}${line.serialNumber === null ? '' : ` S/N ${line.serialNumber}`}`)}">${escHtml(t('Put back'))}</button></span>`;
    function contentsHtml(o: OrderFull) {
        const block = (name: string, html: string) => (html ? `<h3>${escHtml(name)}</h3>${html}` : '');
        const aside = o.lines.reduce((sum, line) => sum + line.quantity, 0);
        return block(t('Set aside: {0}', aside), list(o.lines, mayBook ? PUT_BACK : undefined)) + block(t('Handed over'), list(o.handedOver)) + block(t('What was in it'), list(o.wentBack));
    }

    // The numbers typed beside "Put back" stay when the lines are drawn again. While a scan is typed into one, what it had before
    function typedNumbers() {
        const kept = new Map<string, { text: string; focus: boolean }>(), keys = window.scanKeys;
        if (order) for (const field of part('order-lines').querySelectorAll('input')) {
            const line = order.lines[Number(field.closest<HTMLElement>('[data-line]')!.dataset.line)], before = keys ? keys.before(field, performance.now()) : null;
            if (line) kept.set(`${line.itemId} ${line.unitId} ${line.consumable} ${line.quantity}`, { text: before ?? field.value, focus: field === document.activeElement && before === null });
        }
        return kept;
    }

    function show(o: OrderFull | null) {
        const kept = typedNumbers(), box = part('order-lines');
        order = o;
        part('order-title').textContent = id === null ? t('New prepared order') : t('Prepared order {0}', id);
        part('order-state').innerHTML = o ? stateHtml(o) : '';
        part('order-facts').innerHTML = o && (o.endedAt || !mayBook) ? factsHtml(o) : '';
        box.innerHTML = o ? contentsHtml(o) : '';
        if (o) o.lines.forEach((line, i) => {
            const was = kept.get(`${line.itemId} ${line.unitId} ${line.consumable} ${line.quantity}`), field = box.querySelector<HTMLInputElement>(`[data-line="${i}"] input`);
            if (!was || !field) return;
            field.value = was.text;
            if (was.focus) field.focus();
        });
        for (const then of shows) then(o);
    }

    async function read() {
        const mine = opened, no = ++reads, asked = id;
        if (asked === null) return null;
        try {
            const answer = await apiFetch(`/api/orders/${asked}`);
            if (!answer.ok) throw answer.status === 404 ? t('Prepared order not found.') : t('Something went wrong ({0}).', answer.status);
            const now = await answer.json() as OrderFull;
            if (mine !== opened) return null;
            if (no !== reads) return now;    // a later one shows it
            if (order === null) { seen('order-wait', false); seen('order-main', true); }
            show(now);
            return now;
        } catch (why) {
            if (mine !== opened) return null;
            seen('order-wait', false);
            say(typeof why === 'string' ? why : noServer());
            return null;
        }
    }

    window.openOrder = (asked) => {
        opened++;
        reads++;
        id = asked;
        hush();
        seen('order-main', id === null);
        seen('order-wait', id !== null);
        show(null);
        windowOf().show();
        void read();
    };
    el.addEventListener('hidden.bs.modal', () => { opened++; id = order = null; });

    // ── Bookings ─────────────────────────────────────────────────────────
    async function book<Answer>(path: string, body: object): Promise<OrderBooked<Answer>> {
        // Without an answer it may have been booked all the same, so the list is old then too (orders.js)
        document.dispatchEvent(new Event('order-booking'));
        const answer = await apiFetch(`/api/orders${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const text = (await answer.text().catch(() => { throw noAnswer(); })).trim();
        if (answer.ok) {
            document.dispatchEvent(new Event('order-booked'));    // order-edit.js
            return { answer: JSON.parse(text) as Answer };
        }
        if (answer.status === 403) return { error: t('You do not have permission to do that.'), question: null };
        const said = text.startsWith('{') ? JSON.parse(text) as UnitQuestion : null;
        // The token check answers 400 without a word, and a route of a module that was switched off meanwhile 404; an error page is no message
        const error = said ? said.error : text && !text.startsWith('<') ? text : answer.status === 400 || answer.status === 404 ? t('This page is out of date. Reload it and try again.') : t('Something went wrong ({0}).', answer.status);
        return { error, question: said && said.ask ? said : null };
    }

    window.orderWindow = {
        el, today, order: () => order, id: () => id, read, say, sayAt, hush, book, list,
        named(number) { id = number; },
        onShow(then) { shows.push(then); }
    };
}());
