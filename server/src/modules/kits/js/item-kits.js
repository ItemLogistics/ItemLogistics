// Kits in the item window (server/wwwroot/js/inventory-detail.js) and the edit window (inventory-edit.js beside it): checking a
// kit out, marking it lost, the count at its check-in and changing what is in it. The page loads it only while the module is on.
// What is in a kit and its check-in are in the window itself, as a kit that is out can come back while the module is off.
itemParts.push({ module: 'kits', view: setupViewKit, edit: setupEditKit, lostButton: kitLostButton, checkOutPanel: kitCheckOutPanel,
    countDialog: showKitReconcileModal });

function kitLostButton(k) {
    return `<button class="btn btn-sm btn-outline-danger" onclick="handleKitLost(${k.id})"><i class="bi bi-x-circle me-1"></i>${t('Mark Lost')}</button>`;
}

function kitCheckOutPanel() {
    return `
        <div id="kit-shortage" class="alert alert-warning d-none"></div>
        <h6 class="fw-semibold mb-2">${t('Check Out Kit')}</h6>
        ${window.modules && window.modules.jobs ? `<div class="mb-2"><label class="form-label small mb-1" for="kit-co-job">${t('Job number')}</label>
            <input type="text" id="kit-co-job" class="form-control form-control-sm" maxlength="50" placeholder="${esc(t('Optional'))}" autocomplete="off"></div>` : ''}
        <div class="row g-2 mb-3 align-items-end">
            <div class="col"><label class="form-label small mb-1">${t('Borrower')}</label>
                <div class="position-relative"><input type="text" id="kit-co-by" class="form-control form-control-sm" placeholder="${esc(t('Search by name…'))}" autocomplete="off">
                <input type="hidden" id="kit-co-client-id"><div id="kit-co-dd" class="client-list d-none"></div></div></div>
            <div class="col-2"><label class="form-label small mb-1">${t('Kits')}</label>
                <input type="number" id="kit-co-qty" class="form-control form-control-sm" value="1" min="1"></div>
            <div class="col-auto"><button class="btn btn-sm btn-primary" onclick="handleKitCheckout()">
                <i class="bi bi-box-arrow-up-right me-1"></i>${t('Check Out')}</button></div>
        </div>
    `;
}

// The borrower field of the panel, which is made anew each time the kit is shown. A Viewer has no panel.
function setupViewKit(s) {
    if (s.itemType !== 'Kit' || !_canWrite) return;
    clientField(document.getElementById('kit-co-by'), document.getElementById('kit-co-client-id'), document.getElementById('kit-co-dd'),
        { failed: message => showAlert('modal-alert', message, 'danger') });
}

function kitShortageHtml(result) {
    const lines = (result.shortages || []).map(sh =>
        `<li>${t('{0}: need {1}, {2} available', esc(sh.name), sh.required, sh.available)}</li>`).join('');
    return `<div class="fw-semibold mb-1"><i class="bi bi-exclamation-triangle me-1"></i>${t('Some items are short')}</div>
        <ul class="mb-0 small">${lines}</ul>`;
}

// Runs a kit checkout/consume, handling the "needs confirmation" shortage flow. `path` is
// 'checkout' or 'consume'; `body` carries the kit id/qty (+ borrower for checkout).
async function runKitAction(path, body, successMsg) {
    const box = document.getElementById('kit-shortage');
    try {
        let result = await kitApiPost(path, body);
        if (result.needsConfirmation) {
            if (!result.allowPartial) {
                // Whole-only kit: block and explain. Cancel is the only way out.
                box.className = 'alert alert-danger';
                box.innerHTML = kitShortageHtml(result) +
                    `<div class="small mt-1">${t('This kit must be complete to proceed.')}</div>`;
                box.classList.remove('d-none');
                return;
            }
            // Partials allowed: offer to proceed with what's available.
            box.className = 'alert alert-warning';
            box.innerHTML = kitShortageHtml(result) +
                `<div class="mt-2 d-flex gap-2">
                    <button class="btn btn-sm btn-warning" id="kit-partial-go"><i class="bi bi-check2 me-1"></i>${t('Proceed with available')}</button>
                    <button class="btn btn-sm btn-outline-secondary" onclick="document.getElementById('kit-shortage').classList.add('d-none')">${t('Cancel')}</button>
                </div>`;
            box.classList.remove('d-none');
            document.getElementById('kit-partial-go').onclick = async () => {
                box.classList.add('d-none');
                try {
                    await kitApiPost(path, Object.assign({}, body, { allowPartialFallback: true }));
                    showAlert('modal-alert', successMsg, 'success');
                    _needsReload = true;
                    await refreshModal();
                } catch (msg) { showAlert('modal-alert', msg || t('Action failed.'), 'danger'); }
            };
            return;
        }
        box.classList.add('d-none');
        showAlert('modal-alert', successMsg, 'success');
        _needsReload = true;
        await refreshModal();
    } catch (msg) {
        showAlert('modal-alert', msg || t('Action failed.'), 'danger');
    }
}

