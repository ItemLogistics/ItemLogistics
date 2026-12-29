// The Terminal: a page of its own for a tablet at the counter, with one field for every code and name, and one card with large
// buttons for what was found. It books with the same requests as the scan window; adding stock is for Admin and Manager only.
// Its parts come before this file: the card of an item (terminal-item.ts) and kits (terminal-kits.ts). They use what is declared
// here, so these names are global, and no other script of the page may declare one of them.

let currentItem: ItemStatus | null = null;    // the one on the card
let lastItem: ItemStatus | null = null;       // stays after its card is gone, so that a location scanned next can take it
let trail = placeTrail();  // the locations scanned one after the other (box-card.js)
let unbooked = nothingUnbooked;    // the item scanned last if nothing was done with it yet
let cardItem: ItemStatus | null = null;       // the item the fields were filled in for
let listed: TerminalChoices = {};             // the location and the client in the list of matches, with the item of before

// ── The elements of the page ──────────────────────────────────────
/** An element that is always there; for one that can be missing: $id (terminal-kits.ts) */
function $(id: string): HTMLElement { return document.getElementById(id)!; }
/** The same for a field, or a button that can be switched off */
const inputOf = (id: string) => $(id) as HTMLInputElement;
const showIf = (id: string, isShown: boolean) => void $(id).classList.toggle('d-none', !isShown);
const esc = window.escHtml;

/** How many a field says; null when that is no number of pieces, and the message says so */
function quantityIn(id: string): number | null {
    const quantity = piecesFrom(inputOf(id).value);
    if (quantity === null) showAlert(noQuantity());
    return quantity;
}

/** Who takes it: the client picked for everything, else whoever the fields of the card name. */
function borrower(nameField: string, idField: string): { name: string; id: number | null } {
    const client = picked.get();
    if (client) return { name: client.displayName, id: client.id };
    return { name: inputOf(nameField).value.trim(), id: parseInt(inputOf(idField).value, 10) || null };
}

let alertTimer: number | undefined;
function showAlert(message: unknown, type = 'danger') {
    const box = $('term-alert');
    clearTimeout(alertTimer);
    box.className = `alert term-card fs-5 py-3 alert-${type}`;
    fillAlert(box, message);
    // On a card it stays until the next scan or booking: gone by itself it moved the buttons away under the finger
    if (type === 'success' && scans.on()) alertTimer = setTimeout(hideAlert, 2500);
}
function hideAlert() { $('term-alert').classList.add('d-none'); }
function hideDone() { if ($('term-alert').classList.contains('alert-success')) hideAlert(); }    // what it says is no longer so

/** Below the field there is one of these cards, or none. */
const CARDS = ['term-result', 'term-notfound', 'term-picker', 'term-location'];
function hideAllCards() {
    for (const id of CARDS) showIf(id, false);
    listed = {};
}

// ── Search ────────────────────────────────────────────────────────
// One field for everything. What is typed by hand is searched for as in the field at the top of the other pages, a code from a
// scanner or the camera is compared as a whole.
const searchInput = inputOf('term-search-input');
const codeEnded = scanEnds(searchInput);
let codeInField: string | null = null;    // the code in the field that a scanner typed or the camera read
let liveTimer: number | undefined;
let lookupNo = 0;    // the answer to an earlier lookup is ignored
let pickNo = 0;      // the lookup the picked client is from
let cameraScan = { no: -1, code: '' };    // the last lookup of a code the camera read, which stopped it

window.termSearch = () => {
    const entered = searchInput.value.trim();
    clearTimeout(liveTimer);
    if (entered) lookUp(findItems(entered, codeInField !== entered), entered);
};

searchInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    codeInField = codeEnded(e.timeStamp) ? searchInput.value.trim() : null;
    termSearch();
    searchInput.select();    // the next scan replaces this code
});

// In "Scan several" the list takes the keys of a scanner itself (scan-several.js)
sendScansTo(searchInput, function () { return !document.querySelector('.modal.show') && !scans.on(); });

// From the second letter on, a quarter of a second after the last one: what has the text in it is listed, and nothing is opened
searchInput.addEventListener('input', () => {
    const typed = searchInput.value.trim();
    clearTimeout(liveTimer);
    if (typed.length > 1) liveTimer = setTimeout(() => showMatches(typed), 250);
    else hideAllCards();
});

