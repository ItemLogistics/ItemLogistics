// Settings > Modules, the table of the safety data sheets (admins only). Loaded while the module is on.
function modEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

async function loadSdsTable() {
    var tbody = document.getElementById('sds-table-tbody');
    var err   = document.getElementById('sds-table-error');
    var empty = document.getElementById('sds-table-empty');
    err.classList.add('d-none');
    empty.classList.add('d-none');
    tbody.innerHTML = '';
    try {
        var res = await fetch('/api/sds');
        if (!res.ok) throw new Error();
        var rows = await res.json();
        if (!rows.length) { empty.classList.remove('d-none'); return; }
        tbody.innerHTML = rows.map(function (r) {
            var hazards = r.hazardStatements
                ? modEsc(r.hazardStatements).replace(/\n/g, '<br>')
                : '<span class="text-muted">—</span>';
            var link = r.sdsUrl
                ? ' <a href="' + modEsc(r.sdsUrl) + '" target="_blank" title="' + modEsc(t('Open in PubChem')) + '"><i class="bi bi-box-arrow-up-right"></i></a>'
                : '';
            var fetched = r.fetchedAt ? new Date(r.fetchedAt).toLocaleDateString(APP_LOCALE) : '';
            return '<tr>' +
                '<td>' + modEsc(r.itemName) + '</td>' +
                '<td>' + modEsc(r.chemicalName) + link + '</td>' +
                '<td>' + modEsc(r.casNumber || '—') + '</td>' +
                '<td>' + modEsc(r.signalWord ? t(r.signalWord) : '—') + '</td>' +
                '<td class="small">' + hazards + '</td>' +
                '<td>' + modEsc(r.source) + '</td>' +
                '<td class="text-end text-nowrap small text-muted">' + fetched + '</td>' +
                '<td class="text-end"><button class="btn btn-sm btn-outline-danger" onclick="deleteSds(' + r.id + ')" title="' + modEsc(t('Delete')) + '"><i class="bi bi-trash"></i></button></td>' +
                '</tr>';
        }).join('');
    } catch {
        err.textContent = t('Could not load safety data sheets.');
        err.classList.remove('d-none');
    }
}
async function deleteSds(id) {
    if (!confirm(t('Remove this safety data sheet?'))) return;
    try {
        var res = await fetch('/api/sds/' + id + '/delete', { method: 'POST' });
        if (res.ok) loadSdsTable();
    } catch {}
}

document.addEventListener('DOMContentLoaded', loadSdsTable);
