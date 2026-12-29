// The Clients page: the list, the window of a client with what is prepared for it (#454), its machines (client-machines.js), what is agreed with it (client-services.js) and its checkouts, the windows to add, change and delete one. The page writes
// before this script <script type="application/json" id="clients-page">:
//   mapLinks   whether an address links to a map site (Settings, "Connections to the internet")
//   open       the Id of the client whose window opens with the page (?open=), or null
//   orders     true, only while there are prepared orders to show
(function () {
    const { mapLinks, open: opensFirst, orders: hasOrders } = JSON.parse(document.getElementById('clients-page')!.textContent!) as ClientsPage;
    const part = (id: string) => document.getElementById(id)!;
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
    const frame = (what: 'View' | 'Edit' | 'Delete') => bootstrap.Modal.getOrCreateInstance(part(`client${what}Modal`));

    function dropFromAddress(...names: string[]) {
        const address = new URL(location.href);
        if (!names.some(name => address.searchParams.has(name))) return;
        for (const name of names) address.searchParams.delete(name);
        history.replaceState(history.state, '', address.pathname + address.search + address.hash);
    }
    // The messages of an import are in the address and shown once: a reload, or the address kept, does not show them again
    dropFromAddress('imported', 'problem');

    // ── The list ─────────────────────────────────────────────────────────
    // The first letters of the first and of the last word
    function initials(name: string) {
        const words = name.split(/\s+/).filter(Boolean);
        return [...words.slice(0, 1), ...words.slice(1).slice(-1)].map(word => word.charAt(0).toUpperCase()).join('') || '?';
    }
    for (const avatar of document.querySelectorAll<HTMLElement>('#clients-tbody [data-name]')) avatar.textContent = initials(avatar.dataset.name!);

    // A click anywhere on a row opens its client; the name in it is a button, so Tab and Enter do as well. Who opened it with a key
    // gets the cursor back there once every window is closed. After the mouse (detail above 0) it stays away, or the Enter of the next
    // scan would open the client again.
    (function () {
        var rows = document.getElementById('clients-tbody'), opener: HTMLElement | null = null, open = new Set<EventTarget>();
        if (!rows) return;
        rows.addEventListener('click', function (e) {
            var row = (e.target as Element).closest<HTMLElement>('[data-client-id]');
            if (!row) return;
            opener = e.detail === 0 ? row.querySelector('button') : null;
            openClientView(Number(row.dataset.clientId));
        });
        // On the way from the client to its edit window the next one is asked for before the first is gone
        document.addEventListener('show.bs.modal', function (e) { open.add(e.target!); });
        document.addEventListener('hidden.bs.modal', function (e) {
            open.delete(e.target!);
            if (!opener || open.size) return;
            var now = document.activeElement!;
            if (now === document.body || now.closest('.modal')) opener.focus();
            opener = null;
        });
    }());

    // ── The window of a client ───────────────────────────────────────────
    // Counts how often a window was opened for a client: a client that is read when it shows another one by now is dropped. The answer to
    // a save or a delete cannot come late: its window stays open until then
    let viewTurn = 0, editTurn = 0;

    // A line of the window: value is markup, escaped by whoever calls it
    function contactField(label: string, value: string | null) {
        return value ? '<dt>' + escHtml(label) + '</dt><dd>' + value + '</dd>' : '';
    }
    function contactCard(client: ClientDetails) {
        const { phone, email, address, dateOfBirth } = client;
        const link = (href: string, text: string, more = '') => `<a href="${escHtml(href)}"${more}>${escHtml(text)}</a>`;
        const born = dateOfBirth && new Date(`${dateOfBirth}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
        const map = (place: string) => link('https://maps.google.com/?q=' + encodeURIComponent(place), place, ' target="_blank" rel="noopener"');
        return '<dl class="il-kv">' + contactField(t('Customer number'), escHtml(client.number)) +
            contactField(t('Phone'), phone && link('tel:' + phone.replace(/\s/g, ''), phone)) +
            contactField(t('Email'), email && link('mailto:' + email, email)) +
            contactField(t('Address'), address && (mapLinks ? map(address) : escHtml(address))) +
            contactField(t('Date of Birth'), escHtml(born)) +
            contactField(t('Notes'), escHtml(client.notes)) + '</dl>';
    }

    // The prepared orders of a client that still wait (#454), each with the way to its window; nothing while there is none
    function preparedHtml(orders: OrderBrief[]) {
        const sign = (tone: string, icon: string, text: string) => `<span class="il-st${tone && ` il-st-${tone}`}"><i class="bi ${icon}" aria-hidden="true"></i>${escHtml(text)}</span>`;
        const row = (o: OrderBrief) => {
            const day = new Date(`${o.reviewOn}T00:00:00`).toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
            const below = [tn(o.pieces, '{0} piece', '{0} pieces'), `${t('Review on')} ${day}`, placeText(o), window.modules?.jobs && o.jobNumber && t('Job {0}', o.jobNumber)];
            const due = !o.isOverdue ? '' : o.isDueToday ? sign('warn', 'bi-calendar-event', t('Review today')) : sign('bad', 'bi-exclamation-triangle', t('Overdue'));
            const is = !o.pieces ? sign('', 'bi-bag', t('Nothing set aside yet')) : o.state === 'ready' ? sign('ok', 'bi-bag-check', t('Ready to hand over')) : sign('info', 'bi-hourglass-split', t('In preparation'));
            return `<div class="il-ord-row" data-order="${o.id}"><span><a href="/Orders?open=${o.id}">${escHtml(t('Prepared order {0}', o.id))}</a><small>${escHtml(below.filter(Boolean).join(' · '))}</small></span>` +
                `<span class="il-ord-state">${due}${is}</span></div>`;
        };
        return orders.length ? `<div id="client-orders"><div class="il-bar"><h3 class="mb-0">${escHtml(t('Prepared Orders'))}</h3></div>${orders.map(row).join('')}</div>` : '';
    }

    // The checkouts of a client: one button for each state with its number, the export takes the same list.
    function showCheckouts(id: number, checkouts: ClientCheckout[], show: string) {
        var states = [['All', t('Everything')], ['Out', t('Checked out')], ['Returned', t('Returned')], ['Lost', t('Lost')], ['WrittenOff', t('Written off')], ['Used', t('Used')]] as [string, string][];
        var standing: Record<string, ClientStanding> = { Out: 'Checked out', Returned: 'Returned', Lost: 'Lost', WrittenOff: 'Written off', Used: 'Used' };
        var sign: Record<ClientStanding, string> = { 'Checked out': 'box-arrow-up-right', 'Returned': 'check-circle', 'Lost': 'x-circle', 'Written off': 'slash-circle', 'Used': 'box-arrow-down' };
        var rowsOf = function (state: string) { return checkouts.filter(function (r) { return state === 'All' || r.standing === standing[state]; }); };

        var buttons = states.filter(function (s) { return (s[0] !== 'WrittenOff' && s[0] !== 'Used') || rowsOf(s[0]).length; }).map(function (s) {
            return '<button type="button" class="il-chip" data-show="' + s[0] +
                   '" aria-pressed="' + (s[0] === show) + '">' + escHtml(s[1]) + ' ' + rowsOf(s[0]).length + '</button>';
        }).join('');
        var rows = rowsOf(show).map(function (r) {
            var details = [r.jobNumber && t('Job {0}', r.jobNumber), serviceText(r), r.kitName && t('Kit: {0}', r.kitName)].filter(Boolean).join(', ');
            var ended   = r.endedAt && r.standing !== 'Used' ? window.fmtUtc(r.endedAt, 'date') + (r.writtenOffBy ? ', ' + r.writtenOffBy : '') : '';
            return '<tr><td><span class="fw-semibold">' + escHtml(r.itemName) + '</span>' +
                        (r.serialNumber ? '<div class="text-muted small text-break">S/N ' + escHtml(r.serialNumber) + '</div>' : '') +
                        (details ? '<div class="text-muted small">' + escHtml(details) + '</div>' : '') + '</td>' +
                   '<td class="text-end">' + r.quantity + '</td>' +
                   '<td class="text-muted">' + escHtml(window.fmtUtc(r.checkedOutAt, 'date')) + '</td>' +
                   '<td><span class="il-st' + (r.standing === 'Lost' ? ' il-st-bad' : '') + '"><i class="bi bi-' + sign[r.standing] + '" aria-hidden="true"></i>' + escHtml(t(r.standing)) + '</span>' +
                        (ended ? '<div class="text-muted small">' + escHtml(ended) + '</div>' : '') + '</td></tr>';
        }).join('');

        var box = part('client-history');
        box.innerHTML =
            '<div class="il-bar"><h3 class="mb-0">' + escHtml(t('Checkout History')) + '</h3>' +
                '<a class="btn il-btn il-btn-quiet" href="/api/clients/' + id + '/history.csv?show=' + show + '"><i class="bi bi-download" aria-hidden="true"></i>' + escHtml(t('Export CSV')) + '</a>' +
            '</div>' +
            '<div class="il-cl-states">' + buttons + '</div>' +
            (rows ? '<div class="table-responsive"><table class="table"><thead><tr><th>' + escHtml(t('Item')) + '</th><th class="text-end">' + escHtml(t('Qty')) +
                    '</th><th>' + escHtml(t('Checked out')) + '</th><th>' + escHtml(t('Status')) + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
                  : '<p class="text-muted mb-1">' + escHtml(t('Nothing here.')) + '</p>');
        box.querySelectorAll<HTMLElement>('[data-show]').forEach(function (state) {
            state.addEventListener('click', function () {
                showCheckouts(id, checkouts, state.dataset.show!);
                box.querySelector<HTMLElement>('[data-show="' + state.dataset.show + '"]')!.focus();
            });
        });
    }

    // The head of the window: the client's name with its initials, or until it is known "Client"
    function showHead(name?: string) {
        part('view-title').textContent = name || t('Client');
        const avatar = part('view-avatar');
        avatar.classList.toggle('d-none', !name);
        avatar.textContent = name ? initials(name) : '';
    }

    async function showClient(id: number) {
        const turn = ++viewTurn, box = part('view-modal-body');
        const next: [HTMLButtonElement | null, (name: string) => void][] = [    // only Admin and Manager have these two
            [button('view-edit-btn'), () => openClientEdit(id)],
            [button('view-delete-btn'), name => confirmDeleteClient(id, name)]    // the question names the client, so they wait for it
        ];
        showHead();
        box.innerHTML = '<div class="text-center py-4"><span class="spinner-border spinner-border-sm text-muted"></span></div>';
        for (const [it] of next) if (it) it.disabled = true;
        frame('View').show();
        const machines = document.createElement('div'), agreed = document.createElement('div');
        machines.id = 'client-machines';
        agreed.id = 'client-services';
        try {
            const [client, checkouts, prepared] = await Promise.all([
                apiGet<ClientDetails>(`/api/clients/${id}`),
                apiGet<ClientCheckout[] | null>(`/api/clients/${id}/history`).catch(() => null),
                hasOrders ? apiGet<OrderBrief[]>(`/api/orders?client=${id}`).then(preparedHtml, message => `<p class="text-danger" role="alert">${escHtml(message)}</p>`) : '',
                clientMachines(machines, id, { mayChange: !!next[0]![0], open(itemId, unit) { frame('View').hide(); openItemModal(itemId, { unit }); } }),
                window.clientServices?.(agreed, id, !!next[0]![0])
            ]);
            if (turn !== viewTurn) return;    // another client was opened since
            const name = client.displayName;
            showHead(name);
            box.innerHTML = contactCard(client) + prepared;
            if (machines.hasChildNodes()) box.append(machines);
            if (agreed.hasChildNodes()) box.append(agreed);
            if (checkouts?.length) {
                box.insertAdjacentHTML('beforeend', '<div id="client-history"></div>');
                showCheckouts(id, checkouts, 'All');
            }
            for (const [it, go] of next) if (it) {
                it.disabled = false;
                it.onclick = () => { frame('View').hide(); go(name); };
            }
        } catch {
            if (turn === viewTurn) box.innerHTML = `<p class="text-danger mb-0">${escHtml(t('Failed to load client.'))}</p>`;
        }
    }
    window.openClientView = id => { void showClient(id); };

    // ── Adding and changing one ──────────────────────────────────────────
    // The fields of the form (edit-...) and what the server calls them
    const FIELDS = { firstname: 'firstName', lastname: 'lastName', phone: 'phone', email: 'email', dob: 'dateOfBirth', number: 'number', address: 'address', notes: 'notes' } as const;
    const field = (name: string) => part('edit-' + name) as HTMLInputElement;
    let edited: number | null = null;       // null: a new one
    let ownNumber: OwnNumber | null = null;    // number templates module
    let isSaving = false;

    function fillForm(client?: ClientDetails) {
        for (const [name, key] of Object.entries(FIELDS)) field(name).value = client?.[key] ?? '';
    }
    function formValues() {
        const typed = Object.entries(FIELDS).map(([name, key]) => [key, field(name).value.trim() || null]);
        return { ...Object.fromEntries(typed) as Record<typeof FIELDS[keyof typeof FIELDS], string | null>, numberTemplateId: Number(ownNumber?.templateId()) || null };
    }
    function editFailed(message: unknown) {
        const alert = part('client-edit-alert');
        alert.classList.add('alert-danger');
        alert.classList.remove('d-none');
        fillAlert(alert, message);
    }
    const sayNameIsMissing = (isMissing: boolean) => part('edit-firstname-err').classList.toggle('d-none', !isMissing);

    async function showForm(id: number | null) {
        const turn = ++editTurn, go = button('btn-save-client');
        edited = id;
        part('edit-modal-title').textContent = id ? t('Edit Client') : t('Add Client');
        part('client-edit-alert').classList.add('d-none');
        sayNameIsMissing(false);
        fillForm();
        ownNumber = typeof ownClientNumber === 'function' ? ownClientNumber(part('edit-number-template') as HTMLSelectElement, field('number'), !id) : null;
        go.disabled = !!id;    // nothing is saved before the fields have what is stored
        frame('Edit').show();
        if (!id) return;
        try {
            const client = await apiGet<ClientDetails>(`/api/clients/${id}`);
            if (turn !== editTurn) return;
            fillForm(client);
            go.disabled = false;
        } catch {
            if (turn === editTurn) editFailed(t('Failed to load client.'));
        }
    }
    window.openClientEdit = id => { void showForm(id); };

    // Why the server did not save it
    async function refusal(answer: Response) {
        if (answer.status === 403) return t('You do not have permission to perform this action.');
        if (answer.status === 404) return t('Client not found.');
        const body = await answer.json().catch(() => null) as { error?: string; title?: string } | null;
        return body?.error || body?.title || t('Server error {0}', answer.status);
    }

    async function save() {
        if (isSaving) return;
        const client = formValues(), go = button('btn-save-client');
        sayNameIsMissing(!client.firstName);
        if (!client.firstName) { field('firstname').focus(); return; }
        if (isWrongDate(field('dob'))) { editFailed(t('The date of birth is not a valid date.')); field('dob').focus(); return; }
        isSaving = go.disabled = true;
        try {
            const answer = await apiFetch(edited ? `/api/clients/${edited}` : '/api/clients',
                { method: edited ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(client) });
            if (!answer.ok) throw await refusal(answer);
            // The number of a template is given when saving, so only now it is known
            const given = !edited && !client.number && (await answer.json() as ClientDetails).number;
            showFlashToast(edited ? t('Client saved.') : given ? t('Client added with the number {0}.', given) : t('Client added.'));
            location.reload();
        } catch (message) {
            isSaving = go.disabled = false;
            editFailed(typeof message === 'string' ? message : noAnswer());    // not a text: saved, but the answer cannot be read
            if (document.activeElement === document.body) go.focus();    // lost while it was off; Escape closes the window again
        }
    }
    window.saveClient = () => { void save(); };

    // ── Deleting one ─────────────────────────────────────────────────────
    let asked: number | null = null, isDeleting = false;

    window.confirmDeleteClient = (id, name) => {
        asked = id;
        part('delete-client-name').textContent = name;
        part('client-delete-alert').classList.add('d-none');
        frame('Delete').show();
        if (window.modules?.services) void sayWhatGoesToo(id);
    };
    // What is agreed with the client (#461) goes with it. How much that is, is read when the question is asked: the first entry of all can be newer than
    // this page. The button waits for it, and when it cannot be read the question says that there may be some.
    let countTurn = 0;
    async function sayWhatGoesToo(id: number) {
        const turn = ++countTurn, go = button('btn-delete-client'), line = document.createElement('p');
        line.id = 'delete-client-services';
        line.className = 'il-cl-question mb-0';
        line.setAttribute('role', 'status');
        document.getElementById(line.id)?.remove();
        part('delete-client-name').closest('p')!.after(line);
        go.disabled = true;
        const said = await apiGet<unknown[]>(`/api/clients/${id}/services`).then(
            ({ length: n }) => (n ? tn(n, '{0} entry under "{1}" is deleted too.', '{0} entries under "{1}" are deleted too.', serviceNames.all) : ''),
            () => t('Entries under "{0}" are deleted too, if there are any.', serviceNames.all));
        if (turn !== countTurn) return;
        line.textContent = said;
        go.disabled = false;
    }

    // A refusal is shown in the window, with the client it belongs to; so it stays open while the request runs
    async function remove() {
        if (!asked || isDeleting) return;
        const go = button('btn-delete-client'), alert = part('client-delete-alert');
        isDeleting = go.disabled = true;
        alert.classList.add('d-none');
        try {
            await apiFetch(`/api/clients/${asked}`, { method: 'DELETE' }).then(throwIfFailed);
            showFlashToast(t('Client deleted.'), 'secondary');
            dropFromAddress('open');    // it may still ask for the window of this client
            location.reload();
        } catch (message) {
            isDeleting = go.disabled = false;
            alert.classList.remove('d-none');
            fillAlert(alert, typeof message === 'string' ? message : noAnswer());
            go.focus();    // lost while it was off; Escape closes the window again
        }
    }
    window.deleteClient = () => { void remove(); };

    // Only Admin and Manager have these windows
    document.getElementById('clientDeleteModal')?.addEventListener('hide.bs.modal', e => { if (isDeleting) e.preventDefault(); });
    document.getElementById('clientEditModal')?.addEventListener('hide.bs.modal', e => { if (isSaving) e.preventDefault(); });

    if (opensFirst !== null) document.addEventListener('DOMContentLoaded', () => openClientView(opensFirst));
}());
