// The barcode lookup window of the item and scan windows: asks /api/barcode-lookup for a barcode and fills in the
// product that is chosen. openUpcLookup, applyUpcMatch and _upcEsc are used by scanner-add.js and the add and edit windows.
// Loaded by the layout for signed-in visitors, after the lookup window and the safety data sheet window.
var _upcLookupConfig = null;
var _upcResults = [];
// The number of the latest lookup: an answer of an earlier one that comes late is dropped
var _upcLookupSeq = 0;
var _upcSourceLabels = { 'openlibrary': 'Open Library', 'upcitemdb': 'UPC Item DB', 'openfoodfacts': 'Open Food Facts' };

// The third and fourth argument mean nothing any more: the add and edit windows pass null for them
function openUpcLookup(skuInputId, nameInputId, _unused1, _unused2, badgeId, metadataIdInputId) {
    var sku = (document.getElementById(skuInputId)?.value || '').trim();
    if (!sku) {
        var toast = document.createElement('div');
        toast.className = 'position-fixed bottom-0 end-0 p-3';
        toast.style.zIndex = '9999';
        toast.innerHTML = '<div class="toast show align-items-center text-bg-warning border-0"><div class="d-flex"><div class="toast-body">' + t('Please enter or scan a barcode first.') + '</div><button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="this.closest(\'.position-fixed\').remove()"></button></div></div>';
        document.body.appendChild(toast);
        setTimeout(function() { toast.remove(); }, 3000);
        return;
    }
    _upcLookupConfig = { skuInputId: skuInputId, nameInputId: nameInputId, badgeId: badgeId || null, metadataIdInputId: metadataIdInputId || null, barcode: sku };
    _upcResults = [];
    // Another barcode than the one the chosen product was found with: that product is not the one looked for
    var chosen = metadataIdInputId && document.getElementById(metadataIdInputId);
    if (chosen && chosen.value && chosen.dataset.barcode !== sku) {
        chosen.value = '';
        document.getElementById(badgeId)?.classList.add('d-none');
    }
    var seq = ++_upcLookupSeq;

    var spinner  = document.getElementById('upc-lookup-spinner');
    var empty    = document.getElementById('upc-lookup-empty');
    var resultsEl = document.getElementById('upc-lookup-results');
    spinner.classList.remove('d-none');
    empty.classList.add('d-none');
    resultsEl.innerHTML = '';

    bootstrap.Modal.getOrCreateInstance(document.getElementById('upcLookupModal')).show();

    fetch('/api/barcode-lookup?barcode=' + encodeURIComponent(sku), { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function(data) {
            if (seq !== _upcLookupSeq) return;
            spinner.classList.add('d-none');
            // Every source asked failed to connect: the server says so in the visitor's language
            if (data && data.success === false && data.error) {
                var warning = document.createElement('div');
                warning.className = 'alert alert-warning';
                warning.textContent = String(data.error);
                resultsEl.replaceChildren(warning);
                return;
            }
            _upcResults = data || [];
            if (!_upcResults.length) { empty.classList.remove('d-none'); return; }
            resultsEl.innerHTML = _upcResults.map(function(r, i) {
                var label = _upcSourceLabels[r.source] || r.source;
                var imgHtml = r.imageUrl
                    ? '<img src="' + _upcEsc(r.imageUrl) + '" class="upc-result-img" alt="" onerror="this.style.display=\'none\'">'
                    : '<div class="upc-result-img-placeholder"><i class="bi bi-image opacity-25" style="font-size:2rem"></i></div>';
                var desc = r.description ? r.description.substring(0, 200) + (r.description.length > 200 ? '...' : '') : '';
                return '<div class="card mb-2"><div class="card-body d-flex gap-3 align-items-start p-3">' +
                    imgHtml +
                    '<div class="flex-grow-1 min-w-0">' +
                    '<div class="d-flex align-items-center gap-2 mb-1 flex-wrap">' +
                    '<strong>' + _upcEsc(r.name) + '</strong>' +
                    '<span class="text-muted">' + _upcEsc(label) + '</span>' +
                    '</div>' +
                    (r.brand ? '<div class="text-muted small">' + t('Brand: {0}', _upcEsc(r.brand)) + '</div>' : '') +
                    (r.category ? '<div class="text-muted small">' + t('Category: {0}', _upcEsc(r.category)) + '</div>' : '') +
                    (r.size ? '<div class="text-muted small">' + t('Size: {0}', _upcEsc(r.size)) + '</div>' : '') +
                    (r.weight ? '<div class="text-muted small">' + t('Weight: {0}', _upcEsc(r.weight)) + '</div>' : '') +
                    (desc ? '<div class="text-muted small mt-1" style="max-height:60px;overflow:hidden">' + _upcEsc(desc) + '</div>' : '') +
                    '</div>' +
                    '<button type="button" class="btn il-btn flex-shrink-0 align-self-center" onclick="applyUpcMatch(' + i + ')">' + t('Use This') + '</button>' +
                    '</div></div>';
            }).join('');
        })
        .catch(function() {
            if (seq !== _upcLookupSeq) return;
            spinner.classList.add('d-none');
            resultsEl.innerHTML = '<div class="alert alert-danger">' + t('Lookup failed. Please try again.') + '</div>';
        });
}

function applyUpcMatch(idx) {
    var r = _upcResults[idx];
    if (!r || !_upcLookupConfig) return;
    var c = _upcLookupConfig;

    var nameEl = document.getElementById(c.nameInputId);
    if (nameEl) nameEl.value = r.name;

    // Record the chosen product so it can be linked to the item on save,
    // and surface a confirmation badge.
    if (c.metadataIdInputId) {
        var midEl = document.getElementById(c.metadataIdInputId);
        if (midEl) { midEl.value = r.id || ''; midEl.dataset.barcode = c.barcode; }
    }
    if (c.badgeId) {
        var badgeEl = document.getElementById(c.badgeId);
        if (badgeEl) badgeEl.classList.remove('d-none');
    }

    bootstrap.Modal.getInstance(document.getElementById('upcLookupModal'))?.hide();

    // If called from quick-add form lookup
    if (c.nameInputId === 'scanner-lookup-name') {
        var qaName = document.getElementById('qa-name');
        var qaMetadataId = document.getElementById('qa-metadata-id');

        if (qaName && qaName.value === '') {
            // Quick-add form is open and name is empty - populate it
            qaName.value = r.name;
            if (qaMetadataId) qaMetadataId.value = r.id || '';
        } else if (!qaName || qaName.value === '') {
            // Scanner flow - show quick-add form
            if (qaName) qaName.value = r.name;
            if (qaMetadataId) qaMetadataId.value = r.id || '';
            showQuickAddForm();
        }
    }
}

function _upcEsc(s) {
    if (!s) return '';
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
