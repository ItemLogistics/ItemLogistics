// Settings > Modules, the consumption forecast (admins only). Loaded while the module is on.
function modEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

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
            // In two weeks or less: the mark beside the number says so, too
            if (r.daysRemaining!=null && r.daysRemaining<=14) days = '<span class="il-st il-st-bad"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>'+days+'</span>';
            return '<tr>'+
                '<td>'+modEsc(r.name)+'</td>'+
                '<td class="text-end">'+r.quantity+'</td>'+
                '<td class="text-end">'+r.avgDailyUse.toLocaleString(APP_LOCALE,{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false})+'</td>'+
                '<td class="text-end">'+days+'</td>'+
                '<td>'+runout+'</td>'+
                '</tr>';
        }).join('');
    } catch { err.textContent=t('Could not load forecast.'); err.classList.remove('d-none'); }
}

document.addEventListener('DOMContentLoaded', loadForecast);
