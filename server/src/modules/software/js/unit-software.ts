// The software and the licences on a piece with a serial number (#459): on its card in the scan window and at the Terminal (unit-card.js), and folded
// below its row in the view of an item (item-units.js). The page has this script only while the module is on; who asks for it with handlers can also
// add one, take one off and change the version of a software. The server says what is on a piece and whether its category lets it have more.
(function () {
    const isGiven = (having: UnitSoftwareHaving) => !!having.software?.length || !!having.maySoftware;
    const day = (text: string) => new Date(`${text}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    /** Name and version, as the server puts them together */
    const labelOf = (name: string, version: string | null) => (version === null ? name : `${name} ${version}`);

    // The same change sent again after it got no answer has the same number, so that it is booked once, also when it could not be sent in between.
    // That holds until the piece was read again: what is on it can be seen then, and the same change after that is another one with a number of its own
    const numbers = new Map<number, Map<string, string>>(), seen = new WeakSet<object>();
    function isRead(unit: { readonly id: number }) {
        if (!seen.has(unit)) numbers.delete(unit.id);    // "Show all" draws the pieces once more as they were read before
        seen.add(unit);
    }
    async function send(unitId: number, path: string, body: object): Promise<Response> {
        const key = JSON.stringify([path, body]), its = numbers.get(unitId) ?? new Map<string, string>(), requestId = its.get(key) ?? scanListCore!.newId();
        numbers.set(unitId, its.set(key, requestId));
        const answer = await apiSend(path, { requestId, ...body });    // one that is refused writes nothing, so its number can be used again
        its.delete(key);
        return answer;
    }
    const put = (unitId: number, body: object) => async () => { await send(unitId, '/api/software/put', { unitId, ...body }); return t('Changes saved.'); };

    // ── What is on it ────────────────────────────────────────────────────
    function endHtml({ endsOn, state }: UnitSoftware) {
        if (endsOn === null || state === 'current') return '';
        const [tone, icon, word] = state === 'soon' ? ['warn', 'bi-hourglass-split', t('Expiring soon')] : ['bad', 'bi-x-circle', t('Expired')];
        return ` <span class="il-st il-st-${tone}"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(word)}</span> <span class="text-muted">${escHtml(day(endsOn))}</span>`;
    }
    const icon = (act: string, name: string, label: string, about: string) =>
        `<button type="button" class="btn il-btn il-btn-sq" data-act="${act}" title="${escHtml(label)}" aria-label="${escHtml(`${label}: ${about}`)}"><i class="bi ${name}" aria-hidden="true"></i></button>`;
    const rowHtml = (entry: UnitSoftware, mayChange: boolean) => `<div class="il-usw-row" data-entry="${entry.id}"><div><b>${escHtml(entry.label)}</b>` +
        `${entry.licence ? ` <span class="text-muted">${escHtml(t('Licence'))}</span>` : ''}${endHtml(entry)}</div>` +
        (mayChange ? `<div class="il-usw-do">${entry.licence ? '' : icon('version', 'bi-arrow-repeat', t('Change version'), entry.label)}${icon('take', 'bi-x-lg', t('Take off'), entry.label)}</div>` : '') + '</div>';

    function draw(box: HTMLElement, unit: { readonly id: number } & UnitSoftwareHaving, on?: UnitSoftwareHandlers | null) {
        const entries = unit.software ?? [];
        isRead(unit);
        box.insertAdjacentHTML('beforeend', entries.map((entry) => rowHtml(entry, !!on)).join('') +
            (on && unit.maySoftware ? `<button type="button" class="btn il-btn" data-act="add"><i class="bi bi-plus-lg" aria-hidden="true"></i>${escHtml(t('Add'))}</button>` : ''));
        if (!on) return;
        box.addEventListener('click', (e) => {
            const pressed = (e.target as Element).closest<HTMLButtonElement>('[data-act]');
            if (!pressed) return;
            // The card of the piece has buttons with this mark of its own
            e.stopPropagation();
            const row = pressed.closest<HTMLElement>('[data-entry]'), entry = entries.find(({ id }) => id === Number(row?.dataset.entry));
            if (pressed.dataset.act === 'add') { void ask(box, pressed, on, () => addForm(unit.id, on)); return; }
            if (!entry) return;
            if (pressed.dataset.act === 'version') { void ask(row!, pressed, on, () => versionForm(unit.id, entry, on)); return; }
            on.run(`software take ${unit.id} ${entry.id}`, async () => { await apiSend('/api/software/take', { unitId: unit.id, softwareId: entry.id }); return t('Changes saved.'); });
        });
    }

    // ── The questions ────────────────────────────────────────────────────
    /** Opens the form below the button; pressed again it is closed. What it offers is read each time. */
    async function ask(at: HTMLElement, button: HTMLButtonElement, on: UnitSoftwareHandlers, make: () => Promise<UnitSoftwareForm>) {
        const open = at.parentElement!.querySelector<HTMLElement>('.il-usw-form'), wasIts = !!open && open.dataset.of === button.dataset.act && open.parentElement === at;
        open?.remove();
        if (open !== null) on.left?.();
        if (wasIts) return;
        button.disabled = true;
        try {
            const { el, first } = await make();
            if (!button.isConnected || at.parentElement!.querySelector('.il-usw-form')) return;
            el.dataset.of = button.dataset.act;
            at.append(el);
            el.querySelector('[data-cancel]')!.addEventListener('click', () => { el.remove(); on.left?.(); button.focus(); });
            first.focus();
        } catch (message) {
            on.run(`software ask ${Date.now()}`, () => Promise.reject(message));
        } finally { button.disabled = false; }
    }
    async function read<Answer>(path: string): Promise<Answer> {
        const answer = await apiFetch(path).catch((message: unknown) => { throw message === noAnswer() ? noServer() : message; });
        if (!answer.ok) throw answer.status === 404 ? t('This entry no longer exists.') : t('Something went wrong ({0}).', answer.status);
        return await answer.json() as Answer;
    }
    /** A field that gives a scan back, and on Enter does what the button of the form does. */
    function field(el: HTMLElement, name: string, on: UnitSoftwareHandlers, go: () => void): HTMLInputElement {
        const input = el.querySelector<HTMLInputElement>(`[data-field="${name}"]`)!;
        scanKeys!.field(input, {
            state: () => ({ value: input.value }), back: ({ value }) => { input.value = value; },
            // What was typed right before the scan may be its first keys
            scan: (code, early, decided) => { decided?.(early.length); on.scan(early + code); }
        });
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
            e.preventDefault();
            go();
        });
        return input;
    }
    const inputHtml = (id: string, name: string, label: string, max: number, options: readonly string[]) => `<div><label for="${id}">${escHtml(label)}</label>` +
        `<input type="text" id="${id}" data-field="${name}" class="form-control" maxlength="${max}" autocomplete="off" autocapitalize="off" spellcheck="false" list="${id}-list">` +
        `<datalist id="${id}-list">${optionsHtml(options)}</datalist></div>`;
    const optionsHtml = (options: readonly string[]) => [...new Set(options)].map((option) => `<option value="${escHtml(option)}"></option>`).join('');
    function formOf(html: string): HTMLElement {
        const el = document.createElement('div');
        el.className = 'il-usw-form';
        el.setAttribute('role', 'group');
        el.innerHTML = html;
        return el;
    }
    const buttonsHtml = (go: string) => `<div class="il-usw-do"><button type="button" class="btn il-btn il-btn-go" data-go>${escHtml(go)}</button>` +
        `<button type="button" class="btn il-btn il-btn-quiet" data-cancel>${escHtml(t('Cancel'))}</button></div>`;

    async function addForm(unitId: number, on: UnitSoftwareHandlers): Promise<UnitSoftwareForm> {
        const { software, licences } = await read<SoftwareChoices>('/api/software/choices');
        const versionsOf = (name: string) => software.flatMap((one) => (one.version !== null && one.name.toLowerCase() === name.trim().toLowerCase() ? [one.version] : []));
        const el = formOf(`<div class="il-usw-fields">${inputHtml(`soft-name-${unitId}`, 'name', t('Software'), 100, software.map(({ name }) => name))}` +
            `${inputHtml(`soft-version-${unitId}`, 'version', t('Version'), 50, [])}</div>${buttonsHtml(t('Add'))}` +
            (licences.length ? `<div class="il-label">${escHtml(t('Licences'))}</div><div class="il-picks">${licences.map(({ id, label, free, seats }) =>
                `<button type="button" class="btn il-btn" data-licence="${id}">${escHtml(label)} <span class="il-pick-say">${escHtml(t('{0} of {1} free', free, seats))}</span></button>`).join('')}</div>` : ''));
        const go = () => {
            const wanted = { name: name.value.trim(), version: version.value.trim() || null };
            if (!wanted.name) { name.focus(); return; }
            on.run(`software put ${unitId} ${labelOf(wanted.name, wanted.version)}`, put(unitId, { ...wanted, softwareId: null }));
        };
        const name = field(el, 'name', on, go), version = field(el, 'version', on, go), versions = el.querySelector(`#soft-version-${unitId}-list`)!;
        name.addEventListener('input', () => { versions.innerHTML = optionsHtml(versionsOf(name.value)); });
        el.querySelector('[data-go]')!.addEventListener('click', go);
        for (const button of el.querySelectorAll<HTMLElement>('[data-licence]')) button.addEventListener('click', () => {
            const softwareId = Number(button.dataset.licence);
            on.run(`software put ${unitId} ${softwareId}`, put(unitId, { softwareId }));
        });
        return { el, first: name };
    }

    async function versionForm(unitId: number, { id }: UnitSoftware, on: UnitSoftwareHandlers): Promise<UnitSoftwareForm> {
        // The label of the row can say more than name and version, and somebody may have renamed the entry since
        const [entry, { software }] = await Promise.all([read<SoftwareFull>(`/api/software/${id}`), read<SoftwareChoices>('/api/software/choices')]), from = labelOf(entry.name, entry.version);
        const el = formOf(`<div class="il-usw-fields">${inputHtml(`soft-new-${unitId}`, 'version', t('New version'), 50, software.flatMap((one) => (one.name === entry.name && one.version !== null && one.version !== entry.version ? [one.version] : [])))}</div>` +
            buttonsHtml(t('Save')));
        const go = () => {
            const wanted = version.value.trim();
            if (!wanted) { version.focus(); return; }
            on.run(`software version ${unitId} ${id} ${wanted}`, async () => {
                const { tookCheck } = await (await send(unitId, '/api/software/version', { softwareId: id, from, version: wanted, units: [{ unitId }] })).json() as SoftwareMoved;
                return tookCheck ? `${t('Changes saved.')} ${t('The repeated check was taken over.')}` : t('Changes saved.');
            });
        };
        const version = field(el, 'version', on, go);
        el.querySelector('[data-go]')!.addEventListener('click', go);
        return { el, first: version };
    }

    // ── Where it stands ──────────────────────────────────────────────────
    const opened = new Set<number>();    // the pieces whose rows are unfolded: the list is drawn again after each change
    window.unitSoftware = {
        card(unit, on) {
            if (!(on ? isGiven(unit) : unit.software?.length)) return null;
            const box = document.createElement('div');
            box.className = 'il-usw';
            box.dataset.software = '';
            box.innerHTML = `<div class="fw-semibold">${escHtml(t('Software'))}</div>`;
            draw(box, unit, on);
            return box;
        },
        rows(list, pieces, on) {
            for (const unit of pieces) {
                if (!(on ? isGiven(unit) : unit.software?.length)) continue;
                const box = document.createElement('details'), entries = unit.software ?? [], licences = entries.filter(({ licence }) => licence).length;
                box.className = 'il-usw';
                box.dataset.software = '';
                box.open = opened.has(unit.id);
                box.innerHTML = `<summary>${escHtml([entries.length > licences && t('Software: {0}', entries.length - licences), licences > 0 && t('Licences: {0}', licences)].filter(Boolean).join(' · ') || t('Software'))}</summary>`;
                box.addEventListener('toggle', () => { if (!box.isConnected) return; if (box.open) opened.add(unit.id); else opened.delete(unit.id); });
                draw(box, unit, on);
                list.querySelector(`[data-piece="${unit.id}"]`)!.append(box);
            }
        }
    };
}());
