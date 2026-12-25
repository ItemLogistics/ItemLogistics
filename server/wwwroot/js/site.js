// ── Time zone rendering ───────────────────────────────────────────────────────
// The server stores and sends all timestamps in UTC. The browser is the single authority that
// renders them into the configured display zone (window.APP_TZ, an IANA id set by app-config.js).
// When APP_TZ is empty, the viewer's own device zone is used.

// Format a UTC instant (ISO-8601 string or Date) into the configured zone.
// fmt: 'date' (default) | 'datetime' | 'datetime-short' | 'time'.
var _dateFormats = {}; // creating one is slow, long lists need thousands of dates
window.fmtUtc = function (utc, fmt) {
    if (!utc) return '';
    var d = (utc instanceof Date) ? utc : new Date(utc);
    if (isNaN(d.getTime())) return '';
    var format = _dateFormats[fmt] || (_dateFormats[fmt] = dateFormat(fmt));
    return format.format(d);
};

function dateFormat(fmt) {
    var opts;
    switch (fmt) {
        case 'datetime':       opts = { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }; break;
        case 'datetime-short': opts = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }; break;
        case 'time':           opts = { hour: 'numeric', minute: '2-digit' }; break;
        default:               opts = { year: 'numeric', month: 'short', day: 'numeric' }; break; // 'date'
    }
    if (window.APP_TZ) opts.timeZone = window.APP_TZ;
    try { return new Intl.DateTimeFormat(window.APP_LOCALE, opts); }
    catch (e) { /* invalid configured zone - fall back to the device zone */
        delete opts.timeZone;
        return new Intl.DateTimeFormat(window.APP_LOCALE, opts);
    }
}

// Replace the text of every <time class="js-dt" datetime="…Z" data-fmt="…"> under `root` with the
// value rendered in the configured zone. Safe to call repeatedly (e.g. after inserting rows).
window.hydrateDates = function (root) {
    (root || document).querySelectorAll('time.js-dt[datetime]').forEach(function (el) {
        el.textContent = window.fmtUtc(el.getAttribute('datetime'), el.getAttribute('data-fmt'));
    });
};

// ── Shared utilities ─────────────────────────────────────────────────────────

window.escHtml = function(s) {
    return s == null ? '' : String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
};

// Says below a list that its filter leaves nothing (none), with a button that calls clear, or takes that away again.
window.showNoMatch = function (list, none, clear) {
    list.parentNode.querySelector(':scope > .no-match')?.remove();
    if (!none) return;
    list.insertAdjacentHTML('afterend', '<div class="no-match text-center text-muted py-4 no-print" role="status">' + escHtml(t('Nothing matches the filter.')) +
        ' <button type="button" class="btn btn-link p-0 align-baseline">' + escHtml(t('Clear filters')) + '</button></div>');
    list.nextElementSibling.querySelector('button').addEventListener('click', clear);
};

// ── Requests to our own server ───────────────────────────────────────────────
// Changing requests carry the page's antiforgery token (#65 step 5): only to this site's own origin, so it never leaves
// for another host or scheme; never to /api/v1 (API key) or /api/local (local secret); never over the caller's own header.
(function () {
    var send = window.fetch;
    window.fetch = function (input, init) {
        var request = input instanceof Request ? input : null, target = new URL(request ? request.url : input, location.href);
        var method = ((init && init.method) || (request ? request.method : 'GET')).toUpperCase();
        var field = document.getElementById('af-token') || document.querySelector('input[name="__RequestVerificationToken"]');
        var headers = new Headers((init && init.headers) || (request ? request.headers : undefined)); // init's replace a Request's, as in fetch
        if (!field || target.origin !== location.origin || method === 'GET' || method === 'HEAD' || headers.has('RequestVerificationToken')
            || /^\/api\/(v1|local)(\/|$)/i.test(target.pathname)) return send.call(this, input, init);
        headers.set('RequestVerificationToken', field.value);
        return send.call(this, input, Object.assign({}, init, { headers: headers }));
    };
}());

