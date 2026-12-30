// The scan view Review (#462): what waits at the check places, and one decision about it. It is its own box instead of the list, in the scan window and on the
// Terminal, and nothing is collected in it: each decision is booked at once (server/src/stock/review.ts). scan-switch.js opens it and gives it what is scanned.
//
// A scan never decides anything: it brings its entry to the top, opened. What is decided is what the entry shows, and that goes along (seen...), so that
// nobody decides about something that was changed since. After every refusal the worklist is read again.
//
// The same request is sent until the server has booked or refused it (pending): whatever became of the first press, it books once. Such an entry has only the
// button that sends it again. A card or a scan can lie between the two.
//
// open(): the view is on the page. close(): it is not. take(find, query): something was scanned or typed. again(): what is in check can have changed.
// isDirty(): something typed or chosen is not saved, or a booking has no answer.
window.scanReview = function ({ look, page, account, name }, box, on) {
    const BRAKE = 700;    // ms in which a press still belongs to the one before, as on the overview
    const core = scanListCore, h = core.h, icon = core.icon, requests = core.requests(account, name);
    let isOpen = false, list: ScanWaitingList | null = null, failed: string | null = null;
    let most: number | null = null;    // as many as the server gives, when there are more; null: the list has everything
    let readNo = 0, takeNo = 0, merges = 0, reading = Promise.resolve();
    let place: { id: number; name: string } | null = null;    // only what is there
    let top: string[] = [];    // what was scanned last
    let now: string | null = null, seen = '', form: ScanReviewForm | null = null, calm = -Infinity, calmAll = -Infinity, isAsideOpen = false;
    const pending = new Map<string, { body: ScanReviewRequest; says: string }>(), sending = new Set<string>();
    let sealCard: { of: string; more: string | undefined; isBusy: boolean; el: HTMLElement | null } | null = null;    // the seal of the open entry (#460), which keeps what is typed into it

    /** What cannot be told apart is one entry: that of a piece, or of an item at a check place. It begins with the item */
    const keyOf = (e: ScanWaiting) => e.unit ? `${e.itemId} unit ${e.unit.id}` : `${e.itemId} at ${e.place?.id ?? 0}`;
    const entryOf = (key: string) => list?.entries.find((e) => keyOf(e) === key);
    const titleOf = (e: ScanWaiting) => e.unit ? scanPieces.title(e as Parameters<ScanPieces['title']>[0]) : e.name;
    const says = (message: unknown) => typeof message === 'string' ? message : t('Action failed.');

    // ── What the server says ──
    async function ask(query = ''): Promise<ScanWaitingList> {
        const answer = await apiFetch(`/api/scan/waiting${query}`);
        if (answer.status === 404) throw t('This page is out of date. Reload it and try again.');    // the module was switched off since
        return await (await throwIfFailed(answer)).json() as ScanWaitingList;
    }
    const piecesOf = (entries: ScanWaiting[]) => entries.reduce((sum, e) => sum + e.quantity, 0);
    /** A worklist with what the server says of one item in place of what it had of it */
    const withItem = (all: ScanWaitingList, id: number, { entries, places, conditions }: ScanWaitingList): ScanWaitingList => ({ ...all, places, conditions,
        entries: [...entries, ...all.entries.filter((e) => e.itemId !== id)].sort((a, b) => Number(a.settled) - Number(b.settled) || Date.parse(a.since) - Date.parse(b.since) || a.recordId - b.recordId) });
    /** When there are more than the server gives, what is open, was scanned or has no answer yet can be one of the others: it is asked about by itself. */
    async function askAll(): Promise<{ all: ScanWaitingList; most: number | null }> {
        let all = await ask();
        if (all.total <= all.entries.length) return { all, most: null };
        const most = all.entries.length, has = new Set(all.entries.map(keyOf));
        const items = new Set([...top, ...now === null ? [] : [now], ...pending.keys()].filter((key) => !has.has(key)).map((key) => parseInt(key, 10)));
        for (const [id, its] of await Promise.all([...items].map(async (id) => [id, await ask(`?item=${id}`)] as const))) all = withItem(all, id, its);
        return { all, most };
    }
    /** Reads the worklist. It is over when the newest answer is here. */
    function read(): Promise<void> { return reading = readNow(++readNo); }
    async function readNow(no: number): Promise<void> {
        const before = merges;
        failed = null;
        try {
            const answer = await askAll();
            if (no !== readNo) return await reading;
            if (before !== merges) return await read();    // an item was read since, which is newer
            list = answer.all;
            most = answer.most;
        } catch (message) {
            if (no !== readNo) return await reading;
            failed = says(message);
        }
        settle();
        draw();
    }
    /** What is in check of one item, also when it is not among what is shown. isRight: the numbers of the whole worklist are so as well */
    async function readItem(id: number): Promise<{ entries: ScanWaiting[]; isRight: boolean }> {
        const its = await ask(`?item=${id}`), { entries } = its, what = (some: ScanWaiting[]) => JSON.stringify(some.map((e) => [keyOf(e), e.quantity]));
        const isRight = most === null || what(entries) === what(list!.entries.filter((e) => e.itemId === id));
        merges++;
        list = withItem(list!, id, its);
        if (most === null) list = { ...list, total: list.entries.length, pieces: piecesOf(list.entries) };
        settle();
        return { entries, isRight };
    }
    /** What was open or on its way for something that is not in check any more is over. */
    function settle() {
        if (!list) return;
        for (const [key, { body }] of pending) {
            const e = entryOf(key);
            if (!sending.has(key) && (!e || e.unit && e.recordId !== body.recordId)) pending.delete(key);
        }
        top = top.filter((key) => entryOf(key));
        const e = now === null ? undefined : entryOf(now);
        if (!e || !form) { now = null; form = null; return; }
        if (form.placeId && !list.places.some((one) => one.id === form!.placeId)) form.placeId = undefined;
        // Somebody else took some of them, or brought more
        if (form.all !== e.quantity) {
            const next = begin(e), typed = form.quantity?.value;
            if (next.quantity && typed !== undefined && typed !== String(form.all)) next.quantity.value = typed;
            form.quantity = next.quantity;
            form.all = next.all;
        }
        const says = JSON.stringify(e);
        if (says !== seen) calm = performance.now();
        seen = says;
    }

    // ── What was chosen and typed for the open entry. A field keeps its element: a hand scanner may be typing into it while the box is drawn (scan-keys.js) ──
    function begin(e: ScanWaiting): ScanReviewForm {
        const isMany = !e.unit && e.quantity > 1;
        const quantity = isMany ? h('input', { type: 'number', class: look.input, min: '1', max: String(e.quantity), value: String(e.quantity), 'aria-label': t('Quantity'), 'data-key': 'quantity' }) : null;
        const note = h('input', { type: 'text', class: look.input, maxlength: '500', autocomplete: 'off', id: 'scan-review-note', 'data-key': 'note' });
        // An Enter saves nothing: that of a slow scanner would do it too
        for (const field of [quantity, note]) field?.addEventListener('keydown', (key) => { if (key.key === 'Enter') key.preventDefault(); });
        return { isBad: false, quantity, all: e.quantity, note, conditionId: undefined, placeId: undefined, isPlaceChosen: false };
    }
    /** undefined: as it is */
    function changed(e: ScanWaiting, f: ScanReviewForm) {
        return { condition: f.conditionId !== undefined && f.conditionId !== (e.unit?.condition?.id ?? null), place: f.placeId !== undefined && f.placeId !== (e.place?.id ?? null), note: f.note.value.trim() };
    }
    function isUnsaved(): boolean {
        const e = now === null ? undefined : entryOf(now);
        if (!e || !form?.isBad || pending.has(now!)) return false;
        const is = changed(e, form);
        return is.condition || is.place || is.note !== '';
    }
    function show(key: string | null) {
        const e = key === null ? undefined : entryOf(key);
        if (key !== null && key === now && form?.isBad) return;    // scanned again
        now = e ? key : null;
        form = e ? begin(e) : null;
        seen = JSON.stringify(e);
        calm = performance.now();
    }

    // ── A decision ──
    async function send(body: ScanReviewRequest): Promise<CheckedInRecord | ScanReviewed> {
        const answer = await apiFetch('/api/scan/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (answer.ok) return await answer.json() as CheckedInRecord | ScanReviewed;
        // Refused, so nothing was booked. Without a sentence it is a page that is too old
        if (answer.status === 400 || answer.status === 404) throw { error: (await answer.text()).trim() || t('This page is out of date. Reload it and try again.') };
        await throwIfFailed(answer);
        throw t('Action failed.');
    }
    async function decide(e: ScanWaiting, make?: () => Partial<ScanReviewRequest>) {
        const key = keyOf(e), wasSent = pending.has(key);
        if (sending.has(key)) return;
        if (!wasSent) {
            const quantity = form?.quantity ? piecesFrom(form.quantity.value) : e.quantity;
            if (quantity === null) { page.alert(noQuantity(), 'danger'); return; }
            pending.set(key, { says: '', body: { requestId: core.newId(), recordId: e.recordId, quantity, result: 'ok', removeCondition: false, conditionId: null, locationId: null, notes: null,
                seenConditionId: e.unit?.condition?.id ?? null, seenPlaceId: e.place?.id ?? null, seenNotes: e.notes, ...make!() } });
        }
        const { body } = pending.get(key)!;
        // In the tap itself, as a browser allows it only then. The label that was read for this entry can still lie before the camera
        const code = page.views!.cameraCode?.() ?? null;
        if (code !== null) page.views!.camera(true, code);
        sending.add(key);
        draw();
        let answer: CheckedInRecord | ScanReviewed;
        try {
            answer = await send(body);
        } catch (why) {
            const isRefused = why !== null && typeof why === 'object' && 'error' in why, text = says(isRefused ? why.error : why);
            sending.delete(key);
            if (isRefused || !wasSent && requests.savedNothing(text)) pending.delete(key); else pending.get(key)!.says = text;
            page.alert(text, 'danger');
            window.scanFeedback?.play('bad');
            // Without an answer the entry has the button that sends it again, unless it went meanwhile
            if (isRefused || !entryOf(key)) await read(); else draw();
            return;
        }
        pending.delete(key);
        const isAll = body.quantity >= e.quantity, name = body.quantity > 1 ? `${body.quantity} × ${e.name}` : e.name, what = e.unit ? titleOf(e) : name;
        if ('checkedInAt' in answer) {
            page.alert(`${what}: ${t('Back in stock.')}`, 'success');
            // Taken back, it would be in check without the condition it had
            const offer = body.removeCondition ? null : undoOffer(answer, { name, check: true });
            if (offer) offerUndo(offer, true);
        } else page.alert(`${what}: ${staysAt((answer as ScanReviewed).place?.name)}`, 'success');
        // What is left of several pieces stays open for the next decision
        if (now === key && (body.result === 'bad' || isAll)) { now = null; form = null; top = top.filter((other) => other !== key); }
        // Known without the answer to the next question, which can fail
        if (body.result === 'ok' && list && entryOf(key) === e) list = { ...list, total: list.total - Number(isAll), pieces: list.pieces - body.quantity,
            entries: isAll ? list.entries.filter((other) => other !== e) : list.entries.map((other) => other === e ? { ...e, quantity: e.quantity - body.quantity } : other) };
        calmAll = performance.now();
        page.done?.();
        await read();
        sending.delete(key);
        if (now === key && entryOf(key)) form = begin(entryOf(key)!);
        draw();
        calmAll = performance.now();
    }
    const staysAt = (at: string | null | undefined) => at ? t('Stays in check at {0}.', at) : t('In check: {0}', t('No check place'));
    function save(e: ScanWaiting) {
        const f = form!, is = changed(e, f);
        void decide(e, () => ({ result: 'bad', conditionId: is.condition ? f.conditionId! : null, removeCondition: is.condition && f.conditionId === null, locationId: is.place ? f.placeId! : null, notes: is.note || null }));
    }

    // ── What is scanned ──
    function warn(text: string, ...buttons: HTMLElement[]) {
        page.alert(text, 'warning');
        if (buttons.length) page.alertBox.appendChild(h('div', { class: 'scan-line-do' }, ...buttons));
        window.scanFeedback?.play('bad');
    }
    function button(text: string, key: string, go: () => void, className = look.btn): HTMLButtonElement {
        const el = h('button', { type: 'button', class: className, 'data-do': key, 'data-key': key }, text);
        el.addEventListener('click', go);
        return el;
    }
    function toTop(entries: ScanWaiting[]) {
        top = entries.map(keyOf);
        show(entries.length === 1 ? top[0]! : null);
        draw();
        box.querySelector<HTMLElement>('[data-top]')?.scrollIntoView({ block: 'nearest' });
        window.scanFeedback?.play('ok');
    }
    /** Where it is instead, as the other views say it, and what helps */
    function absent(found: FoundItem, query: string) {
        const out = scanViews.judge('out', found), isLoan = scanViews.judge('in', found).is === 'row' && (found.activeCheckouts ?? []).some(scanPieces.isLoan), at = placeText(found.unit ?? found);
        const says = [t('{0} is not in check.', scanPieces.title(found)), out.is === 'line' ? out.says : at ? t('Usual place: {0}', at) : ''].filter(Boolean).join(' ');
        const code = query || found.unit?.serialNumber || found.sku || found.name;
        warn(says, isLoan && on.has('in') ? button(t('Open {0}', on.called('in')), 'in', () => on.open('in', code)) : button(t('Details'), 'details', () => on.details(found.id, found.unit)));
    }
    async function take(find: () => Promise<Found | null>, query: string): Promise<void> {
        const no = ++takeNo, isUnsaid = () => { if (isUnsaved()) warn(t('Save or cancel first. Scan it again.')); return !isUnsaved(); };
        page.begin();
        page.hide();
        page.clear();
        if (!isUnsaid()) return;
        try {
            const found = await find();
            if (no !== takeNo || !isOpen || !isUnsaid()) return;
            const place = found?.length ? (found as FoundChoice[]).find((one) => one.contents && one.check) : found?.contents && found.check ? found : null;
            if (place) { only(place as FoundLocation); return; }
            const items = found?.length ? (found as FoundChoice[]).filter((one): one is FoundItem => !!one.id && !one.contents && !one.displayName && !one.machine) : [];
            if (items.length) {
                await read();
                if (most !== null && !items[0]!.similar) await Promise.all([...new Set(items.map((item) => item.id))].map(readItem));
                if (no !== takeNo) return;
                const here = items[0]!.similar ? [] : list?.entries.filter((e) => items.some((item) => item.id === e.itemId && (!item.unit || item.unit.id === e.unit?.id))) ?? [];
                if (here.length) toTop(here); else page.pick(Object.assign(items, { first: (found as FoundChoices).first }) as FoundChoices, query);
                return;
            }
            const other = found?.length ? (found as FoundChoice[])[0]! : found;
            if (!other?.id || other.contents || other.displayName) {
                warn(other?.machine ? t("This is a client's machine.") : other?.displayName ? t('Clients are not used in this view.') : other?.contents ? t('This location is not used in this view.') : t('No item found.'));
                return;
            }
            // What is found is shown in the worklist, so that has to be there first
            if (!list && failed === null) await reading;
            if (!list) await read();
            if (!list) throw failed;
            const item = other as FoundItem, { entries, isRight } = await readItem(item.id);
            if (no !== takeNo) return;
            // A piece that can be one of those without a number is looked for among them
            const here = !item.unit ? entries : entries.filter((e) => e.unit?.id === item.unit!.id), maybe = here.length || !item.unit?.canBe?.records.length ? here : entries.filter((e) => !e.unit);
            if (maybe.length) toTop(maybe); else { draw(); absent(item, query); }
            if (!isRight) void read();
        } catch (message) {
            if (no === takeNo) { page.alert(says(message), 'danger'); window.scanFeedback?.play('bad'); }
        }
    }
    /** The label of a check place: only what is there. The same one again: all */
    function only({ id, name }: { id: number; name: string }) {
        place = place?.id === id ? null : { id, name };
        top = [];
        show(null);
        draw();
        window.scanFeedback?.play('ok');
        void read();
    }

    // ── What is on the page ──
    function days(since: string): string {
        const day = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).valueOf(), n = Math.round((day(new Date()) - day(new Date(since))) / 86_400_000);
        return n < 1 ? t('today') : tn(n, '{0} day', '{0} days');
    }
    const much = (e: ScanWaiting) => tn(e.quantity, '{0} piece', '{0} pieces');
    /** HTML: the pill of a condition is */
    function markup(html: string, className?: string): HTMLElement { const el = h('span', { class: className }); el.innerHTML = html; return el; }

    /** What can be chosen, as buttons: a list to choose from would take the next code of a scanner */
    function choice(title: string, key: string, all: { id: number | null; label: HTMLElement | string }[], chosen: number | null | undefined, set: (id: number | null) => void): HTMLElement {
        return h('div', { class: 'scan-review-choice', role: 'group', 'aria-label': title }, h('div', { class: 'scan-review-label' }, title), h('div', { class: 'scan-review-choices' }, ...all.map(({ id, label }) => {
            const el = h('button', { type: 'button', class: 'scan-one', 'aria-pressed': String(id === chosen), 'data-key': `${key} ${id ?? 0}`, 'data-choose': key }, id === chosen ? icon('bi-check-lg') : null, label);
            el.addEventListener('click', () => { set(id); page.hide(); draw(); });
            return el;
        })));
    }
    function badForm(e: ScanWaiting, f: ScanReviewForm): HTMLElement {
        const { places, conditions = [] } = list!, has = e.unit?.condition?.id ?? null, present = e.place?.id ?? null;
        const conditionId = f.conditionId === undefined ? has : f.conditionId, placeId = f.placeId === undefined ? present : f.placeId;
        const at = places.find((one) => one.id === placeId)?.name ?? e.place?.name;
        return h('div', { class: 'scan-review-bad' },
            e.unit && conditions.length ? choice(t('Condition'), 'condition', [...conditions.map((c) => ({ id: c.id, label: markup(conditionPillHtml(c)) })), ...has === null && conditionId === null ? [] : [{ id: null, label: t('No condition') }]], conditionId, (id) => {
                f.conditionId = id;
                // Where such pieces are kept, if that is a check place; else it is where it was, unless somebody has chosen another one
                const kept = conditions.find((c) => c.id === id)?.place;
                if (kept?.check) { f.placeId = kept.id; f.isPlaceChosen = false; } else if (!f.isPlaceChosen) f.placeId = undefined;
            }) : null,
            places.length > 1 || places.length === 1 && places[0]!.id !== present ? choice(t('Check place'), 'place', places.map((one) => ({ id: one.id, label: one.name })), placeId, (id) => { f.placeId = id!; f.isPlaceChosen = true; }) : null,
            h('div', null, h('label', { class: 'scan-review-label', for: 'scan-review-note' }, t('Notes')), f.note),
            h('p', { class: 'scan-review-stays', role: 'status' }, staysAt(at)),
            h('div', { class: 'scan-review-do' }, button(t('Save'), 'save', () => save(e), look.chosen), button(t('Cancel'), 'cancel', () => { show(null); show(keyOf(e)); draw(); refocus('bad'); })));
    }
    /** A case whose seal was broken or opened is refilled and sealed again here, before "OK" gives it back (#460). Sealing releases nothing. */
    function sealOf(e: ScanWaiting): HTMLElement | null {
        if (!e.unit || !window.unitSeal) return null;
        const { id, state } = e.unit.seal ?? {}, of = `${keyOf(e)} ${id} ${state}`, more = JSON.stringify(e.unit.seal);
        // A number that is typed in stays while nothing but the time for taking the last answer back has run out
        if (sealCard?.of !== of || sealCard.more !== more && !sealCard.el?.querySelector('input, [data-seal-ask]')) sealCard = { of, more, isBusy: false, el: unitSeal!.card({ ...e.unit, state: 'check', record: null } as SealPiece as ItemUnit, { manages: !!window.canManage || !!document.getElementById('term-restock-btn') /* the Terminal's */, run(_what, change) {
            const card = sealCard!;
            if (card.isBusy) return;
            card.isBusy = true;
            draw();
            change().then((said) => {
                // "Cancel": the button that was pressed gets the cursor again
                if (said === null) { card.isBusy = false; draw(); return; }
                page.alert(`${titleOf(e)}: ${said}`, 'success');
                page.done?.();
            }, (message) => { page.alert(says(message), 'danger'); }).finally(() => { card.isBusy = false; void read(); });    // which draws it anew
        } }) };
        const { el, isBusy } = sealCard, isSending = sending.has(keyOf(e));
        // A change can lead to a question ("Check seal"), which stands in the card and has to be answered before the change is over
        if (el) for (const part of el.children as HTMLCollectionOf<HTMLElement>) part.inert = isSending || isBusy && !part.matches('[data-seal-ask]');
        return el;
    }
    function decisions(e: ScanWaiting, f: ScanReviewForm): HTMLElement[] {
        const waits = pending.get(keyOf(e)), isSending = sending.has(keyOf(e)), condition = e.unit?.condition;
        if (waits && !isSending) return [h('div', { class: 'scan-review-do' }, h('p', { class: 'mb-0 w-100' }, waits.says), button(t('Try again'), 'retry', () => { void decide(e); }, look.chosen))];
        const ok = (text: string, key: string, removeCondition: boolean, className: string | undefined) => { const el = button(text, key, () => { void decide(e, () => ({ removeCondition })); }, className); el.prepend(icon('bi-check-lg')); return el; };
        const quantity = f.quantity && h('div', { class: 'scan-review-much' }, f.quantity, h('span', null, t('of {0}', f.all)));
        const seal = sealOf(e), all = f.isBad ? [quantity, badForm(e, f)] : [quantity, h('div', { class: 'scan-review-do' },
            ...condition ? [ok(t('OK, remove "{0}"', condition.name), 'remove', true, look.chosen), ok(t('OK, keep "{0}"', condition.name), 'keep', false, look.btn)] : [ok(t('OK, back to stock'), 'ok', false, look.chosen)],
            button(t('Not OK'), 'bad', () => { f.isBad = true; calm = performance.now(); draw(); refocus('note'); }), button(t('More'), 'more', () => on.details(e.itemId, e.unit)))];
        const nodes = all.filter((one) => one !== null);
        for (const node of nodes) for (const el of node.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')) el.disabled = isSending;
        return seal ? [seal, ...nodes] : nodes;
    }
    function facts(e: ScanWaiting): HTMLElement {
        const usual = placeText({ location: e.location, locationIn: e.locationIn });
        const lines = [[staysNow(e), `${t('since {0}', fmtUtc(e.since, 'date'))}`].join(' · '), usual && t('Usual place: {0}', usual), e.from && t('Return from {0}', e.from), e.unit && assetText(e.unit), e.sku && `SKU ${e.sku}`];
        return h('div', { class: 'scan-review-facts' }, ...lines.filter(Boolean).map((line) => h('div', null, line as string)), e.notes ? h('div', { class: 'scan-review-notes', 'data-notes': true }, `${t('Notes')}: ${e.notes}`) : null);
    }
    const staysNow = (e: ScanWaiting) => t('In check: {0}', e.place?.name ?? t('No check place'));
    function node(e: ScanWaiting): HTMLElement {
        const key = keyOf(e), isNow = key === now, id = `scan-review-${key.replaceAll(' ', '-')}`;
        const head = h('button', { type: 'button', class: 'scan-review-name', 'aria-expanded': String(isNow), 'aria-controls': isNow ? id : null, 'data-key': `name ${key}` },
            h('span', { class: 'fw-semibold' }, titleOf(e)), h('span', { class: 'scan-review-more' }, e.unit ? null : h('span', null, much(e)), h('span', null, days(e.since)),
                e.unit?.condition ? markup(conditionPillHtml(e.unit.condition)) : null, e.unit?.seal && window.unitSeal ? markup(unitSeal!.badge(e.unit)) : null, e.parts ? h('span', { 'data-parts': e.parts }, icon('bi-pc-display'), tn(e.parts, '{0} part inside', '{0} parts inside')) : null, !isNow && e.notes ? icon('bi-chat-left-text') : null));
        head.addEventListener('click', () => {
            if (isUnsaved()) { page.alert(t('Save or cancel first.'), 'warning'); return; }
            page.hide();
            show(isNow ? null : key);
            draw();
        });
        return h('div', { class: `scan-review-entry${isNow ? ' is-open' : ''}`, 'data-entry': key }, head, isNow ? h('div', { id, 'data-open': true }, facts(e), ...decisions(e, form!)) : null);
    }
    function group(title: string, entries: ScanWaiting[]): HTMLElement {
        return h('section', { 'aria-label': title }, h('h4', { class: 'scan-review-place' }, title, ' ', h('span', { class: 'badge bg-secondary' }, piecesOf(entries))), ...entries.map(node));
    }
    function parts(): HTMLElement[] {
        const trouble = failed === null ? null : h('div', { class: 'alert alert-warning d-flex flex-wrap align-items-center gap-2 py-2 px-3 mb-2', role: 'alert' },
            h('div', { class: 'flex-grow-1' }, [failed, list && t('What is shown here can be out of date.')].filter(Boolean).join(' ')), button(t('Try again'), 'read', () => { void read(); }));
        if (!list) return [trouble ?? h('div', { class: 'text-muted', role: 'status' }, t('Loading…'))];
        const first = top.map(entryOf).filter((e) => e !== undefined), rest = list.entries.filter((e) => !top.includes(keyOf(e)) && (place === null || e.place?.id === place.id));
        const groups = new Map<number, ScanWaiting[]>(), aside = rest.filter((e) => e.settled);
        for (const e of rest) if (!e.settled) groups.set(e.place?.id ?? 0, [...groups.get(e.place?.id ?? 0) ?? [], e]);
        const inPlace = place === null ? list.pieces : piecesOf(list.entries.filter((e) => e.place?.id === place!.id));
        const all: (HTMLElement | null)[] = [
            trouble,
            h('div', { class: 'scan-review-head' }, h('h3', null, place === null ? t('{0} in check', inPlace) : `${place.name}: ${t('{0} in check', inPlace)}`), place === null ? null : button(t('Show all {0}', list.pieces), 'all', () => { only(place!); })),
            first.length ? h('div', { 'data-top': true }, ...first.map(node)) : null,
            !first.length && !rest.length ? h('p', { class: 'text-muted' }, t('Nothing is in check here.')) : null,
            // In the order of their oldest piece
            ...[...groups.values()].map((entries) => group(entries[0]!.place?.name ?? t('No check place'), entries))
        ];
        if (aside.length) {
            const details = h('details', { open: isAsideOpen, 'data-aside': true }, h('summary', { 'data-key': 'aside' }, t('Set aside with a condition'), ' ', h('span', { class: 'badge bg-secondary' }, aside.length)), ...aside.map(node));
            details.addEventListener('toggle', () => { isAsideOpen = details.open; });
            all.push(details);
        }
        if (most !== null) all.push(h('p', { class: 'text-muted' }, t('Only the oldest {0} of {1} are shown.', most, list.total)));
        return all.filter((one) => one !== null);
    }
    const keyed = (key: string) => [...box.querySelectorAll<HTMLElement>('[data-key]')].find((el) => el.dataset.key === key);
    /** Where a key goes on after a press. On a screen that is touched the keyboard would open for a field. */
    function refocus(key: string) { if (key !== 'note' || window.matchMedia('(pointer: fine)').matches) keyed(key)?.focus(); }
    function draw() {
        box.classList.toggle('d-none', !isOpen);
        if (!isOpen) return;
        const was = document.activeElement as HTMLInputElement | null, had = was && box.contains(was) ? was.dataset.key ?? '' : null, marks = was?.type === 'text' ? [was.selectionStart, was.selectionEnd] as const : null;
        box.replaceChildren(...parts());
        if (had === null) return;
        // By keyboard it goes on where it was; what was decided is gone, and the next entry has its place
        const next = was!.isConnected ? was : keyed(had) ?? box.querySelector<HTMLElement>('.scan-review-name');
        next?.focus({ preventScroll: true });
        if (next === was && marks) (next as HTMLInputElement).setSelectionRange(...marks);
    }

    // The second press of a double one decides nothing about what stands there by then
    box.addEventListener('click', (e) => {
        const at = performance.now();
        if (at - calmAll >= BRAKE && (at - calm >= BRAKE || !(e.target as Element).closest('[data-open] [data-do]'))) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);
    const changedSince = () => { if (isOpen) void read(); };
    for (const what of ['checkin-undone', 'checkin-not-undone', 'seal-opened']) document.addEventListener(what, changedSince);
    // The list takes the keys of a scanner only while it is on
    scanKeys(() => isOpen && !on.isCard() && page.active(), {
        field: page.field, code: (code) => { if (window.sealAsk?.holds(code)) return; page.field.value = code; page.views!.bring(code); },
        typed(append) {
            if (document.activeElement !== page.field) page.field.focus();
            if (append) page.field.setSelectionRange(page.field.value.length, page.field.value.length); else page.field.select();
        }
    });

    return {
        open() {
            isOpen = true;
            if (!isUnsaved() && !pending.size) { now = null; form = null; }
            place = null;
            top = now === null ? [] : [now];
            void read();
            draw();
        },
        close() { isOpen = false; takeNo++; draw(); },
        again: changedSince,
        take(find, query) { void take(find, query); },
        isDirty: () => isUnsaved() || pending.size > 0 || sending.size > 0
    };
};
