// What every page of the app uses: times, requests to our server, finding items, messages, dark mode, long lists and printing.

// ── Times ────────────────────────────────────────────────────────────────────
// The server knows UTC only. Which zone a visitor reads is decided here and nowhere else: the one of the settings (APP_TZ),
// or that of the device when the setting is empty or names a zone the browser does not know.
(function () {
    const day: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }, clock: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
    const FORMS = new Map<unknown, Intl.DateTimeFormatOptions>([['time', clock], ['datetime-short', { ...day, ...clock }], ['datetime', { year: 'numeric', ...day, ...clock }]]);
    const DATE_ALONE: Intl.DateTimeFormatOptions = { year: 'numeric', ...day };
    const writers = new Map<unknown, Intl.DateTimeFormat>();    // making one is slow, and a long list has thousands of times

    function writerFor(form: unknown) {
        const known = writers.get(form);
        if (known) return known;
        const parts = FORMS.get(form) ?? DATE_ALONE;
        let writer: Intl.DateTimeFormat;
        try {
            writer = new Intl.DateTimeFormat(APP_LOCALE, { ...parts, timeZone: window.APP_TZ || undefined });
        } catch {
            writer = new Intl.DateTimeFormat(APP_LOCALE, parts);
        }
        writers.set(form, writer);
        return writer;
    }

    window.fmtUtc = (utc, fmt) => {
        const at = utc ? new Date(utc) : null;
        return at === null || Number.isNaN(at.valueOf()) ? '' : writerFor(fmt).format(at);
    };

    // <time class="js-dt" datetime="..." data-fmt="...">: the server leaves its text to us. Once for the page, and by whoever adds rows
    window.hydrateDates = (root = document) => {
        for (const place of root.querySelectorAll<HTMLTimeElement>('time.js-dt[datetime]'))
            place.textContent = fmtUtc(place.getAttribute('datetime'), place.getAttribute('data-fmt') as SiteTimeFormat | null);
    };
    document.addEventListener('DOMContentLoaded', () => hydrateDates());
}());

// ── Text and lists ───────────────────────────────────────────────────────────

