// What is agreed with a client (#461), chosen at a checkout: the select right below the client, in each form that hands something out. The page has
// this script only while the module is on, so everybody asks window.servicePick?.… and without it nothing changes.
//
// It is hidden until the client of its form is known and has an entry that has not ended. Nothing is chosen by itself and nothing has to be: a list that
// cannot be read hides the select, and the checkout goes on without it.
//
// The choice belongs to the client, not to the item. What was chosen for the client that is kept ("For: Müller GmbH") stays for the next items, in every
// form of the page and also when the page is loaded again, until another client is kept or that one is released. For a client who stands only in one form
// it goes with the client's field: after the booking, and with another item. The first kind is marked as the `selected` option, so that the item does not
// count as one with something typed (item-panel.js); the second one does.
//
// add(select, clientOf, on)   the select with this Id belongs to the form whose client clientOf() gives (its Id, or null). One with the same Id drawn anew
//                             for the same client gets its choice again. on, all optional: changed(): somebody chose; field: where the cursor goes then,
//                             if the page has a field for scans; scan(code): a scanner typed into the select, which has again what it had
// check(client)               the client may be another one now. client: it was just picked, so its list is read again
// value(select)               the Id of the entry to book with, or null
// set(select, id)             this choice for the client the form has now, as in a booking that was kept
// names(entries)              the entries as a select shows them: those with the same name, as after a renewal, say their number and end too
// hold(select, on)            for another select of entries: after a choice with the mouse the cursor leaves it, and a scan typed into it goes to on.scan
// keeps(get, key)             where the client that is kept is asked for, and the key its choice is kept under in this tab
// html(id, look)              the select with its label, hidden. look: the classes of the box, the label and the select
(function () {
    const FRESH = 60 * 1000;    // after so many ms the list is read again with the next item
    const GAP = 50, LEAST = 3;  // a scan, as in scan-keys.js
    const lists = new Map<number, ServiceList>(), picks = new Map<string, ServicePicked>();
    let keeper: () => ClientChosen | null = () => null, keptKey: string | null = null;
    let kept: ServiceKept | null = null;      // the choice for the client that is kept
    let last: ClientChosen | null = null;     // the client that was picked last

    // ── The choice for the client that is kept ───────────────────────────
    function keep(next: ServiceKept | null) {
        kept = next;
        if (keptKey === null) return;
        try { if (next) sessionStorage.setItem(keptKey, JSON.stringify(next)); else sessionStorage.removeItem(keptKey); } catch { /* for this page only */ }
    }
    function read(key: string): ServiceKept | null {
        try {
            const { client, id, name } = JSON.parse(sessionStorage.getItem(key)!) as ServiceKept;
            return client > 0 && id > 0 && typeof name === 'string' ? { client, id, name } : null;
        } catch { return null; }
    }

    // ── The entries of a client ──────────────────────────────────────────
    function load(client: number) {
        const list = lists.get(client) ?? { entries: null, at: -Infinity, isLoading: false, isFailed: false };
        lists.set(client, list);
        if (list.isLoading) return;
        list.isLoading = true;
        for (const [id, { at, isLoading }] of lists) if (!isLoading && Date.now() - at >= FRESH) lists.delete(id);
        void apiGet<ServiceBrief[]>(`/api/clients/${client}/services`).then((entries) => Object.assign(list, { entries, at: Date.now(), isFailed: false }),
            () => Object.assign(list, { entries: null, at: -Infinity, isFailed: true })).then(() => {
            list.isLoading = false;
            for (const pick of picks.values()) if (pick.client === client) draw(pick);
        });
    }

    const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    const names = (entries: readonly ServiceBrief[]): ServiceNamed[] => entries.map(({ id, name, number, endsOn }) => ({
        id, name: entries.some((other) => other.id !== id && other.name === name) ? `${name} (${[number, endsOn === null ? t('No end') : `${t('End')} ${day(endsOn)}`].filter(Boolean).join(' · ')})` : name
    }));

    // ── One select ───────────────────────────────────────────────────────
    const isKeptFor = (client: number | null) => client !== null && keeper()?.id === client;
    const keptFor = (client: number | null) => (kept !== null && kept.client === client ? kept : null);
    const chosen = ({ own, client }: ServicePicked) => (own === undefined ? keptFor(client)?.id ?? null : own);

    /** Shows what can be chosen now. Until the list of the client kept is there, what was chosen for it stands alone. */
    function draw(pick: ServicePicked) {
        const { select, client } = pick, list = client === null ? undefined : lists.get(client), before = keptFor(client);
        if (list?.entries) {
            const isGone = (id: number | null | undefined) => id !== null && id !== undefined && !list.entries!.some((entry) => entry.id === id);
            if (isGone(pick.own)) pick.own = undefined;
            if (isGone(before?.id)) keep(null);
        }
        const id = chosen(pick), offered: readonly ServiceNamed[] = list?.entries ? names(list.entries.filter((entry) => entry.state !== 'ended' || entry.id === id)) : list?.isFailed || !before ? [] : [before];
        const isTyped = pick.own !== undefined && !isKeptFor(client), options = [{ id: null, name: t('No entry') }, ...offered];
        const look = JSON.stringify([options.map((option) => [option.id, option.name]), id, isTyped]);
        if (pick.look !== look) select.replaceChildren(...options.map((option) => {
            const isIt = option.id === id;
            return new Option(option.name, option.id === null ? '' : String(option.id), isTyped ? option.id === null : isIt, isIt);
        }));
        pick.look = look;
        select.value = id === null ? '' : String(id);    // a form that was emptied
        pick.isShown = offered.length > 0;
        select.closest('[data-service-pick]')!.classList.toggle('d-none', !pick.isShown);
    }

    function check(client?: ClientChosen | null) {
        if (client && client !== last) { last = client; const list = lists.get(client.id); if (list) list.at = -Infinity; }
        const now = keeper();
        if (kept && kept.client !== now?.id) keep(null);
        for (const pick of picks.values()) {
            const next = pick.clientOf();
            if (next !== pick.client) Object.assign(pick, { client: next, own: undefined, isSet: false });
            // The client of one form is the one that is kept now: what was chosen for it stays as well
            else if (pick.own !== undefined && !pick.isSet && isKeptFor(next)) {
                const entry = lists.get(next!)?.entries?.find(({ id }) => id === pick.own);
                if (entry && !keptFor(next)) keep({ client: next!, id: entry.id, name: entry.name });
                pick.own = undefined;
            }
        }
        for (const pick of picks.values()) {
            if (pick.client !== null && Date.now() - (lists.get(pick.client)?.at ?? -Infinity) >= FRESH) load(pick.client);
            draw(pick);
        }
    }

    function choose(pick: ServicePicked) {
        const id = Number(pick.select.value) || null, { client } = pick;
        if (client !== null && isKeptFor(client)) {
            keep(id === null ? null : { client, id, name: pick.select.selectedOptions[0]!.text });
            Object.assign(pick, { own: undefined, isSet: false });
        } else Object.assign(pick, { own: id, isSet: false });
        for (const other of picks.values()) if (other.client === client) draw(other);
        pick.on.changed?.();
    }

    // The next scan goes where scans go. On a screen that is touched the field stays without the cursor, or its keyboard would open: the page takes the
    // keys of a scanner without it (scan-keys.js)
    function leave(select: HTMLSelectElement, field?: HTMLInputElement) {
        select.blur();
        if (field && window.matchMedia('(pointer: fine)').matches) { field.focus(); field.select(); }
    }

    // A select with the cursor would take the next scan
    function hold(select: HTMLSelectElement, { field, scan }: ServicePickHandlers = {}, chose: () => void = () => {}) {
        let isPressed = false, keys: { code: string; at: number; before: string } | null = null;
        // What it had before the first key of the scan. At once, as its Enter may be taken by the window
        function back(value: string) {
            if (select.value === value) return;
            select.value = value;
            chose();
        }
        select.addEventListener('pointerdown', () => { isPressed = true; });
        select.addEventListener('change', () => {
            chose();
            // By keyboard it stays: a closed select changes with each arrow key, and Tab leads to the next field
            if (isPressed) leave(select, field);
            isPressed = false;
        });
        // A scan all the same: it would choose an entry by its letters, and nobody would look the code up
        select.addEventListener('keydown', (e) => {
            isPressed = false;
            if (e.key === 'Shift') return;    // a scanner sends it before each capital letter
            if (e.ctrlKey || e.altKey || e.metaKey) return;
            if (e.key !== 'Enter') {
                if (e.key.length !== 1) { keys = null; return; }
                if (!keys || e.timeStamp - keys.at >= GAP) keys = { code: '', at: 0, before: select.value };
                else {
                    e.preventDefault();
                    back(keys.before);
                }
                keys.code += e.key;
                keys.at = e.timeStamp;
                return;
            }
            const typed = keys && e.timeStamp - keys.at < GAP && keys.code.trim().length >= LEAST ? keys : null;
            keys = null;
            if (!typed) return;
            e.preventDefault();
            e.stopPropagation();
            leave(select, field);
            const code = typed.code.trim();
            if (scan) scan(code); else showToast(`${code}: ${t('Not taken. Scan it again.')}`, 'warning');
        });
    }

    window.servicePick = {
        add(select, clientOf, on = {}) {
            const before = picks.get(select.id), client = clientOf(), isSame = !!before && before.client === client;
            const pick: ServicePicked = { select, clientOf, on, client, own: isSame ? before.own : undefined, isSet: isSame && before.isSet, isShown: false, look: '' };
            picks.set(select.id, pick);
            hold(select, on, () => choose(pick));
            draw(pick);
        },
        names,
        hold,
        check,
        value(select) {
            const pick = select && picks.get(select.id);
            return pick && pick.isShown && pick.client !== null && pick.clientOf() === pick.client ? chosen(pick) : null;
        },
        set(select, id) {
            const pick = picks.get(select.id);
            if (!pick) return;
            check();
            if (pick.client === null || id === chosen(pick)) return;
            Object.assign(pick, { own: id, isSet: true });
            draw(pick);
        },
        keeps(get, key) {
            keeper = get;
            keptKey = key ? `${key}-service` : null;
            kept = keptKey === null ? null : read(keptKey);
            check();
        },
        html: (id, look) => `<div class="${look.box} d-none" data-service-pick><label class="${look.label}" for="${id}">${escHtml(serviceNames.one)}</label>` +
            `<select id="${id}" class="${look.select}" autocomplete="off"><option value="" selected>${escHtml(t('No entry'))}</option></select></div>`
    };
}());
