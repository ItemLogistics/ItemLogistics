// Kits on the Terminal. What is scanned and picked is in terminal.js, which comes after this file: here are only functions.

// Builds the kit panel: contents summary, big checkout/consume/restock buttons, and any
// kits currently out (with check-in). Members are never acted on individually here.
// While the kits module is off only the kits that are out are listed, to check them in.
function kitsOn() { return !!(window.modules && window.modules.kits); }

function renderKitTerminal(item) {
    var comps = item.components || [];
    var checkouts = item.activeKitCheckouts || [];
    var avail = item.availableQuantity;

    var members = comps.map(function (c) {
        var short = c.availableQuantity < c.perKitQuantity;
        return '<div class="d-flex justify-content-between border-bottom py-1">' +
            '<span>' + esc(c.name) + '</span>' +
            '<span class="' + (short ? 'text-danger fw-semibold' : 'text-muted') + '">' +
            t('{0} needed · {1} avail', c.perKitQuantity, c.availableQuantity) + '</span></div>';
    }).join('');

    var checkoutsHtml = checkouts.length ? '<div class="mt-3"><div class="fw-semibold fs-6 mb-1">' + t('Kits out') + '</div>' +
        checkouts.map(function (k) {
            return '<div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item">' +
                '<div><span class="fw-semibold">' + esc(k.checkedOutBy) + '</span>' +
                '<span class="text-muted ms-1">×' + k.quantity + '</span></div>' +
                '<button class="btn btn-success term-btn px-3" onclick="termKitCheckin(' + k.id + ')">' +
                '<i class="bi bi-box-arrow-in-down me-1"></i>' + t('Check In') + '</button></div>';
        }).join('') + '</div>' : '';

    $('term-kit').innerHTML =
        '<div id="term-kit-alert" class="alert d-none py-2 px-3 fs-6"></div>' +
        (kitsOn() ? '<div class="mb-2">' + (members || '<span class="text-muted">' + t('This kit has no items.') + '</span>') + '</div>' +
        '<div id="term-kit-client"><label class="form-label fs-6 fw-semibold mb-1">' + t('Borrower') + '</label>' +
        '<div class="position-relative mb-2"><input type="text" id="term-kit-by" class="form-control term-input" placeholder="' + esc(t('Search name…')) + '" autocomplete="off">' +
        '<input type="hidden" id="term-kit-client-id"><div id="term-kit-dd" class="client-list d-none"></div></div></div>' +
        (window.modules && window.modules.jobs
            ? '<input type="text" id="term-kit-job" class="form-control term-input mb-2" maxlength="50" placeholder="' + esc(t('Job number (optional)')) + '" aria-label="' + esc(t('Job number')) + '" autocomplete="off">'
            : '') +
        '<label class="form-label fs-6 fw-semibold mb-1">' + t('Number of kits') + '</label>' +
        '<div class="d-flex align-items-center gap-2 mb-2">' +
        '<div class="input-group" style="max-width:280px">' +
        '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep(\'term-kit-co-qty\',-1)">−</button>' +
        '<input type="number" id="term-kit-co-qty" class="form-control term-step-input" value="1" min="1">' +
        '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep(\'term-kit-co-qty\',1)">+</button>' +
        '</div></div>' +
        '<button class="btn btn-primary term-btn term-btn-lg w-100" onclick="termKitCheckout()" ' + (avail <= 0 ? 'disabled' : '') + '>' +
        '<i class="bi bi-box-arrow-up-right me-1"></i> <span id="term-kit-text" class="text-break"></span></button>' : '') +
        checkoutsHtml;
    if (kitsOn()) clientField($('term-kit-by'), $('term-kit-client-id'), $('term-kit-dd'), { scan: scanIntoField, failed: function (message) { kitAlert(item, message); } });
    showPicked();
}

function isShown(kit) { return !!currentItem && currentItem.id === kit.id; }

function kitAlert(kit, msg, type) {
    // The next item may have been scanned before the answer came
    if (!isShown(kit)) { showAlert(kit.name + ': ' + msg, type); return; }
    var el = $('term-kit-alert');
    el.className = 'alert py-2 px-3 fs-6 alert-' + (type || 'danger');
    fillAlert(el, msg);
}