// Messages for a request without an answer. A request that failed on the way may still have reached the
// server, so only a request that was never sent says so. Nothing is kept to be sent later; the form keeps
// what was typed.
window.noConnection = function () {      // never sent: the device has no network
    return t('Not sent: there is no connection to the server. What was typed is still here. Try again when the connection is back.');
};
window.noAnswer = function () {          // sent, but no answer came back
    return t('No answer from the server. It may have been saved. Check before trying again.');
};
window.noServer = function () {          // something to read could not be loaded
    return t('No connection to the server.');
};

// Like fetch, but fails with a message for the user. Without it, an expired sign-in looks like an empty or
// successful answer: page handlers lead to the login page, /api answers 401.
window.apiFetch = function (url, options) {
    var method = ((options && options.method) || 'GET').toUpperCase();
    var reading = method === 'GET' || method === 'HEAD';
    if (!reading && navigator.onLine === false) return Promise.reject(noConnection());
    return fetch(url, Object.assign({ credentials: 'include' }, options)).then(function (r) {
        if (r.status === 401 || (r.redirected && new URL(r.url).pathname === '/Auth/Login'))
            throw t('You have been signed out. Nothing was saved.');
        return r;
    }, function () { throw reading ? noServer() : noAnswer(); });
};

function throwIfFailed(r) {
    if (r.ok) return r;
    if (r.status === 403) throw t('You do not have permission to do that.');
    return r.text().then(function (text) {
        text = (text || '').trim();
        if (r.status === 400 && !text) throw t('This page is out of date. Reload it and try again.'); // the token check (#65 step 5)
        if (text.charAt(0) === '{') try { text = JSON.parse(text).error || text; } catch { /* shown as it is */ }
        throw text && text.charAt(0) !== '<' ? text : t('Something went wrong ({0}).', r.status); // an error page is no message
    });
}

window.apiGet = function (url) {
    // "Nothing found" is an empty answer
    return apiFetch(url).then(throwIfFailed).then(function (r) { return r.text(); }).then(function (text) {
        return text ? JSON.parse(text) : null;
    });
};

window.apiSend = function (url, body) {
    return apiFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    }).then(throwIfFailed);
};

// Puts a message into an alert. A signed-out user also gets the way back in, in a new tab if the page keeps something.
window.fillAlert = function (el, msg) {
    el.textContent = msg;
    var newTab = msg === t('Signed out. Sign in again in a new tab; the list stays here.');
    if (msg !== t('You have been signed out. Nothing was saved.') && !newTab) return;
    var link = document.createElement('a');
    link.href = '/Auth/Login?ReturnUrl=' + encodeURIComponent(location.pathname + location.search);
    link.className = 'alert-link ms-1';
    link.textContent = t('Sign In');
    if (newTab) { link.target = '_blank'; link.rel = 'noopener'; }
    el.appendChild(link);
};

// Signing out on the Terminal forgets what this device kept for the account (data-forget: its key, see scan-list-core.js),
// but only once the sign-out has really happened: the sign-in page that follows it in the same tab removes the key.
// Until then the key is only noted for this tab (sessionStorage), so a sign-out held back without a connection (pwa.js
// says 'pwa-release' only when it sends the form), a Cancel on the question before leaving, or a tab closed or ended by
// the phone after that keeps everything.
(function () {
    var NOTE = 'it-forget-after-sign-out', forget = null;
    var note = function (key) {
        try { if (key) sessionStorage.setItem(NOTE, key); else sessionStorage.removeItem(NOTE); } catch (x) { /* no storage */ }
    };
    document.addEventListener('pwa-release', function (e) {
        var key = e.target.getAttribute && e.target.getAttribute('data-forget');
        if (key) { forget = key; note(key); }
    });
    ['pointerdown', 'keydown'].forEach(function (type) {
        document.addEventListener(type, function () { if (forget) { forget = null; note(null); } }, true);
    });
    // For a page that keeps something: leaving it now forgets it, so it asks first
    window.signingOut = function () { return !!forget; };
    // The next page in this tab: on the sign-in page the sign-out went through, anywhere else it did not
    var noted = null;
    try { noted = sessionStorage.getItem(NOTE); sessionStorage.removeItem(NOTE); } catch (x) { /* no storage */ }
    if (noted && /^\/Auth\/Login/i.test(location.pathname)) {
        try { localStorage.removeItem(noted); } catch (x) { /* nothing kept */ }
    }
}());

