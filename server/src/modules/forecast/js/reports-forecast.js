// Reports > Consumption Forecast: fills the table from /api/forecast. Loaded by server/src/modules/reports/view/page.ts
// on that tab only, while the forecast module is on.
function fcEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
(async function(){
    var err=document.getElementById('fc-error'), empty=document.getElementById('fc-empty'), tbody=document.getElementById('fc-tbody');
    try {
        var res=await fetch('/api/forecast'); if(!res.ok) throw new Error();
        var rows=await res.json();
        if(!rows.length){ empty.classList.remove('d-none'); return; }
        tbody.innerHTML=rows.map(function(r){
            var days=r.daysRemaining==null?'∞':Math.round(r.daysRemaining);
            var runout=r.runOutDate?new Date(r.runOutDate).toLocaleDateString(APP_LOCALE):'<span class="text-muted">-</span>';
            var soon=r.daysRemaining!=null&&r.daysRemaining<=14, cls=soon?' class="fw-semibold"':'';
            if(soon) days='<span class="il-st il-st-bad"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>'+days+'</span>';
            return '<tr'+cls+'><td>'+fcEsc(r.name)+'</td><td class="text-end">'+r.quantity+'</td><td class="text-end">'+Number(r.avgDailyUse.toFixed(2)).toLocaleString(APP_LOCALE,{minimumFractionDigits:2,useGrouping:false})+'</td><td class="text-end">'+days+'</td><td>'+runout+'</td></tr>';
        }).join('');
    } catch { err.textContent=t('Could not load forecast.'); err.classList.remove('d-none'); }
})();
