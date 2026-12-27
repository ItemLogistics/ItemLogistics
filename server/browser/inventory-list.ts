// The list of /Inventory: its pages, the live filter, the row of the item beside it, the keys in it, and the delete window.
// The filters and the order are asked from the server by links and by the form of the list (modules/inventory/view/filters.ts). Its
// search is the desk field of the page (desk-field.js), and where the item is shown is in item-panel.js.
document.addEventListener('DOMContentLoaded', function() {
    pgInit('inv-pg', 'inv-tbody', 50);
    window.inventoryList?.mark(_currentItemId, true);    // the item of the address may be on another page of the list
});

// ── Search ───────────────────────────────────────────────────────────────────
// window.inventoryList, there while the page has a list:
//   filter(text)        shows the rows with the text while someone types; a promise of true once it is done, or of false if another
//                       text came meanwhile. text(): the last one, which the rows have or get
//   keep(text)          the rows stay those of this text: what came into the field since was no search but a code
//   ask(text)           goes to the list of a text if the server left out rows for another one (?q=); true if it does
//   hit(text)           a promise of the row that Enter opens, { id }, the one chosen with the arrows or the first; { similar } if
//                       the rows only have words similar to those of the text; null without a row
//   move(by)            chooses the next row or the one before, from the desk field
//   mark(id, isSeen)    marks the row of the item that is shown, null for none. isSeen: brings it into sight
//   read(id)            reads the row again, those that share its stock and the numbers of the chips
//   noRefusal()         takes away why an item was not deleted: something was booked or saved
//   focus(id)           puts the cursor on its name. name(id): the text of it
(function() {
    var waiting: number | undefined, _filterNo = 0;    // before the text is looked for; only the answer for what was typed last counts
    var form = document.getElementById('inv-filters') as HTMLFormElement | null;
    if (!form) return;    // no item yet
    var desk = document.getElementById('desk-q') as HTMLInputElement, tbody = document.getElementById('inv-tbody');
    var asked = desk.defaultValue.trim(), shown = asked, wanted = asked;    // the text the server has searched for, the one the rows have now, and the last one
    var over: ((isDone: boolean) => void) | null = null;    // says no to who waits for the text before
    var fitting: InventoryRowFilter | null = null, isSimilar = !!document.getElementById('inv-similar'), marked: HTMLElement | null = null, READ_AFTER = 150;
    var counter = document.querySelector('.il-inv-count > span'), counted = Array.from(counter?.childNodes ?? []);    // how many items the server found

    // The text before is over: nobody waits for it any more
    function leaveLast() {
        window.clearTimeout(waiting);
        over?.(false);
        return ++_filterNo;
    }
    function filter(typed: string | null): Promise<boolean> {
        var text = (typed || '').trim(), no = leaveLast();
        wanted = text;
        hit(null);
        return new Promise(function (resolve) {
            over = resolve;
            waiting = window.setTimeout(function () {
                rowsWith(text).then(function (fits) {
                    if (no !== _filterNo) return;
                    shown = text;
                    if (!tbody) { resolve(true); return; }    // no table: the server found nothing, and Enter asks it again
                    var none = fits && !(Array.from(tbody.children) as HTMLElement[]).some(fits);
                    fitting = fits;
                    pgFilter('inv-pg', fits);
                    showNone(none);
                    showSimilar(text, fits && fits.similar && !none);
                    if (text) hit(isSimilar ? null : visible()[0]);
                    document.getElementById('desk-said')!.textContent = text ? tn(all().length, '{0} item', '{0} items') : '';
                    if (text && text !== asked) counter!.textContent = tn(all().length, '{0} item', '{0} items'); else counter!.replaceChildren.apply(counter, counted);
                    resolve(true);
                });
            }, 120);
        });
    }

    function keep(text: string | null) {
        if (text !== shown) { filter(text); return; }    // it was still on its way
        leaveLast();
        wanted = shown;
        if (shown) hit(isSimilar ? null : visible()[0]);
    }

    // A promise of which rows a text leaves (null: all): those with all of the text, and while the full-text search is on also those the
    // server finds for it, as after Enter; should it not say, those that show each word. A product code finds both of its forms.
    function rowsWith(text: string): Promise<InventoryRowFilter | null> {
        function shows(has: (words: string) => boolean) { return function (row: HTMLElement) { return has(row.dataset.search || row.textContent!); }; }
        if (!text) return Promise.resolve(null);
        var typed = inBoth(text).toLowerCase(), whole = shows(function (words) { return words.toLowerCase().includes(typed); });
        if (!window.searchText) return Promise.resolve<InventoryRowFilter>(whole);
        return searchText.items(text).then(function (found) {
            if (!found) return shows(searchText.finder(text.split(/\s+/).map(inBoth).join(' ')));
            var similar = found.similar && !(tbody && (Array.from(tbody.children) as HTMLElement[]).some(whole)), ids = new Set(similar || !found.similar ? found.ids : []);
            function fits(row: HTMLElement) { return ids.has(Number(row.dataset.itemId)) || whole(row); }
            fits.similar = similar;
            return fits;
        });
    }

    // Says above the list that its items only have words similar to those of the text, as the server does for ?q= (page.ts).
    // Without a text its own line stands there again, as its rows do.
    var _sent = document.getElementById('inv-similar');
    function showSimilar(text: string, similar: boolean | null | undefined) {
        var list = document.querySelector('.il-split')!;
        document.getElementById('inv-similar')?.remove();
        isSimilar = !!similar || !text && !!_sent;
        if (!text && _sent) { list.before(_sent); return; }
        if (!similar) return;
        list.insertAdjacentHTML('beforebegin', '<p class="il-note mb-3" role="status" id="inv-similar">' +
            escHtml(t('Nothing found for "{0}". These items have similar words.', text)) + '</p>');
    }

    // What the server says when it finds nothing, below the empty table
    function showNone(none: boolean | null) {
        document.querySelector('.il-inv > .no-match')?.remove();
        var box = tbody!.closest('.il-inv-rows')!;
        box.classList.toggle('d-none', Boolean(none));
        if (none) box.after((document.getElementById('inv-none') as HTMLTemplateElement).content.cloneNode(true));
    }

    // Everything else on the page leads to a list with the text of the search, whether it was sent or not
    document.addEventListener('click', (e) => {
        const at = e.target as Element, link = at.closest<HTMLAnchorElement>('a[data-keep-search]');
        if (link) {
            var to = new URL(link.href), typed = deskField.text();
            if (typed) to.searchParams.set('q', typed); else to.searchParams.delete('q');
            link.href = to as URL & string;
        }
        // The server left some out as well (?q=, ?category= ...): then the link shows all of them. Else they are here already
        var clear = at.closest('.il-inv .no-match a'), now = new URLSearchParams(location.search);
        if (clear && !['q', 'category', 'state', 'type'].some(function (name) { return now.get(name); })) {
            e.preventDefault();
            desk.value = '';
            filter('');
            desk.focus();
        }
        // The window for a new item, with the name that was searched for
        if (at.closest('[data-add-searched]')) openAddItemModal({ name: deskField.text() });
    });
    // Nothing chosen is left out of the address
    form.addEventListener('formdata', function (e) {
        e.formData.set('q', deskField.text());
        Array.from(e.formData.entries()).forEach(function (entry) { if (!(entry[1] as string).trim()) e.formData.delete(entry[0]); });
    });

    // On a phone the chips are one line that scrolls: the chosen one is in sight
    document.querySelectorAll('.il-chips').forEach(function (chips) {
        var chosen = Array.from(chips.querySelectorAll<HTMLElement>('[aria-current]')).pop();
        if (chosen) chips.scrollLeft = chosen.offsetLeft - (chips.clientWidth - chosen.offsetWidth) / 2;
    });

    // ── The rows ──
    function all() { return tbody ? (Array.from(tbody.children) as HTMLElement[]).filter(fitting || Boolean) : []; }
    function visible() { return tbody ? (Array.from(tbody.children) as HTMLElement[]).filter(function (row) { return row.style.display !== 'none'; }) : []; }
    function row(id: number | null) { return tbody && id !== null ? tbody.querySelector<HTMLElement>('tr[data-item-id="' + Number(id) + '"]') : null; }
    function idOf(el: HTMLElement) { return Number(el.dataset.itemId); }
    function nameIn(el: HTMLElement) { return el.querySelector<HTMLElement>('.il-inv-name')!; }

    // The row Enter in the desk field opens
    function hit(el: HTMLElement | null | undefined) {
        if (marked) marked.removeAttribute('data-hit');
        marked = el || null;
        if (marked) marked.setAttribute('data-hit', '');
    }
    function mark(id: number | null, isSeen?: boolean) {
        var chosen = row(id);
        tbody?.querySelectorAll('[aria-current]').forEach(function (el) { el.removeAttribute('aria-current'); });
        if (!chosen) return;
        chosen.setAttribute('aria-current', 'true');
        nameIn(chosen).setAttribute('aria-current', 'true');
        if (!isSeen) return;
        var at = all().indexOf(chosen);
        if (chosen.style.display === 'none' && at >= 0) {    // on another page of the list
            pgGo('inv-pg', -Infinity);
            pgGo('inv-pg', Math.floor(at / Number(document.querySelector<HTMLSelectElement>('#inv-pg-bar select')!.value)));
        }
        chosen.scrollIntoView({ block: 'nearest' });
    }
    // Moves to the next row of this page of the list, shows it and reads it once nobody goes on
    function goTo(el: HTMLElement | undefined, keepCursor?: boolean) {
        if (!el) return;
        if (keepCursor) hit(el); else nameIn(el).focus();
        if (itemView.isShown() || !itemView.isPhone()) openItemModal(idOf(el), { wait: READ_AFTER });
    }

    // Each row has its number of the last question, so that an earlier answer that comes late changes nothing
    var reads = 0, readAt = new Map<number, number>(), chipsAt = 0;
    function read(id: number): Promise<void> {
        var mine = ++reads, to = new URL('/Inventory', location.href), now = new URLSearchParams(location.search);
        ['category', 'state', 'type'].forEach(function (name) { if (now.get(name)) to.searchParams.set(name, now.get(name)!); });
        if (asked) to.searchParams.set('q', asked);
        to.searchParams.set('row', id as number & string);
        return apiFetch(to.pathname + to.search).then(function (r) { if (!r.ok) throw r.status; return r.text(); }).then(function (text) {
            var answer = new DOMParser().parseFromString(text, 'text/html'), rows = Array.from(answer.querySelectorAll<HTMLElement>('tr[data-item-id]'));
            if (mine > chipsAt) { chipsAt = mine; putChips(answer.querySelector('.il-chips')!); }
            rows.forEach(function (el) { put(document.adoptNode(el), mine); });
            if (rows.some(function (el) { return idOf(el) === Number(id); })) return;
            row(id)?.remove();    // the item is gone
            pgGo('inv-pg', 0);
        }).catch(function () { /* The booking is made. The row is right again when the list is loaded */ });
    }
    function put(el: HTMLElement, mine: number) {
        var id = idOf(el), old = row(id);
        if (!old || (readAt.get(id) || 0) > mine) return;
        readAt.set(id, mine);
        var hasCursor = old.contains(document.activeElement), isChosen = old.hasAttribute('aria-current');
        el.style.cssText = old.style.cssText;    // the page of the list, and the filter until the next one
        old.replaceWith(el);
        if (marked === old) hit(el);
        if (isChosen) mark(id);
        if (hasCursor) nameIn(el).focus({ preventScroll: true });
    }
    function putChips(chips: Element) {
        var old = document.querySelector('.il-chips')!, now = Array.from(old.querySelectorAll('.il-chip')), next = Array.from(chips.querySelectorAll('.il-chip'));
        if (now.length !== next.length) { old.replaceChildren.apply(old, Array.from(chips.children)); return; }
        now.forEach(function (chip, i) { chip.replaceChildren.apply(chip, Array.from(next[i]!.childNodes)); });
    }

    // A click shows the item; Enter on the row that is shown already shows it wide
    tbody?.addEventListener('click', function (e) {
        var el = (e.target as Element).closest('tr')!;
        if (e.detail === 0 && idOf(el) === _currentItemId && itemView.isShown()) itemView.wide(); else openItemModal(idOf(el));
    });

    // Up, Down, Home and End move between the rows on this page of the list
    tbody?.addEventListener('keydown', function (e) {
        const name = e.target as HTMLElement;
        if (!name.matches('.il-inv-name') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        var rows = visible(), at = rows.indexOf(name.closest('tr')!), to = ({ ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.length - 1 } as Record<string, number | undefined>)[e.key];
        if (to === undefined) return;
        e.preventDefault();
        goTo(rows[to]);
    });

    window.inventoryList = {
        filter: filter, keep: keep, text: function () { return wanted; },
        ask: function (text) {
            if (text.startsWith(asked) && (tbody || text === asked)) return false;
            var to = new URL(location.href);
            ['open', 'importResult', 'q'].forEach(function (name) { to.searchParams.delete(name); });
            if (text) to.searchParams.set('q', text);
            location.assign(to);
            return true;
        },
        hit: function (text) {
            return (text === shown ? Promise.resolve(true) : filter(text)).then(function () {
                if (marked) return { id: idOf(marked) };
                return isSimilar && visible().length ? { similar: true } : visible().length ? { id: idOf(visible()[0]!) } : null;
            });
        },
        move: function (by) {
            var rows = visible(), at = rows.indexOf((marked || row(_currentItemId))!);
            goTo(rows[at < 0 ? 0 : at + by], true);
        },
        mark: mark, read: read, noRefusal: noRefusal,
        focus: function (id) { var el = row(id); if (el && el.style.display !== 'none') nameIn(el).focus(); },
        name: function (id) { var el = row(id); return el && el.querySelector('.il-inv-title b')!.textContent; }
    };
}());

// ── Windows ──────────────────────────────────────────────────────────────────
// Who opened a window from the list or the item beside it with a key gets the cursor back there, once. After a click with the mouse
// (detail above 0) it stays away, or the Enter of the next scan would press the button again
(function () {
    let opener: HTMLElement | null = null;
    document.addEventListener('click', ({ target, detail }) => {
        const at = target as Element;
        if (!at.closest('.modal')) opener = detail === 0 ? at.closest<HTMLElement>('#item-panel :is(button, a)') : null;
    }, true);
    document.addEventListener('hidden.bs.modal', function () {
        if (!opener || document.body.classList.contains('modal-open') || document.querySelector('.modal.show')) return;
        var now = document.activeElement!;
        if (opener.isConnected && (now === document.body || now.closest('.modal'))) opener.focus();
        opener = null;
    });
}());

// ── Delete window ────────────────────────────────────────────────────────────
window.confirmDelete = ({ dataset: { itemId = '', itemName = '' } }) => {
    const el = document.getElementById('deleteModal')!;
    (document.getElementById('deleteItemId') as HTMLInputElement).value = itemId;
    document.getElementById('deleteItemName')!.textContent = itemName;
    document.getElementById('delete-alert')!.classList.add('d-none');
    bootstrap.Modal.getOrCreateInstance(el).show();
};

// Sends the form of a window: send makes the request and gives the page to go to, which shows the result. A message it fails
// with is shown in the window, which cannot be closed while the request runs, so the reason is always seen, and stands with
// the item it belongs to. While it runs and until the page is left, another call for the form does nothing: the buttons are
// off, but a form can also be sent without one.
async function sendFromWindow(form: InventoryForm, alertEl: HTMLElement, send: () => Promise<string>): Promise<void> {
    if (form.sending) return;
    var win = form.closest('.modal')!, buttons = win.querySelectorAll('button'), to: string, timer: number;
    function stay(e: Event) { e.preventDefault(); }
    function busy(on: boolean) {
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
        form.querySelector<HTMLElement>('button[type="submit"]')!.focus();    // lost while it was off; Escape closes the window again
    }
}

function showInWindow(alertEl: HTMLElement, msg: string): void {
    alertEl.className = 'alert alert-danger mb-3';
    fillAlert(alertEl, msg);
}

// The reason stands above the list until something is booked or an item is saved: it may not be true any more then. Only looking at an item
// leaves it there. It leaves the address at once, or every way back to that would say it again.
function noRefusal() { document.getElementById('inv-refused')?.remove(); }
document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('inv-refused')) return;
    const now = new URL(location.href);
    now.searchParams.delete('importResult');
    history.replaceState(history.state, '', now);
});

// The list shows why an item must stay; any other refusal is shown in the window
async function deleteItem(): Promise<string> {
    const id = Number((document.getElementById('deleteItemId') as HTMLInputElement).value);
    const res = await apiFetch('/api/inventory/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    if (res.status === 400 && res.headers.get('Content-Type')?.startsWith('text/plain'))
        return '/Inventory?importResult=' + encodeURIComponent('refused:' + await res.text());
    await throwIfFailed(res);
    noRefusal();    // "Back" leads to this page
    return '/Inventory';
}

// Only Admin and Manager have the window
document.getElementById('deleteForm')?.addEventListener('submit', function (this: HTMLElement, e) {
    e.preventDefault();
    sendFromWindow(this as InventoryForm, document.getElementById('delete-alert')!, deleteItem);
});
