// Settings > Modules, the valuation (admins only). Loaded while the module is on.
function modEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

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
            // On a small screen the columns that have no room stand below the name
            return '<tr>'+
                '<td>'+modEsc(r.name)+'<small class="d-sm-none">'+modEsc(r.category)+'</small><small class="d-sm-none">'+t('Unit Cost')+': '+money(cur,r.unitCost)+'</small></td>'+
                '<td class="d-none d-sm-table-cell">'+modEsc(r.category)+'</td>'+
                '<td class="text-end">'+r.quantity+'</td>'+
                '<td class="text-end d-none d-sm-table-cell">'+money(cur,r.unitCost)+'</td>'+
                '<td class="text-end">'+money(cur,r.lineValue)+'</td>'+
                '<td class="text-end">'+money(cur,r.bookValue)+'</td>'+
                '</tr>';
        }).join('');
    } catch { err.textContent=t('Could not load valuation.'); err.classList.remove('d-none'); }
}

document.addEventListener('DOMContentLoaded', loadValuation);