async function showMatches(typed: string) {
    const no = lookupNo, found = await searchItems(typed, true).catch(() => null);
    // Without an answer the page stays as it is. Somebody typed on meanwhile, or Enter started a lookup: that one counts
    if (!found || no !== lookupNo || searchInput.value.trim() !== typed) return;
    lookupNo++;
    currentItem = null;
    if (found.length === 0) { hideAllCards(); return; }
    showPicker(found, null, typed);
    // While a label is typed by hand, the item before it is still needed
    if (!/^LOC?\d*$/i.test(typed)) { lastItem = null; trail.end(); }
}

// Shows what was found: one item, a list to choose from, or "not found".
function lookUp(find: Promise<Found | null>, query?: string) {
    if (scans.on()) { scans.take(find, query); return; }
    picked.touch();
    var no = ++lookupNo, at = scans.switches(), since = picked.hand();
    var before = unbooked;
    unbooked = unbookedAfter(find, before);
    // Now, because a label can be scanned before the answer is here
    if (isLocationLabel(query!)) trail.scanned(query!, find); else { lastItem = null; trail.end(); }
    hideAlert();
    currentItem = null;    // an action that is still being sent must not bring the old card back
    find.then(function (found) {
        // Also if the next item was scanned meanwhile, otherwise it is booked on the client of before
        if (found && found.displayName !== undefined) { takeClient(found, no, before, since, query); return; }
        if (no !== lookupNo && at !== scans.switches()) { scans.switchedAway(query || found && (found.sku || found.name)); return; }
        if (no !== lookupNo) { if (!found || !found.id && !found.machine) missed(found && found.length && !found[0]!.similar ? t('Several matches. Scan it again.') : t('No item found.')); return; }
        if (found && found.contents) { showLocation(found); return; }
        if (found && found.machine) { showMachine(found.machine); return; }
        if (found && found.id) { loadItem(found); return; }
        if (found && found.length) showPicker(found, before, query!);
        else showNotFound();
        if (!listed.location) lastItem = null;
    }).catch(function (msg) {
        if (no !== lookupNo) { missed(msg); return; }
        hideAllCards();
        lastItem = null;
        showAlert(msg);
    });

    // It could have been the number of the next client, so it must not go unnoticed under the next item
    function missed(msg: string) { if (query) showAlert(query + ': ' + msg); }
}

// After an action. A lookup that was started meanwhile wins.
function refresh(no: number) {
    picked.touch();
    if (!currentItem || no !== lookupNo) return;
    itemStatus(currentItem.id, currentItem.unit)
        .then(function (item) { if (no === lookupNo && item && item.id) loadItem(item); })
        .catch(function () {});
}

// After a request without an answer: new numbers, and what was typed stays for another try.
function refreshKeepingTyped(no: number) {
    if (!currentItem || no !== lookupNo) return;
    var before = currentItem;
    itemStatus(before.id, before.unit)
        .then(function (item) { if (no === lookupNo && samePiece(currentItem, before) && item && item.id) loadItemKeepingTyped(item); })
        .catch(function () {});
}

// ── What was found ────────────────────────────────────────────────
function showNotFound() {
    currentItem = null;
    hideAllCards();
    showIf('term-notfound', true);
}

