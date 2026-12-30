// The chooser of the views Check In and Take Out (#462): whether what is returned or taken out goes back into stock or needs a check, and at which check place. How a row takes
// its answer is in scan-list.js (answer, aim), what is booked in scan-list-core.js.
//
// The setting of the module only preselects. A choice is what somebody presses or scans: it counts for the rows that have no answer yet and for those still
// to come. The check place is one for the whole list: the one used last on this device, or the only one there is. Without any check place there is nothing
// to choose, and everything goes back to its usual place.
//
// The places come from the server and can change at any time. read(isAnew): asks again. start(): where an empty list goes. scanned(place): the label
// of a check place was scanned, false if that was chosen already. isKnown(): the server has answered; until then nothing is booked. intoCheck(line):
// the place for what is on the shelf, null while there is none, without a name until one is chosen. put(line): books that, true once it is.
window.scanIn = function ({ list, look, page, account, name }, box, on) {
    const FEW = 4;    // as many check places are shown at once
    const core = scanListCore, h = core.h, icon = core.icon, requests = core.requests(account, name);
    let offered: ScanViewsOffered | null = null, failed: string | null = null;
    let readNo = 0, isReading = false, isLate = false;    // isLate: the answer came while a booking was open
    let isOpen = false, drawn = '';                       // isOpen: all of many check places are shown

    // ── What the server says ──
    function read(isAnew = false) {
        if (isReading && !isAnew) return;
        const no = ++readNo;
        isReading = true;
        failed = null;
        draw();
        apiFetch('/api/scan/views').then((answer) => {
            if (answer.status !== 404) return throwIfFailed(answer);
            // Only a page that is older than the settings has to know
            const old = t('This page is out of date. Reload it and try again.');
            showToast(old, 'warning');
            throw old;
        }).then((answer) => answer.json() as Promise<ScanViewsOffered>).then((answer) => { if (no !== readNo) return; offered = answer; on.said(answer); },
            (message) => { if (no !== readNo) return; failed = typeof message === 'string' ? message : t('Action failed.'); if (offered === null) on.said(null); }).then(() => {
            if (no !== readNo) return;
            isReading = false;
            aim();
            list.draw();
        });
    }

    const isBack = () => scanPieces.isBack(list.view()), placeNow = () => isBack() ? list.target()?.place ?? null : null;
    function targetOf(place: ScanTarget['place'] | null): ScanTarget | null {
        if (offered === null) return place ? { place } : {};
        const { places, returns } = offered;
        if (places.length === 0) return null;
        const is = places.find((one) => one.id === place?.id) ?? places.find((one) => one.id === on.last()) ?? (places.length === 1 ? places[0] : undefined);
        return { ...is && { place: { id: is.id, name: is.name, check: true } }, ...returns !== 'ask' && { toStock: returns === 'stock' } };
    }
    /** The list goes by what is offered now. A booking without an answer stays as it was sent, and is caught up on after it. */
    function aim() {
        if (!isBack()) return;
        isLate = list.locked() !== '';
        if (isLate) return;
        const target = targetOf(placeNow());
        if (JSON.stringify(target) !== JSON.stringify(list.target())) list.aim(target);
    }
    function use(place: { id: number; name: string }) {
        on.use(place.id);
        isOpen = false;
        list.aim({ ...targetOf(null), place: { id: place.id, name: place.name, check: true } });
    }

    // ── The chooser ──
    function button(key: string, isPressed: boolean, name: string, more: string, go: () => void) {
        const el = h('button', { type: 'button', class: 'scan-one', 'data-in': key, 'aria-pressed': String(isPressed) }, isPressed ? icon('bi-check-lg') : null, h('span', null, h('span', null, name), more && h('small', null, more)));
        el.disabled = list.locked() !== '';
        el.addEventListener('click', go);
        return el;
    }
    function placeButtons(): HTMLElement | null {
        const places = offered!.places, now = placeNow();
        if (places.length < 2 || !(list.answered() === false || list.isChecking() || on.hasShelfLine() || list.answered() === null && offered!.returns === 'check')) return null;
        const isLong = places.length > FEW;
        const more = isLong ? button('places', false, now ? now.name : t('Check place'), '', () => { isOpen = !isOpen; draw(); }) : null;
        if (more) {
            more.setAttribute('aria-expanded', String(isOpen));
            more.removeAttribute('aria-pressed');
            more.append(icon(isOpen ? 'bi-chevron-up' : 'bi-chevron-down'));
        }
        return h('div', { class: 'scan-in-places', role: 'group', 'aria-label': t('Check place') }, more,
            ...isLong && !isOpen ? [] : places.map((place) => button(`place ${place.id}`, place.id === now?.id, place.name, t('{0} in check', place.inCheck), () => use(place))));
    }
    function parts(): HTMLElement[] {
        if (offered === null) {
            if (failed === null) return [h('div', { class: 'text-muted', role: 'status' }, t('Loading…'))];
            const again = h('button', { type: 'button', class: look.btn, 'data-in': 'again' }, t('Try again'));
            again.addEventListener('click', () => read());
            return [h('div', { class: 'alert alert-warning d-flex flex-wrap align-items-center gap-2 py-2 px-3 mb-0', role: 'alert' }, h('div', { class: 'flex-grow-1' }, failed), again)];
        }
        if (offered.places.length === 0) return [];
        const isStock = list.answered() ?? (offered.returns === 'ask' ? null : offered.returns === 'stock'), places = placeButtons();
        return [h('div', { class: 'scan-in-do', role: 'group', 'aria-label': t('What happens to returned items') },
            button('stock', isStock === true, t('Back in stock'), '', () => list.answer(true)),
            button('check', isStock === false, t('Needs a check'), offered.places.length === 1 ? offered.places[0]!.name : '', () => list.answer(false))), ...places ? [places] : []];
    }
    function draw() {
        const isIn = isBack();
        if (isIn && isLate && list.locked() === '') { aim(); }
        const now = !isIn ? '' : JSON.stringify([offered, failed, isReading && offered === null, list.answered(), placeNow(), isOpen, list.isChecking(), on.hasShelfLine(), list.locked() !== '']);
        if (now === drawn) return;
        drawn = now;
        const all = isIn ? parts() : [], key = (document.activeElement as HTMLElement | null)?.dataset?.in, had = key !== undefined && box.contains(document.activeElement);
        box.replaceChildren(...all);
        box.classList.toggle('d-none', all.length === 0);
        // By keyboard it goes on where it was
        if (had) (box.querySelector<HTMLElement>(`[data-in="${key}"]`) ?? box.querySelector<HTMLElement>('[data-in="places"], [data-in]'))?.focus();
    }

    // ── One piece from the shelf into check: no return, so it is booked alone and at once ──
    async function put(line: ScanLine): Promise<boolean> {
        const place = placeNow();
        if (!place && !line.sent) return false;
        // The same request until the server has booked or refused it: pressed again, or scanned again and pressed, it books once
        const wasSent = !!line.sent;
        if (!line.sent) {
            const target = { place: place! }, body = core.request(core.newId(), [{ item: line.item!, quantity: 1, recordId: 0, moveAll: false }], target, null);
            body.rows[0]!.recordId = 0;    // left open, the server would end whatever loan the piece has by now
            line.sent = { body, target };
        }
        const { body, target } = line.sent;
        try {
            await requests.send(body);
        } catch (e) {
            const refused = e !== null && typeof e === 'object' && 'error' in e, message = refused ? e.error : e, says = typeof message === 'string' ? message : t('Action failed.');
            // Every other failure leaves open whether it was booked, as for the list (scan-sending.js). One that was never sent says it only for this press
            if (refused || !wasSent && requests.savedNothing(says)) delete line.sent;
            page.alert(says, 'danger');
            return false;
        }
        page.alert(core.doneText(1, target), 'success');
        list.renew(line.item!.id);
        page.done?.();
        booked();
        return true;
    }
    /** What is in check at each place is shown only where there are several to choose from. */
    function booked() { if (offered && offered.places.length > 1) read(true); }

    return {
        read, draw, put, booked,
        start: () => targetOf(null),
        isKnown: () => offered !== null,
        scanned({ id, name }) {
            const isNew = placeNow()?.id !== id || list.answered() !== false;
            // A check place since the page asked
            if (offered && !offered.places.some((place) => place.id === id)) {
                offered = { ...offered, places: [...offered.places, { id, name, inCheck: 0 }] };
                read(true);
            }
            use({ id, name });
            list.answer(false);
            return isNew;
        },
        intoCheck(line) {
            const place = line.sent?.target.place ?? placeNow();
            return list.view() !== 'in' || !offered?.places.length ? null : { name: place?.name ?? '' };
        }
    };
};
