// The list of /Inventory: its pages, the live filter, the keys in it, the delete window, and an item opened by the address (?open=).
// The filters and the order are asked from the server by links and by the form of the list (modules/inventory/view/filters.ts).
document.addEventListener('DOMContentLoaded', function() { pgInit('inv-pg', 'inv-tbody', 50); });

// The page writes the id of the item to open into data-open-item.
document.addEventListener('DOMContentLoaded', function () {
    var page = document.querySelector('[data-open-item]');
    if (page) openItemModal(Number(page.dataset.openItem));
});

// ── Filters ──────────────────────────────────────────────────────────────────
(function() {
    var _filterTimer, _filterNo = 0;    // only the answer for what was typed last counts
    var form = document.getElementById('inv-filters');
    if (!form) return;    // no item yet
    var field = document.getElementById('inv-q'), tbody = document.getElementById('inv-tbody');

    window.filterInventoryRows = function(val) {
        var no = ++_filterNo;
        clearTimeout(_filterTimer);
        _filterTimer = setTimeout(function() {
            var text = (val || '').trim();
            rowsWith(text).then(function (fits) {
                if (no !== _filterNo || !tbody) return;    // no table: the server found nothing, and Enter asks it again
                var none = fits && !Array.from(tbody.children).some(fits);
                pgFilter('inv-pg', fits);
                showNone(none);
                showSimilar(text, fits && fits.similar && !none);
            });
        }, 120);
    };

    // A promise of which rows a text leaves (null: all): those with all of the text, and while the full-text search is on also those the
    // server finds for it, as after Enter; should it not say, those that show each word. A product code finds both of its forms.
    function rowsWith(text) {
        function shows(has) { return function (row) { return has(row.dataset.search || row.textContent); }; }
        if (!text) return Promise.resolve(null);
        var typed = inBoth(text).toLowerCase(), whole = shows(function (words) { return words.toLowerCase().includes(typed); });
        if (!window.searchText) return Promise.resolve(whole);
        return searchText.items(text).then(function (found) {
            if (!found) return shows(searchText.finder(text.split(/\s+/).map(inBoth).join(' ')));
            var similar = found.similar && !(tbody && Array.from(tbody.children).some(whole)), ids = new Set(similar || !found.similar ? found.ids : []);
            function fits(row) { return ids.has(Number(row.dataset.itemId)) || whole(row); }
            fits.similar = similar;
            return fits;
        });
    }

    // An EAN-13 that is a UPC-A with a zero in front without that zero, which is a part of both; any other text as it is. The same
    // rule as on the server (stock/code-forms.ts inBoth)
    function inBoth(code) {
        if (!/^0\d{12}$/.test(code)) return code;
        var sum = Array.from(code).reduce(function (total, digit, i) { return total + digit * (i % 2 ? 3 : 1); }, 0);
        return sum % 10 ? code : code.slice(1);
    }

    // Says above the list that its items only have words similar to those of the text, as the server does for ?q= (page.ts).
    // Without a text its own line stands there again, as its rows do.
    var _sent = document.getElementById('inv-similar');
    function showSimilar(text, similar) {
        var list = document.querySelector('.il-inv');
        document.getElementById('inv-similar')?.remove();
        if (!text && _sent) { list.before(_sent); return; }
        if (!similar) return;
        list.insertAdjacentHTML('beforebegin', '<p class="il-note mb-3" role="status" id="inv-similar">' +
            escHtml(t('Nothing found for "{0}". These items have similar words.', text)) + '</p>');
    }

    // What the server says when it finds nothing, below the empty table
    function showNone(none) {
        document.querySelector('.il-inv > .no-match')?.remove();
        tbody.parentNode.classList.toggle('d-none', Boolean(none));
        if (none) tbody.parentNode.after(document.getElementById('inv-none').content.cloneNode(true));
    }

    // Everything else on the page leads to a list with the text that stands in the search field, whether it was sent or not
    document.addEventListener('click', function (e) {
        var link = e.target.closest('a[data-keep-search]');
        if (link) {
            var to = new URL(link.href), typed = field.value.trim();
            if (typed) to.searchParams.set('q', typed); else to.searchParams.delete('q');
            link.href = to;
        }
        // The server left some out as well (?q=, ?category= ...): then the link shows all of them. Else they are here already
        var clear = e.target.closest('.il-inv .no-match a'), asked = new URLSearchParams(location.search);
        if (clear && !['q', 'category', 'state', 'type'].some(function (name) { return asked.get(name); })) {
            e.preventDefault();
            field.value = '';
            filterInventoryRows('');
            field.focus();
        }
        // The window for a new item, with the name that was searched for
        if (e.target.closest('[data-add-searched]')) openAddItemModal({ name: field.value.trim() });
    });
    // Nothing chosen is left out of the address
    form.addEventListener('formdata', function (e) {
        Array.from(e.formData.entries()).forEach(function (entry) { if (!entry[1].trim()) e.formData.delete(entry[0]); });
    });

    // On a phone the chips are one line that scrolls: the chosen one is in sight
    document.querySelectorAll('.il-chips').forEach(function (chips) {
        var chosen = Array.from(chips.querySelectorAll('[aria-current]')).pop();
        if (chosen) chips.scrollLeft = chosen.offsetLeft - (chips.clientWidth - chosen.offsetWidth) / 2;
    });
}());

// ── Keys ─────────────────────────────────────────────────────────────────────
// Up, Down, Home and End move between the names of the rows on this page of the list; a name is a button, so Enter opens it.
(function () {
    var tbody = document.getElementById('inv-tbody'), opener = null;
    if (!tbody) return;
    tbody.addEventListener('keydown', function (e) {
        if (!e.target.matches('.il-inv-name') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        var names = Array.from(tbody.querySelectorAll('.il-inv-name')).filter(function (name) { return name.offsetParent; });
        var at = names.indexOf(e.target), to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: names.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        if (names[to]) names[to].focus();
    });
    // Who opened a window from a row with a key gets the cursor back there, once. After a click with the mouse (detail above 0), in
    // the list or for any other window, it stays away, or the Enter of the next scan would open the item again
    document.addEventListener('click', function (e) {
        if (!e.target.closest('.modal')) opener = e.detail === 0 ? e.target.closest('#inv-tbody button') : null;
    }, true);
    document.addEventListener('hidden.bs.modal', function () {
        // On the way from the item to its edit window and back the next one is opening already
        if (!opener || document.body.classList.contains('modal-open') || document.querySelector('.modal.show')) return;
        var now = document.activeElement;
        if (opener.isConnected && (now === document.body || now.closest('.modal'))) opener.focus();
        opener = null;
    });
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