// Shortages with their buttons. Names in `html` must be escaped.
function kitShortageAlert(html, type) {
    var el = $('term-kit-alert');
    el.className = 'alert py-2 px-3 fs-6 alert-' + type;
    el.innerHTML = html;
}

function kitShortageList(result) {
    return '<div class="fw-semibold mb-1">' + t('Some items are short:') + '</div><ul class="mb-0">' +
        (result.shortages || []).map(function (s) {
            return '<li>' + t('{0}: need {1}, {2} avail', esc(s.name), s.required, s.available) + '</li>';
        }).join('') + '</ul>';
}

// Runs a kit checkout/consume, surfacing the cancel / proceed-with-available choice on shortages.
function runKitAction(path, body, okMsg) {
    var kit = currentItem, client = picked.get(), before = unbooked, no = lookupNo;
    apiPost('/api/inventory/kit/' + path, body, $('term-kit').querySelector('.term-btn-lg'))
        .then(function (r) { return r.json(); })
        .then(function (result) {
            if (result.needsConfirmation) {
                if (isShown(kit)) unbooked = before;
                if (!isShown(kit) || picked.get() !== client) {
                    kitAlert(kit, t('Action failed.') + ' ' + t('Some items are short:') + ' ' + (result.shortages || []).map(function (s) {
                        return t('{0}: need {1}, {2} avail', s.name, s.required, s.available);
                    }).join('; '));
                    return;
                }
                if (!result.allowPartial) {
                    kitShortageAlert(kitShortageList(result) + '<div class="mt-1">' + t('This kit must be complete.') + '</div>', 'danger');
                    return;
                }
                kitShortageAlert(kitShortageList(result) +
                    '<div class="mt-2 d-flex gap-2">' +
                    '<button class="btn btn-warning" id="term-kit-partial">' + t('Use what\'s available') + '</button>' +
                    '<button class="btn btn-outline-secondary" onclick="$id(\'term-kit-alert\').classList.add(\'d-none\')">' + t('Cancel') + '</button>' +
                    '</div>', 'warning');
                $('term-kit-partial').onclick = function () {
                    if (picked.get() !== client) return;
                    body.allowPartialFallback = true;
                    apiPost('/api/inventory/kit/' + path, body, this)
                        .then(function () { showAlert(okMsg, 'success'); refresh(no); })
                        .catch(function (m) { kitAlert(kit, m || t('Action failed.')); });
                };
                return;
            }
            showAlert(okMsg, 'success');
            refresh(no);
        })
        .catch(function (m) { kitAlert(kit, m || t('Action failed.')); });
}

// Small helper so inline onclick can reach elements without polluting globals further.
window.$id = function (id) { return document.getElementById(id); };

window.termKitCheckout = function () {
    if (!currentItem) return;
    var client = picked.get();
    var by = client ? client.displayName : ($('term-kit-by').value || '').trim();
    var clientId = client ? client.id : parseInt($('term-kit-client-id').value) || null;
    var qty = parseInt($('term-kit-co-qty').value) || 1;
    if (!by) { kitAlert(currentItem, t('Enter a borrower name first.'), 'warning'); $('term-kit-by').focus(); return; }
    runKitAction('checkout', { kitId: currentItem.id, quantity: qty, checkedOutBy: by, clientId: clientId, jobNumber: jobNumberFrom('term-kit-job') }, t('Kit checked out to {0}.', by));
};

function doKitCheckin(kit, kitCheckoutId, usage) {
    var body = usage ? { kitCheckoutId: kitCheckoutId, usage: usage } : { kitCheckoutId: kitCheckoutId };
    var no = isShown(kit) ? lookupNo : -1;
    return (isShown(kit) ? apiPost : apiSend)('/api/inventory/kit/checkin', body)
        .then(function () { showAlert(t('Kit checked in.'), 'success'); refresh(no); })
        .catch(function (m) { kitAlert(kit, m || t('Check in failed.')); });
}