window.handleKitCheckout = function () {
    const by  = (document.getElementById('kit-co-by').value || '').trim();
    const clientId = parseInt(document.getElementById('kit-co-client-id').value) || null;
    const qty = parseInt(document.getElementById('kit-co-qty').value) || 1;
    if (!by) { showAlert('modal-alert', t('Enter a borrower name first.'), 'warning'); return; }
    runKitAction('checkout', { kitId: _currentItemId, quantity: qty, checkedOutBy: by, clientId, jobNumber: jobNumberFrom('kit-co-job') }, t('Kit checked out.'));
};

window.handleKitLost = async function (kitCheckoutId) {
    try {
        await kitApiPost('lost', { kitCheckoutId });
        showAlert('modal-alert', t('Kit marked as lost.'), 'success');
        _needsReload = true;
        await refreshModal();
    } catch (msg) { showAlert('modal-alert', msg || t('Action failed.'), 'danger'); }
};

// Modal listing each consumable with a +/- stepper. The user counts up from zero. "used" mode
// counts what got used; "remain" mode counts what came back unused. Confirm reconciles inline;
// Skip checks in and flags the kit for the reconciliation report, so without the reports nothing can be skipped.
function showKitReconcileModal(kitCheckoutId, mode, lines) {
    const existing = document.getElementById('kit-recon-modal');
    if (existing) existing.parentNode.removeChild(existing);

    const remainMode = (mode === 'remain');
    const title = remainMode ? t('How many came back unused?') : t('How many did you use?');

    const rows = lines.map(l =>
        `<div class="d-flex align-items-center justify-content-between border-bottom py-2" data-id="${l.consumableItemId}" data-alloc="${l.allocatedQuantity}">
            <div class="me-2"><div class="fw-semibold">${esc(l.name)}</div>
            <div class="text-muted small">${t('{0} went out', l.allocatedQuantity)}</div></div>
            <div class="input-group input-group-sm" style="width:150px">
                <button class="btn btn-outline-secondary" type="button" onclick="kitReconStep(this,-1)">&minus;</button>
                <input type="number" class="form-control text-center kit-recon-input" value="0" min="0" max="${l.allocatedQuantity}">
                <button class="btn btn-outline-secondary" type="button" onclick="kitReconStep(this,1)">+</button>
            </div></div>`).join('');

    const html =
        `<div class="modal fade" id="kit-recon-modal" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
                <div class="modal-header"><h5 class="modal-title">${title}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${esc(t('Close'))}"></button></div>
                <div class="modal-body">${rows}</div>
                <div class="modal-footer">
                    ${window.modules?.reports === false ? '' : `<button type="button" class="btn btn-outline-secondary" id="kit-recon-skip">${t('Skip for now')}</button>`}
                    <button type="button" class="btn btn-primary" id="kit-recon-confirm">${esc(t('Confirm & check in'))}</button>
                </div></div></div></div>`;

    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    document.body.appendChild(wrap.firstChild);

    const el = document.getElementById('kit-recon-modal');
    const modal = bootstrap.Modal.getOrCreateInstance(el);
    el.addEventListener('hidden.bs.modal', () => el.parentNode.removeChild(el));

    document.getElementById('kit-recon-confirm').onclick = () => {
        const usage = Array.from(el.querySelectorAll('[data-id]')).map(row => {
            const alloc = parseInt(row.dataset.alloc, 10) || 0;
            let n = parseInt(row.querySelector('.kit-recon-input').value, 10) || 0;
            n = Math.max(0, Math.min(alloc, n));
            return { consumableItemId: parseInt(row.dataset.id, 10), usedQuantity: remainMode ? (alloc - n) : n };
        });
        modal.hide();
        doKitCheckin(kitCheckoutId, usage);
    };
    document.getElementById('kit-recon-skip')?.addEventListener('click', () => { modal.hide(); doKitCheckin(kitCheckoutId, null); });

    modal.show();
}

