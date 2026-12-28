// The desk field on every page (#199, server/src/pages/layout/desk.ts): what is typed shows the first hits, items, clients
// and the location of a label; the arrows choose one. desk-scan.js decides which keys come here, takes Enter and a scan, and
// opens a hit: deskOpen(hit).
//
// A hit: { item }, { client }, { location } or { machine }, one of a client (#11), as the server answers them. window.deskField:
//   find(text, scanned)        a promise of what the text finds; scanned: as a whole, as every code is compared: { hits,
//                              more: how many are not shown, 0 if nobody knows,
//                              rest: where all of them are, [[text, address], ...],
//                              similar: the items have only words similar to those of the text,
//                              past: what the text finds in the past (search-text.js) }
//   show(text, found, keep, add, message)
//                              shows it, the first hit chosen; keep: after Enter or a scan, whose text the caller leaves
//                              selected in the field, so that the next one replaces it, but not while somebody types
//                              elsewhere (put, desk-scan.js); message, add: as for say, below the hits
//   say(message, add, past, text)
//                              the line in place of hits; add: what "Add Item" beside it does; past: what text finds there
//   marked(text)               the chosen hit if the hits shown are those of this text, a similar one only if it was chosen
//                              with the arrows; picked(): it was chosen with the arrows, or the hits are those of an Enter,
//                              so that the next Enter opens it
//   quiet()                    forgets a search on its way and closes the hits. clear(): the text goes as well
//
// On /Inventory it is the search of the list (inventory-list.js): what is typed filters the rows, the arrows go through them, and no
// hits lie over them. A code that was scanned leaves the list as it is: list.keep(text) forgets it as a search, text is what was
// searched for before it, and clear() puts that back. code(text): text is such a code, scanned(): the last one, null once something else
// is typed; text(): what is searched for in the list;
// list: that one, null on any other page.
(function () {
    var MOST = 7;       // hits shown
    var CLIENTS = 2;    // of them kept for clients, when items fill the list
    var ASKED = 50;     // the most the server gives
    var PAUSE = 200, LEAST = 2;
    var field = document.getElementById('desk-q') as HTMLInputElement, box = document.getElementById('desk-hits')!;
    var list = document.getElementById('desk-list')!, note = document.getElementById('desk-note')!, said = document.getElementById('desk-said')!;
    var hits: DeskHit[] = [], at = -1, of: string | null = null, byHand = false, similar = false, timer: number | null = null;
    var no = 0;         // only the answer to the last question counts
    var inList = !!document.querySelector('#inv-filters'), scanned: string | null = null;

    function open(is: boolean) {
        box.hidden = !is;
        field.setAttribute('aria-expanded', String(is && hits.length > 0));
        if (!is) field.removeAttribute('aria-activedescendant');
    }
    function quiet() { clearTimeout(timer!); no++; open(false); }
    function clear() {
        quiet();
        hits = [];
        of = scanned = null;
        field.value = inList ? inventoryList!.text() : '';
        if (field.value && document.activeElement === field) field.select();    // the next scan replaces it
    }

    function mark(next: number) {
        at = next;
        Array.from(list.children).forEach(function (row, i) { row.setAttribute('aria-selected', String(i === at)); });
        field.setAttribute('aria-activedescendant', 'desk-hit-' + at);
        list.children[at]!.scrollIntoView({ block: 'nearest' });
    }

    // What was typed is underlined in the text of a hit
    function lit(text: string | null | undefined, query: string) {
        if (window.searchText) return searchText!.lit(text, query);
        text = text || '';
        var from = text.toLowerCase().indexOf(query.toLowerCase()), to = from + query.length;
        return from < 0 ? escHtml(text) : escHtml(text.slice(0, from)) + '<mark>' + escHtml(text.slice(from, to)) + '</mark>' + escHtml(text.slice(to));
    }
    var KINDS: Record<ItemTypeNumber, (string | null)[]> = { 0: ['bi-box', t('Consumable')], 1: ['bi-arrow-repeat', t('Reusable')], 2: ['bi-box-seam', t('Kit')] };
    // icon, kind, name, number, place, what is available
    function cells(hit: DeskHit): (string | null | undefined)[] {
        var item = hit.item as ItemRow, client = hit.client, place = hit.location, machine = hit.machine;
        if (client) return ['bi-person', t('Client'), client.displayName, client.number, client.phone, ''];
        if (machine) return ['bi-pc-display', t("Client's machine"), machine.name, machine.number, machine.client ? machine.client.name : '', tn(machine.parts!, '{0} part', '{0} parts')];
        if (place) return ['bi-geo-alt', t('Location'), place.name, place.code, '', ''];
        return KINDS[item.itemType].concat([item.name, item.unit ? [item.unit.serialNumber, item.unit.assetNumber].filter(Boolean).join(' · ') : item.sku, placeText(item), t('{0} available', item.availableQuantity)]);
    }
    function row(hit: DeskHit, i: number, query: string) {
        var c = cells(hit), below = [c[4], c[3]].filter(Boolean).map(function (text) { return lit(text, query); }).join(' · ');
        return '<li class="desk-hit" role="option" id="desk-hit-' + i + '" aria-selected="false" data-hit="' + i + '"><i class="bi ' + c[0] + '" title="' + escHtml(c[1]) + '"></i>' +
            '<span><span class="visually-hidden">' + escHtml(c[1]) + '</span> <b>' + lit(c[2], query) + '</b>' + (below ? '<small>' + below + '</small>' : '') + '</span>' +
            '<span class="desk-hit-sku">' + lit(c[3], query) + '</span><span class="desk-hit-place">' + lit(c[4], query) + '</span><span>' + escHtml(c[5]) + '</span></li>';
    }

    // The one search of this field. A location is known by its label only.
    function find(text: string, scanned?: boolean) {
        var q = encodeURIComponent(text), words = window.searchText && !scanned;
        return Promise.all([apiGet<ItemRow[]>('/api/inventory/search?q=' + q + '&limit=' + ASKED + (scanned ? '&whole=true' : '')), apiGet<ClientRow[]>('/api/clients/search?q=' + q),
            isLocationLabel(text) ? findLocation(text) : null, words ? searchText!.past(text) : null]).then(function (found) {
            var items = found[0], clients = found[1], place: DeskHit[] = found[2] ? [{ location: found[2] }] : [], room = MOST - place.length;
            if (items.length && items[0]!.similar && clients.length + place.length) items = [];    // the text finds something else
            var shown = items.slice(0, room - Math.min(clients.length, CLIENTS)), people = clients.slice(0, room - shown.length);
            var left = items.length - shown.length, others = clients.length - people.length;
            var inventory = '/Inventory?q=' + q, list = '/Clients?q=' + q;
            return {
                hits: place.concat(shown.map(function (item) { return { item: item }; }), people.map(function (client) { return { client: client }; })),
                // How many more there are is not known when the server gave all it gives
                more: left && items.length >= ASKED ? 0 : left + others,
                similar: items.length > 0 && !!items[0]!.similar,
                past: found[3],
                rest: left && others ? [[t('Inventory'), inventory], [t('Clients'), list]] : left || others ? [[t('Show all hits'), left ? inventory : list]] : []
            };
        });
    }

    // The line below the hits, or in place of them
    function line(message: string | undefined, more: number, rest: string[][], add?: (() => void) | null | false) {
        note.innerHTML = '';
        said.textContent = message || '';
        if (message) {
            var shown = note.appendChild(document.createElement('span')), words = document.createElement('span');
            fillAlert(shown, message);
            // A screen reader has the message from #desk-said, and must not find it a second time
            words.setAttribute('aria-hidden', 'true');
            words.textContent = message;
            shown.replaceChild(words, shown.firstChild!);
        }
        note.insertAdjacentHTML('beforeend', (more ? '<span>' + escHtml(tn(more, '{0} more hit', '{0} more hits')) + '</span>' : '') +
            rest.map(function (part) { return '<a href="' + escHtml(part[1]) + '">' + escHtml(part[0]) + '</a>'; }).join(''));
        if (!add) return;
        note.insertAdjacentHTML('beforeend', '<button type="button" class="btn il-btn"><i class="bi bi-plus-lg"></i> ' + escHtml(t('Add Item')) + '</button>');
        note.lastChild!.addEventListener('click', add);
    }

    // What the text finds in the past, in groups of their own below everything else
    function before(past: SearchedPast | null | false | undefined, text?: string) {
        box.querySelectorAll('.desk-past').forEach(function (group) { group.remove(); });
        if (past) searchText!.groups(past, text!).forEach(function (group) { box.appendChild(group); });
    }

    function show(text: string, found: DeskFound, keep?: boolean, add?: (() => void) | null, message?: string) {
        clearTimeout(timer!);
        no++;
        hits = found.hits;
        of = text;
        at = -1;
        similar = !!found.similar;
        byHand = !!keep && !similar;
        list.innerHTML = hits.map(function (hit, i) { return row(hit, i, text); }).join('');
        line(similar ? t('Nothing found for "{0}". These items have similar words.', text) : message, found.more, found.rest, add);
        before(found.past, text);
        open(true);
        if (!similar) mark(0);
    }

    function say(message: string, add?: (() => void) | null | false, past?: SearchedPast | null | false, text?: string) {
        clearTimeout(timer!);
        no++;
        hits = [];
        of = null;
        list.innerHTML = '';
        line(message, 0, [], add);
        before(past, text);
        open(true);
    }

    // The two forms of a UPC-A, with and without a zero in front, are one code (server/src/stock/code-forms.ts)
    function plain(code: string) { return code.toLowerCase().replace(/^0(?=\d{12}$)/, ''); }

    function search() {
        var text = field.value.trim(), mine = ++no;
        clearTimeout(timer!);
        if (text.length < LEAST) { open(false); return; }
        find(text).then(function (found) {
            if (mine !== no) return;
            // "Add Item" also below hits, as the text can be the SKU of a new item that is part of others; not if an item has it
            var taken = found.hits.some(function (hit) { return hit.item && plain((hit.item as ItemRow).sku || '') === plain(text); });
            if (found.hits.length) show(text, found, false, taken ? null : deskAdd(text)); else say(t('No item found: {0}', text), deskAdd(text), found.past, text);
        }).catch(function (message) { if (mine === no) say(message); });
    }

    field.addEventListener('input', function () {
        clearTimeout(timer!);
        no++;
        scanned = null;
        if (inList) { open(false); inventoryList!.filter(field.value); return; }
        if (field.value.trim().length < LEAST) open(false); else timer = setTimeout(search, PAUSE);
    });
    function again() { if (!box.hidden || inList) return; if (of !== null && of === field.value.trim()) { open(true); if (at >= 0) mark(at); } else search(); }
    field.addEventListener('click', again);
    field.addEventListener('keydown', function (e) {
        if (e.isComposing) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (inList && box.hidden) inventoryList!.move(e.key === 'ArrowDown' ? 1 : -1);
            else if (box.hidden) again();
            else if (hits.length) { mark((e.key === 'ArrowDown' ? at + 1 : Math.max(at, 0) + hits.length - 1) % hits.length); byHand = true; }
        }
    });
    // Escape closes the hits, a second one empties the field
    (field.parentNode as HTMLElement).addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || box.hidden && !field.value) return;
        e.preventDefault();
        if (!box.hidden) { quiet(); field.focus(); return; }
        clear();
        if (inList) { field.value = ''; inventoryList!.filter(''); }
    });

    // The cursor stays in the field while a hit is pressed
    box.addEventListener('mousedown', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) {
        var chosen = (e.target as Element).closest<HTMLElement>('[data-hit]');
        if (chosen) deskOpen(hits[+chosen.dataset.hit!]!);
    });
    (field.parentNode as HTMLElement).addEventListener('focusout', function (e) { if (!field.parentNode!.contains(e.relatedTarget as Node | null)) quiet(); });
    document.addEventListener('pointerdown', function (e) { if (!box.hidden && !field.parentNode!.contains(e.target as Node)) quiet(); });

    window.deskField = {
        find: find, show: show, say: say, quiet: quiet, clear: clear,
        marked: function (text) { return !box.hidden && of === text && (byHand || !similar) ? hits[at] : undefined; },
        picked: function () { return byHand; },
        list: inList ? { hit: function (text) { return inventoryList!.hit(text); }, ask: function (text) { return inventoryList!.ask(text); },
            text: function () { return inventoryList!.text(); }, keep: function (text) { inventoryList!.keep(text); } } : null,
        code: function (text) { scanned = text; },
        scanned: function () { return scanned; },
        text: function () { var text = field.value.trim(); return inList && text === scanned ? inventoryList!.text() : text; }
    };
}());
