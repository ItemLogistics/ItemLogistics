// The overview: the list "Available to Checkout" (from /api/inventory/available, turned by pages), the pagers of its other
// lists, and the scan window on /?scan=1. Its list "To do today" is in dashboard-todo.js. Loaded by
// server/src/modules/dashboard/view/page.ts.
// ── Available to Checkout ────────────────────────────────────────────────
var availAllItems = null;    // null until they were read
var availFilterStr = '';
var availPage = 1;
var availPageSize = 5;
var availReads = 0;          // only the last answer counts

// Read again after a booking the list stays in sight until the answer is there
window.loadAvailableItems = function () {
    var mine = ++availReads;
    if (!document.getElementById('avail')) return;    // there is no item yet
    if (!availAllItems) showAvailState('loading');
    fetch('/api/inventory/available', { credentials: 'include' })
        .then(function (r) { if (!r.ok) throw r.status; return r.json(); })
        .then(function (items) {
            if (mine !== availReads) return;
            availAllItems = items || [];
            renderAvailItems();
        })
        .catch(function () { if (mine === availReads) { availAllItems = null; showAvailState('error'); } });
};

window.filterAvailItems = function () {
    availFilterStr = (document.getElementById('avail-filter').value || '').trim().toLowerCase();
    availPage = 1;
    if (availAllItems) renderAvailItems();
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

// What is there now; the filter also finds what is not, so that nobody takes it for an item that is missing
function availShown() {
    return availAllItems.filter(function (item) {
        if (!availFilterStr) return item.availableQuantity > 0;
        return [item.name, item.categoryName, placeText(item)].some(function (text) { return text && text.toLowerCase().indexOf(availFilterStr) >= 0; });
    });
}

function renderAvailItems() {
    var shown = availShown(), total = shown.length, mayBook = document.getElementById('avail').hasAttribute('data-can-book');
    var pages = Math.max(1, Math.ceil(total / availPageSize));
    availPage = Math.min(Math.max(1, availPage), pages);
    if (total === 0) { showAvailState('empty'); return; }
    var start = (availPage - 1) * availPageSize, end = Math.min(start + availPageSize, total);
    document.getElementById('avail-rows').innerHTML = shown.slice(start, end).map(function (item) {
        var name = escHtml(item.name), free = Math.max(0, item.availableQuantity);
        var below = [placeText(item), item.categoryName].filter(Boolean).map(function (text) { return '<span>' + escHtml(text) + '</span>'; }).join(' · ');
        return '<li class="il-line"><button type="button" class="il-open" onclick="openItemModal(' + item.id + ')"><b>' + name + '</b><small>' + below + '</small></button>' +
            '<b class="il-num' + (free ? '' : ' il-bad') + '" title="' + escHtml(t('Available')) + '">' + free + '</b>' +
            (mayBook ? '<button type="button" class="btn il-btn"' + (free ? '' : ' disabled') + ' onclick="lookupById(' + item.id + ')" aria-label="' +
                escHtml(t('Checkout')) + ': ' + name + '">' + escHtml(t('Checkout')) + '</button>' : '') + '</li>';
    }).join('');
    document.getElementById('avail-range-label').textContent = t('Showing {0}–{1} of {2}', start + 1, end, total);
    document.getElementById('avail-prev').disabled = availPage <= 1;
    document.getElementById('avail-next').disabled = availPage >= pages;
    showAvailState('results');
}

function showAvailState(state) {
    ['loading', 'error', 'empty', 'results'].forEach(function (s) {
        document.getElementById('avail-' + s).classList.toggle('d-none', s !== state);
    });
}

// ── The other lists ──────────────────────────────────────────────────────
window.turnPages = function () {
    if (document.getElementById('co-rows'))   pgInit('co-pg', 'co-rows', 10);
    if (document.getElementById('lost-rows')) pgInit('lost-pg', 'lost-rows', 10);
};

document.addEventListener('DOMContentLoaded', function () {
    loadAvailableItems();
    turnPages();
});

if (new URLSearchParams(location.search).get('scan') === '1') {
    window.addEventListener('load', function () { openScannerModal(null); });
}