// ── Finding and scanning items ───────────────────────────────────────────────
// One exact hit is returned as the item with its status, everything else as a list to choose from.
// unit: the piece with a serial number that was scanned, as /api/scan names it (#10); the status then has it too.
window.itemStatus = function (id, unit) { return apiGet('/api/inventory/status/' + id + (unit ? '?unit=' + unit.id : '')); };

// words: somebody searches, with the full-text search while it is on, which gives the best 50; `first` of the list says when
// there can be more. A code that no item has is looked for as a whole, in all items.
window.searchItems = function (text, words) {
    var most = words && window.modules && window.modules.search ? 50 : 0;
    return apiGet('/api/inventory/search?q=' + encodeURIComponent(text) + (most ? '&limit=' + most : '')).then(function (found) {
        if (most && found.length >= most) found.first = most;
        return found;
    });
};
window.findItemsByName = function (text, words) {
    return searchItems(text, words).then(function (found) { return found.length === 1 && !found[0].similar ? itemStatus(found[0].id) : found; });
};

// The label of a location gives the location, which has `contents`. A customer number gives the client, who has a `displayName`.
// The number of a client's machine (#11) gives { machine }: it is no item, and nothing can be booked on it.
// words: typed by hand, so what is no code is searched for (searchItems).
window.findItems = function (code, words) {
    return apiGet('/api/scan?code=' + encodeURIComponent(code)).then(function (found) {
        var others = [found.client, found.location].filter(Boolean).concat((found.machines || []).map(function (machine) { return { machine: machine }; }));
        if (found.items.length + others.length > 1) return others.concat(found.items);
        if (others.length) return others[0];
        if (found.items.length) return itemStatus(found.items[0].id, found.items[0].unit);
        if (found.locationGone) throw t('This location no longer exists.');
        return findItemsByName(code, words);
    });
};

window.findLocation = function (code) {
    return apiGet('/api/scan?code=' + encodeURIComponent(code)).then(function (found) { return found.location; });
};

// An EAN-13 that is a UPC-A with a zero in front without that zero, which is a part of both; any other text as it is. For the
// filters of a list, by the rule of the server (stock/code-forms.ts inBoth)
window.inBoth = function (code) {
    if (!/^0\d{12}$/.test(code)) return code;
    var sum = Array.from(code).reduce(function (total, digit, i) { return total + digit * (i % 2 ? 3 : 1); }, 0);
    return sum % 10 ? code : code.slice(1);
};

// The same pattern as LocationLabel on the server
window.isLocationLabel = function (code) { return /^LOC\d{5,}$/i.test((code || '').trim()); };

// A barcode scanner types like a keyboard. While no field has the cursor, its keys go into this one and replace the
// code before. The field is not focused in advance, because that opens the on-screen keyboard on phones and tablets.
window.sendScansTo = function (input, isActive) {
    var lastKey = -Infinity;
    var burst = null;    // keys typed into a number field faster than a person can
    document.addEventListener('keydown', function (e) {
        if (isActive() && e.target.matches('input[type=number]') && isScanInto(e)) return;
        if (!e.key || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey) return;
        var sameScan = e.timeStamp - lastKey < 200;
        lastKey = e.timeStamp;
        if (!isActive() || e.target.closest('input:not([type=radio]):not([type=checkbox]), select, textarea')) return;
        input.focus();
        // A window that is just opening can take the cursor away in the middle of a scan
        if (sameScan) input.setSelectionRange(input.value.length, input.value.length);
        else input.select();
    });

    // Nobody leaves the quantity before the next scan. The code must not become the quantity: after "2", the customer
    // number 705 would give 2705.
    function isScanInto(e) {
        var isFast = !!burst && e.timeStamp - burst.at < 50;
        if (e.key === 'Enter' && isFast && burst.code.length > 2) {
            e.preventDefault();
            e.target.value = burst.before;
            input.focus();
            input.value = burst.code;
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            return true;
        }
        if (e.key && e.key.length === 1) {
            burst = isFast ? burst : { code: '', before: e.target.value };
            burst.code += e.key;
            burst.at = e.timeStamp;
        }
        return false;
    }
};