window.kitReconStep = function (btn, delta) {
    const input = btn.parentElement.querySelector('.kit-recon-input');
    const max = parseInt(input.max, 10);
    let v = (parseInt(input.value, 10) || 0) + delta;
    input.value = Math.max(0, isNaN(max) ? v : Math.min(max, v));
};

// The window fills the box "Allow checking out / using a partial kit" itself, as saving sends it in any case.
function setupEditKit(item) {
    const isKit = item.itemType === 'Kit';
    document.getElementById('edit-kit-block').classList.toggle('d-none', !isKit);
    if (!isKit) return;
    document.getElementById('edit-kit-search').value = '';
    hideKitDd();
    renderKitMembers(item.components || []);
}

function kitMemberTypeBadge(type) {
    // type may arrive as a string ('Reusable') from the edit payload or a number from search.
    const reusable = type === 'Reusable' || type === 1;
    return reusable
        ? `<span class="badge bg-info">${t('Reusable')}</span>`
        : `<span class="badge bg-secondary">${t('Consumable')}</span>`;
}

function renderKitMembers(components) {
    const el = document.getElementById('edit-kit-members');
    if (!components.length) {
        el.innerHTML = `<div class="text-muted">${t('No items yet. Search above to add some.')}</div>`;
        return;
    }
    el.innerHTML = components.map(c => `
        <div class="d-flex align-items-center gap-2 border rounded p-2 mb-1">
            <span class="flex-grow-1">${esc(c.name)} ${kitMemberTypeBadge(c.itemType)}</span>
            <input type="number" class="form-control form-control-sm" style="width:72px" value="${c.perKitQuantity}" min="1"
                   onchange="changeKitMemberQty(${c.componentItemId}, this.value)">
            <span class="text-muted small">${t('per kit')}</span>
            <button class="btn btn-sm btn-outline-danger" title="${esc(t('Remove'))}" onclick="removeKitMember(${c.componentItemId})"><i class="bi bi-x"></i></button>
        </div>`).join('');
}

async function refreshKitMembers() {
    // Without an answer the current list stays
    const kit = await kitApiGet(_editItemId + '/components').catch(() => null);
    if (kit) renderKitMembers(kit.components);
}

// Changes the kit in the edit window and shows its members again, also when refused: another window may have changed them.
async function changeKit(path, member, failed) {
    try { await kitApiPost(path, { kitId: _editItemId, ...member }); }
    catch (msg) { showEditAlert(msg || failed, 'danger'); }
    await refreshKitMembers();
}

var _kitSearchTimer = null;
window.onKitSearchInput = function () {
    clearTimeout(_kitSearchTimer);
    const q = (document.getElementById('edit-kit-search').value || '').trim();
    if (q.length < 2) { hideKitDd(); return; }
    _kitSearchTimer = setTimeout(function () {
        fetch('/api/inventory/search?q=' + encodeURIComponent(q), { credentials: 'include' })
            .then(r => r.json())
            .then(rows => showKitDd(rows || []))
            .catch(() => hideKitDd());
    }, 200);
};

function showKitDd(rows) {
    // Exclude kits (itemType 2) and the kit being edited; a kit can't contain another kit or itself.
    const candidates = rows.filter(r => r.itemType !== 2 && r.id !== _editItemId);
    const dd = document.getElementById('edit-kit-dd');
    if (!candidates.length) { hideKitDd(); return; }
    dd.innerHTML = candidates.map(r =>
        `<div class="px-2 py-1" style="cursor:pointer"
              onmousedown="addKitMember(${r.id})"
              onmouseover="this.classList.add('bg-body-secondary')" onmouseout="this.classList.remove('bg-body-secondary')">
            ${esc(r.name)} <span class="text-muted ms-1">${esc(r.sku || r.sKU || '')}</span>
        </div>`).join('');
    dd.classList.remove('d-none');
}

function hideKitDd() {
    const dd = document.getElementById('edit-kit-dd');
    if (dd) dd.classList.add('d-none');
}

window.addKitMember = async function (componentItemId) {
    hideKitDd();
    document.getElementById('edit-kit-search').value = '';
    await changeKit('link', { componentItemId, quantity: 1 }, t('Could not add item to kit.'));
};

window.removeKitMember = componentItemId => changeKit('unlink', { componentItemId }, t('Could not remove item.'));

window.changeKitMemberQty = (componentItemId, value) =>
    changeKit('quantity', { componentItemId, quantity: Math.max(1, parseInt(value) || 1) }, t('Could not update quantity.'));
