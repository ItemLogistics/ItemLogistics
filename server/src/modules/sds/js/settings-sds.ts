// Settings > Modules > Safety Data Sheets (admins only): the table of all sheets, and the deletion of one (../panel.ts). Loaded by the
// Settings page in that section only, while the module is on.

const sheetPart = (name: 'tbody' | 'error' | 'empty') => document.getElementById(`sds-table-${name}`)!;

function sheetRow({ id, itemName, chemicalName, casNumber, signalWord, hazardStatements, source, sdsUrl, fetchedAt }: SafetySheet): string {
    const cas = `<span class="text-nowrap">${escHtml(casNumber || '—')}</span>`, signal = escHtml(signalWord ? t(signalWord) : '—');
    const hazards = hazardStatements ? escHtml(hazardStatements).replaceAll('\n', '<br>') : '<span class="text-muted">—</span>';
    const link = sdsUrl ? ` <a href="${escHtml(sdsUrl)}" target="_blank" title="${escHtml(t('Open in PubChem'))}"><i class="bi bi-box-arrow-up-right"></i></a>` : '';
    const from = escHtml(source), day = new Date(fetchedAt).toLocaleDateString(APP_LOCALE);
    const small = (until: 'sm' | 'lg', html: string) => `<small class="d-${until}-none">${html}</small>`;
    // On a small screen the columns that have no room stand below the chemical
    return `<tr>
        <td>${escHtml(itemName)}</td>
        <td>${escHtml(chemicalName)}${link}${small('sm', `CAS: ${cas}`)}${small('sm', `${escHtml(t('Signal'))}: ${signal}`)}${small('lg', from)}${small('lg', day)}</td>
        <td class="d-none d-sm-table-cell">${cas}</td>
        <td class="d-none d-sm-table-cell">${signal}</td>
        <td>${hazards}</td>
        <td class="d-none d-lg-table-cell">${from}</td>
        <td class="text-end text-nowrap d-none d-lg-table-cell">${day}</td>
        <td class="il-set-acts"><button type="button" class="btn il-btn il-btn-quiet il-btn-sq il-btn-risk" onclick="deleteSds(${id})" title="${escHtml(t('Delete'))}"><i class="bi bi-trash" aria-hidden="true"></i></button></td>
    </tr>`;
}

async function loadSdsTable(): Promise<void> {
    const show = (name: 'error' | 'empty', isShown: boolean) => sheetPart(name).classList.toggle('d-none', !isShown);
    show('error', false);
    show('empty', false);
    sheetPart('tbody').replaceChildren();
    try {
        const answer = await fetch('/api/sds');
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const sheets = await answer.json() as SafetySheet[];
        sheetPart('tbody').innerHTML = sheets.map(sheetRow).join('');
        show('empty', sheets.length === 0);
    } catch {
        sheetPart('error').textContent = t('Could not load safety data sheets.');
        show('error', true);
    }
}

async function deleteSds(id: number): Promise<void> {
    if (!confirm(t('Remove this safety data sheet?'))) return;
    const answer = await fetch(`/api/sds/${id}/delete`, { method: 'POST' }).catch(() => null);
    if (answer?.ok) await loadSdsTable();
}

void loadSdsTable();
