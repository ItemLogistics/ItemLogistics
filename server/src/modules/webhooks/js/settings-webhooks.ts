// Settings > Modules > Webhooks (admins only): the table of the endpoints, a new one, a test message and the deletion (../panel.ts).
// Loaded by the Settings page in that section only, while the module is on.

const hookPart = (name: string) => document.getElementById(`wh-${name}`)!;

function webhookRow({ id, url, events, signed, lastStatus }: WebhookRow): string {
    const told = escHtml(events.replaceAll(',', ', ')), result = lastStatus === 'error' ? t('error') : lastStatus;
    const shield = `<span class="il-st il-st-ok"><i class="bi bi-shield-check" role="img" aria-label="${escHtml(t('Signed'))}"></i></span>`;
    const button = (click: string, icon: string, title: string, risk = '') =>
        `<button type="button" class="btn il-btn il-btn-quiet il-btn-sq${risk}" ${click} title="${escHtml(title)}"><i class="bi bi-${icon}" aria-hidden="true"></i></button>`;
    // On a small screen the columns that have no room stand below the address
    return `<tr>
        <td class="text-break">${escHtml(url)}<small class="d-sm-none">${told}</small><small class="d-sm-none">${t('Signed')}${signed ? '' : `: ${t('no')}`}</small></td>
        <td class="d-none d-sm-table-cell">${told}</td>
        <td class="d-none d-sm-table-cell">${signed ? shield : t('no')}</td>
        <td>${result ? escHtml(result) : `<span class="text-muted">${t('never')}</span>`}</td>
        <td class="il-set-acts">${button(`onclick="testWebhook(${id})"`, 'send', t('Send test'))}${button(`onclick="deleteWebhook(${id})"`, 'trash', t('Delete'), ' il-btn-risk')}</td>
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
        const endpoints = await answer.json() as WebhookRow[];
        hookPart('tbody').innerHTML = endpoints.map(webhookRow).join('');
        show('empty', endpoints.length === 0);
    } catch {
        hookPart('error').textContent = t('Could not load endpoints.');
        show('error', true);
    }
}

async function addWebhook(): Promise<void> {
    const [url, secret] = [hookPart('url'), hookPart('secret')] as [HTMLInputElement, HTMLInputElement];
    const events = [...document.querySelectorAll<HTMLInputElement>('.wh-event')].filter((box) => box.checked).map((box) => box.value);
    const complain = (text: string) => { hookPart('add-status').innerHTML = text && `<span class="text-danger">${text}</span>`; };

    const address = url.value.trim();
    complain(!address ? t('Enter a URL.') : events.length === 0 ? t('Pick at least one event.') : '');
    if (!address || events.length === 0) return;
    try {
        const answer = await fetch('/api/webhooks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: address, secret: secret.value.trim() || null, events: events.join() }) });
        if (!answer.ok) {
            const { error } = await answer.json().catch(() => ({})) as { error?: string };
            complain(escHtml(error || t('Add failed.')));
            return;
        }
    } catch {
        complain(t('Network error.'));
        return;
    }
    url.value = secret.value = '';
    await loadWebhooks();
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