function showPicker(results: FoundChoices, before: Promise<ItemStatus | null> | null, query: string) {
    const card = $('term-picker'), bold = (text: string) => `<span class="fw-semibold">${esc(text)}</span>`, muted = (text: string) => `<span class="text-muted">${esc(text)}</span>`;
    const button = (opens: string, inside: string) => `<button class="btn btn-outline-secondary term-btn text-start" onclick="${opens}">${inside}</button>`;
    // An item: its name, the piece that was looked for, how many are there, where, and its tags
    const itemParts = (r: FoundAs<ItemRow> | FoundItem) => {
        const there = Math.max(r.availableQuantity, 0), pills = (r.tags || []).map((tag) => tagPillHtml(typeof tag === 'string' ? tag : tag.name));
        return [
            bold(r.name),
            r.unit ? `<span>${esc([serialText(r), assetText(r.unit)].filter(Boolean).join(' · '))}</span>` : '',
            `<span class="badge bg-${there ? 'success' : 'secondary'}">${t('{0} avail', there)}</span>`,
            r.location ? muted(placeText(r)) : '',
            pills.length ? `<div class="d-flex flex-wrap gap-1 mt-1">${pills.join('')}</div>` : ''
        ].join('');
    };
    const choice = (r: FoundChoice) => {
        if (r.contents) return button('termPickLocation()', `<i class="bi bi-geo-alt"></i>${bold(r.name)}`);
        if (r.displayName !== undefined) return button('termPickClient()', `<i class="bi bi-person"></i>${bold(r.displayName)}`);
        if (r.machine) return button(`termPickMachine(${r.machine.id})`, `<i class="bi bi-pc-display"></i>${bold(r.machine.name)}${muted(machineSays(r.machine))}`);
        return button(`termPick(${r.id}${r.unit ? `, { id: ${r.unit.id} }` : ''})`, itemParts(r));
    };
    hideAllCards();
    listed = { location: results.find((r) => r.contents !== undefined), client: results.find((r) => r.displayName !== undefined), before, items: results };
    $('term-picker-title').textContent = results[0]!.similar ? t('Nothing found for "{0}". These items have similar words.', query) : t('Select an item');
    $('term-picker-list').innerHTML = results.map(choice).join('') +
        (results.first ? `<p class="text-muted mb-0">${esc(t('These are the first {0} hits. More words narrow the search down.', results.first))}</p>` : '');
    card.classList.remove('d-none');
}
// In the list, a choice the list cannot take now is named like a scanned code. unit: the piece that was scanned (itemStatus)
window.termPick = function (id, unit) {
    var chosen = (listed.items || []).find(function (r) { return r.id === id && !r.contents && !r.displayName; });
    if (scans.on()) scans.take(itemStatus(id, unit), chosen && chosen.name, { chosen: true }); else lookUp(itemStatus(id, unit));
};
window.termPickLocation = function () { if (listed.location) scans.on() ? scans.take(Promise.resolve(listed.location), listed.location.name, { chosen: true }) : showLocation(listed.location); };
window.termPickClient = function () { if (listed.client) scans.on() ? scans.take(Promise.resolve(listed.client), listed.client.displayName, { chosen: true }) : takeClient(listed.client, ++lookupNo, listed.before!); };
window.termPickMachine = function (id) {
    var found = (listed.items || []).find((r): r is FoundMachine => r.machine !== undefined && r.machine.id === id);
    if (found) scans.on() ? scans.take(Promise.resolve(found), found.machine.name, { chosen: true }) : lookUp(Promise.resolve(found), found.machine.name);
};

// ── The client everything is booked on ────────────────────────────
const picked = clientPick($('term-for'), {
    button: 'btn btn-link p-0 fs-6', bar: 'mb-0 py-2 px-3 fs-5', ask: 'd-flex gap-2', input: 'form-control term-input', close: 'btn btn-outline-secondary term-btn px-3'
}, {
    changed: function (client) {
        if (client) pickNo = lookupNo;
        if ($id('term-kit-alert')) showIf('term-kit-alert', false);    // its button books on the client of before
        if (client) { inputOf('term-client-input').value = inputOf('term-client-id').value = ''; showIf('term-client-dd', false); }
        showPicked();
        if (scans && scans.on()) scans.client(client);
    },
    failed: function (message) { showAlert(message); }
});

// The card asks for a name only if nobody is picked
function showPicked() {
    var client = picked.get();
    ['term-client', 'term-kit-client'].forEach(function (id) { if ($id(id)) $(id).classList.toggle('d-none', !!client); });
    $('term-checkout-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out');
    if ($id('term-kit-text')) $('term-kit-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out Kit');
}

// A customer number was scanned. If an item was scanned just before, it is for this client. Let go of by hand (×) meanwhile: named (#51).
function takeClient(client: FoundClient, no: number, before: Promise<ItemStatus | null>, since?: number, code?: string) {
    if (no > pickNo && picked.late(since)) showAlert(t('{0}: ignored, the client was removed.', code || client.displayName), 'warning');
    else if (no > pickNo) { picked.set(client); pickNo = no; }
    if (no !== lookupNo) return;
    currentItem = null;
    hideAllCards();
    before.then(function (item) { if (item && no === lookupNo) bringBack(item); });
}

// A scanner typed a code into the client field of a card. Gives back what takes the client, once found: kept like one scanned into the
// search field, and as there (takeClient) not over a client that was scanned later or changed by hand meanwhile.
function scanIntoField() {
    var no = lookupNo, since = picked.hand();
    hideAlert();
    return function (client: ClientChosen) {
        if (no < pickNo) return;
        if (picked.late(since)) { showAlert(t('{0}: ignored, the client was removed.', client.number), 'warning'); return; }
        picked.set(client);
        pickNo = no;
    };
}

