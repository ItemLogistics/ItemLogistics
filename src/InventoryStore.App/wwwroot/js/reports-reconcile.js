// Reports > Kit Reconciliation: the window that books what came back of a kit checked in without a count. Loaded by
// server/src/modules/reports/view/page.ts on that tab only.
// Reconciling from the report always counts what remains (the kit is physically back).
var _recKitCheckoutId = null;
function recEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}

async function openReconcile(kitCheckoutId) {
    _recKitCheckoutId = kitCheckoutId;
    var err = document.getElementById('rec-error');
    var box = document.getElementById('rec-lines');
    err.classList.add('d-none');
    box.innerHTML = '<div class="text-muted small">' + t('Loading…') + '</div>';
    var modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('reconcileModal'));
    modal.show();
    try {
        var data = await apiGet('/api/inventory/kit/reconcile/meta/' + kitCheckoutId);
        var lines = data.lines || [];
        if (!lines.length) { box.innerHTML = '<div class="text-muted">' + t('No consumables to reconcile.') + '</div>'; return; }
        box.innerHTML = lines.map(function (l) {
            return '<div class="d-flex align-items-center justify-content-between mb-2" data-id="' + l.consumableItemId + '" data-alloc="' + l.allocatedQuantity + '">' +
                '<div><div class="fw-semibold">' + recEsc(l.name) + '</div>' +
                '<div class="text-muted small">' + t('{0} went out', l.allocatedQuantity) + '</div></div>' +
                '<div class="input-group input-group-sm" style="width:140px">' +
                '<button type="button" class="btn btn-outline-secondary" onclick="recStep(this,-1)">&minus;</button>' +
                '<input type="number" class="form-control text-center rec-input" value="0" min="0" max="' + l.allocatedQuantity + '" />' +
                '<button type="button" class="btn btn-outline-secondary" onclick="recStep(this,1)">+</button>' +
                '</div></div>';
        }).join('') + '<div class="form-text">' + t('Enter how many of each item came back unused.') + '</div>';
    } catch (msg) {
        // Signed out, the alert has the way back in; any other failure has one text
        fillAlert(err, msg === t('You have been signed out. Nothing was saved.') ? msg : t('Could not load the kit.'));
        err.classList.remove('d-none');
        box.innerHTML = '';
    }
}

function recStep(btn, delta) {
    var input = btn.parentElement.querySelector('.rec-input');
    var max = parseInt(input.max, 10);
    var v = (parseInt(input.value, 10) || 0) + delta;
    input.value = Math.max(0, Math.min(isNaN(max) ? v : max, v));
}

async function submitReconcile() {
    if (_recKitCheckoutId == null) return;
    var rows = document.querySelectorAll('#rec-lines [data-id]');
    var usage = Array.from(rows).map(function (row) {
        var alloc = parseInt(row.dataset.alloc, 10) || 0;
        var remain = parseInt(row.querySelector('.rec-input').value, 10) || 0;
        remain = Math.max(0, Math.min(alloc, remain));
        return { consumableItemId: parseInt(row.dataset.id, 10), usedQuantity: alloc - remain };
    });
    var btn = document.getElementById('rec-confirm');
    btn.disabled = true;
    try {
        await apiSend('/api/inventory/kit/reconcile', { kitCheckoutId: _recKitCheckoutId, usage: usage });
        location.reload();
    } catch (msg) {
        var err = document.getElementById('rec-error');
        fillAlert(err, msg || t('Could not reconcile.'));
        err.classList.remove('d-none');
        btn.disabled = false;
    }
}
