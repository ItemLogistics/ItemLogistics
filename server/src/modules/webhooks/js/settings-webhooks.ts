// Settings > Modules > Webhooks (admins only): the table of the endpoints, a new one, a test message, and one that is changed,
// switched off or deleted (../panel.ts). The secret of an endpoint never comes here, only whether there is one.
// Loaded by the Settings page in that section only, while the module is on.

const hookPart = (name: string) => document.getElementById(`wh-${name}`)!;
const hookField = (name: 'url' | 'secret' | 'unsign') => hookPart(name) as HTMLInputElement;
const eventBoxes = () => [...document.querySelectorAll<HTMLInputElement>('.wh-event')];

// The endpoints as they were loaded last, the one the form changes (null: the form adds one), and the ticks of the form for
// adding while it changes one
let hookRows: WebhookRow[] = [], editedHook: WebhookRow | null = null, addTicks: boolean[] = [];

function webhookRow({ id, url, events, enabled, signed, lastStatus }: WebhookRow): string {
    const told = escHtml(events.replaceAll(',', ', ')), result = lastStatus === 'error' ? t('error') : lastStatus;
    const shield = `<span class="il-st il-st-ok"><i class="bi bi-shield-check" role="img" aria-label="${escHtml(t('Signed'))}"></i></span>`;
    const button = (click: string, icon: string, title: string, risk = '') =>
        `<button type="button" class="btn il-btn il-btn-quiet il-btn-sq${risk}" ${click} title="${escHtml(title)}"><i class="bi bi-${icon}" aria-hidden="true"></i></button>`;
    // On a small screen the columns that have no room stand below the address, and the buttons in two rows
    const off = `<div><span class="il-st"><i class="bi bi-pause-circle" aria-hidden="true"></i>${t('Disabled')}</span></div>`;
    return `<tr${enabled ? '' : ' class="il-set-off"'}>
        <td class="text-break">${escHtml(url)}${enabled ? '' : off}<small class="d-sm-none">${told}</small><small class="d-sm-none">${t('Signed')}${signed ? '' : `: ${t('no')}`}</small></td>
        <td class="d-none d-sm-table-cell">${told}</td>
        <td class="d-none d-sm-table-cell">${signed ? shield : t('no')}</td>
        <td>${result ? escHtml(result) : `<span class="text-muted">${t('never')}</span>`}</td>
        <td class="il-set-acts">${button(`onclick="editWebhook(${id})"`, 'pencil', t('Edit'))}`
        + button(`onclick="setWebhookEnabled(${id},${!enabled})"`, enabled ? 'pause-circle' : 'play-circle', enabled ? t('Disable') : t('Enable'))
        + `<br class="d-sm-none">${button(`onclick="testWebhook(${id})"`, 'send', t('Send test'))}${button(`onclick="deleteWebhook(${id})"`, 'trash', t('Delete'), ' il-btn-risk')}</td>
    </tr>`;
}

async function loadWebhooks(): Promise<void> {
    const show = (name: 'error' | 'empty', isShown: boolean) => hookPart(name).classList.toggle('d-none', !isShown);
    show('error', false);
    show('empty', false);
    hookPart('tbody').replaceChildren();
    try {
        const answer = await fetch('/api/webhooks');
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        hookRows = await answer.json() as WebhookRow[];
        hookPart('tbody').innerHTML = hookRows.map(webhookRow).join('');
        show('empty', hookRows.length === 0);
        // The endpoint in the form was deleted meanwhile
        if (editedHook !== null && !hookRows.some(({ id }) => id === editedHook!.id)) fillHookForm(null);
    } catch {
        hookPart('error').textContent = t('Could not load endpoints.');
        show('error', true);
    }
}

// ── The form: a new endpoint, or one that is changed ──
const toldEvents = (events: string) => events.split(',').map((name) => name.trim()).filter(Boolean);
const isAll = (events: string) => events.toLowerCase() === 'all';
const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

