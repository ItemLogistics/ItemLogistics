// The dashboard: the list "Available to Checkout" (paginated, from /api/inventory/available), the pagers of its
// other lists, and the scan window on /?scan=1. Loaded by Pages/Index.cshtml in section Scripts.
// ── Available to Checkout (paginated) ────────────────────────────────────
var availAllItems = [];
var availFilterStr = '';
var availPage = 1;
var availPageSize = 5;

function loadAvailableItems() {
    showAvailState('loading');
    fetch('/api/inventory/available', { credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (items) {
            availAllItems = items || [];
            var badge = document.getElementById('avail-count-badge');
            if (badge) {
                badge.textContent = availAllItems.length;
                badge.classList.toggle('d-none', availAllItems.length === 0);
            }
            renderAvailItems();
        })
        .catch(function () { showAvailState('error'); });
}

window.filterAvailItems = function () {
    availFilterStr = (document.getElementById('avail-filter').value || '').trim().toLowerCase();
    availPage = 1;
    renderAvailItems();
};

window.changeAvailPageSize = function (val) {
    availPageSize = parseInt(val) || 5;
    availPage = 1;
    renderAvailItems();
};

window.changeAvailPage = function (delta) {
    availPage += delta;
    renderAvailItems();
};

function renderAvailItems() {
    var filtered = availAllItems.filter(function (item) {
        if (!availFilterStr) return true;
        return (item.name && item.name.toLowerCase().indexOf(availFilterStr) >= 0) ||
               (item.categoryName && item.categoryName.toLowerCase().indexOf(availFilterStr) >= 0) ||
               (item.location && item.location.toLowerCase().indexOf(availFilterStr) >= 0);
    });
    var total = filtered.length;
    var totalPages = Math.max(1, Math.ceil(total / availPageSize));
    availPage = Math.min(Math.max(1, availPage), totalPages);
    if (total === 0) { showAvailState('empty'); return; }
    var start = (availPage - 1) * availPageSize;
    var end = Math.min(start + availPageSize, total);
    var pageItems = filtered.slice(start, end);
    var tbody = document.getElementById('avail-tbody');
    tbody.innerHTML = pageItems.map(function (item) {
        var cat = item.categoryName
            ? '<span class="badge" style="background:' + escHtml(item.categoryColor || '#6c757d') + '">' + escHtml(item.categoryName) + '</span>'
            : '<span class="text-muted">—</span>';
        var avClass = item.availableQuantity > 0 ? 'text-success' : 'text-muted';
        var disabled = item.availableQuantity <= 0 ? ' disabled' : '';
        return '<tr>' +
            '<td class="py-1"><span class="fw-semibold">' + escHtml(item.name) + '</span>' +
            (item.location ? '<div class="text-muted" style="font-size:.75rem">' + escHtml(item.location) + '</div>' : '') +
            '</td><td class="py-1 small">' + cat + '</td>' +
            '<td class="py-1 text-end fw-bold ' + avClass + '">' + item.availableQuantity + '</td>' +
            '<td class="py-1 text-end"><button class="btn btn-sm btn-outline-success py-0 px-2"' + disabled + ' onclick="lookupById(' + item.id + ')">' + t('Checkout') + '</button></td>' +
            '</tr>';
    }).join('');
    document.getElementById('avail-range-label').textContent = t('Showing {0}–{1} of {2}', start + 1, end, total);
    document.getElementById('avail-page-label').textContent = availPage + ' / ' + totalPages;
    document.getElementById('avail-prev').disabled = availPage <= 1;
    document.getElementById('avail-next').disabled = availPage >= totalPages;
    showAvailState('results');
}

function showAvailState(state) {
    ['loading', 'error', 'empty', 'results'].forEach(function (s) {
        var el = document.getElementById('avail-' + s);
        if (el) el.classList.toggle('d-none', s !== state);
    });
}

document.addEventListener('DOMContentLoaded', function () {
    loadAvailableItems();
    if (document.getElementById('ls-tbody'))   pgInit('ls-pg',   'ls-tbody',   5);
    if (document.getElementById('co-tbody'))   pgInit('co-pg',   'co-tbody',   5);
    if (document.getElementById('lost-tbody')) pgInit('lost-pg', 'lost-tbody', 5);
    if (document.getElementById('act-list'))   pgInit('act-pg',  'act-list',   5);
});

if (new URLSearchParams(location.search).get('scan') === '1') {
    window.addEventListener('load', function () { openScannerModal(null); });
}
