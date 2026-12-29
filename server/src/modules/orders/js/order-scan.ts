// The scan field of a prepared order (#454): every scan sets something aside at once. A barcode scanner is taken wherever the cursor is
// (scan-keys.js), something typed is looked up as words, and the camera reads one label after the other. The scans are looked up at once and booked
// one after the other in the order they came, each with a request number of its own, so none is lost or booked twice; a sound and a line below the
// field say what became of it (scan-feedback.js).
//
// What needs an answer has a line of its own and stays until it is answered or closed, while the scans go on: where a piece with a serial number
// was ("where" of the server), which of several matches was meant, and a booking the server did not answer, which is sent again with the same number.
(function () {
    const HOLD = 800;         // ms between the two codes of one box: the label of its item and that of its serial number (as in scan-several.js)
    const BACK = 500;         // ms more for a maker's code nobody knows, which may be on a box that is turned slowly
    const SAME = 200;         // ms between two keys of the same code, however slow the scanner
    const KEPT = 50;          // codes of the camera that are remembered
    const part = (id: string) => document.getElementById(id)!;
    const input = part('order-code') as HTMLInputElement, said = part('order-said'), asked = part('order-asked');
    const { el, book, read } = orderWindow;

    const isOn = () => { const order = orderWindow.order(); return !!order && !order.endedAt; };
    const isHere = (id: number) => orderWindow.id() === id;
    // The fields and the scan field, not one of the steps (order-steps.js)
    const isMain = () => !part('order-main').classList.contains('d-none');

    // ── One after the other ──────────────────────────────────────────────
    let turn: Promise<void> = Promise.resolve(), waiting = 0;
    function next(work: () => Promise<void>) {
        waiting++;
        turn = turn.then(work).catch((why: unknown) => { bad(why); }).finally(() => { waiting--; });
    }
    let told: OrderLine | null = null;    // the line whose number stands below the field
    function tell(html: string) { told = null; said.innerHTML = html; }
    function bad(message: unknown, code?: string) {
        scanFeedback.play('bad');
        const box = document.createElement('div');
        fillAlert(box, message);
        if (code) box.prepend(`${code}: `);
        box.className = 'il-err';
        told = null;
        said.replaceChildren(box);
    }

    // ── A line that needs an answer ──────────────────────────────────────
    function ask({ text, choices }: OrderAsked, must: boolean) {
        const line = document.createElement('div'), why = document.createElement('div');
        line.className = 'il-note il-ord-ask';
        if (must) line.dataset.must = '';
        line.setAttribute('role', 'group');
        line.innerHTML = `<div class="il-ord-asks"><b>${escHtml(text)}</b><div class="il-picks">` +
            choices.map((c, i) => `<button type="button" class="btn il-btn" data-choice="${i}">${escHtml(c.text)}${c.more ? ` <span class="il-pick-say">${escHtml(c.more)}</span>` : ''}</button>`).join('') +
            `</div></div><button type="button" class="btn-close" aria-label="${escHtml(t('Close'))}"></button>`;
        why.className = 'il-err';
        line.querySelector('.btn-close')!.addEventListener('click', () => { line.remove(); });
        line.querySelectorAll<HTMLButtonElement>('[data-choice]').forEach((button) => button.addEventListener('click', () => {
            const buttons = line.querySelectorAll('button');
            for (const b of buttons) b.disabled = true;
            why.remove();
            next(async () => {
                // What it says about why it was not booked stays with the question
                const message = await choices[Number(button.dataset.choice)]!.take().catch((x: unknown) => (typeof x === 'string' ? x : noAnswer()));
                if (message === null) { line.remove(); return; }
                scanFeedback.play('bad');
                fillAlert(why, message);
                line.firstElementChild!.append(why);
                for (const b of buttons) b.disabled = false;
            });
        }));
        asked.append(line);
        line.scrollIntoView({ block: 'nearest' });
    }

    // ── Booked ───────────────────────────────────────────────────────────
    const nameOf = ({ name, serialNumber }: Pick<OrderLine, 'name' | 'serialNumber'>) => (serialNumber === null ? name : `${name}, S/N ${serialNumber}`);

    /** The answer below the field: what it was and how many of it are in the order now, with a field for another number. */
    function added(id: number, line: OrderLine, wasInCheckAt: string | null) {
        const total = `<span class="il-st il-st-ok"><i class="bi bi-check-circle" aria-hidden="true"></i>${escHtml(t('Set aside: {0}', line.quantity))}</span>`;
        tell(`<b>${escHtml(nameOf(line))}</b>${line.unitId === null ? '' : total}` +
            (wasInCheckAt === null ? '' : `<span class="text-muted">${escHtml(t('It was in check at {0}', wasInCheckAt))}</span>`) +
            (line.unitId !== null ? '' : `${total}<span class="il-ord-set"><input type="number" inputmode="numeric" min="0" value="${line.quantity}" class="form-control" aria-label="${escHtml(t('Quantity'))}">` +
                `<button type="button" class="btn il-btn">${escHtml(t('Set'))}</button></span>`));
        told = line;
        const number = said.querySelector('input'), button = said.querySelector('button');
        if (!number || !button) return;
        const set = () => {
            const wanted = piecesFrom(number.value, 0);
            if (wanted === null) { orderWindow.sayAt(number, noQuantity()); return; }
            orderWindow.hush();
            button.disabled = true;
            next(() => setTotal(id, line, wanted));
        };
        button.addEventListener('click', set);
        number.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); set(); } });
    }

    /** As many as were typed: the difference is set aside or put back. What is in the order now counts, not what the answer said. */
    async function setTotal(id: number, line: OrderLine, wanted: number) {
        if (!isHere(id)) return;
        const order = await read();
        if (!order) return;
        const now = order.lines.find((l) => l.itemId === line.itemId && l.unitId === null && l.consumable === line.consumable)?.quantity ?? 0, more = wanted - now;
        if (more === 0) { added(id, { ...line, quantity: now }, null); return; }
        if (more > 0) { await add(id, { requestId: scanListCore.newId(), itemId: line.itemId, unitId: null, quantity: more, recordId: null }, line.name); return; }
        // One request number, also when it is sent again
        const back = { requestId: scanListCore.newId(), lines: [{ itemId: line.itemId, unitId: null, quantity: -more }] };
        await sent(line.name, async () => {
            const { error } = await book(`/${id}/putback`, back);
            if (isHere(id)) await read();
            if (error !== undefined) return error;
            scanFeedback.play('ok');
            if (isHere(id)) added(id, { ...line, quantity: wanted }, null);
            return null;
        });
    }

    /** Sends a booking. Refused it says why; without an answer it may have been booked, so a line offers to send the same one again. */
    async function sent(name: string, send: () => Promise<string | null>) {
        let message: string | null;
        try { message = await send(); } catch (why) {
            scanFeedback.play('bad');
            tell('');
            ask({ text: `${name}: ${typeof why === 'string' ? why : noAnswer()}`, choices: [{ text: t('Try again'), take: send }] }, false);
            return;
        }
        if (message !== null) bad(message, name);
    }

    function add(id: number, body: OrderAdding, name: string, then?: () => void): Promise<void> {
        const send = async (): Promise<string | null> => {
            const { answer, error, question } = await book<OrderAdded>(`/${id}/add`, body);
            if (answer !== undefined && then) then();
            if (!isHere(id)) { if (error !== undefined) showToast(`${name}: ${error}`, 'danger'); return null; }
            if (question?.ask === 'where' && question.choices) {
                scanFeedback.play('bad');
                tell('');
                ask({
                    text: question.error, choices: question.choices.map((c) => ({
                        text: c.recordId === 0 ? t('It was on the shelf') : c.check ? t('It was in check at {0}', c.holder || '-') : t('This is the one from {0}', c.holder),
                        more: c.recordId === 0 ? c.holder : null, take: () => { body.recordId = c.recordId; return send(); }
                    }))
                }, true);
                return null;
            }
            if (error !== undefined) { void read(); return error; }
            scanFeedback.play('ok');
            added(id, answer.line, answer.wasInCheckAt);
            void read();
            return null;
        };
        return sent(name, send);
    }

    // ── Looked up ────────────────────────────────────────────────────────
    const expected = () => t('Scan an item or a serial number.');
    async function take(id: number, code: string, found: Found | null, then?: () => void) {
        if (!isHere(id)) { showToast(`${code}: ${t('Not taken. Scan it again.')}`, 'warning'); return; }
        if (!found || found.length === 0) { bad(t('No item found.'), code); return; }
        if (found.length === undefined) {
            if (found.id === undefined || found.displayName !== undefined || found.contents !== undefined) { bad(expected(), code); return; }
            await add(id, { requestId: scanListCore.newId(), itemId: found.id, unitId: found.unit ? found.unit.id : null, quantity: 1, recordId: null }, found.unit ? `${found.name}, S/N ${found.unit.serialNumber}` : found.name, then);
            return;
        }
        const items = found.flatMap((c) => (c.id !== undefined && c.name !== undefined && c.displayName === undefined && c.contents === undefined ? [{ id: c.id, name: c.name, sku: c.sku, unit: c.unit }] : []));
        if (items.length === 0) { bad(expected(), code); return; }
        scanFeedback.play('bad');
        tell('');
        ask({
            text: `${code}: ${t('Several matches. Choose one.')}`, choices: items.map((item) => ({
                text: item.unit ? `${item.name}, S/N ${item.unit.serialNumber}` : item.name, more: item.sku,
                take: async () => { await add(id, { requestId: scanListCore.newId(), itemId: item.id, unitId: item.unit ? item.unit.id : null, quantity: 1, recordId: null }, item.name); return null; }
            }))
        }, true);
    }
    /** isTyped: by hand, so its words are looked for. first: what has to be known before it is booked; false: it is not. then: once it is booked. */
    function scanned(code: string, isTyped: boolean, find = findItems(code, isTyped), first?: (id: number) => Promise<boolean>, then?: () => void) {
        const id = orderWindow.id();
        if (id === null || !isOn()) return;
        orderWindow.hush();
        find.catch(() => {});    // said when it is its turn
        next(async () => {
            if (first && !await first(id)) return;
            let found: Found | null;
            try { found = await find; } catch (why) { bad(why, code); return; }
            await take(id, code, found, then);
        });
    }

    // ── The field and the scanner ────────────────────────────────────────
    const keys = scanKeys.reader();
    let before = '', lastKey = -Infinity;
    function enter(at: number) {
        const scan = keys.enter(at), text = input.value;
        // A scan behind something that was typed there before is only the scan
        const code = (scan && before && text.startsWith(before) ? text.slice(before.length) : text).trim();
        input.value = before = '';
        if (code) scanned(code, !scan);
    }
    input.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Enter') { e.preventDefault(); enter(e.timeStamp); return; }
        if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) { keys.reset(); return; }
        if (e.timeStamp - lastKey >= SAME) before = input.selectionStart === 0 && input.selectionEnd === input.value.length ? '' : input.value;
        lastKey = e.timeStamp;
        keys.key(e.key, e.timeStamp, null, null);
    });
    part('order-search').addEventListener('click', () => { keys.reset(); enter(-Infinity); input.focus(); });
    // The keys of a scanner put the cursor here, without the keyboard of a phone; a tap into the field opens that
    input.addEventListener('pointerdown', () => { input.inputMode = 'text'; });
    scanKeys(() => isOn() && isMain() && el.classList.contains('show') && !document.querySelector('.modal.show:not(#orderModal)'), {
        field: input, code: (code) => { orderEdit.taken(); scanned(code, false); },
        typed(isMore) {
            if (!isMore) input.value = '';
            before = '';
            lastKey = performance.now();
            keys.reset();
            keys.key('?', lastKey, null, null);    // its first key goes into the field, but is not seen there
            input.inputMode = 'none';
            input.focus();
        }
    });

    // ── The camera ───────────────────────────────────────────────────────
    const video = part('order-video') as HTMLVideoElement, photo = part('order-photo') as HTMLInputElement, toggle = part('order-camera');
    let reading: BarcodeReading | null = null;
    let codes: OrderSeen[] = [];
    const later = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
    const isKnown = (found: Found | null) => !!found && found.length !== 0;
    const pieceOf = (found: Found | null) => (found && found.length === undefined && found.id !== undefined && found.unit ? found.id : null);
    const itemOf = (found: Found | null) => (found && found.length === undefined && found.id !== undefined && found.displayName === undefined && found.contents === undefined && !found.unit ? found.id : null);

    // A box with the label of its item and the sticker of its serial number is the piece alone, in whichever order they are read. The label of the item
    // therefore waits HOLD for a piece of it, and so does a code nobody knows for a label beside it: such a code is on many boxes. Is the sticker read
    // even later, while the label is still in the picture, then the piece that the label set aside goes back first.
    function seenCode(code: string, picture: string[] = [], near: string[] = [], format?: string) {
        const mine: OrderSeen = { code, at: Date.now(), find: findItems(code), isUsed: false, bookedIn: null }, isMaker = scanKeys.maker(code, format);
        codes = [...codes, mine].slice(-KEPT);
        const held = Promise.all([mine.find.catch(() => null), later(HOLD)]);
        scanned(code, false, mine.find, async (id) => {
            const found = await mine.find.catch(() => undefined), piece = pieceOf(found ?? null);
            if (piece !== null) {
                for (const label of codes) {
                    if (label.isUsed || label.bookedIn !== id || !picture.includes(label.code) || itemOf(await label.find.catch(() => null)) !== piece) continue;
                    label.isUsed = true;
                    mine.isUsed = true;
                    await book(`/${id}/putback`, { requestId: scanListCore.newId(), lines: [{ itemId: piece, unitId: null, quantity: 1 }] });
                    break;
                }
            }
            if (found === undefined || isKnown(found) && itemOf(found) === null) return true;
            await held;
            if (!isKnown(found) && isMaker) await later(BACK);
            const others = codes.filter((c) => c !== mine && (Math.abs(c.at - mine.at) <= HOLD || picture.includes(c.code) && c.at <= mine.at || !isKnown(found) && isMaker && near.includes(c.code)));
            const known = await Promise.all(others.map((c) => c.find.catch(() => null)));
            if (!isKnown(found)) return !known.some(isKnown);
            const i = known.findIndex((f, at) => pieceOf(f) === itemOf(found) && !others[at]!.isUsed);
            if (i < 0) return true;
            others[i]!.isUsed = true;    // the next box with the same label counts
            return false;
        }, () => { mine.bookedIn = orderWindow.id(); });
    }
    function cameraOn() {
        part('order-picture').classList.remove('d-none');
        toggle.setAttribute('aria-pressed', 'true');
        for (const name of ['title', 'aria-label']) toggle.setAttribute(name, t('Stop camera'));
        reading = BarcodeScanner.scanFromVideo(video, {
            continuous: true, onResult: seenCode,
            onError: (error) => { cameraOff(); bad(t('Camera unavailable: {0}', (error as Error).message || error)); }
        });
    }
    function cameraOff() {
        reading?.stop();
        reading = null;
        for (const track of (video.srcObject as MediaStream | null)?.getTracks() ?? []) track.stop();
        video.srcObject = null;
        part('order-picture').classList.add('d-none');
        toggle.setAttribute('aria-pressed', 'false');
        for (const name of ['title', 'aria-label']) toggle.setAttribute(name, window.isSecureContext ? t('Start Camera') : t('Open Camera'));
    }
    cameraOff();
    // On a phone the picture would stay below what can be seen; it has its height only now
    video.addEventListener('playing', () => { if (reading) part('order-scan').scrollIntoView({ block: 'start' }); });
    toggle.addEventListener('click', () => {
        scanFeedback.wake();
        if (!window.isSecureContext) { photo.value = ''; photo.click(); }    // over HTTP a browser gives no camera, only a photo
        else if (reading) cameraOff(); else cameraOn();
    });
    photo.addEventListener('change', async () => {
        const picture = photo.files![0];
        photo.value = '';
        if (!picture) return;
        tell(`<span class="text-muted">${escHtml(t('Reading barcode…'))}</span>`);
        const code = await BarcodeScanner.scanFromImageFile(picture).catch(() => null);
        if (code === null) { bad(t('Could not read barcode - try again with the barcode clearly in frame.')); return; }
        tell('');
        scanned(code, false);
    });

    // ── Shown ────────────────────────────────────────────────────────────
    orderWindow.onShow((order) => {
        const isShown = !!order && !order.endedAt;
        part('order-scan').classList.toggle('d-none', !isShown);
        if (isShown) {
            // Put back or handed over since: the number below the field is no longer true
            const its = told;
            if (its && order.lines.find((l) => l.itemId === its.itemId && l.unitId === its.unitId && l.consumable === its.consumable)?.quantity !== its.quantity) tell('');
            return;
        }
        cameraOff();
        tell('');
        asked.replaceChildren();
        input.value = '';
    });
    el.addEventListener('hide.bs.modal', (e) => { if (!e.defaultPrevented) cameraOff(); });
    document.addEventListener('order-step', cameraOff);
    window.addEventListener('beforeunload', (e) => {
        if (!waiting) return;
        e.preventDefault();
        e.returnValue = '';
    });

    window.orderScan = {
        code(code) {
            if (!isOn() || !isMain()) return false;
            scanned(code, false);
            return true;
        },
        async settled() {
            for (let now: Promise<void> | null = null; now !== turn;) { now = turn; await now; }
            return asked.querySelector('[data-must]') ? t('Answer the open question first.') : '';
        }
    };
}());