window.escHtml = (s) => (s == null ? '' : String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'));

// Says below a list that its filter leaves nothing (none), with a button that calls clear, or takes that away again.
window.showNoMatch = function (list, none, clear) {
    list.parentNode!.querySelector(':scope > .no-match')?.remove();
    if (!none) return;
    list.insertAdjacentHTML('afterend', '<div class="no-match text-center text-muted py-4 no-print" role="status">' + escHtml(t('Nothing matches the filter.')) +
        ' <button type="button" class="btn btn-link p-0 align-baseline">' + escHtml(t('Clear filters')) + '</button></div>');
    list.nextElementSibling!.querySelector('button')!.addEventListener('click', clear);
};

// ── What a field says ────────────────────────────────────────────────────────
// How many pieces: a whole number of at least `least`, null for anything else and for an empty field, which is how the browser reads "1,5"
// in a number field. Nothing is booked then, and the page says noQuantity().
window.piecesFrom = (text, least = 1) => (/^\s*\d+\s*$/.test(text) && Number(text) >= least ? Number(text) : null);
window.noQuantity = () => t('Enter the quantity as a whole number.');
// A date that is not complete or does not exist has no value: saved, it would be none, and the one on file would go without a word
window.isWrongDate = (field) => field.validity.badInput && !field.closest('.d-none');

// ── Requests to our own server ───────────────────────────────────────────────
// Changing requests carry the page's antiforgery token: only to this site's own origin, so it never leaves
// for another host or scheme; never to /api/v1 (API key) or /api/local (local secret); never over the caller's own header.
(function () {
    var send = window.fetch;
    window.fetch = function (input, init) {
        var request = input instanceof Request ? input : null, target = new URL(request ? request.url : input as string | URL, location.href);
        var method = ((init && init.method) || (request ? request.method : 'GET')).toUpperCase();
        var field = document.getElementById('af-token') as HTMLInputElement | null || document.querySelector<HTMLInputElement>('input[name="__RequestVerificationToken"]');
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
// never sent: the device has no network
window.noConnection = () => t('Not sent: there is no connection to the server. What was typed is still here. Try again when the connection is back.');
window.noAnswer = () => t('No answer from the server. It may have been saved. Check before trying again.');    // sent, but no answer came back
window.noServer = () => t('No connection to the server.');    // something to read could not be loaded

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

/** The answer, or a refusal with the sentence for the page when it is an error. */
function throwIfFailed(r: Response): Response | Promise<Response> {
    if (r.ok) return r;
    if (r.status === 403) throw t('You do not have permission to do that.');
    return r.text().then(function (text) {
        text = (text || '').trim();
        if (r.status === 400 && !text) throw t('This page is out of date. Reload it and try again.'); // the token check
        if (text.charAt(0) === '{') try { text = (JSON.parse(text) as { error?: string }).error || text; } catch { /* shown as it is */ }
        throw text && text.charAt(0) !== '<' ? text : t('Something went wrong ({0}).', r.status); // an error page is no message
    });
}

window.apiGet = function <Answer>(url: string) {
    // "Nothing found" is an empty answer
    return apiFetch(url).then(throwIfFailed).then(function (r) { return r.text(); }).then(function (text) {
        return (text ? JSON.parse(text) : null) as Answer;
    });
};
window.apiSend = function (url, body) {
    const headers = { 'Content-Type': 'application/json' };
    return apiFetch(url, { method: 'POST', headers, body: JSON.stringify(body) }).then(throwIfFailed);
};

// Changes a row of a list in the Settings and loads the list again. When it is refused the reason stands above the list, which shows what
// the server has now; without an answer the rows stay as they are.
window.changeRow = async (url, alert, load, body) => {
    const json = body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    let isAnswered = false;
    const why: unknown = await apiFetch(url, { method: 'POST', ...json }).then((answer) => { isAnswered = true; return throwIfFailed(answer); }).then(() => null, (refused) => refused);
    if (isAnswered) await load();
    if (why === null) return;
    fillAlert(alert, why);
    alert.classList.remove('d-none');
    alert.scrollIntoView({ block: 'nearest' });
};

// Puts a message into an alert. A signed-out user also gets the way back in, in a new tab if the page keeps something.
window.fillAlert = function (el, msg) {
    el.textContent = msg as string;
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
    var NOTE = 'it-forget-after-sign-out', forget: string | null = null;
    var note = function (key: string | null) {
        try { if (key) sessionStorage.setItem(NOTE, key); else sessionStorage.removeItem(NOTE); } catch (x) { /* no storage */ }
    };
    document.addEventListener('pwa-release', function (e) {
        var key = (e.target as Element).getAttribute && (e.target as Element).getAttribute('data-forget');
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
    return apiGet<FoundChoices>('/api/inventory/search?q=' + encodeURIComponent(text) + (most ? '&limit=' + most : '')).then(function (found) {
        if (most && found.length >= most) found.first = most;
        return found;
    });
};
window.findItemsByName = function (text, words) {
    return searchItems(text, words).then<FoundItem | FoundChoices | null>(function (found) { return found.length === 1 && !found[0]!.similar ? itemStatus(found[0]!.id!) : found; });
};

// The label of a location gives the location, which has `contents`. A customer number gives the client, who has a `displayName`.
// The number of a client's machine (#11) gives { machine }: it is no item, and nothing can be booked on it.
// words: typed by hand, so what is no code is searched for (searchItems).
window.findItems = function (code, words) {
    return apiGet<ScanAnswer>('/api/scan?code=' + encodeURIComponent(code)).then<Found | null>(function (found) {
        window.sealAsk?.scanned(found.items); var others = ([found.client, found.location].filter(Boolean) as FoundChoice[]).concat((found.machines || []).map(function (machine) { return { machine: machine }; }));
        if (found.items.length + others.length > 1) return others.concat(found.items);
        if (others.length) return others[0] as Found;
        if (found.items.length) return itemStatus(found.items[0]!.id, found.items[0]!.unit);
        if (found.locationGone) throw t('This location no longer exists.');
        return findItemsByName(code, words);
    });
};

window.findLocation = function (code) {
    return apiGet<ScanAnswer>('/api/scan?code=' + encodeURIComponent(code)).then(function (found) { return found.location; });
};

// An EAN-13 that is a UPC-A with a zero in front without that zero, which is a part of both; any other text as it is. For the
// filters of a list, by the rule of the server (stock/code-forms.ts inBoth)
window.inBoth = function (code) {
    if (!/^0\d{12}$/.test(code)) return code;
    var sum = Array.from(code).reduce(function (total, digit, i) { return total + Number(digit) * (i % 2 ? 3 : 1); }, 0);
    return sum % 10 ? code : code.slice(1);
};

// The same pattern as LocationLabel on the server
window.isLocationLabel = function (code) { return /^LOC\d{5,}$/i.test((code || '').trim()); };

// A barcode scanner types like a keyboard. While no field has the cursor, its keys go into this one and replace the
// code before. The field is not focused in advance, because that opens the on-screen keyboard on phones and tablets.
window.sendScansTo = function (input, isActive) {
    var lastKey = -Infinity;
    var burst: { code: string; before: string; at?: number } | null = null;    // keys typed into a number field faster than a person can
    document.addEventListener('keydown', function (e) {
        if (isActive() && (e.target as Element).matches('input[type=number]') && isScanInto(e)) return;
        if (!e.key || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.altKey || e.metaKey) return;
        var sameScan = e.timeStamp - lastKey < 200;
        lastKey = e.timeStamp;
        if (!isActive() || (e.target as Element).closest('input:not([type=radio]):not([type=checkbox]), select, textarea')) return;
        input.focus();
        // A window that is just opening can take the cursor away in the middle of a scan
        if (sameScan) input.setSelectionRange(input.value.length, input.value.length);
        else input.select();
    });

    // Nobody leaves the quantity before the next scan. The code must not become the quantity: after "2", the customer
    // number 705 would give 2705.
    function isScanInto(e: KeyboardEvent) {
        var isFast = !!burst && e.timeStamp - burst.at! < 50;
        if (e.key === 'Enter' && isFast && burst!.code.length > 2) {
            e.preventDefault();
            (e.target as HTMLInputElement).value = burst!.before;
            input.focus();
            input.value = burst!.code;
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            return true;
        }
        if (e.key && e.key.length === 1) {
            burst = isFast ? burst! : { code: '', before: (e.target as HTMLInputElement).value };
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

// ── What an item needs to say ────────────────────────────────────────────────

// Maintenance module: an item that is away for it, overdue, or due within two weeks
window.maintenanceWarning = (item) => {
    if (!item || !window.modules?.maintenance) return null;
    if (item.maintenanceOut) return { text: t('This item is currently out for maintenance.'), cls: 'alert-info' };
    // The server sends a day without a time: here it begins at the visitor's midnight, as today does
    const due = new Date(`${item.nextMaintenanceDue ?? ''}T00:00`), left = Math.round((due.valueOf() - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
    if (Number.isNaN(left) || left > 14) return null;
    const day = due.toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
    return left < 0
        ? { text: t('Maintenance overdue - service was due {0}.', day), cls: 'alert-danger' }
        : { text: t('Maintenance due soon - service is due {0}.', day), cls: 'alert-warning' };
};

// Module for safety data sheets: the hazard pictograms, which the server keeps as "Flammable; Corrosive", and the signal word
(function () {
    // The first word a name contains gives its picture. server/src/modules/inventory/pictograms.ts draws the list by the same table
    const PICTURES = [
        ['explos', 'GHS01'], ['flam', 'GHS02'], ['oxidi', 'GHS03'], ['compressed gas', 'GHS04'], ['gas cylinder', 'GHS04'], ['corros', 'GHS05'],
        ['acute tox', 'GHS06'], ['toxic', 'GHS06'], ['environ', 'GHS09'], ['health', 'GHS08'], ['irritant', 'GHS07'], ['harmful', 'GHS07'],
    ] as const;

    window.ghsPictogramImg = (name) => {
        const words = (name ?? '').toLowerCase(), picture = PICTURES.find(([word]) => words.includes(word))?.[1];
        return picture ? `/img/ghs/${picture}.svg` : null;
    };

    window.renderPictograms = (element, text, size = 20) => {
        if (!element) return 0;
        const drawn = new Set<string>();
        element.innerHTML = '';
        for (const name of window.modules?.sds && text ? text.split(';').map((part) => part.trim()) : []) {
            const src = ghsPictogramImg(name);
            if (src === null || drawn.has(src)) continue;    // two names can have the same picture
            drawn.add(src);
            element.appendChild(Object.assign(document.createElement('img'), { src, alt: t(name), title: t(name), width: size, height: size, className: 'ghs-pictogram' }));
        }
        return drawn.size;
    };

    window.applySignalBadge = (element, signal) => {
        if (!element) return;
        element.textContent = signal ? t(signal) : '';
        if (signal) element.className = `badge ${/danger/i.test(signal) ? 'text-bg-danger' : 'text-bg-warning'}`;
        else element.classList.add('d-none');
    };
}());

// ── Messages over the page ───────────────────────────────────────────────────
(function () {
    const FOR_NEXT_PAGE = '_flash';    // a message this tab shows once it has loaded the page again

    window.showToast = (message, type) => {
        const place = document.getElementById('toast-container');
        if (!place) return;
        const note = place.appendChild(document.createElement('div'));
        note.className = `toast align-items-center text-bg-${type || 'success'} border-0`;
        note.setAttribute('role', 'alert');
        note.innerHTML = `<div class="d-flex"><div class="toast-body">${escHtml(message)}</div>`
            + `<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="${escHtml(t('Close'))}"></button></div>`;
        note.addEventListener('hidden.bs.toast', () => note.remove());
        new bootstrap.Toast(note, { delay: 3500 }).show();
    };

    // Both do without the message where the browser keeps nothing
    window.showFlashToast = (msg, type) => {
        try { sessionStorage.setItem(FOR_NEXT_PAGE, JSON.stringify({ msg, type })); } catch { /* no storage */ }
    };
    function showKept() {
        try {
            const kept = sessionStorage.getItem(FOR_NEXT_PAGE);
            if (kept === null) return;
            sessionStorage.removeItem(FOR_NEXT_PAGE);
            const { msg, type } = JSON.parse(kept) as { msg: string; type?: string };
            showToast(msg, type);
        } catch { /* no storage, or no message in it */ }
    }
    document.addEventListener('DOMContentLoaded', showKept);
}());

// Copies the text of a field or an element, and says whether that worked. Plain http has no clipboard, and the browser may refuse it: then
// the text is selected and copied by the old command, or by hand.
window.copyText = async (from) => {
    const field = from instanceof HTMLInputElement || from instanceof HTMLTextAreaElement ? from : null;
    try {
        await navigator.clipboard.writeText(field ? field.value : from.textContent!);
        return true;
    } catch { /* selected below */ }
    if (field) { field.focus(); field.select(); } else getSelection()!.selectAllChildren(from);
    if (document.execCommand('copy')) return true;
    showToast(t('The browser did not copy the text. It is selected and can be copied with the keyboard.'), 'warning');
    return false;
};

// ── Dark mode and the camera button ──────────────────────────────────────────
// The choice is kept on the device; theme.js sets it before the next page is drawn. The button shows what a click changes to.
(function () {
    const isDark = () => document.documentElement.getAttribute('data-bs-theme') === 'dark';
    function showButton() {
        const icon = document.getElementById('theme-icon');
        if (icon) icon.className = `me-2 bi ${isDark() ? 'bi-sun' : 'bi-moon'}`;
    }

    window.toggleTheme = () => {
        const chosen = isDark() ? 'light' : 'dark';
        document.documentElement.setAttribute('data-bs-theme', chosen);
        localStorage.setItem('it-theme', chosen);
        showButton();
    };
    document.addEventListener('DOMContentLoaded', showButton);
}());

// The scan window is not on every page; the overview opens it for ?scan=1
window.quickScan = () => {
    if (typeof openScannerModal === 'function') openScannerModal(null, { views: 'tap' });
    else location.href = '/?scan=1';
};

// ── The pages of a long list ─────────────────────────────────────────────────
// All rows are on the page, and only some are seen. Below a list is its bar "<id>-bar" with the text "<id>-range", the number
// of the page "<id>-lbl" and the buttons "<id>-prev" and "<id>-next", which call pgGo; its select calls pgSz. Any of them may be missing.
(function () {
    const pagers = new Map<string, SitePager>();

    /** The rows of a list, and those of them the filter leaves; null when the list is not on this page. */
    function rowsOf({ list, fits }: SitePager) {
        const all = document.getElementById(list)?.children;
        if (!all) return null;
        const rows = Array.from(all) as HTMLElement[];
        return { rows, left: fits ? rows.filter((row) => fits(row)) : rows };
    }

    /** Hides every other row, against a class of the row that sets its display as important as well. */
    function showOnly(rows: HTMLElement[], seen: HTMLElement[]) {
        const stay = new Set(seen);
        for (const row of rows) {
            if (stay.has(row)) row.style.display = '';
            else row.style.setProperty('display', 'none', 'important');
        }
    }

    function draw(id: string, pager: SitePager) {
        const found = rowsOf(pager);
        if (!found) return;
        const { rows, left } = found, last = Math.max(1, Math.ceil(left.length / pager.perPage));
        pager.page = Math.max(1, Math.min(pager.page, last));    // a filter, or rows that went, can have taken the page away
        const before = (pager.page - 1) * pager.perPage, seen = left.slice(before, before + pager.perPage);
        showOnly(rows, seen);

        const part = (name: string) => document.getElementById(`${id}-${name}`);
        const range = part('range'), label = part('lbl'), bar = part('bar'), back = part('prev') as HTMLButtonElement | null, on = part('next') as HTMLButtonElement | null;
        if (range) range.textContent = seen.length > 0 ? t('Showing {0}–{1} of {2}', before + 1, before + seen.length, left.length) : '';
        if (label) label.textContent = last > 1 ? `${pager.page} / ${last}` : '';
        if (back) back.disabled = pager.page === 1;
        if (on) on.disabled = pager.page === last;
        if (bar) bar.style.display = left.length > 0 ? '' : 'none';
    }

    function change(id: string, how: (pager: SitePager) => void) {
        const pager = pagers.get(id);
        if (!pager) return;
        how(pager);
        draw(id, pager);
    }

    window.pgInit = (id, list, perPage) => {
        pagers.set(id, { list, perPage: perPage || 10, page: 1, fits: null });
        change(id, () => {});
    };
    window.pgGo = (id, by) => change(id, (pager) => { pager.page += by; });
    window.pgSz = (id, size) => change(id, (pager) => Object.assign(pager, { perPage: parseInt(String(size), 10) || 10, page: 1 }));
    window.pgFilter = (id, fits) => change(id, (pager) => Object.assign(pager, { fits, page: 1 }));

    window.pgPrintAll = () => pagers.forEach((pager) => {
        const found = rowsOf(pager);
        if (found) showOnly(found.rows, found.left);
    });
    window.pgRestoreAll = () => pagers.forEach((pager, id) => draw(id, pager));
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

// The field for a job number is on the page only while its module is on. Without the field there is no number.
window.jobNumberFrom = function (inputId) { return ((document.getElementById(inputId) as HTMLInputElement | null)?.value ?? '').trim(); };
window.clearJobNumber = function (inputId) { var input = document.getElementById(inputId) as HTMLInputElement | null; if (input) input.value = ''; };

// A window takes the focus once it is fully shown. Whoever types or scans into one of its fields before that keeps it.
(function (before?: HTMLElement | null) {
    document.addEventListener('focusin', function (e) { if ((e.target as Element).matches('.modal')) before = e.relatedTarget as HTMLElement | null; });
    document.addEventListener('shown.bs.modal', function (e) { if (before && (e.target as Element).contains(before)) before.focus(); before = null; });
}());
// The button that had the cursor is often gone after its booking, and Bootstrap hears Escape only with the cursor in the window
document.addEventListener('keydown', function (e) {
    var win = e.key === 'Escape' && !e.defaultPrevented && document.activeElement === document.body && Array.from(document.querySelectorAll<HTMLElement>('.modal.show')).pop();
    if (!win || win.dataset.bsKeyboard === 'false') return;
    e.preventDefault();    // not for the page behind it as well
    bootstrap.Modal.getInstance(win)?.hide();
});
