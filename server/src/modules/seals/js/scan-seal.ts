// The seals (#460) in the list of scanned items (scan-list.js): whoever brings a sealed case back says in its row whether the seal is intact, and a row
// that would change what is inside a sealed one offers to open that seal. The page has this script only while the module is on; without it a list
// does what it did before. The rules are those of the server (server/src/stock/seal-return.ts), which refuses a list that lacks an answer.
//
// The answer belongs to one seal (row.seal), so it is none for the seal that is on the piece after that. Where a row goes by it:
//   intact    where the list goes; in a list to a check place back into stock, unless "Needs a check" is switched on again
//   broken    into check, and so does what was opened while it was away (mustCheck), whatever was chosen for the row. In a list that goes
//             somewhere else that is one check place for all of them, which is asked for above the button when there are several (chosen)
//   broken, in a list into a machine: it cannot go in, and is returned by itself from its row (giveBack)
// The page learns the check places from the server: from the scan views while they are on, else from the refusal, in which nothing was booked.
(function () {
    const FEW = 4;    // so many places are shown at once, as in the view Check In
    const BRAKE = 500;    // ms in which a second click on the same row belongs to the answer before, as the buttons below it moved up
    const { h, icon } = scanListCore;
    let places: readonly SealPlace[] | null = null, chosen: number | null = null, isAsked = false, isAll = false;
    let answered: { row: ScanRow; at: number } | null = null;
    const onTheWay = new WeakSet<ScanRow>();

    const isAway = (record: ScanMeaning['record']) => !!record && (scanPieces.isLoan(record) || scanPieces.isPart(record));
    /**
     * The seal a row is about, and what was said of it; null: there is none to ask about. mustCheck: it ended while its piece was away.
     * What the server asked about in a refusal counts only while the page knows no newer seal. A piece that is in check by now is released
     * without a question, and nothing that was said before it came there may let it look like a return.
     */
    function sealOf({ item, seal: said, sealAsked: asked, isAlone }: ScanRow): ScanSealNow | null {
        if (isAlone || item.unit?.record?.check) return null;
        const its = item.unit?.seal, isNews = !!asked && (!its || asked.id > its.id || asked.id === its.id && asked.mustCheck === true);
        const now = isNews ? asked : its;
        if (!now) return null;
        const { id, number } = now;
        if (now.mustCheck) return { id, number, mustCheck: true };
        if (!isNews && its!.state === 'broken') return null;
        return { id, number, ...(said?.id === id ? { isIntact: said.isIntact } : {}) };
    }
    const isOpen = (row: ScanRow) => { const seal = sealOf(row); return !!seal && !seal.mustCheck && seal.isIntact === undefined; };
    const goesToCheck = (row: ScanRow) => { const seal = sealOf(row); return !!seal && (seal.mustCheck === true || seal.isIntact === false); };

    function meaning(row: ScanRow, m: ScanMeaning, target: ScanTarget | null, view?: ScanView | null): ScanMeaning {
        // Sent as it is it would release the case, perhaps the one that was just called broken
        if (row.isReturned && row.item.unit?.record?.check && m.kind !== 'refused') return { ...m, question: false, isOpen: false, problem: t('{0} is in check by now. Scan it again to release it.', scanPieces.title(row.item)) };
        const { item } = row, isBooked = m.kind === 'return' || m.kind === 'check' || m.kind === 'install' || m.kind === 'move';
        // Whatever else is asked or wrong comes first, but not where it goes: that depends on the seal
        if (!item.unit || !isBooked || m.problem && !m.isOpen) return m;
        // Where it comes from is known or was chosen: from the shelf or a check nothing comes back. Else the server has said that it does
        if (m.record && !m.unsaid ? !isAway(m.record) : !row.sealAsked) return m;
        const seal = sealOf(row);
        if (!seal) return m;
        const isBad = goesToCheck(row), title = scanPieces.title(item);
        if (isOpen(row)) return { ...m, problem: t('Is the seal intact?'), question: true, isOpen: false, seal };
        if (m.kind === 'install') return !isBad ? { ...m, seal } : { ...m, question: true,
            problem: seal.mustCheck ? t('{0} was sealed and is open. It has to go to a check place first.', title) : t('Seal broken. Return it first.'), seal: { ...seal, returns: m.record?.id ?? null } };
        if (scanPieces.isBack(view)) return { ...m, seal };

        const isCheckList = !!target?.place?.check, isCheck = isBad || isCheckList && row.toStock === false;
        // As if the list went there
        const is = scanPieces.meaning(row, isCheck ? { place: { id: 0, name: '', check: true } } : isCheckList ? null : target, scanListCore.groupsOf(item));
        const isPlaceOpen = isBad && !isCheckList && places !== null && places.length > 1 && chosen === null;
        return { ...is, ...(isPlaceOpen ? { problem: t('Choose a check place for {0}.', title), question: true } : {}), seal: { ...seal, ...(isBad && !isCheckList ? { toPlace: true } : {}), ...(!isBad && isCheckList ? { canCheck: true } : {}) } };
    }
    const isWaiting = ({ seal }: ScanMeaning) => !!seal && !seal.mustCheck && seal.isIntact === undefined;
    /** Where the broken ones go: the place that was chosen, or the only one. Not there: only the server knows it */
    const placeNow = () => places?.find(({ id }) => id === chosen) ?? (places?.length === 1 ? places[0] : undefined);

    // ── On the page ──────────────────────────────────────────────────────
    /** The check places as buttons, each with what is there. pressed: the one that is chosen; undefined: a press books at once */
    function placeButtons(act: string, pressed?: number | null, isOff = false): HTMLElement {
        const all = places!, isMore = all.length > FEW && !isAll;
        return h('div', { class: 'scan-in-places', role: 'group', 'aria-label': t('Check place') }, ...(isMore ? all.slice(0, FEW) : all).map(({ id, name, inCheck }) =>
            h('button', { type: 'button', class: 'scan-one', disabled: isOff, 'data-act': act, 'data-place': id, 'aria-pressed': pressed === undefined ? null : String(id === pressed) }, id === pressed ? icon('bi-check-lg') : null,
                h('span', null, h('span', null, name), h('small', null, t('{0} in check', inCheck))))),
        isMore ? h('button', { type: 'button', class: 'scan-one', 'data-act': 'seal-all' }, t('Show all {0}', all.length)) : null);
    }
    function node(row: ScanRow, m: ScanMeaning, look: ScanLook): HTMLElement | null {
        const { seal } = m, { opens } = row;
        if (!opens && (!seal || seal.mustCheck && seal.returns === undefined)) return null;
        const answer = (text: string, isIntact: boolean) => {
            const isIt = seal!.isIntact === isIntact;
            return h('button', { type: 'button', class: isIt ? look.chosen || look.btn : look.btn, 'data-act': isIntact ? 'seal-intact' : 'seal-broken', 'data-seal': seal!.id, 'aria-pressed': String(isIt) }, isIt ? icon('bi-check-lg me-1') : null, text);
        };
        const isOff = onTheWay.has(row), label = seal ? t('Seal {0}', seal.number) : '';
        const back = seal?.returns == null ? null : places && places.length > 1 ? h('div', null, h('div', { class: 'fw-semibold mt-2' }, t('Return, into check')), placeButtons('seal-return', undefined, isOff))
            : h('button', { type: 'button', disabled: isOff, class: `${look.btn} w-100 mt-2`, 'data-act': 'seal-return' }, t('Return, into check'));
        return h('div', { class: 'scan-seal', 'data-row-seal': true },
            !seal || seal.mustCheck ? null : h('div', { role: 'group', 'aria-label': `${label}: ${scanPieces.title(row.item)}` }, h('div', { class: 'fw-semibold' }, label),
                isWaiting(m) ? h('div', { class: 'il-seal-hint' }, t('Another number on it counts as broken.')) : null,
                h('div', { class: 'il-seal-do' }, answer(t('Intact'), true), answer(t('Broken'), false))),
            back, opens ? h('div', { class: 'il-seal-do' }, h('button', { type: 'button', class: look.btn, 'data-act': 'seal-open' }, t('Open seal {0}', opens.number))) : null);
    }

    // ── What was refused ─────────────────────────────────────────────────
    function learn(asked: SealAskedAbout) {
        if (!asked.places) return;
        places = asked.places;
        if (!places.some(({ id }) => id === chosen)) chosen = null;
    }
    function refused(row: ScanRow, { error, seal, opens }: Pick<ScanRefused, 'error' | 'seal' | 'opens'>): string | null {
        if (opens) row.opens = opens;
        if (!seal) return null;
        const isSaid = row.seal?.id === seal.id || seal.mustCheck;
        row.sealAsked = seal;
        learn(seal);
        return isSaid ? error : t('Say for each sealed item whether the seal is intact.');
    }

    /** Somebody else returned the case into check meanwhile. The refusal may have gone by then, so the row keeps it in mind */
    function renewed(row: ScanRow, { unit }: ItemStatus): void {
        const before = row.item.unit;
        if (!unit?.record?.check || before?.record?.check || !unit.seal && !before?.seal && !row.seal && !row.sealAsked) return;
        row.isReturned = true;
        row.error = null;
    }

    // ── The list ─────────────────────────────────────────────────────────
    const isChanged = () => document.dispatchEvent(new CustomEvent('seal-opened'));    // what else the page shows of it is out of date
    /** Broken in a list into a machine: this one is returned by itself, and the others stay. This request has no id: whatever became of it, the piece is asked where it is */
    async function giveBack(row: ScanRow, place: number | null, how: ScanSealList) {
        const m = scanListCore.meaning(row, how.target(), how.view()), { seal } = m, unit = row.item.unit!, name = scanPieces.title(row.item);
        if (seal?.returns == null || onTheWay.has(row)) return;
        onTheWay.add(row);
        how.draw();
        let says: string | null = null, why: unknown = null;
        try {
            window.keptClient?.touch();
            const answer = await apiFetch('/api/inventory/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
                recordId: seal.returns, notes: null, unitId: unit.id, ...(seal.mustCheck ? {} : { sealId: seal.id, sealIntact: false }), ...(place === null ? {} : { sealPlaceId: place }) }) });
            const asked = answer.status === 409 ? (await answer.clone().json() as SealQuestion).seal : undefined;
            if (asked) learn(asked);
            const { inCheck } = await (await throwIfFailed(answer)).json() as { inCheck?: { name: string } };
            if (inCheck) says = seal.mustCheck ? `${name}: ${t('In check: {0}', inCheck.name)}.` : t('{0}: seal broken, now in check: {1}.', name, inCheck.name);
        } catch (message) { why = message; }
        const item = await itemStatus(row.item.id, unit).catch(() => null), at = item?.unit?.record?.check;
        onTheWay.delete(row);
        if (says === null && at && !at.order) says = `${name}: ${t('In check: {0}', at.name ?? '-')}.`;    // booked, and the answer got lost
        isChanged();
        // In a view it goes to what is not in the list, as it does not fit any more
        if (item) how.renew(row, item);
        if (says !== null) { how.remove(row); how.say(says); } else { how.draw(); how.failed(typeof why === 'string' ? why : t('Action failed.')); }
    }
    async function open(row: ScanRow, button: HTMLElement, how: ScanSealList) {
        const opens = row.opens!;
        if (!await sealAsk.open(opens, button)) return;
        showToast(t('Seal opened'));
        isChanged();
        for (const other of how.rows()) if (other.item.unit?.id === opens.unitId) itemStatus(other.item.id, other.item.unit).then((item) => { if (item) how.renew(other, item); }).catch(() => { /* the server checks it */ });
        how.changed();
    }

    function list(how: ScanSealList): ScanSealBox {
        const box = h('div', { class: 'scan-seal-place d-none' });
        const needsPlace = () => how.rows().some((row) => scanListCore.meaning(row, how.target(), how.view()).seal?.toPlace);
        function read() {
            isAsked = true;
            if (!('scanSwitch' in window)) return;
            apiGet<ScanViewsOffered>('/api/scan/views').then((offered) => { places = offered.places; if (!places.some(({ id }) => id === chosen)) chosen = null; how.draw(); }).catch(() => { /* the server says it when it is booked */ });
        }
        /** By keyboard it goes on at the same button, which was drawn anew */
        function again(e: MouseEvent, { act, place }: DOMStringMap, at: number) {
            if (e.detail > 0) return;
            const all = [...how.box.querySelectorAll<HTMLElement>(`[data-act="${act}"]`)];
            all.find((button) => button.dataset.place === place && (at < 0 || button.closest<HTMLElement>('[data-i]')?.dataset.i === String(at)))?.focus();
        }
        return {
            box,
            draw() {
                const isNeeded = needsPlace(), had = box.contains(document.activeElement);
                if (isNeeded && !isAsked && places === null) read();
                const isShown = isNeeded && places !== null && places.length > 1;
                box.classList.toggle('d-none', !isShown);
                if (!isShown) { box.replaceChildren(); return; }
                const at = (document.activeElement as HTMLElement | null)?.dataset?.place;
                box.replaceChildren(h('div', { class: 'fw-semibold mb-1' }, t('Check place')), placeButtons('seal-place', chosen));
                if (had) box.querySelector<HTMLElement>(`[data-place="${at}"]`)?.focus();
            },
            // By when it was clicked, as the list is drawn between the two. However long that takes, the browser counts the clicks of a double one (detail)
            isDouble(row, e) {
                if (e.detail > 0 && answered?.row === row && (e.detail > 1 || e.timeStamp - answered.at < BRAKE)) return true;
                answered = null;
                return false;
            },
            act(button, row, e) {
                const { act, seal, place } = button.dataset, at = row ? how.rows().indexOf(row) : -1;
                switch (act) {
                    case 'seal-intact':
                    case 'seal-broken':
                        row!.seal = { id: Number(seal), isIntact: act === 'seal-intact' };
                        row!.toStock = act === 'seal-intact';
                        answered = { row: row!, at: e.timeStamp };
                        break;
                    case 'seal-place': chosen = Number(place); break;
                    case 'seal-all': isAll = true; how.draw(); return;
                    case 'seal-return': void giveBack(row!, place === undefined ? null : Number(place), how); return;
                    case 'seal-open': void open(row!, button, how); return;
                    default: return;
                }
                how.changed();
                again(e, button.dataset, at);
            },
            begin(placeId) {
                places = null;
                chosen = placeId ?? null;
                isAsked = isAll = false;
            }
        };
    }

    window.scanSeal = {
        meaning, node, refused, renewed, list,
        toStock: (row) => (goesToCheck(row) ? false : isOpen(row) ? true : undefined),
        buttonText(all) {
            if (all.some(isWaiting)) return t('Say for each sealed item whether the seal is intact.');
            if (all.some(({ seal }) => seal?.toPlace) && places !== null && places.length > 1 && chosen === null) return t('Choose where the items go');
            return all.find(({ seal }) => seal?.returns !== undefined)?.problem ?? null;
        },
        apart(all) {
            const n = all.filter(({ seal }) => seal?.toPlace).length, at = placeNow();
            return n ? { n, text: at ? t('{0} to check at {1}', n, at.name) : t('{0} to check', n) } : null;
        },
        sent: ({ toStock }, { seal }) => (!seal || seal.mustCheck || seal.isIntact === undefined ? {} : { sealId: seal.id, sealIntact: seal.isIntact, ...(seal.canCheck && toStock !== false ? { toStock: true } : {}) }),
        place: (all) => (chosen !== null && all.some(({ seal }) => seal?.toPlace) ? { sealPlaceId: chosen } : {}),
        counted(inCheck, rows, target) {
            // In a list to a check place the broken ones are counted with it already
            if (target?.place?.check || inCheck.length !== rows.filter(goesToCheck).length) return null;
            const at = new Map<string, number>();
            for (const { place } of inCheck) at.set(place, (at.get(place) ?? 0) + 1);
            return [...at].map(([place, n]) => `${t('{0} to check at {1}', n, place)}.`);
        }
    };
}());
