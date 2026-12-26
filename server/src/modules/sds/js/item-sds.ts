// Safety data in the item window (inventory-detail) and the edit window (inventory-edit). The page loads it only while the module is
// on. The window for a new item uses sdsCardHtml too (inventory-add).
itemParts.push({ module: 'sds', view: showItemSheets, edit: editItemSheets });

let _shownSheets: SafetySheet[] = [];    // of the item in the item window

const sdsEl = (id: string) => document.getElementById(id)!;
const sdsName = () => document.getElementById('edit-sds-name') as HTMLInputElement;
const sdsNote = (text: string) => `<div class="text-muted small">${text}</div>`;

/** None also without an answer, or when the module was switched off since. */
async function readSheets(itemId: number | null): Promise<SafetySheet[]> {
    try {
        const answer = await fetch(`/api/sds/item/${itemId}`);
        return answer.ok ? await answer.json() as SafetySheet[] : [];
    } catch { return []; }
}

/** One sheet: its signal word and name, then a line for each thing it has. */
function sdsCardHtml(sheet: SafetySheet): string {
    const { signalWord, chemicalName, casNumber, pictograms, hazardStatements, precautionaryStatements, sdsUrl } = sheet;
    const line = (name: string, html: string | null, between = ' ') => (html ? `<div class="small mb-1"><span class="text-muted">${name}</span>${between}${html}</div>` : '');
    const statements = (text: string | null) => text && esc(text).split('\n').join('<br>');
    const look = /danger/i.test(signalWord ?? '') ? 'bg-danger' : 'bg-warning text-dark';
    return `<div class="border rounded p-2 mb-2">
        <div class="d-flex align-items-center mb-1">${signalWord ? `<span class="badge ${look} me-2">${esc(t(signalWord))}</span>` : ''}<strong>${esc(chemicalName)}</strong></div>
        ${line('CAS:', casNumber && esc(casNumber))}${line(t('Pictograms:'), pictograms && esc(pictograms.split(';').map(name => t(name.trim())).join('; ')))}
        ${line(t('Hazards:'), statements(hazardStatements), '<br>')}${line(t('Precautions:'), statements(precautionaryStatements), '<br>')}
        ${sdsUrl ? `<a class="btn btn-sm btn-outline-secondary mt-1" href="${esc(sdsUrl)}" target="_blank"><i class="bi bi-box-arrow-up-right me-1"></i>${t('Open in PubChem')}</a>` : ''}
    </div>`;
}
const sheetsHtml = (sheets: SafetySheet[], none: string) => sheets.map(sdsCardHtml).join('') || none;

// ── The item window ──

/** The tab and the line above the stock are there only for an item with a sheet. */
async function showItemSheets({ id }: ItemDetails): Promise<void> {
    const banner = sdsEl('modal-hazard-banner');
    const show = (sheets: SafetySheet[]) => {
        _shownSheets = sheets;
        sdsEl('modal-sds-block').classList.toggle('d-none', !sheets.length);
        setTabVisible('view-tab-safety', sheets.length > 0);
    };
    banner.classList.add('d-none');
    show([]);
    const sheets = await readSheets(id);
    if (!sheets.length || id !== _currentItemId) return;    // another item is open by now
    show(sheets);
    const signal = sheets.find(({ signalWord }) => signalWord)?.signalWord, pics = sheets.flatMap(({ pictograms }) => pictograms || []).join('; ');
    window.applySignalBadge(sdsEl('modal-sds-signal'), signal);
    const shown = window.renderPictograms(sdsEl('modal-sds-pictograms'), pics, 30);
    if (!signal && !shown) return;
    banner.innerHTML = (shown ? '<span class="d-flex gap-1"></span>' : '<i class="bi bi-exclamation-diamond il-st-warn"></i>') + (signal ? `<strong>${esc(t(signal))}</strong>` : '');
    if (shown) window.renderPictograms(banner.firstElementChild, pics, 24);
    banner.classList.remove('d-none');
}

function viewSds(): void {
    sdsEl('sds-info-body').innerHTML = sheetsHtml(_shownSheets, `<div class="text-muted">${t('No safety data attached.')}</div>`);
    bootstrap.Modal.getOrCreateInstance(sdsEl('sdsInfoModal')).show();
}

// ── The edit window ──

const showAttached = (sheets: SafetySheet[]) => { sdsEl('edit-sds-result').innerHTML = sheetsHtml(sheets, sdsNote(t('No SDS attached yet.'))); };

async function editItemSheets({ name }: EditedItem): Promise<void> {
    const itemId = _editItemId;
    setTabVisible('edit-tab-safety', true);
    sdsName().value = name;    // often the name to look up
    for (const id of ['edit-sds-status', 'edit-sds-result']) sdsEl(id).replaceChildren();
    const sheets = await readSheets(itemId);
    if (itemId === _editItemId) showAttached(sheets);
}

const saySds = (look: 'danger' | 'success' | 'warning' | 'muted', html: string, more = '') => { sdsEl('edit-sds-status').innerHTML = `<span class="text-${look}">${html}</span>${more}`; };

/** Asks PubChem for the name that is typed. The server attaches the sheet it finds to the item at once. */
async function lookupSds(): Promise<void> {
    const itemId = _editItemId, name = sdsName().value.trim(), button = document.getElementById('edit-sds-lookup-btn') as HTMLButtonElement;
    if (!name) { saySds('danger', t('Enter a chemical name first.')); return; }
    button.disabled = true;
    saySds('muted', `<span class="spinner-border spinner-border-sm me-1"></span>${t('Searching PubChem…')}`);
    try {
        const answer = await fetch(`/api/sds/lookup?itemId=${itemId}&name=${encodeURIComponent(name)}`, { method: 'POST' });
        const found = answer.ok ? await answer.json() as SafetyLookup : null;
        if (itemId === _editItemId) showLookup(found);    // else another item is in the window by now
    } catch {
        saySds('danger', t('Network error.'));
    }
    button.disabled = false;
}

function showLookup(found: SafetyLookup | null): void {
    if (!found) { saySds('danger', t('Lookup failed.')); return; }
    if (found.success) {
        saySds('success', `<i class="bi bi-check-lg me-1"></i>${t('Safety data attached.')}`);
        showAttached(found.sheets ?? []);
        return;
    }
    // The sheets shown below stay: nothing found replaces nothing
    const { error, suggestions = [] } = found, near = suggestions.map(name =>
        `<button type="button" class="btn btn-sm btn-outline-secondary me-1 mb-1" onclick="sdsSuggest(this.dataset.name)" data-name="${esc(name)}">${esc(name)}</button>`);
    // Switched off or no connection: the name was not the problem
    const isAsked = error !== t('This source is switched off.') && error !== t('Lookup failed: no connection.');
    saySds('warning', esc(error || t('No data found.')), near.length ? `<div class="mt-1"><span class="text-muted">${t('Did you mean:')}</span> ${near.join('')}</div>`
        : isAsked ? `<div class="text-muted small mt-1">${t('Try a chemical name (e.g. “sodium hypochlorite”) rather than a brand or product name.')}</div>` : '');
}

/** One of the names PubChem suggests: looked up in its place. */
function sdsSuggest(name: string): Promise<void> {
    sdsName().value = name;
    return lookupSds();
}
