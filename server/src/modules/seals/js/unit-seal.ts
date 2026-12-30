// The seal of a piece with a serial number (#460): on its card in the scan window and at the Terminal (unit-card.js), and folded below its row in the
// view of an item (item-units.js). The page has this script only while the module is on; who asks for it with handlers can also seal the piece, look at
// the seal, open it and take back a wrong answer. The server says what the last seal is, whether it was looked at since the piece was away, and what
// can still be taken back. The questions are in seal-ask.js.
(function () {
    const SAVED = () => t('Changes saved.');
    const day = (at: string) => fmtUtc(at, 'date');
    const lookOf = () => sealAsk.look;

    // ── In words ─────────────────────────────────────────────────────────
    const ended = ({ number, outcome, endedAt }: SealEntry) => (outcome === 'Opened' ? t('Seal opened: {0}, {1}', number, day(endedAt!)) : t('Seal broken: {0}, {1}', number, day(endedAt!)));
    const sealed = ({ number, sealedAt, sealedBy }: SealEntry) => t('Sealed: {0}, since {1}, {2}', number, day(sealedAt), sealedBy);
    const lineOf = (seal: UnitSeal) => (seal.state === 'broken' ? ended(seal) : seal.state === 'unchecked' ? t('Seal not checked: {0}', seal.number) : sealed(seal));
    function badgeOf({ state, outcome }: SealMark): readonly [tone: string, icon: string, word: string] {
        if (state === 'broken') return ['', 'bi-shield-slash', outcome === 'Opened' ? t('Seal opened') : t('Seal broken')];
        return state === 'unchecked' ? ['warn', 'bi-shield-exclamation', t('Seal not checked')] : ['ok', 'bi-shield-lock', t('Sealed')];
    }
    const badge = (seal: SealMark) => {
        const [tone, icon, word] = badgeOf(seal);
        return `<span class="il-st${tone && ` il-st-${tone}`}" data-seal-state="${seal.state}"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(word)}</span>`;
    };

    // ── What can be done with it ─────────────────────────────────────────
    const isSealed = (seal: UnitSeal | undefined): seal is UnitSeal & { state: 'intact' | 'unchecked' } => seal !== undefined && seal.state !== 'broken';
    /** It is in a machine that is here itself: nobody has it, and nobody says whether its seal is intact when that one comes back */
    const isInMachineHere = ({ state, record }: SealPiece) => state === 'installed' && ['free', 'check'].includes(record?.installed?.state ?? '');
    const isHere = (unit: SealPiece) => unit.state === 'free' || unit.state === 'check';

    function actsOf(unit: SealPiece): readonly (readonly [act: SealAct, text: string])[] {
        const { seal } = unit, acts: [SealAct, string][] = [];
        if (isSealed(seal)) {
            if (isHere(unit) || isInMachineHere(unit)) acts.push(['look', t('Check seal')]);
            acts.push(['open', t('Open seal')]);
            if (seal.canTakeBack) acts.push(['wrong', t('Wrong number')]);
        } else {
            if (isHere(unit)) acts.push(['put', t('Seal')]);
            if (seal?.canTakeBack) acts.push(['after-all', t('Seal is intact after all')]);
        }
        if (seal) acts.push(['past', t('Earlier seals')]);
        return acts;
    }

    // The same number for a piece sent again after it got no answer has the same request, so that it is booked once. Until the piece was read again
    const requests = new Map<string, string>(), seen = new WeakSet<object>();
    function requestOf(unitId: number, number: string): string {
        const key = `${unitId} ${number}`, id = requests.get(key) ?? scanListCore!.newId();
        requests.set(key, id);
        return id;
    }
    /** Its label on the barcode sheet, ticked, in a tab of its own; for who can open that page */
    const printLink = ({ id, seal }: SealPiece, { manages }: UnitSealHandlers) => (manages && isSealed(seal) && window.modules?.['reports'] && window.modules['labels'] ? `<a class="${lookOf().btn}" data-print target="_blank" rel="noopener"
        href="/Reports?tab=barcodes&amp;show=seals&amp;pick=${id}"><i class="bi bi-printer" aria-hidden="true"></i> ${escHtml(t('Print seal label'))}</a>` : '');
    let again: number | null = null;    // the piece whose wrong number was taken back: its field opens once more

    function draw(box: HTMLElement, unit: SealPiece, on: UnitSealHandlers) {
        if (!seen.has(unit)) for (const key of requests.keys()) if (key.startsWith(`${unit.id} `)) requests.delete(key);
        seen.add(unit);
        const row = document.createElement('div'), seal = unit.seal;
        row.className = 'il-seal-do';
        row.innerHTML = actsOf(unit).map(([act, text]) => `<button type="button" class="${lookOf().btn}" data-do="${act}">${escHtml(text)}</button>`).join('') + printLink(unit, on);
        box.append(row);
        /** Sends one change; the question it can lead to stands in place of the buttons */
        const change = (url: string, body: object, said: (answer: Response) => string | Promise<string>) => async () => {
            const buttons = row.querySelectorAll('button'), setOff = (isOff: boolean) => { for (const button of buttons) button.disabled = isOff; };
            setOff(true);
            try {
                const answer = await sealAsk.send(url, body, row, serialText({ unit }));
                return answer && await said(answer);
            } finally { setOff(false); }
        };
        const does: Record<SealAct, () => void> = {
            put: () => putForm(box, row, unit, on, change),
            look: () => on.run(`seal look ${unit.id}`, change('/api/seals/look', { sealId: seal!.id, isIntact: null }, async (answer) => {
                const { inCheck } = await answer.json() as { inCheck?: { name: string } };
                return inCheck ? t('{0}: seal broken, now in check: {1}.', serialText({ unit }), inCheck.name) : SAVED();
            })),
            open: () => void sealAsk.open(seal!, row).then((isOpened) => { if (isOpened) on.run(`seal open ${seal!.id}`, async () => t('Seal opened')); }),
            'after-all': () => on.run(`seal after ${seal!.id}`, change('/api/seals/after-all', { sealId: seal!.id }, SAVED)),
            wrong: () => on.run(`seal wrong ${seal!.id}`, change('/api/seals/wrong-number', { sealId: seal!.id }, () => { again = unit.id; return SAVED(); })),
            past: () => void past(box, row, unit)
        };
        row.addEventListener('click', (e) => {
            const pressed = (e.target as Element).closest<HTMLButtonElement>('[data-do]');
            if (!pressed) return;
            e.stopPropagation();    // the card of the piece has buttons of its own
            does[pressed.dataset.do as SealAct]();
        });
        if (again !== unit.id) return;
        again = null;
        if (!isSealed(seal) && isHere(unit)) setTimeout(() => { if (row.isConnected) does.put(); });
    }

    // ── A new seal ───────────────────────────────────────────────────────
    /** The field for the number, below the buttons; pressed again it is closed. */
    function putForm(box: HTMLElement, row: HTMLElement, unit: SealPiece, on: UnitSealHandlers, change: (url: string, body: object, said: () => string) => () => Promise<string | null>) {
        const opener = row.querySelector<HTMLElement>('[data-do="put"]')!, open = box.querySelector<HTMLElement>('.il-usw-form'), id = `seal-number-${unit.id}`;
        const close = (el: HTMLElement) => { el.remove(); opener.setAttribute('aria-expanded', 'false'); on.left?.(); };
        if (open) { close(open); return; }
        const form = document.createElement('div');
        form.className = 'il-usw-form';
        form.setAttribute('role', 'group');
        form.setAttribute('aria-label', t('Seal'));
        form.innerHTML = `<label for="${id}">${escHtml(t('Seal number'))}</label>` +
            `<input type="text" id="${id}" class="${lookOf().input}" maxlength="100" placeholder="${escHtml(t('Enter or scan a seal number.'))}" autocomplete="off" autocapitalize="off" spellcheck="false">` +
            `<p class="il-seal-hint">${escHtml(t('Consumables inside are not counted. Check them before sealing.'))}</p>` +
            `<div class="il-seal-do"><button type="button" class="${lookOf().go}" data-go>${escHtml(t('Seal'))}</button><button type="button" class="${lookOf().btn}" data-next>${escHtml(t('Next number'))}</button><button type="button" class="${lookOf().btn}" data-cancel>${escHtml(t('Cancel'))}</button></div>`;
        const input = form.querySelector('input')!;
        const send = (number: string | null, said: () => string) => on.run(`seal put ${unit.id} ${number ?? ''}`,
            change('/api/seals/put', { requestId: requestOf(unit.id, number ?? ''), unitId: unit.id, number, ...(number === null ? { next: true } : {}), recordId: thereIn(box) }, said));
        const go = () => {
            const number = input.value.trim();
            if (number) send(number, () => t('Sealed')); else input.focus();
        };
        // A scan is the whole number, whatever was in the field, and is sent at once
        scanKeys!.field(input, {
            state: () => ({ value: input.value }), back: ({ value }) => { input.value = value; },
            scan: (code, early, decided) => { decided?.(early.length); input.value = early + code; go(); }
        });
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
            e.preventDefault();
            go();
        });
        form.querySelector('[data-go]')!.addEventListener('click', go);
        // The server gives the number, and its label is printed next: the row of the piece shows the button for it
        form.querySelector('[data-next]')!.addEventListener('click', () => send(null, () => { opened.add(unit.id); return t('Sealed'); }));
        form.querySelector('[data-cancel]')!.addEventListener('click', () => { close(form); opener.focus(); });
        row.after(form);
        opener.setAttribute('aria-expanded', 'true');
        sealAsk.takes(input);
        input.focus();
    }
    /** 0 when the card says that the piece was on the shelf, else the server may ask */
    function thereIn(box: HTMLElement): number | null {
        const card = box.closest('[data-unit]');
        return card && saidThere(card);
    }

    // ── All of them ──────────────────────────────────────────────────────
    async function past(box: HTMLElement, row: HTMLElement, { id }: SealPiece) {
        const button = row.querySelector<HTMLElement>('[data-do="past"]')!, open = box.querySelector('[data-past]');
        open?.remove();
        button.setAttribute('aria-expanded', String(!open));
        if (open) return;
        const list = document.createElement('div');
        list.dataset.past = '';
        list.className = 'il-seal-past';
        list.textContent = t('Loading…');
        row.after(list);
        try {
            const seals = await apiGet<readonly SealListed[] | null>(`/api/seals/${id}`);
            list.innerHTML = (seals ?? []).map((seal) => `<div>${escHtml(seal.valid || !seal.endedAt ? sealed(seal) : `${ended(seal)}, ${seal.endedBy}`)}</div>`).join('');
        } catch (message) {
            list.textContent = typeof message === 'string' ? message : t('Action failed.');
        }
    }

    // ── Where it stands ──────────────────────────────────────────────────
    const opened = new Set<number>();    // the pieces whose rows are unfolded: the list is drawn again after each change
    const smallHtml = (text: string) => (text && `<div class="il-seal-hint">${escHtml(text)}</div>`);
    const moreHtml = (unit: SealPiece, { seal } = unit) => smallHtml(sealAsk.hint(unit)) + (seal?.state === 'unchecked' ? smallHtml(t('It was returned or changed without a look at the seal.')) : '') +
        (isSealed(seal) && seal.lookedAt !== seal.sealedAt ? smallHtml(t('Last looked at {0}', day(seal.lookedAt))) : '');

    window.unitSeal = {
        card(unit, on) {
            const isRemoved = unit.state === 'removed', isOffered = !!on && !isRemoved && actsOf(unit).length > 0;
            // A removed piece has none, and says so when its seal number of before was scanned
            if (isRemoved ? !sealAsk.hint(unit) : !unit.seal && !isOffered) return null;
            const box = document.createElement('div');
            box.className = 'il-usw il-seal';
            box.dataset.seal = '';
            box.innerHTML = (unit.seal && !isRemoved ? `<div class="il-seal-line"><b>${escHtml(lineOf(unit.seal))}</b></div>` : '') + moreHtml(unit);
            if (isOffered) draw(box, unit, on);
            return box;
        },
        rows(list, pieces, on) {
            for (const unit of pieces) {
                const at = list.querySelector(`[data-piece="${unit.id}"]`), { seal } = unit;
                if (!at || unit.state === 'removed') continue;
                if (seal) at.querySelector('.il-out-say p')?.insertAdjacentHTML('beforeend', ` ${badge(seal)}`);
                if (!seal && !(on && actsOf(unit).length)) continue;
                const box = document.createElement(seal ? 'details' : 'div');
                box.className = 'il-usw il-seal';
                box.dataset.seal = '';
                if (box instanceof HTMLDetailsElement) {
                    box.open = opened.has(unit.id);
                    box.innerHTML = `<summary>${escHtml(lineOf(seal!))}</summary>`;
                    box.addEventListener('toggle', () => { if (!box.isConnected) return; if (box.open) opened.add(unit.id); else opened.delete(unit.id); });
                }
                box.insertAdjacentHTML('beforeend', moreHtml(unit));
                if (on) draw(box, unit, on);
                at.append(box);
            }
        },
        badge: (unit) => (unit?.seal ? badge(unit.seal) : '')
    };

    // Opened from the refusal of another booking, which is pressed again now, or a return that was refused or got no answer: the view of an item reads it
    // anew and keeps the notes. While nothing can be read, what was said about the booking stays
    document.addEventListener('seal-opened', async () => {
        if (typeof itemView === 'undefined' || !_currentItemId) return;
        const notes = [...document.querySelectorAll<HTMLInputElement>('input[id^="ci-notes-"]')].map(({ id, value }) => [id, value] as const);
        const id = _currentItemId;
        try { await apiGet(`/api/inventory/item/${id}`); } catch { return; }
        if (id !== _currentItemId) return;
        itemView.changed(id);
        await refreshModal!();
        for (const [id, value] of notes) {
            const field = document.getElementById(id) as HTMLInputElement | null;
            if (field && value) field.value = value;
        }
    });
}());
