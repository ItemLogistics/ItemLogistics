// What is done about an entry whose end or check comes (#459), in its window on the page Software: a check is marked as done, and Admin and Manager
// give it a new end or want no more reminder of this one. Each request says what the window showed, so that nothing happens twice. The window of an
// entry is software.js.
(function () {
    const { read, say, hush, failed, day, show, changed } = softwareWindow;
    const part = (id: string) => document.getElementById(id)!;
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
    const check = button('software-checked')!, renew = button('software-renew'), quiet = button('software-quiet'), ways = [check, renew, quiet];
    let entry: SoftwareFull | null = null;

    function draw(now: SoftwareFull | null) {
        entry = now;
        check.classList.toggle('d-none', !now || now.nextCheckOn === null);
        for (const way of [renew, quiet]) way?.classList.toggle('d-none', !now || now.endsOn === null);
        if (quiet) quiet.textContent = now?.isQuiet ? t('Remind again') : t('No more reminder');
        part('software-do').classList.toggle('d-none', ways.every((way) => !way || way.classList.contains('d-none')));
    }

    let isSending = false, last: Promise<void> = Promise.resolve();
    /** said: what stands in the window once it is done */
    async function send(way: HTMLButtonElement, path: string, body: object, said: string | null) {
        const { id } = entry!;
        isSending = way.disabled = true;
        hush('software-alert');
        try {
            await apiSend(path, body);
            await changed(id);
            if (said !== null && entry?.id === id) say('software-alert', said, undefined, 'success');
        } catch (message) {
            const text = failed(message);
            if (entry?.id === id) say('software-alert', text); else softwareWindow.late(text);
        } finally {
            isSending = way.disabled = false;
            if (entry?.id === id && document.activeElement === document.body) way.focus();    // lost while it was off; Escape closes the window again
        }
    }
    // The second click of a double click is not for the entry as it is after the first one
    check.addEventListener('click', (e) => { if (entry && !isSending && e.detail < 2) last = send(check, '/api/software/checked', { id: entry.id, dueOn: entry.nextCheckOn }, t('Marked as checked.')); });
    quiet?.addEventListener('click', (e) => { if (entry && !isSending && e.detail < 2) last = send(quiet, '/api/software/quiet', { id: entry.id, endsOn: entry.isQuiet ? null : entry.endsOn }, null); });
    const settled = () => last;
    window.softwareDue = { show: draw, settled, takes: () => false, refuse() { /* no field here */ } };
    if (!renew) return;

    // ── A new end ────────────────────────────────────────────────────────
    const el = part('softwareRenewModal'), go = button('software-renew-go')!, end = part('software-renew-end') as HTMLInputElement, seats = part('software-renew-seats') as HTMLInputElement;
    const key = part('software-renew-key') as HTMLTextAreaElement, lines = [...el.querySelectorAll<HTMLElement>('[data-only]')];
    // As it was read last, with what was proposed for it
    let renewed: SoftwareFull | null = null, proposed = '', isSaving = false;
    // A request that got no answer may have been carried out. The same one sent again has the same number, so that the end moves once
    let unanswered: { readonly typed: string; readonly end: string; readonly seats: number | null; readonly path: string; readonly body: object } | null = null;
    // The new ends of those requests: one that the entry has by now was set here, not by somebody else. And whether one of them had seats
    const lost = new Set<string>();
    let isSeatsLost = false;
    const typed = () => JSON.stringify([end.value, seats.value.trim(), key.value]);
    /** One year later; there is no February 29 then. */
    const yearAfter = (from: string) => String(Number(from.slice(0, 4)) + 1).padStart(4, '0') + (from.endsWith('-02-29') ? '-02-28' : from.slice(4));

    /** What nobody typed over is that of the entry as it is now. */
    function fill(now: SoftwareFull) {
        const isFirst = renewed === null, had = String(renewed?.seats ?? '');
        if (isFirst || end.value === proposed) end.value = yearAfter(now.endsOn!);
        proposed = yearAfter(now.endsOn!);
        if (isFirst || seats.value.trim() === had) seats.value = String(now.seats ?? '');
        renewed = now;
        lost.clear();
        isSeatsLost = false;
        part('software-renew-title').textContent = t('{0}: {1}', t('Renew'), now.title);
        part('software-renew-now').textContent = t('{0}: {1}', now.kind === 'licence' ? t('End') : t('End of life'), day(now.endsOn!));
        key.placeholder = now.hasKey ? t('Leave blank to keep the key') : '';
    }
    renew.addEventListener('click', () => {
        if (!entry || entry.endsOn === null) return;
        renewed = unanswered = null;
        key.value = '';
        hush('software-renew-alert');
        for (const line of lines) line.classList.toggle('d-none', line.dataset.only !== entry.kind);
        fill(entry);
        bootstrap.Modal.getOrCreateInstance(part('softwareViewModal')).hide();
        bootstrap.Modal.getOrCreateInstance(el).show();
    });
    el.addEventListener('shown.bs.modal', () => { end.focus(); });
    el.addEventListener('hide.bs.modal', (e) => {
        if (isSaving) { e.preventDefault(); return; }
        key.value = '';
        unanswered = null;
    });

    const refuse = (message: unknown, at?: HTMLElement) => { say('software-renew-alert', message, at); };
    /** What keeps it from being sent: the field and why. */
    function wrong({ kind, endsOn }: SoftwareFull): [HTMLInputElement, string] | null {
        if (!end.value || isWrongDate(end)) return [end, t('This is not a valid date.')];
        if (end.value <= endsOn!) return [end, t('The new end must be after {0}.', day(endsOn!))];
        const text = seats.value.trim(), count = Number(text);
        if (kind === 'licence' && (!/^\d+$/.test(text) || count < Number(seats.min) || count > Number(seats.max))) return [seats, t('Enter a whole number from {0} to {1}.', Number(seats.min), Number(seats.max))];
        return null;
    }
    const typedKey = () => (key.value.trim() ? key.value : null);
    /** It was renewed by a request whose answer was lost, and something else was typed since: the entry as it is now with what stands here, so that the end does not move twice. */
    function corrected({ id, updatedAt, kind, name, version, seats: has, remindDays, checkEvery, checkUnit, nextCheckOn, notes }: SoftwareFull) {
        const count = kind !== 'licence' ? null : isSeatsLost || Number(seats.value) !== renewed!.seats ? Number(seats.value) : has;
        return {
            typed: typed(), end: end.value, seats: count, path: '/api/software/change',
            body: { requestId: scanListCore!.newId(), id, updatedAt, removeKey: false, name, version, seats: count, key: kind === 'licence' ? typedKey() : null, endsOn: end.value, remindDays, checkEvery, checkUnit, nextCheckOn, notes }
        };
    }
    /** Sends what is kept in unanswered; false: the message says why not. */
    async function deliver(id: number, isAgain = false): Promise<boolean> {
        const sent = unanswered!;
        try {
            await apiSend(sent.path, sent.body);
            return true;
        } catch (message) {
            const text = failed(message);
            if (text === noAnswer()) {
                lost.add(sent.end);
                isSeatsLost ||= sent.seats !== null;
            } else unanswered = null;
            const now = text === t('This entry was changed in the meantime. Open it again.') ? await read(id).catch(() => null) : null;
            if (!now || now.endsOn === null || now.endsOn === renewed!.endsOn) { refuse(text); return false; }
            if (lost.has(now.endsOn)) {
                if (isAgain) { refuse(text); return false; }
                unanswered = corrected(now);
                return await deliver(id, true);
            }
            // Somebody gave it another end since it was read: what was typed stays, and the message says what the end is now
            fill(now);
            refuse(t('{0} was changed by somebody else. Now it is: {1}. Save again to replace that.', now.kind === 'licence' ? t('End') : t('End of life'), day(now.endsOn)));
            return false;
        }
    }
    async function save() {
        if (isSaving || !renewed) return;
        const { id, endsOn, kind, seats: had } = renewed;
        hush('software-renew-alert');
        if (unanswered?.typed !== typed()) {
            const no = wrong(renewed);
            if (no) { refuse(no[1], no[0]); return; }
            const count = kind === 'licence' && Number(seats.value) !== had ? Number(seats.value) : null, text = kind === 'licence' ? typedKey() : null;
            unanswered = { typed: typed(), end: end.value, seats: count, path: '/api/software/renew', body: { requestId: scanListCore!.newId(), id, endsOnBefore: endsOn, endsOn: end.value, key: text, seats: count } };
        }
        isSaving = go.disabled = true;
        try {
            if (!await deliver(id)) return;
            isSaving = false;
            void changed(id);
            bootstrap.Modal.getOrCreateInstance(el).hide();
            await show(id);
            if (entry?.id === id) say('software-alert', t('Saved.'), undefined, 'success');
        } finally {
            isSaving = go.disabled = false;
            if (el.classList.contains('show') && document.activeElement === document.body) go.focus();
        }
    }
    go.addEventListener('click', () => { void save(); });
    window.softwareDue = {
        show: draw, settled,
        takes: (place) => place === key,
        refuse() { scanFeedback?.play('bad'); say('software-renew-alert', t('Not taken. Scan it again.'), undefined, 'warning'); }
    };
}());
