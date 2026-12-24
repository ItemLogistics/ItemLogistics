// Settings > Modules > Webhooks (admins only): the list of the endpoints, a new one, the test and the deletion. Loaded by the
// Settings page in that section only, while the module is on.
function whEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
async function loadWebhooks() {
    var err=document.getElementById('wh-error'), empty=document.getElementById('wh-empty'), tbody=document.getElementById('wh-tbody');
    err.classList.add('d-none'); empty.classList.add('d-none'); tbody.innerHTML='';
    try {
        var res = await fetch('/api/webhooks');
        if (!res.ok) throw new Error();
        var rows = await res.json();
        if (!rows.length) { empty.classList.remove('d-none'); return; }
        tbody.innerHTML = rows.map(function(r){
            var last = r.lastStatus ? whEsc(r.lastStatus === 'error' ? t('error') : r.lastStatus) : '<span class="text-muted">'+t('never')+'</span>';
            var events = whEsc(r.events).replace(/,/g,', ');
            // On a small screen the columns that have no room stand below the address
            return '<tr>'+
                '<td class="text-break">'+whEsc(r.url)+
                    '<small class="d-sm-none">'+events+'</small><small class="d-sm-none">'+t('Signed')+(r.signed?'':': '+t('no'))+'</small></td>'+
                '<td class="d-none d-sm-table-cell">'+events+'</td>'+
                '<td class="d-none d-sm-table-cell">'+(r.signed?'<span class="il-st il-st-ok"><i class="bi bi-shield-check" role="img" aria-label="'+whEsc(t('Signed'))+'"></i></span>':t('no'))+'</td>'+
                '<td>'+last+'</td>'+
                '<td class="il-set-acts">'+
                    '<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="testWebhook('+r.id+')" title="'+whEsc(t('Send test'))+'"><i class="bi bi-send" aria-hidden="true"></i></button>'+
                    '<button type="button" class="btn il-btn il-btn-quiet il-btn-sq il-btn-risk" onclick="deleteWebhook('+r.id+')" title="'+whEsc(t('Delete'))+'"><i class="bi bi-trash" aria-hidden="true"></i></button>'+
                '</td></tr>';
        }).join('');
    } catch { err.textContent=t('Could not load endpoints.'); err.classList.remove('d-none'); }
}
async function addWebhook() {
    var url=document.getElementById('wh-url').value.trim();
    var secret=document.getElementById('wh-secret').value.trim();
    var status=document.getElementById('wh-add-status');
    var events=Array.from(document.querySelectorAll('.wh-event:checked')).map(function(c){return c.value;});
    if(!url){ status.innerHTML='<span class="text-danger">'+t('Enter a URL.')+'</span>'; return; }
    if(!events.length){ status.innerHTML='<span class="text-danger">'+t('Pick at least one event.')+'</span>'; return; }
    status.innerHTML='';
    try {
        var res = await fetch('/api/webhooks', { method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ url:url, secret:secret||null, events:events.join(',') }) });
        if (res.ok) { document.getElementById('wh-url').value=''; document.getElementById('wh-secret').value=''; loadWebhooks(); }
        else status.innerHTML='<span class="text-danger">'+t('Add failed.')+'</span>';
    } catch { status.innerHTML='<span class="text-danger">'+t('Network error.')+'</span>'; }
}
async function deleteWebhook(id){ if(!confirm(t('Delete this endpoint?')))return; try{ var r=await fetch('/api/webhooks/'+id+'/delete',{method:'POST'}); if(r.ok)loadWebhooks(); }catch{} }
async function testWebhook(id){ try{ var r=await fetch('/api/webhooks/'+id+'/test',{method:'POST'}); var d=await r.json(); alert(d.ok?t('Sent: HTTP {0}', d.status):t('Failed: {0}', d.error||('HTTP '+d.status))); loadWebhooks(); }catch{ alert(t('Network error.')); } }
document.addEventListener('DOMContentLoaded', loadWebhooks);
