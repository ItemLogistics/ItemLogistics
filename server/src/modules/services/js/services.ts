// The page of what is agreed with the clients (#461): its list, the window of an entry, and for Admin and Manager the form to add and change one and the
// question before one is deleted. Where an entry stands says the server, as a page can stay open over midnight. The page writes before the script
// <script type="application/json" id="services-page">:
//   open     the Id of the entry whose window opens with the page (?open=), or null
//   add      true: the form for a new one opens with the page (?add=1)
//   canAssign true: what is out can be put under an entry (service-out.js)
//   canReport true: the window of an entry leads to the report with its checkouts
//   client   { id, name } of the client the list is narrowed down to, which a new entry is for unless another one is chosen
(function () {
    const { open: opensFirst, add: adds = false, canAssign = false, canReport = false, client: whose = null } = JSON.parse(document.getElementById('services-page')!.textContent!) as ServicesPage;
    const part = (id: string) => document.getElementById(id)!;
    const field = (name: string) => part(`service-${name}`) as HTMLInputElement;
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
    const frame = (what: 'View' | 'Edit' | 'Delete') => bootstrap.Modal.getOrCreateInstance(part(`service${what}Modal`));
    const isShown = (what: 'View' | 'Edit' | 'Delete') => !!document.getElementById(`service${what}Modal`)?.classList.contains('show');
    const mayChange = !!document.getElementById('serviceEditModal');

    function dropFromAddress(...names: string[]) {
        const address = new URL(location.href);
        for (const name of names) address.searchParams.delete(name);
        history.replaceState(history.state, '', address.pathname + address.search + address.hash);
    }
    /** On a phone the form is longer than the screen, so the message is brought into view, after the field it is about got the cursor. */
    function say(alert: string, message: unknown, at?: HTMLElement, type = 'danger') {
        const box = part(alert);
        at?.focus({ preventScroll: true });
        box.className = `alert alert-${type} mb-3`;
        fillAlert(box, message);
        box.scrollIntoView({ block: 'nearest' });
    }
    const hush = (alert: string) => { part(alert).className = 'alert d-none mb-3'; };
    async function read(id: number) {
        const answer = await apiFetch(`/api/services/${id}`);
        if (!answer.ok) throw answer.status === 404 ? t('This entry no longer exists.') : t('Something went wrong ({0}).', answer.status);
        return await answer.json() as ServiceFull;
    }
    const why = (message: unknown) => (typeof message === 'string' ? message : noServer());

    // ── The list ─────────────────────────────────────────────────────────
    // A click anywhere on a row opens its entry. Who opened it with a key gets the cursor back there once every window is closed; after the mouse (detail
    // above 0) it stays away, or the Enter of the next scan would open the entry again.
    let opener: HTMLElement | null = null;
    const windows = new Set<EventTarget>();
    let isOld = false;    // something was saved, or may have been: the list is read again once every window is closed
    part('services-list').addEventListener('click', (e) => {
        const row = (e.target as Element).closest<HTMLElement>('[data-service]');
        if (!row) return;
        opener = e.detail === 0 ? row.querySelector('button') : null;
        void show(Number(row.dataset.service));
    });
    document.addEventListener('show.bs.modal', (e) => { windows.add(e.target!); });
    document.addEventListener('hidden.bs.modal', (e) => {
        windows.delete(e.target!);
        if (isOld && !windows.size) location.reload();
        if (!opener || windows.size) return;
        const now = document.activeElement!;
        if (now === document.body || now.closest('.modal')) opener.focus();
        opener = null;
    });

    // ── The window of an entry ───────────────────────────────────────────
    // Goes up with each window: an entry that is read when it shows another one by now is dropped
    let turn = 0;
    function factsHtml(entry: ServiceFull) {
        const fact = (name: string, value: string) => (value ? `<dt>${escHtml(name)}</dt><dd>${value}</dd>` : '');
        const day = (value: string | null) => (value === null ? '' : escHtml(serviceWords.day(value)));
        return `<dl class="il-kv">${fact(t('Client'), `<a href="/Clients?open=${entry.client.id}">${escHtml(entry.client.name)}</a>`)}${fact(t('Number'), escHtml(entry.number))}` +
            `${fact(t('Start'), day(entry.startsOn))}${fact(t('End'), day(entry.endsOn) || escHtml(t('No end')))}${fact(t('Status'), serviceWords.state(entry.state))}${fact(t('Notes'), escHtml(entry.notes))}</dl>`;
    }
    async function show(id: number) {
        const mine = ++turn, title = part('service-title'), wait = part('service-wait'), ways = [button('service-edit'), button('service-delete')];
        title.textContent = serviceNames.one;
        part('service-facts').textContent = '';
        part('service-out').textContent = '';
        hush('service-alert');
        wait.classList.remove('d-none');
        for (const way of ways) if (way) way.disabled = true;
        frame('View').show();
        try {
            const entry = await read(id);
            if (mine !== turn) return;
            title.textContent = t('{0}: {1}', serviceNames.one, entry.name);
            part('service-facts').innerHTML = factsHtml(entry);
            serviceOut(part('service-out'), entry, {
                open(itemId) { frame('View').hide(); void openItemModal(itemId); },
                canReport,
                ...(canAssign && { assign: (rows) => assign(id, rows) })
            });
            for (const [i, go] of [() => edit(entry), () => askDelete(entry)].entries()) {
                const way = ways[i];
                if (!way) continue;
                way.disabled = false;
                way.onclick = () => { frame('View').hide(); go(); };
            }
        } catch (message) { if (mine === turn) say('service-alert', why(message)); }
        if (mine === turn) wait.classList.add('d-none');
    }

    /** Why a request failed. One that got no answer may have been saved, so the list is read again when its window is closed. */
    function failed(message: unknown) {
        const text = typeof message === 'string' ? message : noAnswer();
        isOld ||= text === noAnswer();
        return text;
    }

    let isAssigning = false;
    async function assign(id: number, rows: Pick<ServiceOut, 'recordId' | 'kitCheckoutId'>[]) {
        let why: string | null = null;
        isAssigning = true;
        hush('service-alert');
        try {
            await apiSend('/api/services/assign', { serviceId: id, rows });
            isOld = true;
        } catch (message) { why = failed(message); }
        isAssigning = false;
        // Refused as well: something may have come back meanwhile, so the window shows what is out now
        await show(id);
        if (why === null) showToast(t('Saved.')); else say('service-alert', why);
    }
    part('serviceViewModal').addEventListener('hide.bs.modal', (e) => { if (isAssigning) e.preventDefault(); });

    document.addEventListener('DOMContentLoaded', () => {
        dropFromAddress('open', 'add');
        if (opensFirst !== null) void show(opensFirst);
        else if (adds) add();
    });

    // A scanner types into whatever has the cursor and ends with Enter. In these windows only the number of an entry can be scanned, and in the form for a new
    // one the customer number of its client, wherever the cursor is: any other field gets back what it had, and the Enter presses no button. A scan as in
    // scan-keys.js: at least three keys less than 50 ms apart, then Enter; some scanners send that twice.
    const GAP = 50, LEAST = 3, AGAIN = 300;
    let keys: ServiceKeys | null = null, endedAt = -Infinity;
    window.addEventListener('keydown', (e) => {
        if (!isShown('View') && !isShown('Edit') && !isShown('Delete') || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) { keys = null; return; }
        const place = e.target as HTMLInputElement, at = e.timeStamp;
        if (e.key === 'Enter') {
            const scan = keys && at - keys.at < GAP && keys.code.trim().length >= LEAST ? keys : null, again = at - endedAt < AGAIN;
            keys = null;
            if (!scan && !again) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!scan) return;
            endedAt = at;
            if (scan.before !== null) scan.place.value = scan.before;
            if (isShown('Edit')) scanned(scan); else showToast(t('Not taken. Scan it again.'), 'warning');
            return;
        }
        if (e.key.length !== 1) return;
        endedAt = -Infinity;
        if (!keys || at - keys.at >= GAP) keys = { code: '', at, place, before: place.matches('input:not([type=checkbox]), textarea') ? place.value : null, client: mayChange ? field('client').value : '' };
        else if (e.key === ' ' && keys.before === null) e.preventDefault();    // it would press the button with the cursor
        keys.code += e.key;
        keys.at = at;
    }, true);

    if (!mayChange) return;

    // ── Adding and changing one ──────────────────────────────────────────
    // Two people can have the same entry open: a field that nobody typed into gets what the entry has now right before it is saved, so that saving one
    // field never brings back what somebody else changed in another.
    const NAMES = ['name', 'number', 'start', 'end', 'notes'] as const;
    let edited: number | null = null, was: ServiceTyped, isSaving = false;    // edited null: a new one
    // A new entry that got no answer may have been saved. The same one sent again has the same number, so that it is added once
    let unanswered: { readonly id: string; readonly body: string } | null = null;
    // The customer number that was scanned is looked up. "Save" waits for it, and saves nothing for the client chosen before when it is refused (false)
    let finding: Promise<boolean> | null = null;

    const typed = (): ServiceTyped => ({ name: field('name').value.trim(), number: field('number').value.trim(), start: field('start').value, end: field('end').value, notes: field('notes').value.trim() });
    const stored = (entry: ServiceFull | null): ServiceTyped => ({ name: entry?.name ?? '', number: entry?.number ?? '', start: entry?.startsOn ?? '', end: entry?.endsOn ?? '', notes: entry?.notes ?? '' });
    function write(values: ServiceTyped) { for (const name of NAMES) field(name).value = values[name]; }
    function setClient(client: { readonly id: number; readonly name: string } | null) { [field('client').value, field('for').value] = client ? [String(client.id), client.name] : ['', '']; }
    const refuse = (message: unknown, at?: HTMLElement) => { say('service-edit-alert', message, at); };
    clientField(field('for'), field('client'), part('service-clients'), { failed: (message) => refuse(message), chosen: () => hush('service-edit-alert') });

    function form(entry: ServiceFull | null) {
        edited = entry && entry.id;
        finding = null;
        hush('service-edit-alert');
        part('service-edit-title').textContent = entry ? t('Edit entry') : t('Add entry');
        part('service-for-line').classList.toggle('d-none', !!entry);
        setClient(entry ? null : whose);
        write(stored(entry));
        was = typed();
        frame('Edit').show();
    }
    function add() { form(null); }
    function edit(entry: ServiceFull) { form(entry); }
    part('service-add').addEventListener('click', add);
    part('serviceEditModal').addEventListener('shown.bs.modal', () => { if (edited === null) field(field('client').value ? 'name' : 'for').focus(); });

    function scanned({ code: keyed, place, client: before }: ServiceKeys) {
        const code = keyed.trim();
        if (place === field('number')) { place.value = code; return; }
        if (place === field('for')) {
            field('client').value = before;
            place.dispatchEvent(new Event('scan-taken'));    // no search for the code
        }
        const no = () => { scanFeedback?.play('bad'); say('service-edit-alert', t('Not taken. Scan it again.'), undefined, 'warning'); return false; };
        if (edited !== null) { no(); return; }
        const name = field('for').value, isSame = () => finding === mine && isShown('Edit') && edited === null && field('for').value === name;
        const mine: Promise<boolean> = apiGet<ClientRow[]>(`/api/clients/search?q=${encodeURIComponent(code)}`).then((clients) => {
            if (!isSame()) return true;    // what was typed there meanwhile counts, not the scan
            const client = clients.find((c) => c.number && c.number.toUpperCase() === code.toUpperCase());
            if (!client) return no();
            hush('service-edit-alert');
            setClient({ id: client.id, name: client.displayName });
            scanFeedback?.play('ok');
            return true;
        }, () => !isSame() || no()).finally(() => { if (finding === mine) finding = null; });
        finding = mine;
    }

    /** What keeps the form from being sent: the field and why. */
    function wrong(now: ServiceTyped): [HTMLInputElement, string] | null {
        if (edited === null && !field('client').value) return [field('for'), t('Choose a client.')];
        if (!now.name) return [field('name'), t('Name is required.')];
        for (const name of ['start', 'end'] as const) if (isWrongDate(field(name))) return [field(name), t('This is not a valid date.')];
        return now.start && now.end && now.end < now.start ? [field('end'), t('The end is before the start.')] : null;
    }
    async function save() {
        if (isSaving) return;
        const go = button('service-save')!, id = edited;
        let isDone = false;
        isSaving = go.disabled = true;
        hush('service-edit-alert');
        try {
            while (finding) if (!await finding) return;    // another one may have been scanned meanwhile
            let no = wrong(typed());
            if (id !== null && !no) {
                const now = stored(await read(id).catch((message: unknown) => { throw why(message); }));
                for (const name of NAMES) if (typed()[name] === was[name]) field(name).value = now[name];
                was = now;
                no = wrong(typed());
            }
            if (no) { refuse(no[1], no[0]); return; }
            const { name, number, start, end, notes } = typed(), fields = { name, number: number || null, startsOn: start || null, endsOn: end || null, notes: notes || null };
            if (id === null) {
                const body = { clientId: Number(field('client').value), ...fields }, key = JSON.stringify(body);
                if (unanswered?.body !== key) unanswered = { id: scanListCore!.newId(), body: key };
                await apiSend('/api/services/add', { requestId: unanswered.id, ...body });
            } else await apiSend('/api/services/change', { id, ...fields });
            isDone = true;
            showFlashToast(t('Saved.'));
            location.reload();
        } catch (message) {
            refuse(failed(message));
        } finally {
            if (!isDone) isSaving = go.disabled = false;
            if (!isDone && document.activeElement === document.body) go.focus();    // lost while it was off; Escape closes the window again
        }
    }
    part('service-save').addEventListener('click', () => { void save(); });
    part('serviceEditModal').addEventListener('hide.bs.modal', (e) => { if (isSaving) e.preventDefault(); });

    // ── Deleting one ─────────────────────────────────────────────────────
    let asked: number | null = null, isDeleting = false;
    function askDelete({ id, name }: ServiceFull) {
        asked = id;
        part('service-delete-name').textContent = name;
        hush('service-delete-alert');
        frame('Delete').show();
    }
    // A refusal is shown in the window, with the entry it is about; so it stays open while the request runs
    async function remove() {
        if (asked === null || isDeleting) return;
        const go = button('service-delete-go')!;
        let isDone = false;
        isDeleting = go.disabled = true;
        hush('service-delete-alert');
        try {
            await apiSend('/api/services/delete', { id: asked });
            isDone = true;
            showFlashToast(t('Deleted.'), 'secondary');
            location.reload();
        } catch (message) {
            say('service-delete-alert', failed(message));
        } finally {
            if (!isDone) isDeleting = go.disabled = false;
            if (!isDone && document.activeElement === document.body) go.focus();
        }
    }
    part('service-delete-go').addEventListener('click', () => { void remove(); });
    part('serviceDeleteModal').addEventListener('hide.bs.modal', (e) => { if (isDeleting) e.preventDefault(); });
}());
