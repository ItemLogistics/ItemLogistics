// Settings > Modules > Public API (admins only): the table of the keys, a new one, and a key that is rotated, paused or deleted
// (../panel.ts). A key is shown once, right after it was made. Loaded by the Settings page in that section only, while the module is on.

const apiKeyPart = (name: string) => document.getElementById(`ak-${name}`)!;

// ── The table ──
function apiKeyRow(key: ApiKeyRow): string {
    const date = (at: string | null) => escHtml(fmtUtc(at, 'date')), time = (at: string | null) => escHtml(fmtUtc(at, 'datetime'));
    const state = (look: string, icon: string, text: string, title = '') =>
        `<span class="il-st${look}"${title && ` title="${escHtml(title)}"`}><i class="bi bi-${icon}" aria-hidden="true"></i>${text}</span>`;
    const button = (click: string, icon: string, title: string, risk = '') =>
        `<button type="button" class="btn il-btn il-btn-quiet il-btn-sq${risk}" ${click} title="${escHtml(title)}"><i class="bi bi-${icon}" aria-hidden="true"></i></button>`;

    const start = `<code>${escHtml(key.prefix)}&hellip;</code>${key.rotatedAt ? `<small>${t('Rotated {0}', date(key.rotatedAt))}</small>` : ''}`;
    const used = key.lastUsedAt ? time(key.lastUsedAt) : `<span class="text-muted">${t('never')}</span>`;
    const states = [key.enabled ? state(' il-st-ok', 'check-circle', t('Active')) : state('', 'pause-circle', t('Disabled'))];
    if (key.graceActive) states.push(state(' il-st-warn', 'clock-history', t('Old key valid until {0}', time(key.graceExpiresAt)), t('The previous key still works until this time')));
    // On a small screen the columns that have no room stand below the name
    return `<tr>
        <td><span class="fw-semibold">${escHtml(key.name)}</span><div class="d-sm-none">${start}</div>`
        + `<small class="d-md-none">${t('Created')}: ${date(key.createdAt)}</small><small class="d-md-none">${t('Last used')}: ${used}</small></td>
        <td class="d-none d-sm-table-cell">${start}</td>
        <td class="d-none d-md-table-cell">${date(key.createdAt)}</td>
        <td class="d-none d-md-table-cell">${used}</td>
        <td>${states.join(' ')}</td>
        <td class="il-set-acts">${button(`onclick="rotateApiKey(${key.id})"`, 'arrow-repeat', t('Rotate: issue a new key'))}`
        + button(`onclick="setApiKeyEnabled(${key.id},${!key.enabled})"`, key.enabled ? 'pause-circle' : 'play-circle', key.enabled ? t('Disable') : t('Enable'))
        + `${button(`onclick="deleteApiKey(${key.id})"`, 'trash', t('Delete'), ' il-btn-risk')}</td>
    </tr>`;
}

async function loadApiKeys(): Promise<void> {
    const show = (name: 'error' | 'empty', isShown: boolean) => apiKeyPart(name).classList.toggle('d-none', !isShown);
    show('error', false);
    show('empty', false);
    apiKeyPart('tbody').replaceChildren();
    try {
        const answer = await fetch('/api/apikeys');
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const keys = await answer.json() as ApiKeyRow[];
        apiKeyPart('tbody').innerHTML = keys.map(apiKeyRow).join('');
        show('empty', keys.length === 0);
    } catch {
        apiKeyPart('error').textContent = t('Could not load keys.');
        show('error', true);
    }
}

const postApiKey = (path: string, body?: object) => fetch(`/api/apikeys${path}`,
    body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method: 'POST' });

// ── A key that is new: made or rotated ──
// The answer, or the sentence why there is no new key: that of the server, else the one for this
async function newApiKey(path: string, body: object, refused: string): Promise<ApiKeyMade | string> {
    try {
        const answer = await postApiKey(path, body), said = await answer.json().catch(() => ({})) as ApiKeyMade & { error?: string };
        return answer.ok ? said : said.error || refused;
    } catch {
        return t('Network error.');
    }
}

function showApiKey(title: string, key: string, note: string): void {
    apiKeyPart('reveal-title').textContent = title;
    (apiKeyPart('reveal-key') as HTMLInputElement).value = key;
    apiKeyPart('reveal-note').textContent = note;
    apiKeyPart('copy-label').textContent = t('Copy');
    apiKeyPart('reveal').classList.remove('d-none');
    apiKeyPart('reveal').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function copyApiKey(): Promise<void> {
    const shown = apiKeyPart('reveal-key') as HTMLInputElement;
    shown.select();
    // A page without https has no clipboard, and the browser may refuse it: then the command that copies what is selected
    try { await navigator.clipboard.writeText(shown.value); } catch { document.execCommand('copy'); }
    apiKeyPart('copy-label').textContent = t('Copied');
}

async function createApiKey(): Promise<void> {
    const field = apiKeyPart('name') as HTMLInputElement, name = field.value.trim();
    const complain = (text: string) => { apiKeyPart('add-status').innerHTML = text && `<span class="text-danger">${escHtml(text)}</span>`; };
    complain(name ? '' : t('Enter a name.'));
    if (!name) return;
    const made = await newApiKey('', { name }, t('Create failed.'));
    if (typeof made === 'string') { complain(made); return; }
    field.value = '';
    showApiKey(t('New key created: {0}', name), made.key, '');
    await loadApiKeys();
}

async function rotateApiKey(id: number): Promise<void> {
    const typed = prompt(t('Rotate this key?\n\nA new key will be issued. How many hours should the OLD key keep working so you can switch over? Enter 0 to cut it off immediately.'), '24');
    if (typed === null) return;
    const graceHours = parseInt(typed, 10);
    if (!(graceHours >= 0)) { alert(t('Enter a whole number of hours, 0 or more.')); return; }
    const made = await newApiKey(`/${id}/rotate`, { graceHours }, t('Rotate failed.'));
    if (typeof made === 'string') { alert(made); return; }
    const until = made.oldKeyValidUntil;
    showApiKey(t('Key rotated'), made.key, until ? t('The old key keeps working until {0}.', fmtUtc(until, 'datetime')) : t('The old key stopped working immediately.'));
    await loadApiKeys();
}

// ── Paused, switched on again, deleted: when it did not work, the table stays as it is ──
async function changeApiKey(path: string, body?: object): Promise<void> {
    const answer = await postApiKey(path, body).catch(() => null);
    if (answer?.ok) await loadApiKeys();
}

async function setApiKeyEnabled(id: number, enabled: boolean): Promise<void> {
    await changeApiKey(`/${id}/enabled`, { enabled });
}

async function deleteApiKey(id: number): Promise<void> {
    if (confirm(t('Delete this key? Anything using it will stop working.'))) await changeApiKey(`/${id}/delete`);
}

apiKeyPart('base').textContent = `${location.origin}/api/v1`;
void loadApiKeys();
