// The page of the software and the licences that can be on devices (#459): its list, the window of an entry with the key of a licence for Admin and
// Manager, and the question before an entry is deleted. The form is software-form.js, the devices of an entry are in software-devices.js, and what is done about its end and
// its check is in software-due.js. Where an entry stands says the server, as a page can stay open over
// midnight. The page writes before the script <script type="application/json" id="software-page">:
//   open     the Id of the entry whose window opens with the page (?open=), or null
//   add      software or licence: the form for a new one opens with the page (?add=)
(function () {
    const { open: opensFirst, add: adds = null } = JSON.parse(document.getElementById('software-page')!.textContent!) as SoftwarePage;
    const part = (id: string) => document.getElementById(id)!;
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
    const frame = (what: 'View' | 'Delete') => bootstrap.Modal.getOrCreateInstance(part(`software${what}Modal`));
    const isShown = (what: 'View' | 'Edit' | 'Delete' | 'Version' | 'Renew') => !!document.getElementById(`software${what}Modal`)?.classList.contains('show');
    const mayChange = !!document.getElementById('softwareEditModal');

    function dropFromAddress(...names: string[]) {
        const address = new URL(location.href);
        for (const name of names) address.searchParams.delete(name);
        history.replaceState(history.state, '', address.pathname + address.search + address.hash);
    }
    /** On a phone a window is longer than the screen, so the message is brought into view, after the field it is about got the cursor. */
    function say(alert: string, message: unknown, at?: HTMLElement, type = 'danger') {
        const box = part(alert);
        at?.focus({ preventScroll: true });
        box.className = `alert alert-${type} mb-3`;
        fillAlert(box, message);
        box.scrollIntoView({ block: 'nearest' });
    }
    const hush = (alert: string) => { part(alert).className = 'alert d-none mb-3'; };
    async function read(id: number) {
        const answer = await apiFetch(`/api/software/${id}`);
        if (!answer.ok) throw answer.status === 404 ? t('This entry no longer exists.') : t('Something went wrong ({0}).', answer.status);
        return await answer.json() as SoftwareFull;
    }
    const day = (text: string) => new Date(`${text}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    function every(count: number, unit: number) {
        if (unit === 0) return count === 1 ? t('every day') : t('every {0} days', count);
        if (unit === 1) return count === 1 ? t('every month') : t('every {0} months', count);
        return count === 1 ? t('every year') : t('every {0} years', count);
    }

    // ── The list ─────────────────────────────────────────────────────────
    // A click anywhere on a row opens its entry. Who opened it with a key gets the cursor back there once every window is closed; after the mouse (detail
    // above 0) it stays away, or the Enter of the next scan would open the entry again.
    let opener: HTMLElement | null = null;
    // How many are open or on their way: one that is opened again before it was gone counts twice until then
    let windows = 0;
    let isOld = false;    // something may have been saved: the list is read again once every window is closed
    part('software-list').addEventListener('click', (e) => {
        const row = (e.target as Element).closest<HTMLElement>('[data-software]');
        if (!row) return;
        opener = e.detail === 0 ? row.querySelector('button') : null;
        void show(Number(row.dataset.software));
    });
    document.addEventListener('show.bs.modal', () => { windows++; });
    document.addEventListener('hidden.bs.modal', () => {
        windows = Math.max(0, windows - 1);
        if (!windows) void closed();
        if (!opener || windows) return;
        const now = document.activeElement!;
        if (now === document.body || now.closest('.modal')) opener.focus();
        opener = null;
    });
    /** What was scanned right before is still booked, and the message about one that was not is not lost with the page. */
    let told: string[] = [];
    async function closed() {
        await softwareDevices.settled();
        await window.softwareDue?.settled();
        const isLeaving = isOld && !windows, text = [...new Set(told)].join(' ');
        told = [];
        if (text) (isLeaving ? showFlashToast : showToast)(text, 'warning');
        if (isLeaving) location.reload();
    }
    function late(message: string) { if (windows) showToast(message, 'warning'); else told.push(message); }
    /** Why a request failed. One that got no answer may have been carried out. */
    function failed(message: unknown) {
        const text = typeof message === 'string' ? message : noAnswer();
        isOld ||= text === noAnswer();
        return text;
    }

    // ── The window of an entry ───────────────────────────────────────────
    // Goes up with each window and when it closes: an answer that comes later is dropped
    let turn = 0;
    function endHtml({ kind, endsOn, state, used }: SoftwareFull) {
        if (endsOn === null) return escHtml(kind === 'licence' ? t('No end') : t('Not entered'));
        const sign = (tone: string, icon: string, word: string) => ` <span class="il-st${tone}"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(word)}</span>`;
        return escHtml(day(endsOn)) + (state === 'soon' ? sign(' il-st-warn', 'bi-hourglass-split', t('Expiring soon')) : state === 'expired' ? sign(used > 0 ? ' il-st-bad' : '', 'bi-x-circle', t('Expired')) : '');
    }
    function seatsHtml({ seats, used }: SoftwareFull) {
        if (seats === null) return '';
        const text = escHtml(t('{0} of {1} seats used', used, seats));
        return used <= seats ? text : `<span class="il-st il-st-warn"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>${text}</span>`;
    }
    function factsHtml(entry: SoftwareFull) {
        const { kind, endsOn, isQuiet, remindDays, checkEvery, checkUnit, nextCheckOn, checkedOn, checkedBy, notes } = entry, days = remindDays ?? 30;
        const fact = (name: string, value: string, look = '') => (value ? `<dt>${escHtml(name)}</dt><dd${look && ` class="${look}"`}>${value}</dd>` : '');
        const checks = [checkEvery === null ? '' : every(checkEvery, checkUnit!), checkedOn === null ? '' : t('Last check on {0} by {1}', day(checkedOn), checkedBy ?? '-')].filter(Boolean);
        return `<dl class="il-kv">${fact(t('Kind'), escHtml(kind === 'licence' ? t('Licence') : t('Software')))}${fact(t('Seats'), seatsHtml(entry))}` +
            `${fact(kind === 'licence' ? t('End') : t('End of life'), endHtml(entry))}` +
            `${fact(t('Reminder'), endsOn === null ? '' : escHtml(isQuiet ? t('No reminder for this end') : days === 0 ? t('on the last day') : tn(days, '{0} day before', '{0} days before')))}` +
            `${fact(t('Repeated check'), checks.map(escHtml).join('<br>'))}${fact(t('Next check'), nextCheckOn === null ? '' : escHtml(day(nextCheckOn)))}${fact(t('Notes'), escHtml(notes), 'il-soft-notes')}</dl>`;
    }
    let shown: SoftwareFull | null = null;    // as it was read last
    function draw(entry: SoftwareFull) {
        shown = entry;
        part('software-title').textContent = entry.title;
        part('software-facts').innerHTML = factsHtml(entry);
        if (mayChange) part('software-key-part').classList.toggle('d-none', !entry.hasKey);
        softwareDevices.show(entry);
        window.softwareDue?.show(entry);
    }
    async function changed(id: number) {
        const mine = turn;
        isOld = true;
        if (!isShown('View') || shown?.id !== id) return;
        try {
            const entry = await read(id);
            if (mine === turn) draw(entry);
        } catch (message) {
            if (mine !== turn) return;
            const isGone = message === t('This entry no longer exists.');
            say('software-alert', typeof message === 'string' ? message : noServer(), undefined, isGone ? 'info' : 'danger');
            if (!isGone) return;
            // Taken off the last device, and nobody had entered more of it than its name and version
            part('software-facts').textContent = '';
            softwareDevices.show(null);
            window.softwareDue?.show(null);
            for (const name of ['software-edit', 'software-delete', 'software-key-show']) { const way = button(name); if (way) way.disabled = true; }
        }
    }
    async function show(id: number) {
        const mine = ++turn, title = part('software-title'), wait = part('software-wait'), ways = [button('software-edit'), button('software-delete')];
        title.textContent = t('Software');
        part('software-facts').textContent = '';
        softwareDevices.show(null);
        window.softwareDue?.show(null);
        clearKey();
        if (mayChange) part('software-key-part').classList.add('d-none');
        hush('software-alert');
        wait.classList.remove('d-none');
        for (const way of ways) if (way) way.disabled = true;
        frame('View').show();
        try {
            const entry = await read(id);
            if (mine !== turn) return;
            draw(entry);
            keyOf = id;
            for (const [i, go] of [(now: SoftwareFull) => softwareForm!.open(now, now.kind), askDelete].entries()) {
                const way = ways[i];
                if (!way) continue;
                way.disabled = false;
                way.onclick = () => { const now = shown ?? entry; frame('View').hide(); go(now); };
            }
        } catch (message) { if (mine === turn) say('software-alert', typeof message === 'string' ? message : noServer()); }
        if (mine === turn) wait.classList.add('d-none');
    }
    part('softwareViewModal').addEventListener('hide.bs.modal', () => { turn++; shown = null; softwareDevices.show(null); window.softwareDue?.show(null); clearKey(); });

    // ── The key of a licence ─────────────────────────────────────────────
    // It is asked for when somebody wants to see it, and only the value of its field ever has it. It goes with the window.
    let keyOf: number | null = null, asks = 0;
    function clearKey() {
        asks++;
        if (!mayChange) return;
        (part('software-key-text') as HTMLTextAreaElement).value = '';
        part('software-key-box').classList.add('d-none');
        part('software-key-copied').textContent = t('Copy');
        const way = button('software-key-show')!;
        way.classList.remove('d-none');
        way.disabled = false;
    }
    async function showKey() {
        const id = keyOf!, mine = ++asks, way = button('software-key-show')!;
        way.disabled = true;
        hush('software-alert');
        try {
            const answer = await apiFetch(`/api/software/${id}/key`, { method: 'POST' });
            // Somebody removed the key or deleted the entry meanwhile
            if (answer.status === 404) { if (mine === asks) void show(id); return; }
            // 400 with a text: the file that decrypts it is not there
            if (!answer.ok) throw answer.status === 403 ? t('You do not have permission to do that.') : answer.status === 400 && await answer.text() || t('Something went wrong ({0}).', answer.status);
            const { key } = await answer.json() as { readonly key: string };
            if (mine !== asks) return;
            const field = part('software-key-text') as HTMLTextAreaElement;
            field.value = key;
            way.classList.add('d-none');
            part('software-key-box').classList.remove('d-none');
            field.focus();
        } catch (message) {
            // Nothing was entered here, so there is nothing to check or to keep
            if (mine === asks) say('software-alert', typeof message !== 'string' || message === noAnswer() || message === noConnection() ? noServer() : message);
        } finally { if (mine === asks) way.disabled = false; }
    }

    // A scanner types into whatever has the cursor and ends with Enter. In the window of an entry it is meant for a device, wherever the cursor is; else
    // only the key in the form and in the window for a new end takes one. Any other field gets back what it had, also the search of the page, which would write the code into the address. The Enter presses no button. A scan as in scan-keys.js:
    // at least three keys less than 50 ms apart, then Enter; some scanners send that twice. A key can have several lines, so its field gets every Enter.
    const GAP = 50, LEAST = 3, AGAIN = 300, search = part('software-list').querySelector('input[type=search]');
    let keys: SoftwareKeys | null = null, endedAt = -Infinity;
    window.addEventListener('keydown', (e) => {
        const place = e.target as HTMLInputElement, at = e.timeStamp, inWindow = isShown('View') || isShown('Edit') || isShown('Delete') || isShown('Version') || isShown('Renew');
        if (!inWindow && place !== search || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || window.softwareForm?.takes(place) || window.softwareDue?.takes(place)) { keys = null; return; }
        if (e.key === 'Enter') {
            const scan = keys && at - keys.at < GAP && keys.code.trim().length >= LEAST ? keys : null, again = at - endedAt < AGAIN;
            keys = null;
            if (!scan && !again) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!scan) return;
            endedAt = at;
            if (scan.before !== null) scan.place.value = scan.before;
            if (isShown('Edit')) softwareForm!.refuse(); else if (isShown('Renew')) softwareDue!.refuse(); else if (!isShown('View') || !softwareDevices.scan(scan.code.trim())) showToast(t('Not taken. Scan it again.'), 'warning');
            return;
        }
        if (e.key.length !== 1) return;
        endedAt = -Infinity;
        if (!keys || at - keys.at >= GAP) keys = { code: '', at, place, before: place.matches('input:not([type=checkbox]), select, textarea') && !place.readOnly ? place.value : null };
        else if (e.key === ' ' && keys.before === null) e.preventDefault();    // it would press the button with the cursor
        keys.code += e.key;
        keys.at = at;
    }, true);

    window.softwareWindow = { read, say, hush, failed, day, every, show, changed, late };
    document.addEventListener('DOMContentLoaded', () => {
        dropFromAddress('open', 'add');
        if (opensFirst !== null) void show(opensFirst);
        else if (adds) softwareForm!.open(null, adds);
    });
    if (!mayChange) return;

    part('software-key-show').addEventListener('click', () => { void showKey(); });
    part('software-key-hide').addEventListener('click', () => { clearKey(); part('software-key-show').focus(); });
    part('software-key-copy').addEventListener('click', async () => {
        const mine = asks;
        if (await copyText(part('software-key-text')) && mine === asks) part('software-key-copied').textContent = t('Copied');
    });

    // ── Deleting an entry ────────────────────────────────────────────────
    let asked: number | null = null, isDeleting = false;
    function askDelete({ id, title }: SoftwareFull) {
        asked = id;
        part('software-delete-name').textContent = title;
        hush('software-delete-alert');
        frame('Delete').show();
    }
    // A refusal is shown in the window, with the entry it is about; so it stays open while the request runs
    async function remove() {
        if (asked === null || isDeleting) return;
        const go = button('software-delete-go')!;
        let isDone = false;
        isDeleting = go.disabled = true;
        hush('software-delete-alert');
        try {
            await apiSend('/api/software/delete', { id: asked });
            isDone = true;
            showFlashToast(t('Deleted.'), 'secondary');
            location.reload();
        } catch (message) {
            say('software-delete-alert', failed(message));
        } finally {
            if (!isDone) isDeleting = go.disabled = false;
            if (!isDone && document.activeElement === document.body) go.focus();    // lost while it was off; Escape closes the window again
        }
    }
    part('software-delete-go').addEventListener('click', () => { void remove(); });
    part('softwareDeleteModal').addEventListener('hide.bs.modal', (e) => { if (isDeleting) e.preventDefault(); });
}());
