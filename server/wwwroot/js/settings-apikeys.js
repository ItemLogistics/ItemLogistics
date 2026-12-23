// Settings > Modules > Public API (admins only): the list of the keys, a new one, and the rotation, pause and deletion of a key.
// Loaded by the Settings page in that section only, while the module is on.
function akEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function akShowKey(title, key, note) {
    document.getElementById('ak-reveal-title').textContent = title;
    document.getElementById('ak-reveal-key').value = key;
    document.getElementById('ak-reveal-note').textContent = note || '';
    document.getElementById('ak-copy-label').textContent = t('Copy');
    document.getElementById('ak-reveal').classList.remove('d-none');
    document.getElementById('ak-reveal').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function copyApiKey() {
    var input = document.getElementById('ak-reveal-key');
    input.select();
    var done = function () { document.getElementById('ak-copy-label').textContent = t('Copied'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(input.value).then(done, function () { document.execCommand('copy'); done(); });
    else { document.execCommand('copy'); done(); }
}
async function loadApiKeys() {
    var err=document.getElementById('ak-error'), empty=document.getElementById('ak-empty'), tbody=document.getElementById('ak-tbody');
    err.classList.add('d-none'); empty.classList.add('d-none'); tbody.innerHTML='';
    try {
        var res = await fetch('/api/apikeys');
        if (!res.ok) throw new Error();
        var rows = await res.json();
        if (!rows.length) { empty.classList.remove('d-none'); return; }
        tbody.innerHTML = rows.map(function(k){
            var used = k.lastUsedAt ? akEsc(window.fmtUtc(k.lastUsedAt,'datetime')) : '<span class="text-muted">'+t('never')+'</span>';
            var status = k.enabled ? '<span class="badge text-bg-success">'+t('Active')+'</span>' : '<span class="badge text-bg-secondary">'+t('Disabled')+'</span>';
            if (k.graceActive) status += ' <span class="badge text-bg-warning" title="' + akEsc(t('The previous key still works until this time')) + '">' + t('Old key valid until {0}', akEsc(window.fmtUtc(k.graceExpiresAt,'datetime'))) + '</span>';
            var rotated = k.rotatedAt ? '<div class="text-muted" style="font-size:.75rem">' + t('Rotated {0}', akEsc(window.fmtUtc(k.rotatedAt,'date'))) + '</div>' : '';
            return '<tr>'+
                '<td class="fw-semibold">'+akEsc(k.name)+'</td>'+
                '<td><code>'+akEsc(k.prefix)+'&hellip;</code>'+rotated+'</td>'+
                '<td class="small">'+akEsc(window.fmtUtc(k.createdAt,'date'))+'</td>'+
                '<td class="small">'+used+'</td>'+
                '<td>'+status+'</td>'+
                '<td class="text-end text-nowrap">'+
                    '<button class="btn btn-sm btn-outline-secondary me-1" onclick="rotateApiKey('+k.id+')" title="'+akEsc(t('Rotate: issue a new key'))+'"><i class="bi bi-arrow-repeat"></i></button>'+
                    '<button class="btn btn-sm btn-outline-secondary me-1" onclick="setApiKeyEnabled('+k.id+','+(!k.enabled)+')" title="'+akEsc(k.enabled?t('Disable'):t('Enable'))+'"><i class="bi '+(k.enabled?'bi-pause-circle':'bi-play-circle')+'"></i></button>'+
                    '<button class="btn btn-sm btn-outline-danger" onclick="deleteApiKey('+k.id+')" title="'+akEsc(t('Delete'))+'"><i class="bi bi-trash"></i></button>'+
                '</td></tr>';
        }).join('');
    } catch { err.textContent=t('Could not load keys.'); err.classList.remove('d-none'); }
}
async function createApiKey() {
    var nameEl=document.getElementById('ak-name'), status=document.getElementById('ak-add-status');
    var name=nameEl.value.trim();
    if(!name){ status.innerHTML='<span class="text-danger">'+t('Enter a name.')+'</span>'; return; }
    status.innerHTML='';
    try {
        var res = await fetch('/api/apikeys', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name:name }) });
        var d = await res.json().catch(function(){return {};});
        if (res.ok) { nameEl.value=''; akShowKey(t('New key created: {0}', name), d.key, ''); loadApiKeys(); }
        else status.innerHTML='<span class="text-danger">'+akEsc(d.error||t('Create failed.'))+'</span>';
    } catch { status.innerHTML='<span class="text-danger">'+t('Network error.')+'</span>'; }
}
async function rotateApiKey(id) {
    var hours = prompt(t('Rotate this key?\n\nA new key will be issued. How many hours should the OLD key keep working so you can switch over? Enter 0 to cut it off immediately.'), '24');
    if (hours === null) return;
    var n = parseInt(hours, 10);
    if (isNaN(n) || n < 0) { alert(t('Enter a whole number of hours, 0 or more.')); return; }
    try {
        var res = await fetch('/api/apikeys/'+id+'/rotate', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ graceHours:n }) });
        var d = await res.json().catch(function(){return {};});
        if (!res.ok) { alert(d.error || t('Rotate failed.')); return; }
        akShowKey(t('Key rotated'), d.key, d.oldKeyValidUntil ? t('The old key keeps working until {0}.', window.fmtUtc(d.oldKeyValidUntil,'datetime')) : t('The old key stopped working immediately.'));
        loadApiKeys();
    } catch { alert(t('Network error.')); }
}
async function setApiKeyEnabled(id, enabled) {
    try {
        var r = await fetch('/api/apikeys/'+id+'/enabled', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ enabled:enabled }) });
        if (r.ok) loadApiKeys();
    } catch {}
}
async function deleteApiKey(id) {
    if (!confirm(t('Delete this key? Anything using it will stop working.'))) return;
    try { var r = await fetch('/api/apikeys/'+id+'/delete', { method:'POST' }); if (r.ok) loadApiKeys(); } catch {}
}
document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('ak-base').textContent = location.origin + '/api/v1';
    loadApiKeys();
});
