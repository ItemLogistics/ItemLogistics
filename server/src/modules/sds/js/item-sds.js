// Safety data in the item window (server/wwwroot/js/inventory-detail.js) and the edit window (inventory-edit.js beside it). The page
// loads it only while the module is on. The window for a new item uses sdsCardHtml too (inventory-add.js).
itemParts.push({ module: 'sds', view: setupViewSds, edit: setupEditSds });

let _currentSdsRows = [];

async function fetchItemSds(itemId) {
    try {
        const res = await fetch(`/api/sds/item/${itemId}`);
        if (!res.ok) return [];   // 404 when the module was switched off since
        return await res.json();
    } catch { return []; }
}

// Shared SDS card markup, used by the edit panel, the view modal and lookups.
function sdsCardHtml(s) {
    const signal = s.signalWord
        ? `<span class="badge ${/danger/i.test(s.signalWord) ? 'bg-danger' : 'bg-warning text-dark'} me-2">${esc(t(s.signalWord))}</span>`
        : '';
    const cas = s.casNumber
        ? `<div class="small mb-1"><span class="text-muted">CAS:</span> ${esc(s.casNumber)}</div>` : '';
    const pics = s.pictograms
        ? `<div class="small mb-1"><span class="text-muted">${t('Pictograms:')}</span> ${esc(s.pictograms.split(';').map(p => t(p.trim())).join('; '))}</div>` : '';
    const hazards = s.hazardStatements
        ? `<div class="small mb-1"><span class="text-muted">${t('Hazards:')}</span><br>${esc(s.hazardStatements).replace(/\n/g, '<br>')}</div>` : '';
    const precaution = s.precautionaryStatements
        ? `<div class="small mb-1"><span class="text-muted">${t('Precautions:')}</span><br>${esc(s.precautionaryStatements).replace(/\n/g, '<br>')}</div>` : '';
    const link = s.sdsUrl
        ? `<a href="${esc(s.sdsUrl)}" target="_blank" class="btn btn-sm btn-outline-secondary mt-1"><i class="bi bi-box-arrow-up-right me-1"></i>${t('Open in PubChem')}</a>` : '';
    return `<div class="border rounded p-2 mb-2">
        <div class="d-flex align-items-center mb-1">${signal}<strong>${esc(s.chemicalName)}</strong></div>
        ${cas}${pics}${hazards}${precaution}${link}
    </div>`;
}

// Edit panel: reveal the SDS section, prefill the chemical name, show any attached data.
function setupEditSds(item) {
    setTabVisible('edit-tab-safety', true);
    document.getElementById('edit-sds-name').value = item.name || '';
    document.getElementById('edit-sds-status').innerHTML = '';
    document.getElementById('edit-sds-result').innerHTML = '';
    fetchItemSds(_editItemId).then(renderEditSds);
}

function renderEditSds(rows) {
    const el = document.getElementById('edit-sds-result');
    if (!el) return;
    el.innerHTML = (rows && rows.length)
        ? rows.map(sdsCardHtml).join('')
        : `<div class="text-muted small">${t('No SDS attached yet.')}</div>`;
}

// Look up safety data from PubChem and attach it to the current item (persists immediately).
async function lookupSds() {
    const name   = (document.getElementById('edit-sds-name').value || '').trim();
    const status = document.getElementById('edit-sds-status');
    const btn    = document.getElementById('edit-sds-lookup-btn');
    if (!name) { status.innerHTML = `<span class="text-danger">${t('Enter a chemical name first.')}</span>`; return; }
    btn.disabled = true;
    status.innerHTML = `<span class="text-muted"><span class="spinner-border spinner-border-sm me-1"></span>${t('Searching PubChem…')}</span>`;
    try {
        const res = await fetch(`/api/sds/lookup?itemId=${_editItemId}&name=${encodeURIComponent(name)}`, { method: 'POST' });
        if (!res.ok) { status.innerHTML = `<span class="text-danger">${t('Lookup failed.')}</span>`; return; }
        const data = await res.json();
        if (!data.success) {
            // Switched off or no connection: the name was not the problem, and the item's sheets are still there
            const unasked = [t('This source is switched off.'), t('Lookup failed: no connection.')].includes(data.error);
            let html = `<span class="text-warning">${esc(data.error || t('No data found.'))}</span>`;
            if (data.suggestions && data.suggestions.length) {
                html += `<div class="mt-1"><span class="text-muted">${t('Did you mean:')}</span> ` +
                    data.suggestions.map(s =>
                        `<button type="button" class="btn btn-sm btn-outline-secondary me-1 mb-1" data-name="${esc(s)}" onclick="sdsSuggest(this.dataset.name)">${esc(s)}</button>`
                    ).join('') + '</div>';
            } else if (!unasked) {
                html += `<div class="text-muted small mt-1">${t('Try a chemical name (e.g. “sodium hypochlorite”) rather than a brand or product name.')}</div>`;
            }
            status.innerHTML = html;
            if (!unasked) renderEditSds([]);
            return;
        }
        status.innerHTML = `<span class="text-success"><i class="bi bi-check-lg me-1"></i>${t('Safety data attached.')}</span>`;
        renderEditSds(data.sheets);
    } catch {
        status.innerHTML = `<span class="text-danger">${t('Network error.')}</span>`;
    } finally {
        btn.disabled = false;
    }
}

// Apply a PubChem suggestion and re-run the lookup with the exact chemical name.
function sdsSuggest(name) {
    document.getElementById('edit-sds-name').value = name;
    lookupSds();
}

// View modal: the safety tab and the hazard line above the stock are there only when this item has data attached.
function setupViewSds(s) {
    const block = document.getElementById('modal-sds-block'), banner = document.getElementById('modal-hazard-banner');
    _currentSdsRows = [];
    block.classList.add('d-none');
    banner.classList.add('d-none');
    setTabVisible('view-tab-safety', false);
    fetchItemSds(s.id).then(rows => {
        if (s.id !== _currentItemId) return;    // another item is open by now
        _currentSdsRows = rows || [];
        const has = _currentSdsRows.length > 0;
        block.classList.toggle('d-none', !has);
        setTabVisible('view-tab-safety', has);
        if (!has) return;
        const signal = (_currentSdsRows.find(r => r.signalWord) || {}).signalWord;
        window.applySignalBadge(document.getElementById('modal-sds-signal'), signal);
        const pics = _currentSdsRows.map(r => r.pictograms || '').filter(Boolean).join('; ');
        const shown = window.renderPictograms(document.getElementById('modal-sds-pictograms'), pics, 30);
        if (!signal && !shown) return;
        banner.innerHTML = (shown ? '<span class="d-flex gap-1"></span>' : '<i class="bi bi-exclamation-diamond il-st-warn"></i>') + (signal ? `<strong>${esc(t(signal))}</strong>` : '');
        if (shown) window.renderPictograms(banner.firstChild, pics, 24);
        banner.classList.remove('d-none');
    });
}

function viewSds() {
    const body = document.getElementById('sds-info-body');
    body.innerHTML = (_currentSdsRows && _currentSdsRows.length)
        ? _currentSdsRows.map(sdsCardHtml).join('')
        : `<div class="text-muted">${t('No safety data attached.')}</div>`;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('sdsInfoModal')).show();
}