function bringBack(item: ItemStatus) {
    unbooked = Promise.resolve(item);
    if (cardItem !== item) { loadItem(item); return; }
    loadItemKeepingTyped(item);
}

// What was already typed for the item stays
function loadItemKeepingTyped(item: ItemStatus) {
    var typed = ['term-client-input', 'term-client-id', 'term-co-qty', 'term-co-job', 'term-adjust-qty', 'term-adjust-job', 'term-kit-co-qty', 'term-kit-job']
        .filter($id).map(function (id) { return { id: id, value: inputOf(id).value }; });
    loadItem(item);
    typed.forEach(function (field) { if ($id(field.id)) inputOf(field.id).value = field.value; });
}

function showLocation(location: FoundLocation) {
    var no = lookupNo;
    trail.show(location, function (box) { if (no === lookupNo) drawLocation(location, box); });
}
// before: the location scanned directly before this one, or null (box-card.js)
function drawLocation(location: FoundLocation, before: LocationFound | null) {
    hideAllCards();
    showIf('term-location', true);
    var item = lastItem, no = lookupNo, mine = unbooked;
    showLocationCard($('term-location-box'), location, item,
        { title: 'fw-bold fs-3 lh-sm', move: 'btn btn-primary term-btn term-btn-lg w-100', second: 'btn btn-outline-primary term-btn term-btn-lg w-100', row: 'btn btn-outline-secondary term-btn text-start' },
        {
            open: termPick, scans: scans, box: before,
            openBox: function (inner) { trail.end(); lookUp(findLocation(inner.code), inner.code); },
            sending: function () { trail.used(location); },
            moved: function (message) {
                if (lastItem === item) lastItem = null;
                if (unbooked === mine) unbooked = nothingUnbooked;
                trail.changed();
                done(message || t('{0} moved to {1}.', scanPieces.title(item!), location.name));
            },
            boxMoved: done,
            failed: function (message) { showAlert(message || t('Action failed.')); }
        });
    // Said, and the card is drawn with what is there now
    function done(message: string) {
        showAlert(message, 'success');
        if (no !== lookupNo) return;    // the next item was scanned meanwhile
        findLocation(location.code)
            .then(function (now) { if (no === lookupNo && now) showLocation(now); })
            .catch(function () {});
    }
}

/** Forgets what is on the page and what was scanned before it. An answer still on its way comes too late. */
function forget() {
    lookupNo++;
    hideAllCards();
    hideAlert();
    currentItem = lastItem = null;
    trail.end();
    unbooked = nothingUnbooked;
}

window.termReset = () => {
    clearTimeout(liveTimer);
    forget();
    searchInput.value = '';
    searchInput.focus();
};

window.termStep = (id, by) => { inputOf(id).value = String(Math.max((parseInt(inputOf(id).value, 10) || 1) + by, 1)); };

// ── Booking ───────────────────────────────────────────────────────
/** btn: off until the answer is there */
function apiPost(url: string, body: object, btn?: HTMLButtonElement | null, send = apiSend) {
    const setOff = (isOff: boolean) => { if (btn) btn.disabled = isOff; };
    setOff(true);
    var before = unbooked, no = lookupNo;
    unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
    return send(url, body).then(function (answer) {
        if (answer.status === 409 && no === lookupNo) unbooked = before;    // a question: nothing is booked yet
        return answer;
    }).catch(function (msg) {
        if (no === lookupNo) unbooked = before;
        if (msg === noAnswer()) refreshKeepingTyped(no);    // it may have been booked: the card shows what is true now
        throw msg;
    }).finally(() => setOff(false));
}

/** Books for the item on the card, says what was done, and shows the item as it is then. job: the field that is emptied then */
async function bookItem(button: string, url: string, body: object, says: (answer: Response) => string | Promise<string>, how: { job?: string; failed: string }) {
    const no = lookupNo;
    try {
        const said = await says(await apiPost(url, body, $(button) as HTMLButtonElement));
        if (how.job && no === lookupNo) clearJobNumber(how.job);
        showAlert(said, 'success');
        refresh(no);
    } catch (message) {
        showAlert(message || how.failed);
    }
}

