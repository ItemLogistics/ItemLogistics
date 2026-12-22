// The list of /Inventory: sorting, pages, the live filter, the delete window, and an item opened by the address (?open=).
(function () {
    var table = document.querySelector('.table');
    if (!table) return;
    var headers = Array.from(table.querySelectorAll('thead th'));
    var sortState = { col: -1, asc: true };

    headers.forEach(function (th, i) {
        if (!th.classList.contains('sortable')) return;
        th.addEventListener('click', function () {
            if (sortState.col === i) { sortState.asc = !sortState.asc; }
            else { sortState.col = i; sortState.asc = true; }
            headers.forEach(function (h) { h.classList.remove('sort-asc', 'sort-desc'); });
            th.classList.add(sortState.asc ? 'sort-asc' : 'sort-desc');
            var tbody = table.querySelector('tbody');
            var rows = Array.from(tbody.querySelectorAll('tr'));
            rows.sort(function (a, b) {
                return compareSortKeys(sortKey(a.cells[i]), sortKey(b.cells[i]), sortState.asc);
            });
            rows.forEach(function (row) { tbody.appendChild(row); });
            if (typeof pgRedraw === 'function') pgRedraw('inv-pg');
        });
    });
})();
document.addEventListener('DOMContentLoaded', function() { pgInit('inv-pg', 'inv-tbody', 10); });

// The page writes the id of the item to open into data-open-item.
document.addEventListener('DOMContentLoaded', function () {
    var page = document.querySelector('[data-open-item]');
    if (page) openItemModal(Number(page.dataset.openItem));
});

// ── Live row filtering ───────────────────────────────────────────────────────
(function() {
    var _filterTimer;
    window.filterInventoryRows = function(val) {
        clearTimeout(_filterTimer);
        _filterTimer = setTimeout(function() {
            var q = (val || '').toLowerCase().trim();
            pgFilter('inv-pg', q ? function(row) {
                var search = (row.dataset.search || row.textContent).toLowerCase();
                return search.includes(q);
            } : null);
        }, 120);
    };
}());

// ── Delete window ────────────────────────────────────────────────────────────
function confirmDelete(btn) {
    document.getElementById('deleteItemId').value = btn.dataset.itemId;
    document.getElementById('deleteItemName').textContent = btn.dataset.itemName;
    document.getElementById('delete-alert').classList.add('d-none');
    new bootstrap.Modal(document.getElementById('deleteModal')).show();
}

// Sends the form of a window: send makes the request and gives the page to go to, which shows the result. A message it fails
// with is shown in the window, which cannot be closed while the request runs, so the reason is always seen, and stands with
// the item it belongs to. While it runs and until the page is left, another call for the form does nothing: the buttons are
// off, but a form can also be sent without one.
async function sendFromWindow(form, alertEl, send) {
    if (form.sending) return;
    var win = form.closest('.modal'), buttons = win.querySelectorAll('button'), to, timer;
    function stay(e) { e.preventDefault(); }
    function busy(on) {
        form.sending = on;
        buttons.forEach(function (b) { b.disabled = on; });
        if (on) win.addEventListener('hide.bs.modal', stay); else win.removeEventListener('hide.bs.modal', stay);
    }
    function stayed() {
        clearTimeout(timer);
        busy(false);
        showInWindow(alertEl, t('The server has already answered. Do not send it again.'));
        var link = document.createElement('a');
        link.href = to;
        link.className = 'alert-link ms-1';
        link.textContent = t('Show the result');
        alertEl.appendChild(link);
        link.focus();
    }
    busy(true);
    alertEl.classList.add('d-none');
    try {
        to = await send();
        // The buttons stay off until the page is left, so that nothing is sent twice. If the page stays (loading was
        // stopped) or the back button shows it again, the window is free again and leads to the result.
        timer = setTimeout(stayed, 15000);
        window.addEventListener('pageshow', stayed, { once: true });
        location.assign(to);
    } catch (msg) {
        busy(false);
        showInWindow(alertEl, typeof msg === 'string' ? msg : noAnswer());
        form.querySelector('button[type="submit"]').focus();    // lost while it was off; Escape closes the window again
    }
}

// Sends the form to a page handler, which leads to the page with the result. Any other answer (400, 413) is a message.
function sendItemForm(form, handler, alertEl) {
    return sendFromWindow(form, alertEl, async function () {
        if (navigator.onLine === false) throw noConnection();
        // Not apiFetch: it takes a sign-in that ended while the request ran for one that ended before it
        var res = await fetch('/Inventory?handler=' + handler, { method: 'POST', body: new FormData(form) });
        if (refusedAtSignIn(res)) throw t('You have been signed out. Nothing was saved.');
        if (!res.redirected) await throwIfFailed(res);
        return res.redirected ? res.url : '/Inventory';
    });
}

// The sign-in page says where it was asked for: at the request itself, which was not carried out then, or at the page with the
// result, after the work was done. In the second case it is the way to the result.
function refusedAtSignIn(res) {
    if (res.status === 401) return true;
    var at = res.redirected ? new URL(res.url) : null;
    if (!at || at.pathname !== '/Auth/Login') return false;
    var back = at.searchParams.get('ReturnUrl');
    return !back || new URL(back, at.origin).searchParams.has('handler');
}

function showInWindow(alertEl, msg) {
    alertEl.className = 'alert alert-danger mb-3';
    fillAlert(alertEl, msg);
}

// The list shows why an item must stay; any other refusal is shown in the window
async function deleteItem() {
    var res = await apiFetch('/api/inventory/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: Number(document.getElementById('deleteItemId').value) })
    });
    if (res.status === 400 && (res.headers.get('Content-Type') || '').startsWith('text/plain'))
        return '/Inventory?importResult=' + encodeURIComponent('error:' + await res.text());
    await throwIfFailed(res);
    return '/Inventory';
}

// Only Admin and Manager have the window
var _deleteForm = document.getElementById('deleteForm');
if (_deleteForm) _deleteForm.addEventListener('submit', function (e) {
    e.preventDefault();
    sendFromWindow(_deleteForm, document.getElementById('delete-alert'), deleteItem);
});