// A function that says whether the Enter at this time (timeStamp) in the search field ended a scan, not a text typed by hand. A scan
// as in scan-keys.js, which not every visitor's page has: at least three keys less than 50 ms apart, then Enter.
window.scanEnds = function (input) {
    var GAP = 50, LEAST = 3, count = 0, last = -Infinity, ended = -Infinity;
    window.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.altKey || e.metaKey || !e.key || e.key.length !== 1 && e.key !== 'Enter') return;
        var fast = e.timeStamp - last < GAP;
        if (e.key === 'Enter') {
            if (fast && count >= LEAST) ended = e.timeStamp;
            count = 0;
        } else { count = fast ? count + 1 : 1; last = e.timeStamp; }
    }, true);
    input.addEventListener('input', function () { ended = -Infinity; });
    // sendScansTo sends the Enter of a scan into a number field on to the search field, a moment later
    return function (at) { return at - ended < 200; };
};

// Maintenance module: the warning for an item that is due, overdue or away. Returns {text, cls} or null.
window.maintenanceWarning = function (item) {
    if (!item || !(window.modules && window.modules.maintenance)) return null;
    if (item.maintenanceOut) return { text: t('This item is currently out for maintenance.'), cls: 'alert-info' };
    if (!item.nextMaintenanceDue) return null;
    var d = new Date(item.nextMaintenanceDue + 'T00:00:00');
    if (isNaN(d)) return null;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var days = Math.round((d - today) / 86400000);
    var pretty = d.toLocaleDateString(APP_LOCALE, { year: 'numeric', month: 'short', day: 'numeric' });
    if (days < 0) return { text: t('Maintenance overdue - service was due {0}.', pretty), cls: 'alert-danger' };
    if (days <= 14) return { text: t('Maintenance due soon - service is due {0}.', pretty), cls: 'alert-warning' };
    return null;
};

// Maps a GHS pictogram name (e.g. "Flammable") to its bundled symbol path. Keep in sync with
// server/src/modules/inventory/pictograms.ts, which draws the list.
window.ghsPictogramImg = function (name) {
    if (!name) return null;
    var n = String(name).toLowerCase();
    var map = [
        ['explos', 'GHS01'], ['flam', 'GHS02'], ['oxidi', 'GHS03'],
        ['compressed gas', 'GHS04'], ['gas cylinder', 'GHS04'], ['corros', 'GHS05'],
        ['acute tox', 'GHS06'], ['toxic', 'GHS06'], ['environ', 'GHS09'],
        ['health', 'GHS08'], ['irritant', 'GHS07'], ['harmful', 'GHS07']
    ];
    for (var i = 0; i < map.length; i++) {
        if (n.indexOf(map[i][0]) !== -1) return '/img/ghs/' + map[i][1] + '.svg';
    }
    return null;
};

// Renders GHS pictogram <img> tags from a "A; B" string into the given element (SDS module).
// Returns the number of pictograms rendered. Skips duplicates.
window.renderPictograms = function (el, pictogramsString, size) {
    if (!el) return 0;
    el.innerHTML = '';
    if (!(window.modules && window.modules.sds) || !pictogramsString) return 0;
    var px = size || 20, seen = {}, count = 0;
    pictogramsString.split(';').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (name) {
        var src = window.ghsPictogramImg(name);
        if (!src || seen[src]) return;
        seen[src] = true;
        var img = document.createElement('img');
        img.src = src; img.alt = t(name); img.title = t(name);
        img.width = px; img.height = px; img.className = 'ghs-pictogram';
        el.appendChild(img);
        count++;
    });
    return count;
};