window.termCheckout = () => {
    if (!currentItem) return;
    const { id, unit } = currentItem, to = borrower('term-client-input', 'term-client-id');
    if (!to.name) {
        showAlert(t('Enter a borrower name first.'), 'warning');
        $('term-client-input').focus();
        return;
    }
    const quantity = unit ? 1 : quantityIn('term-co-qty');    // one piece is one: its field is not shown
    if (quantity === null) return;
    const sent = { itemId: id, checkedOutBy: to.name, clientId: to.id, quantity, notes: null, jobNumber: jobNumberFrom('term-co-job'),
        ...(unit && { unitId: unit.id, recordId: saidThere($('term-reusable')) }) };
    const says = async (answer: Response) => t('Checked out to {0}.', (await answer.json() as CheckoutRecord).checkedOutBy);
    bookItem('term-checkout-btn', '/api/inventory/checkout', sent, says, { job: 'term-co-job', failed: t('Check out failed.') });
};

// The buttons of the card of a piece (unit-card.js), also those for its condition, its place and its write-off, are off until it is shown again
function bookOne(url: string, body: object, send = apiSend) {
    var buttons = $('term-reusable').querySelectorAll<HTMLButtonElement>('[data-act], [data-set], [data-set-condition], [data-put], [data-write-off]');
    buttons.forEach(function (b) { b.disabled = true; });
    var allow = function () { buttons.forEach(function (b) { b.disabled = false; }); };
    return apiPost(url, body, null, send).then(function (answer) { if (answer.status === 409) allow(); return answer; }, function (msg) { allow(); throw msg; });
}

// unitId: the piece that came back, when the record does not name it yet (#10). The return of a piece can be undone (check-in-undo.js)
// A part comes out of its machine with the same button (parts-card.js); how many is asked below its row. The item is that of the card:
// it can still be pressed while the next code is looked up, and then there is no currentItem
window.termCheckin = function (recordId, check, unitId) {
    var no = lookupNo, item = cardItem, sent: { recordId: number; notes: null; unitId?: number } = { recordId: recordId, notes: null }, part = installedRecord(item, recordId);
    if (part && !unitId) return takeOut(part, {
        at: document.querySelector('#term-active-list [data-record="' + recordId + '"]')!, look: { go: 'btn btn-primary term-btn px-3', btn: 'btn btn-outline-secondary term-btn px-3' }, failed: showAlert,
        book: function (url, body) {
            return bookOne(url, body).then(function () { showAlert(t('Taken out.'), 'success'); refresh(no); }).catch(function (msg) { showAlert(msg || t('Action failed.')); });
        }
    });
    if (unitId) sent.unitId = unitId;
    bookOne('/api/inventory/checkin', sent)
        .then((answer) => answer.json() as Promise<CheckedInRecord>)
        .then(function (record) {
            showAlert(part ? t('Taken out.') : check ? t('Back in stock.') : t('Checked in.'), 'success');
            refresh(no);
            if (record.unit) offerPieceUndo(record, item!.name, !!check, !!unitId);
        })
        .catch(function (msg) { showAlert(msg || t('Check in failed.')); });
};
// Undone, or too late for it: the card says who has the piece now. By then it can be that of the next item, with something typed
['checkin-undone', 'checkin-not-undone'].forEach(function (name) {
    document.addEventListener(name, function (e) { e.preventDefault(); hideDone(); refreshKeepingTyped(lookupNo); });
});

// For Admin and Manager, on the card of a piece: it turned up, or it is the one that was lost without its number
function termOnPiece(url: string, body: object, said: string) {
    var no = lookupNo;
    bookOne(url, body).then(function () { showAlert(said, 'success'); refresh(no); }).catch(function (msg) { showAlert(msg || t('Action failed.')); });
}