function fillHookForm(hook: WebhookRow | null): void {
    const boxes = eventBoxes(), told = hook && toldEvents(hook.events);
    if (editedHook === null) addTicks = boxes.map((box) => box.checked);
    boxes.forEach((box, i) => { box.checked = hook === null ? addTicks[i]! : isAll(hook.events) || told!.some((name) => isSame(name, box.value)); });
    editedHook = hook;
    hookPart('title').textContent = hook ? t('Edit endpoint') : t('Add endpoint');
    hookPart('save-text').textContent = hook ? t('Save') : t('Add');
    hookPart('save-icon').className = `bi bi-${hook ? 'check-lg' : 'plus-lg'}`;
    hookPart('cancel').classList.toggle('d-none', hook === null);
    hookPart('unsign-row').classList.toggle('d-none', !hook?.signed);
    hookPart('add-status').textContent = '';
    hookField('url').value = hook?.url ?? '';
    hookField('secret').value = '';
    hookField('secret').placeholder = hook?.signed ? t('Leave blank to keep current') : t('Leave blank for unsigned');
    hookField('secret').disabled = hookField('unsign').checked = false;
}

// The pencil of an endpoint in the list, which is drawn anew after each change; without it the address
function focusHook(id: number): void {
    (hookPart('tbody').querySelector<HTMLElement>(`[onclick="editWebhook(${id})"]`) ?? hookField('url')).focus();
}

function editWebhook(id: number | null): void {
    const before = editedHook, hook = hookRows.find((row) => row.id === id) ?? null;
    fillHookForm(hook);
    if (hook === null) {
        if (before !== null) focusHook(before.id);
        return;
    }
    hookPart('title').scrollIntoView({ block: 'center' });
    hookField('url').focus();
}

// The events to send. An endpoint that is told all stays so while every box is ticked, so that it is told what a later release or
// module adds; names that have no box now, as their module is off, stay.
function chosenEvents(): string {
    const boxes = eventBoxes(), ticked = boxes.filter((box) => box.checked).map((box) => box.value), was = editedHook?.events;
    if (was === undefined) return ticked.join();
    if (isAll(was)) return ticked.length === boxes.length ? 'all' : ticked.join();
    return [...ticked, ...toldEvents(was).filter((name) => !boxes.some((box) => isSame(name, box.value)))].join();
}

async function saveWebhook(): Promise<void> {
    const hook = editedHook, url = hookField('url').value.trim(), events = chosenEvents();
    const complain = (text: string) => { hookPart('add-status').innerHTML = text && `<span class="text-danger">${escHtml(text)}</span>`; };

    complain(!url ? t('Enter a URL.') : !events ? t('Pick at least one event.') : '');
    if (!url || !events) return;
    const secret = hookField('unsign').checked ? '' : hookField('secret').value.trim() || null;
    try {
        const answer = await fetch(`/api/webhooks${hook ? `/${hook.id}` : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, secret, events }) });
        if (!answer.ok) {
            const { error } = await answer.json().catch(() => ({})) as { error?: string };
            complain(error || (hook ? t('Save failed.') : t('Add failed.')));
            return;
        }
    } catch {
        complain(t('Network error.'));
        return;
    }
    // The form may hold another endpoint by now
    const isStill = editedHook === hook;
    if (isStill && hook === null) hookField('url').value = hookField('secret').value = '';
    if (isStill && hook !== null) {
        fillHookForm(null);
        hookPart('add-status').textContent = t('Saved.');
    }
    await loadWebhooks();
    if (isStill && hook !== null && editedHook === null) focusHook(hook.id);
}

hookField('unsign').addEventListener('change', () => {
    hookField('secret').disabled = hookField('unsign').checked;
    if (hookField('unsign').checked) hookField('secret').value = '';
});

// ── What a row can do ──
// Switched off, an endpoint loses the messages that wait for it, so that is asked first; switched on nothing is lost
async function setWebhookEnabled(id: number, enabled: boolean): Promise<void> {
    if (enabled || confirm(t('Disable this endpoint? Messages still waiting for it are dropped.')))
        await changeRow(`/api/webhooks/${id}`, hookPart('error'), loadWebhooks, { enabled });
}

async function testWebhook(id: number): Promise<void> {
    let said = t('Network error.'), isTold = false;
    try {
        const answer = await fetch(`/api/webhooks/${id}/test`, { method: 'POST' });
        const { ok, status, error } = await answer.json() as WebhookTested;
        said = ok ? t('Sent: HTTP {0}', status) : t('Failed: {0}', error || `HTTP ${status}`);
        isTold = true;
    } catch { /* no answer, or none of ours */ }
    alert(said);
    if (isTold) await loadWebhooks();
}

async function deleteWebhook(id: number): Promise<void> {
    if (confirm(t('Delete this endpoint?'))) await changeRow(`/api/webhooks/${id}/delete`, hookPart('error'), loadWebhooks);
}

void loadWebhooks();
