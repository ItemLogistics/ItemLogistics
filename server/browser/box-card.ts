// A box and its new place (#23): the label of a location and then the label of another one offer to put the first one, with
// everything in it, into the second. Used by the scan window and the Terminal, on the card of a location (location-card.js).
// Loaded for everybody who is signed in, also without the scripts of "Scan several".

// Which locations were scanned one directly after the other: the last one and the one before it. Every other scan or search
// ends it, and so does the page. What was found counts, not only what was scanned: a label can come before the answer to the last one.
window.placeTrail = function () {
    var before: BoxTrailStep | null = null, last: BoxTrailStep | null = null;    // { key, place: Promise of the location, or of null }
    function key(code: string): string { return code.trim().toUpperCase().replace(/^LOC0*/, ''); }
    return {
        // A label was scanned; find: the promise of what it stands for. The same label again is no other location
        scanned: function (code, find) {
            var place = find.then(function (found) { return ([] as FoundChoice[]).concat(found || []).find(function (r) { return r.contents; }) as FoundLocation | undefined || null; }, function () { return null; });
            if (last && last.key === key(code)) last.place = place;
            else { before = last; last = { key: key(code), place: place }; }
        },
        end: function () { before = last = null; },
        // The offer on the card of this location was used: the next label begins anew. The label of the next box can be scanned
        // already, while the card still shows (Terminal): then only the location is let go of, or it would be offered to that box
        used: function (location) {
            if (last && last.key === key(location.code)) before = last = null;
            else if (before && before.key === key(location.code)) before = null;
        },
        // An item was moved with a card: how many are in the locations is asked for again. Without an answer the one of before counts
        changed: function () {
            [before, last].forEach(function (one) {
                if (one) one.place = one.place.then(function (known) { return known && findLocation(known.code).catch(function () { return known; }); });
            });
        },
        // The card of a location is about to be drawn: draw gets the one scanned before it, or null, once its answer is there.
        // What the card shows is what the next label finds here: something may have been put into it since the scan
        show: function (location, draw) {
            if (last && last.key === key(location.code)) last.place = Promise.resolve(location);
            if (before) before.place.then(draw); else draw(null);
        }
    };
};

(function () {
    // An element with its text and other elements; a name is only ever text
    function make<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, children: (Node | string)[]): HTMLElementTagNameMap[Tag] {
        var el = document.createElement(tag);
        el.className = className;
        children.forEach(function (child) { el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child); });
        return el;
    }
    function button(className: string, mark: string, children: (Node | string)[]): HTMLButtonElement {
        var el = make('button', className, children);
        el.type = 'button';
        el.setAttribute(mark, '');
        return el;
    }

    // The offer to put the location scanned before (on.box) into this one, or null. Nothing is said where nobody asked to move
    // anything: a shelf and then a box on it is how both are looked at. second: there is an offer for an item above it.
    // on.sending(): the button was used. on.boxMoved(message), on.failed(message).
    window.boxOffer = function (location, look, on, second) {
        var box = on.box, has = function (places: { id: number }[] | undefined) { return (places || []).some(function (place) { return place.id === box!.id; }); };
        if (!box || !location.canMove || box.id === location.id) return null;
        if (has(location.boxes)) return make('div', 'alert alert-info py-2 px-3 mb-3', [t('{0} is already here.', box.name)]);
        if (location.check || has(location.inside)) return null;
        var items = box.itemsWithin === undefined ? box.contents.length : box.itemsWithin;
        var move = button((second ? look.second : look.move) + ' mt-2', 'data-move-box', [make('i', 'bi bi-box-seam me-1', []), t('Move to {0}', location.name)]);
        move.addEventListener('click', function () {
            move.disabled = true;
            on.sending();
            apiSend('/api/inventory/locations/move', { id: box!.id, parentId: location.id })
                .then(function () { on.boxMoved(t('{0} moved to {1}.', box!.name, location.name)); }, function (message) { move.disabled = false; on.failed(message); });
        });
        return make('div', 'alert alert-primary py-2 px-3 mb-3', [
            make('div', 'fw-semibold', [items ? tn(items, 'Move {1} with {0} item to {2}?', 'Move {1} with {0} items to {2}?', box.name, location.name) : t('Move {0} to {1}?', box.name, location.name)]), move]);
    };

    // The locations directly in this one, each a button that opens its card (on.openBox), or null
    window.boxList = function (location, look, on) {
        var boxes = location.boxes || [];
        if (!boxes.length) return null;
        return make('div', 'mt-3', [make('div', 'text-muted small mb-1', [tn(boxes.length, '{0} other location here:', '{0} other locations here:')]),
            make('div', 'd-grid gap-1', boxes.map(function (box) {
                var row = button(look.row, 'data-box', [make('i', 'bi bi-box-seam me-1', []), make('span', 'fw-semibold', [box.name]), make('span', 'ms-2', [tn(box.items, '{0} item', '{0} items')])]
                    .concat(box.check ? [make('span', 'badge bg-info text-dark ms-2', [t('Check place')])] : []));
                row.addEventListener('click', function () { on.openBox(box); });
                return row;
            }))]);
    };
}());