// Sets a GHS signal-word badge (Danger / Warning) on an element, or hides it when empty.
window.applySignalBadge = function (el, signal) {
    if (!el) return;
    if (!signal) { el.classList.add('d-none'); el.textContent = ''; return; }
    el.textContent = t(signal);
    el.className = 'badge ' + (/danger/i.test(signal) ? 'text-bg-danger' : 'text-bg-warning');
    el.classList.remove('d-none');
};

window.showToast = function(msg, type) {
    var container = document.getElementById('toast-container');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast align-items-center text-bg-' + (type || 'success') + ' border-0';
    el.setAttribute('role', 'alert');
    el.innerHTML = '<div class="d-flex"><div class="toast-body">' + escHtml(msg) + '</div>' +
        '<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="' + escHtml(t('Close')) + '"></button></div>';
    container.appendChild(el);
    var bsToast = new bootstrap.Toast(el, { delay: 3500 });
    bsToast.show();
    el.addEventListener('hidden.bs.toast', function() { el.remove(); });
};

window.showFlashToast = function(msg, type) {
    try { sessionStorage.setItem('_flash', JSON.stringify({ msg: msg, type: type || 'success' })); } catch {}
};

// ── Dark mode ────────────────────────────────────────────────────────────────

window.quickScan = function () {
    if (typeof openScannerModal === 'function') openScannerModal(null);
    else window.location.href = '/?scan=1';
};

window.toggleTheme = function () {
    var current = document.documentElement.getAttribute('data-bs-theme') || 'light';
    var next    = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-bs-theme', next);
    localStorage.setItem('it-theme', next);
    applyThemeButton(next);
};

function applyThemeButton(theme) {
    var icon = document.getElementById('theme-icon');
    if (icon) icon.className = 'me-2 bi ' + (theme === 'dark' ? 'bi-sun' : 'bi-moon');
}

// ── Bootstrap DOMContentLoaded ────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', function () {
    // Localize all server-rendered UTC timestamps into the configured display zone.
    window.hydrateDates();

    // Show any queued flash toast from a previous page action
    try {
        var flash = sessionStorage.getItem('_flash');
        if (flash) { sessionStorage.removeItem('_flash'); var f = JSON.parse(flash); showToast(f.msg, f.type); }
    } catch {}

    // Sync toggle button with current theme
    applyThemeButton(document.documentElement.getAttribute('data-bs-theme') || 'light');
});

