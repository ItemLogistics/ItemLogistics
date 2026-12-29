// The form to add and change software and licences on the page Software (#459), for Admin and Manager; the window of an entry is software.js.
//
// Two people can have the same entry open, and its days move on their own: a field that nobody typed into gets what the entry has now right before it is
// saved. Where both changed the same field to something else, nothing is saved and the message says what stands there now; saving again replaces it.
// The key is never read here, so the one saved last counts. It is only in its field and in a request that got no answer, and goes with the window.
(function () {
    const { read, say, hush, failed, day, every } = softwareWindow;
    const part = (id: string) => document.getElementById(id)!;
    const field = (name: string) => part(`software-${name}`) as HTMLInputElement;
    const el = part('softwareEditModal'), go = part('software-save') as HTMLButtonElement, lines = [...el.querySelectorAll<HTMLElement>('[data-only]')];
    const key = part('software-key') as HTMLTextAreaElement, removes = field('remove-key');
    const NAMES = ['name', 'version', 'seats', 'end', 'remind', 'check', 'next', 'notes'] as const;
    let edited: number | null = null, kind: SoftwareKind = 'software', was: SoftwareTyped, isSaving = false;    // edited null: a new one
    // A request that got no answer may have been carried out. The same one sent again has the same number, so that it counts once
    let unanswered: SoftwareSent | null = null;

    function typed(): SoftwareTyped {
        const text = (name: string) => field(name).value.trim(), count = text('every');
        return { name: text('name'), version: text('version'), seats: text('seats'), end: field('end').value, remind: text('remind'), check: count && `${count} ${field('unit').value}`, next: field('next').value, notes: text('notes') };
    }
    const stored = (entry: SoftwareFull | null): SoftwareTyped => ({
        name: entry?.name ?? '', version: entry?.version ?? '', seats: String(entry?.seats ?? ''), end: entry?.endsOn ?? '', remind: String(entry?.remindDays ?? ''),
        check: entry && entry.checkEvery !== null ? `${entry.checkEvery} ${entry.checkUnit!}` : '', next: entry?.nextCheckOn ?? '', notes: (entry?.notes ?? '').replace(/\r\n?/g, '\n')
    });
    function write(name: (typeof NAMES)[number], value: string) {
        if (name !== 'check') { field(name).value = value; return; }
        const [count = '', unit = '0'] = value.split(' ');
        field('every').value = count;
        field('unit').value = unit;
    }
    /** Everything in the form, to see whether anything was typed since; it stays here. */
    const all = () => JSON.stringify([typed(), key.value, removes.checked]);

    const label = (name: (typeof NAMES)[number]) => ({
        name: t('Name'), version: t('Version'), seats: t('Seats'), end: kind === 'licence' ? t('End') : t('End of life'), remind: t('Reminder'), check: t('Repeated check'), next: t('Next check'), notes: t('Notes')
    })[name];
    function shown(name: (typeof NAMES)[number], value: string) {
        if (name === 'remind') return value === '0' ? t('on the last day') : tn(value || 30, '{0} day before', '{0} days before');
        if (!value) return '-';
        if (name === 'end' || name === 'next') return day(value);
        const [count, unit] = value.split(' ');
        return name === 'check' ? every(Number(count), Number(unit)) : value;
    }

    const refuse = (message: unknown, at?: HTMLElement) => { say('software-edit-alert', message, at); };
    function clearKey() {
        key.value = '';
        removes.checked = key.disabled = false;
    }
    function open(entry: SoftwareFull | null, of: SoftwareKind) {
        edited = entry && entry.id;
        kind = of;
        unanswered = null;
        hush('software-edit-alert');
        part('software-edit-title').textContent = entry ? t('{0}: {1}', t('Edit'), entry.title) : of === 'licence' ? t('Add licence') : t('Add software');
        for (const line of lines) line.classList.toggle('d-none', line.dataset.only !== of);
        part('software-end-label').textContent = label('end');
        // An example, which says what goes where
        [field('name').placeholder, field('version').placeholder] = of === 'software' ? ['Debian', '13'] : ['', ''];
        const has = !!entry?.hasKey;
        clearKey();
        key.placeholder = has ? t('Leave blank to keep the key') : '';
        removes.parentElement!.classList.toggle('d-none', !has);
        for (const name of NAMES) write(name, stored(entry)[name]);
        was = typed();
        devices = entry?.kind === 'software' ? entry.used : 0;
        warn();
        bootstrap.Modal.getOrCreateInstance(el).show();
    }
    /** Software is one entry for all devices it is on. */
    let devices = 0;
    function warn() {
        const box = part('software-all'), now = typed();
        box.textContent = t('This changes it on all {0} devices. To update a single device, use Change version there.', devices);
        box.classList.toggle('d-none', devices < 2 || now.name === was.name && now.version === was.version);
    }
    for (const name of ['name', 'version']) field(name).addEventListener('input', warn);
    removes.addEventListener('change', () => { key.disabled = removes.checked; if (removes.checked) key.value = ''; });
    el.addEventListener('shown.bs.modal', () => { if (edited === null) field('name').focus(); });
    el.addEventListener('hide.bs.modal', (e) => {
        if (isSaving) { e.preventDefault(); return; }
        clearKey();
        unanswered = null;
    });
    // Also the buttons of a list without any entry
    for (const way of document.querySelectorAll<HTMLElement>('[data-add]')) way.addEventListener('click', () => { open(null, way.dataset.add as SoftwareKind); });

    /** What keeps the form from being sent: the field and why. */
    function wrong(now: SoftwareTyped): [HTMLInputElement, string] | null {
        if (!now.name) return [field('name'), t('Name is required.')];
        for (const name of kind === 'licence' ? ['seats', 'remind', 'every'] : ['remind', 'every']) {
            const at = field(name), text = at.value.trim(), isWhole = /^\d+$/.test(text) && Number(text) >= Number(at.min) && Number(text) <= Number(at.max);
            // A check on a day that was typed needs to know when the next one is
            const isNeeded = name === 'seats' || name === 'every' && !!now.next && now.next !== was.next;
            if (text ? !isWhole : isNeeded || at.validity.badInput) return [at, t('Enter a whole number from {0} to {1}.', Number(at.min), Number(at.max))];
        }
        for (const name of ['end', 'next']) if (isWrongDate(field(name))) return [field(name), t('This is not a valid date.')];
        return null;
    }
    /** Reads the entry again: fields nobody typed into get what it has now. What both changed is given back, a sentence for each field. */
    function merge(entry: SoftwareFull): string[] {
        const now = stored(entry), mine = typed(), both: string[] = [];
        for (const name of NAMES) {
            if (mine[name] === was[name]) write(name, now[name]);
            else if (now[name] !== was[name] && now[name] !== mine[name] && now[name] !== unanswered?.values[name])
                both.push(t('{0} was changed by somebody else. Now it is: {1}. Save again to replace that.', label(name), shown(name, now[name])));
        }
        was = now;
        if (kind === 'software') devices = entry.used;
        warn();
        return both;
    }
    function fields() {
        const { name, version, seats, end, remind, check, next, notes } = typed(), [count, unit] = check.split(' '), text = key.value.trim() ? key.value : null;
        return {
            name, version: version || null, seats: kind === 'licence' ? Number(seats) : null, key: kind === 'licence' ? text : null, endsOn: end || null, remindDays: remind ? Number(remind) : null,
            checkEvery: check ? Number(count) : null, checkUnit: check ? Number(unit) : null, nextCheckOn: check && next || null, notes: notes || null
        };
    }
    /** Sends the form; false: the message says why not. isAgain: somebody changed the entry between reading and saving, which is tried once more. */
    async function send(id: number | null, isAgain = false): Promise<boolean> {
        if (unanswered?.typed !== all()) {
            let no = wrong(typed());
            if (no) { refuse(no[1], no[0]); return false; }
            let updatedAt: string | null = null;
            if (id !== null) {
                const entry = await read(id).catch((message: unknown) => { throw typeof message === 'string' ? message : noServer(); }), both = merge(entry);
                if (both.length) { refuse(both.join(' ')); return false; }
                no = wrong(typed());
                if (no) { refuse(no[1], no[0]); return false; }
                updatedAt = entry.updatedAt;
            }
            const requestId = scanListCore!.newId();
            unanswered = {
                typed: all(), values: typed(), path: id === null ? '/api/software/add' : '/api/software/change',
                body: id === null ? { requestId, kind, ...fields() } : { requestId, id, updatedAt, removeKey: removes.checked, ...fields() }
            };
        }
        const { path, body } = unanswered;
        try {
            await apiSend(path, body);
            return true;
        } catch (message) {
            const text = failed(message), isOld = text === t('This entry was changed in the meantime. Open it again.');
            // A new one keeps its number: whatever went wrong, it is added once. A change that was refused starts from what the entry has now
            if (id !== null && text !== noAnswer()) unanswered = null;
            if (isOld && !isAgain) return await send(id, true);
            throw text;
        }
    }
    async function save() {
        if (isSaving) return;
        let isDone = false;
        isSaving = go.disabled = true;
        hush('software-edit-alert');
        try {
            isDone = await send(edited);
            if (!isDone) return;
            clearKey();
            unanswered = null;
            showFlashToast(t('Saved.'));
            location.reload();
        } catch (message) {
            refuse(message);
        } finally {
            if (!isDone) isSaving = go.disabled = false;
            if (!isDone && document.activeElement === document.body) go.focus();    // lost while it was off; Escape closes the window again
        }
    }
    go.addEventListener('click', () => { void save(); });

    window.softwareForm = {
        open,
        takes: (place) => place === key,
        refuse() { scanFeedback?.play('bad'); say('software-edit-alert', t('Not taken. Scan it again.'), undefined, 'warning'); }
    };
}());
