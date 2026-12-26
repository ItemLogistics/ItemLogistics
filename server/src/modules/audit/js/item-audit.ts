// The tab "History" in the item window (server/wwwroot/js/inventory-detail.js): who changed what of this item, the newest first (#236).
// Only Admin and Manager have the tab, and the page loads this only while the module is on. The entries are read when the tab is opened,
// not with the item, and again once something was booked. An answer that comes after another item was opened is left out.
itemParts.push({ module: 'audit', view: setupViewAudit });

let _auditShown: number | null = null;    // the item whose entries are in the tab, or asked for; null: to be read when it is opened
let _auditReading = 0;
let _auditMore: number | null = null;     // the entry to go on behind; null while the entries are read
const AUDIT_LINES = 5;     // always in sight; the others are folded, as in the report

document.getElementById('view-tab-audit-btn')?.addEventListener('shown.bs.tab', () => { if (_auditShown === null) readAudit(); });

function setupViewAudit(s: ItemDetails) {
    const tab = document.getElementById('view-tab-audit-btn');
    if (!tab) return;
    const link = document.getElementById('audit-report') as HTMLAnchorElement | null;    // an admin's, while the reports are on
    if (link) link.href = `/Reports?tab=audit&item=${s.id}`;
    if (_auditShown !== s.id) { document.getElementById('audit-list')!.innerHTML = `<p class="text-muted">${t('Loading...')}</p>`; showAuditMore(null); }
    _auditShown = null;
    _auditReading++;    // what is on its way is from before
    if (tab.classList.contains('active')) readAudit();
}

function showAuditMore(more: number | null) {
    _auditMore = more;
    document.getElementById('audit-show-more')!.classList.toggle('d-none', more === null);
}

// before: the entries behind this one are added; without it the list begins anew
async function readAudit(before: number | null = null) {
    const id = _currentItemId, mine = ++_auditReading, list = document.getElementById('audit-list')!;
    if (id === null) return;
    _auditShown = id;
    _auditMore = null;    // until showAuditMore. The button stays as it is: a disabled one would lose the cursor
    let found: ItemAudit;
    try { found = await apiGet<ItemAudit>(`/api/inventory/item/${id}/audit${before === null ? '' : `?before=${before}`}`); }
    catch (message) {
        if (mine !== _auditReading || id !== _currentItemId) return;
        list.querySelector('.text-danger')?.remove();
        const said = `<p class="text-danger mt-2" role="alert">${esc(message)}</p>`;
        if (before === null) { list.innerHTML = said; showAuditMore(null); _auditShown = null; }    // read again when the tab is opened again
        else { list.insertAdjacentHTML('beforeend', said); showAuditMore(before); }
        return;
    }
    if (mine !== _auditReading || id !== _currentItemId) return;
    const rows = found.entries.map(auditRow).join('');
    list.querySelector('.text-danger')?.remove();
    if (found.newest) list.innerHTML = rows || (found.more === null ? `<p class="text-muted">${t('Nothing recorded yet.')}</p>` : '');
    else list.insertAdjacentHTML('beforeend', rows);
    showAuditMore(found.more);
    keepCursor();    // the button can be gone
}

function auditRow(e: ItemAuditEntry) {
    const lines = (texts: string[]) => texts.map(text => `<div>${esc(text)}</div>`).join(''), folded = e.changes.slice(AUDIT_LINES);
    return `<div class="il-out" data-entry="${e.id}">
        <div class="il-out-say"><p><b>${esc(e.action)}</b> <span>${esc(e.user ?? '—')}</span> <span class="text-muted">${esc(e.origin)}</span> <span class="text-muted">${window.fmtUtc(e.at, 'datetime')}</span></p></div>
        <div class="small text-break">${lines(e.changes.slice(0, AUDIT_LINES))}${folded.length ? `<details><summary class="text-muted">${t('... and {0} more', folded.length)}</summary>${lines(folded)}</details>` : ''}</div>
    </div>`;
}

window.showMoreAudit = function () { if (_auditMore !== null) readAudit(_auditMore); };
