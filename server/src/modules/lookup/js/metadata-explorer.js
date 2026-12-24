// The window of /Inventory with the product data from the barcode lookup, for Admin and Manager.
// ── Metadata explorer ─────────────────────────────────────────────────────────
var _mdExplorerModal = null;
var _mdSourceLabels = { 'openlibrary': 'Open Library', 'upcitemdb': 'UPC Item DB', 'openfoodfacts': 'Open Food Facts' };

function openMetadataExplorer() {
    if (!_mdExplorerModal) _mdExplorerModal = new bootstrap.Modal(document.getElementById('metadataExplorerModal'));
    _mdExplorerModal.show();
    loadMetadataExplorer();
}

async function loadMetadataExplorer() {
    var loading = document.getElementById('md-explorer-loading');
    var empty   = document.getElementById('md-explorer-empty');
    var errEl   = document.getElementById('md-explorer-error');
    var wrap    = document.getElementById('md-explorer-table-wrap');
    loading.classList.remove('d-none');
    empty.classList.add('d-none');
    errEl.classList.add('d-none');
    wrap.classList.add('d-none');
    try {
        var res = await fetch('/api/metadata');
        if (!res.ok) throw new Error('Failed to load');
        var rows = await res.json();
        loading.classList.add('d-none');
        if (!rows.length) { empty.classList.remove('d-none'); return; }
        document.getElementById('md-explorer-tbody').innerHTML = rows.map(mdRowHtml).join('');
        wrap.classList.remove('d-none');
    } catch {
        loading.classList.add('d-none');
        errEl.textContent = t('Could not load metadata.');
        errEl.classList.remove('d-none');
    }
}

function mdRowHtml(r) {
    var label = _mdSourceLabels[r.source] || r.source;
    var img = r.imageUrl
        ? `<img src="${escHtml(r.imageUrl)}" alt="" style="width:36px;height:36px;object-fit:contain;border-radius:4px" onerror="this.style.display='none'">`
        : '<i class="bi bi-image text-muted opacity-50"></i>';
    var fetched = r.fetchedAt ? new Date(r.fetchedAt).toLocaleDateString(APP_LOCALE) : '-';
    return `<tr id="md-row-${r.id}">
        <td class="text-nowrap">
            <button type="button" class="btn il-btn il-btn-sq" title="${escHtml(t('Refresh from source'))}" aria-label="${escHtml(t('Refresh from source'))}" onclick="mdRefresh(this)" data-id="${r.id}"><i class="bi bi-arrow-clockwise"></i></button>
            <button type="button" class="btn il-btn il-btn-sq il-btn-risk" title="${escHtml(t('Delete'))}" aria-label="${escHtml(t('Delete'))}" onclick="mdDelete(this)" data-id="${r.id}" data-name="${escHtml(r.name || '')}"><i class="bi bi-trash"></i></button>
        </td>
        <td>${img}</td>
        <td class="text-muted small text-nowrap">${escHtml(r.barcode || '-')}</td>
        <td class="small text-nowrap">${escHtml(label)}</td>
        <td class="md-cell-name">${escHtml(r.name || '-')}</td>
        <td class="md-cell-brand small">${escHtml(r.brand || '-')}</td>
        <td class="md-cell-category small">${escHtml(r.category || '-')}</td>
        <td class="md-cell-size small">${escHtml(r.size || '-')}</td>
        <td class="md-cell-weight small">${escHtml(r.weight || '-')}</td>
        <td class="text-end">${r.linkedCount > 0 ? `<b>${r.linkedCount}</b>` : '<span class="text-muted">0</span>'}</td>
        <td class="text-muted small text-nowrap">${escHtml(fetched)}</td>
    </tr>`;
}

async function mdRefresh(btn) {
    var id = btn.dataset.id;
    var icon = btn.querySelector('i');
    btn.disabled = true;
    icon.classList.add('spin');
    try {
        var res = await fetch(`/api/metadata/${id}/refresh`, { method: 'POST' });
        var data = await res.json();
        if (data.success && data.item) {
            var tr = document.getElementById('md-row-' + id);
            if (tr) tr.outerHTML = mdRowHtml(data.item);
            showToast(t('Metadata refreshed.'));
        } else {
            showToast(data.error || t('No data returned from the source.'), 'danger');
            btn.disabled = false;
            icon.classList.remove('spin');
        }
    } catch {
        showToast(t('Refresh failed.'), 'danger');
        btn.disabled = false;
        icon.classList.remove('spin');
    }
}

// Two-step inline confirm so deletes never need a stacked modal.
function mdDelete(btn) {
    if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.classList.remove('il-btn-sq');
        btn.innerHTML = '<i class="bi bi-exclamation-triangle"></i>' + t('Confirm');
        btn.setAttribute('aria-label', t('Confirm'));    // it goes before the text of the button
        btn._resetTimer = setTimeout(function () { mdDeleteReset(btn); }, 4000);
        return;
    }
    clearTimeout(btn._resetTimer);
    mdDoDelete(btn);
}

function mdDeleteReset(btn) {
    btn.dataset.armed = '';
    btn.classList.add('il-btn-sq');
    btn.innerHTML = '<i class="bi bi-trash"></i>';
    btn.setAttribute('aria-label', t('Delete'));
}

async function mdDoDelete(btn) {
    var id = btn.dataset.id;
    btn.disabled = true;
    try {
        var res = await fetch(`/api/metadata/${id}/delete`, { method: 'POST' });
        var data = await res.json();
        if (data.success) {
            var tr = document.getElementById('md-row-' + id);
            if (tr) tr.remove();
            var msg = data.unlinked > 0 ? tn(data.unlinked, 'Deleted. Unlinked from {0} item.', 'Deleted. Unlinked from {0} items.') : t('Deleted.');
            showToast(msg);
            if (!document.querySelectorAll('#md-explorer-tbody tr').length) {
                document.getElementById('md-explorer-table-wrap').classList.add('d-none');
                document.getElementById('md-explorer-empty').classList.remove('d-none');
            }
        } else {
            showToast(data.error || t('Delete failed.'), 'danger');
            btn.disabled = false;
            mdDeleteReset(btn);
        }
    } catch {
        showToast(t('Delete failed.'), 'danger');
        btn.disabled = false;
        mdDeleteReset(btn);
    }
}