window.termConsume = () => {
    if (!currentItem) return;
    if (picked.expired()) { showAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
    const quantity = quantityIn('term-adjust-qty'), client = picked.get();
    if (quantity === null) return;
    const sent = { itemId: currentItem.id, quantity, notes: null, jobNumber: jobNumberFrom('term-adjust-job'), clientId: client && client.id };
    bookItem('term-consume-btn', '/api/inventory/consume', sent, () => consumedText(quantity, client), { job: 'term-adjust-job', failed: t('Consume failed.') });
};

// Only Admin and Manager have the button. A job number is only for what is used, so one that was typed goes
window.termRestock = () => {
    if (!currentItem || !$id('term-restock-btn')) return;
    const quantity = quantityIn('term-adjust-qty');
    if (quantity === null) return;
    clearJobNumber('term-adjust-job');
    bookItem('term-restock-btn', '/api/inventory/restock', { itemId: currentItem.id, quantity, notes: null },
        () => tn(quantity, 'Restocked {0} unit.', 'Restocked {0} units.'), { failed: t('Restock failed.') });
};

clientField(inputOf('term-client-input'), inputOf('term-client-id'), $('term-client-dd'), { scan: scanIntoField, failed: function (message) { showAlert(message); } });

// ── Scan several (scan-several.js) ────────────────────────────────
// Everything scanned goes into one list instead of onto the card, in the order it was scanned. A var: install.js asks for it on window,
// and the client picked above asks for it before it is there.
var scans: ScanSeveral = scanSeveral($('term-list-box'),
    { btn: 'btn btn-outline-primary term-btn', chosen: 'btn btn-primary term-btn', remove: 'btn btn-outline-danger term-btn px-3',
      input: 'form-control term-input', big: 'btn btn-primary term-btn term-btn-lg w-100 mt-2', close: 'btn btn-outline-secondary term-btn px-3' },
    {
        alert: showAlert, hide: hideAlert, alertBox: $('term-alert'), picked: picked, field: searchInput,
        active: function () { return !document.querySelector('.modal.show'); },
        begin: function () { lookupNo++; },
        pick: function (found, query) { showPicker(found, null, query); }, clear: hideAllCards,
        openKit: function (kitId) { lookUp(itemStatus(kitId)); },
        switched: function (on) {
            forget();
            $('term-list').classList.toggle('d-none', !on);
            $('term-for').classList.toggle('d-none', on);    // "Where to" of the list says to whom, only once on the screen
            $('term-app').classList.toggle('term-listing', on);
            $('term-list-btn').className = 'btn term-btn w-100 mt-2 ' + (on ? 'btn-primary' : 'btn-outline-primary');
            $('term-list-btn').setAttribute('aria-pressed', String(on));
            $('term-list-text').textContent = on ? t('One at a time') : t('Scan several');
        }
    });
window.termToggleList = scans.toggle;
scans.start();

// ── The camera ────────────────────────────────────────────────────
const video = $('term-scan-video') as HTMLVideoElement;
let reading: BarcodeReading | null = null;    // while the camera is on

/** The picture of the camera with its stop button; the page makes room for it. */
function showCamera(isOn: boolean) {
    showIf('term-scan-wrap', isOn);
    $('term-app').classList.toggle('term-camera', isOn);
}

// ignored: a code in front of the camera that was read already (showPiece, terminal-item.ts)
window.termStartScan = function (ignored) {
    if (!window.isSecureContext) { showAlert(t('Camera needs HTTPS. Type the SKU instead.'), 'warning'); return; }
    if (reading) return;    // its button stays beside the field, also while it is on
    showCamera(true);
    reading = BarcodeScanner.scanFromVideo(video, {
        // In the list the camera stays on: one label after the other, each counted once while it is in the picture
        continuous: scans.on, ignore: ignored,
        onResult: function (text, picture, near, format, counted) {
            if (scans.on()) { scans.camera(text, picture, near, format, counted); return; }
            termStopScan();
            searchInput.value = text;
            codeInField = searchInput.value.trim();    // as termSearch reads it: the field drops line breaks
            termSearch();
            cameraScan = { no: lookupNo, code: text };
        },
        onError: (error) => {
            termStopScan();
            showAlert(t('Camera unavailable: {0}', (error as Error).message || error), 'warning');
        }
    });
};

window.termStopScan = () => {
    const picture = video.srcObject as MediaStream | null;
    reading?.stop();
    reading = null;
    if (picture) {
        for (const track of picture.getTracks()) track.stop();
        video.srcObject = null;
    }
    showCamera(false);
};

// ── Light and dark ────────────────────────────────────────────────
// The choice is kept as on the other pages (theme.js reads it); the button shows what a press changes to
const isDark = () => document.documentElement.dataset.bsTheme === 'dark';
const drawThemeButton = () => { $('term-theme-icon').className = `bi bi-${isDark() ? 'sun' : 'moon'}`; };
window.termToggleTheme = () => {
    const theme = isDark() ? 'light' : 'dark';
    localStorage.setItem('it-theme', theme);
    document.documentElement.dataset.bsTheme = theme;
    drawThemeButton();
};
drawThemeButton();