window.termKitCheckin = function (kitCheckoutId) {
    var kit = currentItem;
    if (!kit) return;
    // When reconciliation is on, ask how many consumables were used before checking in. The
    // meta endpoint returns enabled:false (or no lines) when there is nothing to reconcile.
    fetch('/api/inventory/kit/reconcile/meta/' + kitCheckoutId, { credentials: 'include' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (meta) {
            if (!meta || !meta.enabled || !(meta.lines || []).length) { doKitCheckin(kit, kitCheckoutId, null); return; }
            showKitReconcileModal(kit, kitCheckoutId, meta.mode || 'used', meta.lines);
        })
        .catch(function () { doKitCheckin(kit, kitCheckoutId, null); });
};

// Builds a touch-first modal listing each consumable with a big +/- stepper. The user counts up from zero, what got
// used or what came back unused (mode). A skipped count is made from the reports, so without them there is no Skip.
function showKitReconcileModal(kit, kitCheckoutId, mode, lines) {
    var existing = $('term-recon-modal');
    if (existing) existing.parentNode.removeChild(existing);

    var remainMode = (mode === 'remain'), canSkip = !(window.modules && window.modules.reports === false);
    var title = remainMode ? t('How many came back unused?') : t('How many did you use?');

    // Each consumable gets its own full-width stepper row. The name/allocated sit above the
    // stepper so the big touch buttons never crowd out the number field.
    var rows = lines.map(function (l) {
        return '<div class="border-bottom py-3" ' +
            'data-id="' + l.consumableItemId + '" data-alloc="' + l.allocatedQuantity + '">' +
            '<div class="d-flex justify-content-between align-items-baseline mb-2">' +
            '<span class="fw-semibold fs-5">' + esc(l.name) + '</span>' +
            '<span class="text-muted">' + t('{0} went out', l.allocatedQuantity) + '</span></div>' +
            '<div class="input-group">' +
            '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termReconStep(this,-1)">−</button>' +
            '<input type="number" class="form-control term-step-input term-recon-input" value="0" min="0" max="' + l.allocatedQuantity + '">' +
            '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termReconStep(this,1)">+</button>' +
            '</div></div>';
    }).join('');

    var html = '<div class="modal fade" id="term-recon-modal" tabindex="-1" aria-hidden="true">' +
        '<div class="modal-dialog modal-dialog-centered modal-lg"><div class="modal-content">' +
        '<div class="modal-header"><h5 class="modal-title fs-4">' + title + '</h5>' +
        '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="' + esc(t('Close')) + '"></button></div>' +
        '<div class="modal-body">' + rows + '</div>' +
        '<div class="modal-footer">' +
        (canSkip ? '<button type="button" class="btn btn-outline-secondary term-btn" id="term-recon-skip">' + t('Skip for now') + '</button>' : '') +
        '<button type="button" class="btn btn-primary term-btn" id="term-recon-confirm">' + esc(t('Confirm & check in')) + '</button>' +
        '</div></div></div></div>';

    var wrap = document.createElement('div');
    wrap.innerHTML = html;
    document.body.appendChild(wrap.firstChild);

    var el = $('term-recon-modal');
    var modal = bootstrap.Modal.getOrCreateInstance(el);
    el.addEventListener('hidden.bs.modal', function () { el.parentNode.removeChild(el); });

    $('term-recon-confirm').onclick = function () {
        var usage = Array.prototype.map.call(el.querySelectorAll('[data-id]'), function (row) {
            var alloc = parseInt(row.dataset.alloc, 10) || 0;
            var n = parseInt(row.querySelector('.term-recon-input').value, 10) || 0;
            n = Math.max(0, Math.min(alloc, n));
            return { consumableItemId: parseInt(row.dataset.id, 10), usedQuantity: remainMode ? (alloc - n) : n };
        });
        modal.hide();
        doKitCheckin(kit, kitCheckoutId, usage);
    };
    if (canSkip) $('term-recon-skip').onclick = function () { modal.hide(); doKitCheckin(kit, kitCheckoutId, null); };

    modal.show();
}

window.termReconStep = function (btn, delta) {
    var input = btn.parentElement.querySelector('.term-recon-input');
    var max = parseInt(input.max, 10);
    var v = (parseInt(input.value, 10) || 0) + delta;
    input.value = Math.max(0, isNaN(max) ? v : Math.min(max, v));
};
