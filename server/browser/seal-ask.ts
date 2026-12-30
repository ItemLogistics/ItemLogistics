// The questions about the seal on a case or a server (#460): whether it is intact when its piece comes back, and whether it is to be opened when
// something inside is to change. The page has this script only while the module is on; whoever books without it does what was done before.
//
// A booking is sent as always. The server knows whether a seal is to be asked about, and says so in its refusal, with the places a piece can go to when
// its seal is broken; nothing is booked then. The question stands where the pressed button was, and the box as a whole has the cursor: the Enter of a
// scanner answers nothing. While it is open the codes that are scanned come here first (holds).
(function () {
    const BRAKE = 700;    // ms in which a second click belongs to the one before, which stood where an answer is now
    const FEW = 4;    // so many places are shown at once, as in the view Check In
    let open: SealAskOpen | null = null, field: HTMLInputElement | null = null;
    // Numbers of seals that are no longer valid, by the piece they were found at: those of the last scan, and those of all scans for the rows of a list
    const lately = new Map<number, string>(), listed = new Map<number, string>();
    const says = new WeakMap<Response, string | null>();
    // The button that was pressed last, which has the cursor again after "Cancel". It is off while its booking is on the way, and has lost the cursor by then
    let last: Element | null = null;
    // Once a return was booked or refused the card is read again, and "OK, back to stock" or "Put at ..." can stand where the first click of a double click was
    let clickedAt = -Infinity, returnedAt = -Infinity;
    document.addEventListener('click', (e) => {
        const button = (e.target as Element).closest('button');
        if (e.detail > 0 && returnedAt > clickedAt && e.timeStamp - clickedAt < BRAKE && button?.matches('[data-act="back"], [data-put], [onclick*="Checkin("]')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        if (e.detail > 0) clickedAt = e.timeStamp;
        if (button && !button.closest('[data-seal-ask]')) last = button;
    }, true);

    // The Terminal has bigger buttons of its own
    const isTerminal = !!document.getElementById('term-app');
    const look = isTerminal ? { btn: 'btn btn-outline-secondary term-btn px-3', go: 'btn btn-primary term-btn px-3', input: 'form-control term-input' }
        : { btn: 'btn il-btn', go: 'btn il-btn il-btn-go', input: 'form-control' };

    const isShown = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0;
    const isSame = (one: string, other: string) => one.trim().toUpperCase() === other.trim().toUpperCase();

    // ── The box ──────────────────────────────────────────────────────────
    /** Asks in place of `place`; null: "Cancel", or the box is gone, as its window was closed or drawn anew. */
    function ask<Answer>(place: Element, pressed: Element | null, asked: SealAsking<Answer>): Promise<SealAnswered<Answer> | null> {
        open?.end();
        return new Promise((resolve) => {
            const box = document.createElement('div'), id = `seal-ask-${Date.now()}`;
            box.className = 'il-note il-note-alarm il-seal-ask';
            box.dataset.sealAsk = '';
            box.tabIndex = -1;
            box.setAttribute('role', 'group');
            box.setAttribute('aria-labelledby', id);
            box.innerHTML = `<div class="flex-fill"><div id="${id}"></div><div class="il-seal-do"></div><div data-note></div><p class="il-seal-say" role="status"></p></div>`;
            const lines = box.querySelector(`#${id}`)!, row = box.querySelector('.il-seal-do')!, line = box.querySelector('[role=status]')!, fold = box.querySelector('[data-note]')!;
            let note: HTMLInputElement | null = null, from = 0;

            const watch = new MutationObserver(() => { if (!isShown(box)) end(null); });
            function end(answer: SealAnswered<Answer> | null, isPressed = false) {
                if (open?.box !== box) return;
                watch.disconnect();
                open = null;
                box.remove();
                place.classList.remove('d-none');
                resolve(answer);
                // The button is off until whoever sent the booking has this answer
                if (isPressed && pressed instanceof HTMLElement) setTimeout(() => { if (pressed.isConnected) pressed.focus({ preventScroll: true }); });
            }
            const say = (text: string) => { line.textContent = text; };
            const answer = (value: Answer) => end({ value, note: note === null ? asked.note : note.value.trim() });
            const button = ({ text, more, go, isMain, mark }: SealChoice) => {
                const el = document.createElement('button');
                el.type = 'button';
                el.className = isMain ? look.go : look.btn;
                el.dataset.sealAnswer = mark;
                el.innerHTML = escHtml(text) + (more ? ` <span class="il-pick-say">${escHtml(more)}</span>` : '');
                el.addEventListener('click', (e) => { if (e.detail === 0 || e.timeStamp - from >= BRAKE) go(); });
                return el;
            };
            function show(choices: readonly SealChoice[], texts?: readonly string[]) {
                if (texts) lines.innerHTML = texts.map((text, i) => `<p class="${i ? 'text-muted' : 'fw-semibold'}">${escHtml(text)}</p>`).join('');
                row.replaceChildren(...[...choices, { text: t('Cancel'), mark: 'cancel', go: () => end(null, true) }].map(button));
                say('');
                from = performance.now();
                box.focus({ preventScroll: true });
            }
            if (asked.note !== undefined) {
                const unfold = () => {
                    fold.innerHTML = `<label for="${id}-note">${escHtml(t('Note for the check'))}</label><input type="text" id="${id}-note" class="${look.input}" autocomplete="off">`;
                    note = fold.querySelector('input')!;
                    note.value = asked.note!;
                    // A scan writes nothing into it
                    const input = note;
                    window.scanKeys?.field(input, { state: () => ({ value: input.value }), back: ({ value }) => { input.value = value; }, scan: (code, early, decided) => { decided?.(early.length); holds(early + code); box.focus({ preventScroll: true }); } });
                };
                if (asked.note) unfold();
                else fold.append(button({ text: t('Add a note'), mark: 'note', go: () => { unfold(); note!.focus(); } }));
                fold.querySelector('button')?.setAttribute('class', 'btn btn-link px-0');
            }
            open = { box, number: asked.number, end: () => end(null) };
            show(asked.choices(answer, show, say), asked.lines);
            place.after(box);
            place.classList.add('d-none');
            box.focus({ preventScroll: true });
            box.scrollIntoView({ block: 'nearest' });
            watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
        });
    }

    // ── The questions ────────────────────────────────────────────────────
    /** The places a broken one can go to, each with what is there */
    const placeChoices = (places: readonly SealPlace[], chosen: (place: SealPlace) => void, show: (choices: readonly SealChoice[]) => void): SealChoice[] => {
        const all = places.map((place) => ({ text: place.name, more: t('{0} in check', place.inCheck), mark: `place ${place.id}`, go: () => chosen(place) }));
        return all.length <= FEW ? all : [...all.slice(0, FEW), { text: t('Show all {0}', all.length), mark: 'all', go: () => show(all) }];
    };

    /** target: the check place a list goes to, as the button said. why: what the server said to the answer before */
    function askIntact(place: Element, pressed: Element | null, { number, places = [], mustCheck }: SealAskedAbout, how: { isLook: boolean; target?: SealPlace; why?: string; note?: string }) {
        const { isLook, target, why, note } = how;
        return ask<SealSaid>(place, pressed, {
            number, ...(note === undefined ? {} : { note }),
            lines: mustCheck ? [why!] : [t('Is seal {0} on it and intact?', number), t('Another number on it counts as broken.'), ...(why === undefined ? [] : [why])],
            choices(answer, show) {
                const broken = (at?: SealPlace) => answer({ isIntact: mustCheck ? null : false, ...(at ? { place: at } : {}) }), toPlaces = () => placeChoices(places, broken, show);
                if (mustCheck) return toPlaces();
                const only = places.length === 1 && !target ? places[0] : undefined;
                const yes: SealChoice[] = [{ text: isLook ? t('Yes, intact') : t('Yes, intact: into stock'), mark: 'yes', go: () => answer({ isIntact: true }) }];
                if (target) yes.push({ text: t('Intact, but into check at {0}', target.name), mark: 'check', go: () => answer({ isIntact: true, place: target }) });
                return [...yes, only ? { text: t('No, broken (in check: {0})', only.name), mark: 'no', go: () => broken(only) }
                    : { text: t('No, broken'), mark: 'no', go: () => { if (target) broken(target); else if (places.length === 0) broken(); else show(toPlaces()); } }];
            }
        });
    }

    /** Where a free piece was that may be with others: 0 for the shelf, or its record in check */
    function askWhere(place: Element, pressed: Element | null, { error, choices = [] }: SealQuestion) {
        return ask<number>(place, pressed, {
            number: null, lines: [error],
            choices: (answer) => [{ text: t('It was on the shelf'), mark: 'shelf', go: () => answer(0) },
                ...choices.filter(({ check }) => check).map(({ recordId, holder }) => ({ text: t('It was in check at {0}', holder), mark: `record ${recordId}`, go: () => answer(recordId) }))]
        });
    }

    /** why: the refusal, with the button to open the seal beside it */
    async function openSeal({ id, number }: { readonly id: number; readonly number: string }, place: Element, why?: string, pressed: Element | null = last): Promise<boolean> {
        const opened = await ask<true>(place, pressed, {
            number, lines: [why ?? t('Open the seal? The number cannot be used again.')],
            choices(answer, show, say) {
                let isSent = false;
                const go = async () => {
                    if (isSent) return;
                    isSent = true;
                    try {
                        await apiSend('/api/seals/open', { sealId: id });
                        answer(true);
                    } catch (message) {
                        isSent = false;
                        say(typeof message === 'string' ? message : t('Action failed.'));
                    }
                };
                const sure: SealChoice = { text: t('Open seal {0}', number), mark: 'open', isMain: true, go: () => void go() };
                return why === undefined ? [sure] : [{ ...sure, isMain: false, go: () => show([sure], [t('Open the seal? The number cannot be used again.')]) }];
            }
        });
        return opened !== null;
    }

    // ── A booking that may ask ───────────────────────────────────────────
    async function questionOf(answer: Response): Promise<SealQuestion | null> {
        if ((answer.status !== 409 && answer.status !== 400) || !answer.headers.get('Content-Type')?.includes('json')) return null;
        const said = await answer.clone().json() as SealQuestion;
        return said.seal || said.opens || (answer.status === 409 && said.ask === 'where') ? said : null;
    }
    /** The booking with the answer. In a list that is about its one row */
    function answered(body: SealFields, seal: SealAskedAbout, { isIntact, place }: SealSaid, how: { isLook: boolean; target?: SealPlace }): SealFields {
        if (how.isLook) return { ...body, isIntact, ...(place ? { placeId: place.id } : {}) };
        const its = isIntact === null ? {} : { sealId: seal.id, sealIntact: isIntact };
        if (!body.rows) return { ...body, ...its, ...(place ? { sealPlaceId: place.id } : {}) };
        return {
            ...body, rows: body.rows.map((row) => ({ ...row, ...its, ...(how.target && isIntact && !place ? { toStock: true } : {}) })),
            ...(place && !how.target ? { sealPlaceId: place.id } : {})
        };
    }
    function textOf(name: string, { isIntact, place }: SealSaid): string | null {
        if (isIntact === true) return place ? null : t('{0}: seal intact, back in stock.', name);
        if (!place) return null;
        return isIntact === false ? t('{0}: seal broken, now in check: {1}.', name, place.name) : `${name}: ${t('In check: {0}', place.name)}`;
    }

    // What the page shows of the case is out of date
    const readAgain = () => document.dispatchEvent(new CustomEvent('seal-opened'));
    async function send(url: string, body: object, place: Element | null | undefined, name?: string): Promise<Response | null> {
        const isReturn = url === '/api/inventory/checkin';
        try {
            const answer = await sendAnswered(url, body, place, name);
            if ((isReturn || url === '/api/scan/move') && answer !== null) returnedAt = performance.now();
            return answer;
        } catch (message) {
            // The answer got lost, or somebody else was faster: the page says where the piece is now
            if (isReturn) { returnedAt = performance.now(); readAgain(); }
            throw message;
        }
    }
    async function sendAnswered(url: string, body: object, place: Element | null | undefined, name = ''): Promise<Response | null> {
        const pressed = last, isLook = url === '/api/seals/look';
        let sent = body as SealFields, said: string | null = null, isAnswered = false;
        window.keptClient?.touch();    // as apiSend does for a booking (kept-client.js)
        for (;;) {
            const answer = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sent) }), question = await questionOf(answer);
            if (question === null || !place?.isConnected || (sent.rows?.length ?? 1) > 1) {
                const booked = await throwIfFailed(answer);
                // It went into check without a question, as its seal was opened while it was away
                const isTold = said !== null || isLook || !booked.headers.get('Content-Type')?.includes('json'), inCheck = isTold ? undefined : (await booked.clone().json() as SealWentTo | null)?.inCheck;
                const at = Array.isArray(inCheck) ? inCheck[0]?.place : inCheck?.name;
                says.set(booked, at === undefined ? said : `${name}: ${t('In check: {0}', at)}`);
                return booked;
            }
            if (question.opens || question.ask === 'openSeal') {
                if (!await openSeal(question.opens ?? question.seal!, place, question.error, pressed)) return null;
                showToast(t('Seal opened'));
                readAgain();
                return null;
            }
            if (question.ask === 'where') {
                const where = await askWhere(place, pressed, question);
                if (where === null) return null;
                sent = { ...sent, recordId: where.value };
                continue;
            }
            const seal = question.seal!, target = sent.rows ? seal.places?.find(({ id }) => id === sent.locationId) : undefined, how = { isLook, ...(target ? { target } : {}) };
            const reply = await askIntact(place, pressed, seal, {
                ...how, ...(isAnswered || seal.mustCheck ? { why: question.error } : {}),
                ...('notes' in sent ? { note: (sent.notes as string | null) ?? '' } : {})
            });
            if (reply === null) return null;
            isAnswered = true;
            said = isLook ? null : textOf(name, reply.value);
            sent = { ...answered(sent, seal, reply.value, how), ...('notes' in sent ? { notes: reply.note || null } : {}) };
        }
    }

    // ── What is scanned ──────────────────────────────────────────────────
    const isBusy = () => open !== null || field !== null && isShown(field);
    function holds(code: string): boolean {
        if (!code.trim()) return false;
        if (open !== null) {
            open.box.querySelector('[role=status]')!.textContent = open.number !== null && isSame(code, open.number) ? t('This is the right seal number.') : `${code.trim()}: ${t('Answer the question about the seal first.')}`;
            return true;
        }
        if (!isBusy()) return false;
        field!.value = code.trim();
        field!.dispatchEvent(new Event('input', { bubbles: true }));
        // After the search field, which takes the cursor back for the next scan
        const input = field!;
        setTimeout(() => { if (isShown(input)) input.focus(); });
        return true;
    }

    window.sealAsk = {
        send, holds, isBusy, look,
        said: (answer) => says.get(answer) ?? null,
        open: (seal, place, why) => openSeal(seal, place, why),
        takes(input) { field = input; },
        scanned(items) {
            lately.clear();
            returnedAt = -Infinity;    // the next click is about what was scanned
            for (const { unit, bySeal } of items) {
                if (!unit) continue;
                if (!bySeal || bySeal.valid) { listed.delete(unit.id); continue; }
                lately.set(unit.id, bySeal.number);
                listed.set(unit.id, bySeal.number);
            }
        },
        hint({ id, seal }, isRow) {
            const number = (isRow ? listed : lately).get(id);
            // "Seal is intact after all": it is valid again
            return number === undefined || seal && seal.state !== 'broken' && isSame(seal.number, number) ? '' : `${number}: ${t('This seal number is no longer valid.')}`;
        }
    };
}());
