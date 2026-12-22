// Settings > Modules, the sections with a table (admins only): the safety data sheets, the valuation and the consumption
// forecast. Loaded by the Settings page in these three sections only, while the module is on; each part fills the table
// its section has.
function modEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

// ── Safety data sheets ────────────────────────────────────────────────────────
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

// ── Cost and valuation ────────────────────────────────────────────────────────
function money(cur,n){ if(n==null||isNaN(n)) return '-'; return modEsc(cur) + Number(n).toLocaleString(APP_LOCALE,{minimumFractionDigits:2,maximumFractionDigits:2}); }
async function loadValuation() {
    var err=document.getElementById('val-error'), empty=document.getElementById('val-empty');
    var sum=document.getElementById('val-summary'), tbody=document.getElementById('val-tbody');
    err.classList.add('d-none'); empty.classList.add('d-none'); tbody.innerHTML=''; sum.innerHTML='';
    try {
        var res = await fetch('/api/cost/valuation');
        if (!res.ok) throw new Error();
        var d = await res.json();
        var cur = d.currency || '$';
        sum.innerHTML =
            '<div class="col-auto"><div class="text-muted small">'+t('Total value')+'</div><div class="fs-5 fw-semibold">'+money(cur,d.totalValue)+'</div></div>' +
            '<div class="col-auto"><div class="text-muted small">'+t('Book value (after depreciation)')+'</div><div class="fs-5 fw-semibold">'+money(cur,d.totalBookValue)+'</div></div>' +
            '<div class="col-auto"><div class="text-muted small">'+t('Items costed')+'</div><div class="fs-5 fw-semibold">'+d.itemsCosted+'</div></div>';
        if (!d.items.length) { empty.classList.remove('d-none'); return; }
        tbody.innerHTML = d.items.map(function(r){
            return '<tr>'+
                '<td>'+modEsc(r.name)+'</td>'+
                '<td>'+modEsc(r.category)+'</td>'+
                '<td class="text-end">'+r.quantity+'</td>'+
                '<td class="text-end">'+money(cur,r.unitCost)+'</td>'+
                '<td class="text-end">'+money(cur,r.lineValue)+'</td>'+
                '<td class="text-end">'+money(cur,r.bookValue)+'</td>'+
                '</tr>';
        }).join('');
    } catch { err.textContent=t('Could not load valuation.'); err.classList.remove('d-none'); }
}

// ── Consumption forecast ──────────────────────────────────────────────────────
async function loadForecast() {
    var err=document.getElementById('fc-error'), empty=document.getElementById('fc-empty'), tbody=document.getElementById('fc-tbody');
    err.classList.add('d-none'); empty.classList.add('d-none'); tbody.innerHTML='';
    try {
        var res = await fetch('/api/forecast');
        if (!res.ok) throw new Error();
        var rows = await res.json();
        if (!rows.length) { empty.classList.remove('d-none'); return; }
        tbody.innerHTML = rows.map(function(r){
            var days = r.daysRemaining==null ? '∞' : Math.round(r.daysRemaining);
            var runout = r.runOutDate ? new Date(r.runOutDate).toLocaleDateString(APP_LOCALE) : '<span class="text-muted">—</span>';
            var cls = (r.daysRemaining!=null && r.daysRemaining<=14) ? ' class="text-danger fw-semibold"' : '';
            return '<tr'+cls+'>'+
                '<td>'+modEsc(r.name)+'</td>'+
                '<td class="text-end">'+r.quantity+'</td>'+
                '<td class="text-end">'+r.avgDailyUse.toLocaleString(APP_LOCALE,{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false})+'</td>'+
                '<td class="text-end">'+days+'</td>'+
                '<td>'+runout+'</td>'+
                '</tr>';
        }).join('');
    } catch { err.textContent=t('Could not load forecast.'); err.classList.remove('d-none'); }
}

document.addEventListener('DOMContentLoaded', function () {
    if (document.getElementById('sds-table-tbody')) loadSdsTable();
    if (document.getElementById('val-tbody')) loadValuation();
    if (document.getElementById('fc-tbody')) loadForecast();
});