// ── Generic client-side row pager ────────────────────────────────────────────
// pgInit(id, containerId, defaultSize?) - register and draw initial page
// pgSz(id, size)   - called by page-size <select>
// pgGo(id, delta)  - called by prev/next buttons
// pgFilter(id, fn) - update filter function (fn(row)->bool, null=show all) and reset to page 1
(function () {
    var _pg = {};

    window.pgInit = function (id, containerId, defaultSize) {
        _pg[id] = { c: containerId, page: 1, size: defaultSize || 10, fn: null };
        _pgDraw(id);
    };

    window.pgSz = function (id, v) {
        var p = _pg[id]; if (!p) return;
        p.size = parseInt(v) || 10; p.page = 1; _pgDraw(id);
    };

    window.pgGo = function (id, d) {
        var p = _pg[id]; if (!p) return;
        p.page += d; _pgDraw(id);
    };

    window.pgFilter = function (id, fn) {
        var p = _pg[id]; if (!p) return;
        p.fn = fn || null; p.page = 1; _pgDraw(id);
    };

    // Show all filter-matching rows across every pager (for printing), then restore.
    window.pgPrintAll = function () {
        Object.keys(_pg).forEach(function (id) {
            var p = _pg[id];
            var container = document.getElementById(p.c); if (!container) return;
            var all = Array.from(container.children);
            var shown = p.fn ? all.filter(p.fn) : all;
            all.forEach(function (r) { r.style.setProperty('display', 'none', 'important'); });
            shown.forEach(function (r) { r.style.display = ''; });
        });
    };
    window.pgRestoreAll = function () {
        Object.keys(_pg).forEach(function (id) { _pgDraw(id); });
    };

    function _pgDraw(id) {
        var p = _pg[id]; if (!p) return;
        var container = document.getElementById(p.c); if (!container) return;
        var all   = Array.from(container.children);
        var shown = p.fn ? all.filter(p.fn) : all;
        var total = shown.length;
        var pages = Math.max(1, Math.ceil(total / p.size));
        p.page = Math.min(Math.max(1, p.page), pages);
        var s = (p.page - 1) * p.size, e = Math.min(s + p.size, total);
        // Use !important when hiding so rows that carry a `display: … !important`
        // utility class (e.g. Bootstrap's .d-flex) are actually hidden; clear the
        // inline value when showing so the class/default display takes over again.
        all.forEach(function (r) { r.style.setProperty('display', 'none', 'important'); });
        shown.slice(s, e).forEach(function (r) { r.style.display = ''; });
        var $range = document.getElementById(id + '-range');
        var $lbl   = document.getElementById(id + '-lbl');
        var $prev  = document.getElementById(id + '-prev');
        var $next  = document.getElementById(id + '-next');
        var $bar   = document.getElementById(id + '-bar');
        if ($range) $range.textContent = total > 0 ? t('Showing {0}–{1} of {2}', s + 1, e, total) : '';
        if ($lbl)   $lbl.textContent   = pages > 1 ? (p.page + ' / ' + pages) : '';
        if ($prev)  $prev.disabled     = p.page <= 1;
        if ($next)  $next.disabled     = p.page >= pages;
        if ($bar)   $bar.style.display = total === 0 ? 'none' : '';
    }
}());

// ── Printing ─────────────────────────────────────────────────────────────────
// Paper gets the light theme and every row, no matter if Print or Ctrl+P started it.
(function () {
    var wasDark = false;

    window.addEventListener('beforeprint', function () {
        var root = document.documentElement;
        if (root.getAttribute('data-bs-theme') === 'dark') {
            wasDark = true;
            root.setAttribute('data-bs-theme', 'light');
        }
        window.pgPrintAll();
    });

    window.addEventListener('afterprint', function () {
        if (wasDark) document.documentElement.setAttribute('data-bs-theme', 'dark');
        wasDark = false;
        window.pgRestoreAll();
    });
}());

window.consumedText = function (quantity, client) {
    return client ? tn(quantity, 'Consumed {0} unit for {1}.', 'Consumed {0} units for {1}.', client.displayName)
                  : tn(quantity, 'Consumed {0} unit.', 'Consumed {0} units.');
};

// Job Numbers module: the boxes are only rendered while it is on, so a missing one means no job number.
window.jobNumberFrom = function (inputId) { return (document.getElementById(inputId)?.value ?? '').trim(); };
window.clearJobNumber = function (inputId) { var input = document.getElementById(inputId); if (input) input.value = ''; };

// A window takes the focus once it is fully shown. Whoever types or scans into one of its fields before that keeps it.
(function (before) {
    document.addEventListener('focusin', function (e) { if (e.target.matches('.modal')) before = e.relatedTarget; });
    document.addEventListener('shown.bs.modal', function (e) { if (before && e.target.contains(before)) before.focus(); before = null; });
}());
// The button that had the cursor is often gone after its booking, and Bootstrap hears Escape only with the cursor in the window
document.addEventListener('keydown', function (e) {
    var win = e.key === 'Escape' && !e.defaultPrevented && document.activeElement === document.body && Array.from(document.querySelectorAll('.modal.show')).pop();
    if (!win || win.dataset.bsKeyboard === 'false') return;
    e.preventDefault();    // not for the page behind it as well
    bootstrap.Modal.getInstance(win)?.hide();
});
