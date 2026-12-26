// A barcode scanner (USB or Bluetooth) types like a keyboard, faster than a person, and ends with Enter. While "Scan
// several" is on, its codes are taken wherever the cursor is, except in fields being typed in. Keys typed while no field
// has the cursor (the page, a button, the switch) go into the search field, as on one item at a time (sendScansTo, #7),
// and its Enter searches there: nothing is lost and no button is pressed, however slow the scanner or short the code.
// The search field then holds the cursor with inputmode none, so the on-screen keyboard of a phone or tablet stays
// closed (the keys come from the scanner, not from the screen); tapping the field opens it again.
//
// scanKeys(isActive, on): on.typed(append) keys while no field has the cursor: the page puts the cursor into its search
// field on.field, keeping what was typed just before (append) or replacing it. on.code(code) a scan typed into another
// field, which gets back what it had (the quantity of a row; the same test as in sendScansTo: keys less than 50 ms apart,
// at least three, then Enter). The cursor then goes to the search field as by on.typed, so that the next scan is not
// typed into the quantity: the first keys of a code are no scan yet and would be taken as digits. on.enter() Enter in the empty search field: the page may book the list (true: done); not
// within a second of an Enter that searched or scanned, which a person may press twice.
// A field that takes scans itself (data-own-scans: "Where to", the job number) is left alone.
(function () {
    var GAP = 50, LEAST = 3;
    var SAME = 200;      // keys this close belong to the same code
    var CALM = 300;      // an Enter this soon after another key is the scanner's (some send two)
    var AGAIN = 1000;    // an Enter this soon after the one that searched is not one that books

    // What came before Enter. key(): a key, at its time, typed into place (an element), whose field had `before`;
    // fast: it came as fast as a scanner types; ended: the keys before it, if it did not. enter(): the scan the keys
    // before it make, { code, place, before, held }, or null; held: some of its keys were held back from the page. A scan stays one when the element with the cursor changes in
    // the middle of it: the list redraws its rows when the answer to the scan before comes.
    // While a scan is typed into a field (three fast keys), the field says what it had before (data-scan-before), so
    // that a row drawn again meanwhile keeps that and not the half code (scanListCore.settle, scanKeys.before). Each key
    // typed into a field also leaves when it came and what the field had before its keys (data-key-at, data-key-before):
    // a row drawn again less than GAP after a key may be in the middle of the first keys of a code.
    function reader(): ScanKeyReader {
        var burst: ScanBurst | null = null;
        function mark(on: boolean, at?: number) {
            var place = burst && burst.place;
            if (!place || !place.setAttribute || burst!.before === null) return;
            if (on) place.setAttribute('data-scan-before', burst!.before); else place.removeAttribute('data-scan-before');
            if (at === undefined) { place.removeAttribute('data-key-at'); place.removeAttribute('data-key-before'); return; }
            place.setAttribute('data-key-at', String(at));
            place.setAttribute('data-key-before', burst!.before);
        }
        return {
            key: function (key, at, place, before) {
                var fast = !!burst && at - burst.at < GAP;
                var ended = fast ? null : burst;
                if (!fast) { mark(false); burst = { code: '', place: place, before: before } as /* at follows */ ScanBurst; }
                burst!.code += key;
                burst!.at = at;
                // not two digits of a quantity typed fast by a person
                mark(fast && burst!.code.length >= LEAST, place === burst!.place ? at : undefined);
                return { fast: fast, ended: ended };
            },
            enter: function (at) {
                var done = burst;
                mark(false);
                burst = null;
                return done && at - done.at < GAP && done.code.length >= LEAST ? done : null;
            },
            reset: function () { mark(false); burst = null; },
            // the keys since the last Enter, as enter() gives them, also when they are no scan
            open: function () { return burst; }
        };
    }

    // own: takes scans itself; field: has a value to keep; none: the keys go nowhere (the page, a button, a switch)
    function kind(el: HTMLElement | null) {
        if (!el || !el.matches) return 'none';
        if (el.isContentEditable || el.matches('select')) return 'skip';
        if (!el.matches('input:not([type=radio]):not([type=checkbox]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]):not([type=file]), textarea')) return 'none';
        return el.hasAttribute('data-own-scans') ? 'own' : 'field';
    }

    window.scanKeys = function (isActive, on) {
        var keys = reader(), last = -Infinity, lastChar = -Infinity, searched = -Infinity;
        // Before the handlers of the page, so that the Enter of a scan presses no button and reaches no field
        window.addEventListener('keydown', function (e) {
            var place = e.target as HTMLInputElement | null, what = kind(place), before = last;
            last = e.timeStamp;
            if (!isActive() || what === 'skip' || e.ctrlKey || e.altKey || e.metaKey) { keys.reset(); return; }
            if (what === 'own') {
                keys.reset();
                if (e.key !== 'Enter') return;
                if (place!.value.trim() || place !== on.field) { searched = e.timeStamp; return; }
                if (e.timeStamp - before >= CALM && e.timeStamp - searched >= AGAIN && on.enter && on.enter()) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                }
                return;
            }
            // The cursor goes on to the next field: what was typed is no scan
            if (e.key === 'Tab') { keys.reset(); return; }
            if (e.key === 'Enter') {
                var open = keys.open(), scan = keys.enter(e.timeStamp);
                // A late Enter after keys that were held back (below): a scan all the same, nothing is lost
                if (!scan && open && open.held && what === 'none') scan = open;
                if (!scan || scan.before === null) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                searched = e.timeStamp;
                if (scan.place!.value !== scan.before) scan.place!.value = scan.before;
                // The field is left as by Tab, it keeps what it had. Not if a redraw took the cursor already.
                if (kind(scan.place) === 'field' && document.activeElement === scan.place) on.typed(false);
                on.code(scan.code);
                return;
            }
            if (!e.key || e.key.length !== 1) return;
            var previous = lastChar;
            lastChar = e.timeStamp;
            if (what === 'field') { keys.key(e.key, e.timeStamp, place, place!.value); return; }
            // A scan into a field whose row was redrawn in the middle of it (the answer to the scan before): the rest of it
            // is held back, the field gets back what it had
            var typed = keys.key(e.key, e.timeStamp, place, null);
            if (typed.fast && keys.open()!.before !== null) { keys.open()!.held = true; e.preventDefault(); return; }
            keys.reset();
            // A space alone presses the button that has the cursor
            if (e.key !== ' ') on.typed(e.timeStamp - previous < SAME);
        }, true);
    } as /* its other functions are put on it below */ ScanKeys;
    // What a field had before the keys being typed into it may be a scan: three fast keys, or a key less than GAP ago
    // (the first keys of a code). null: what it has is typed.
    window.scanKeys.before = function (field, now) {
        if (field.hasAttribute('data-scan-before')) return field.getAttribute('data-scan-before');
        var at = field.hasAttribute('data-key-at') ? +field.getAttribute('data-key-at')! : -Infinity;
        return now - at < GAP ? field.getAttribute('data-key-before') : null;
    };

    // A field that takes the scans typed into it itself ("Where to", the job number of scan-list.js): it gets back what it
    // had and the code goes to on.scan. A scan as above: at least three keys less than GAP apart, then Enter.
    // on.state(): what the field has now; on.back(state): puts it back. on.typed(): optional, the field was changed; what it
    // gives back is undone for the keys of a scan (#8).
    // on.scan(code, early, decided): early: the keys typed at the end of the field less than SAME before the scan ('' for
    // none). They may be its first keys, which a scanner sent slowly, or typed by hand just before it. The field keeps
    // them until decided(n) says that the last n of them belong to the code (#68). decided gives back on.left(): true if the
    // field, left while this was open (undecided), still has what was typed over or emptied by hand.
    window.scanKeys.field = function (field, on) {
        // keys: the last ones, { key, at, first (GAP or more after the key before), state, after: the text with it, undo },
        // those before the last first one no older than SAME before it. begun: when the first key was typed that no pause of SAME came after.
        var keys: ScanKeysTyped<ReturnType<typeof on.state>>[] = [], begun = 0, deciding = 0;
        function start() { var i = keys.length - 1; while (i > 0 && !keys[i]!.first) i--; return i; }
        function text(some: typeof keys) { return some.map(function (k) { return k.key; }).join(''); }
        function undo(some: typeof keys) { some.slice().reverse().forEach(function (k) { k.undo.splice(0).reverse().forEach(function (u) { u(); }); }); }
        // Typed at the end of what the field had, also over a selection that went to its end (Tab selects the whole text)
        function atEnd(k: typeof keys[number]) { return !!k.after && k.after === k.state.value.slice(0, k.after.length - 1) + k.key; }
        // The keys just before the scan, each typed at the end, with nothing else changed between them
        function before(from: number) {
            var i = from;
            while (i > 0 && atEnd(keys[i - 1]!) && keys[i]!.state.value === keys[i - 1]!.after) i--;
            return keys.slice(i, from);
        }
        // All keys typed since the last pause may still be those of a scan whose Enter comes
        function open(now: number) {
            if (!keys.length) return false;
            var from = start(), quiet = now - keys[keys.length - 1]!.at;
            var coming = quiet < (keys.length - from >= LEAST ? SAME : GAP);
            return begun > (coming ? keys[from]!.at : now) - SAME;
        }
        field.addEventListener('input', function () {
            var back = on.typed && on.typed(), last = keys[keys.length - 1];
            if (!last) return;
            if (last.after === undefined) last.after = field.value;
            if (back) last.undo.push(back);
        });
        if (on.scan) field.setAttribute('data-own-scans', '');
        if (on.scan) field.addEventListener('keydown', function (e) {
            var last = keys[keys.length - 1], fast = !!last && e.timeStamp - last.at < GAP;
            if (e.key === 'Enter') {
                var from = start(), scan = keys.slice(from), early = fast && scan.length >= LEAST ? before(from) : null;
                keys = [];
                if (!early) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                on.back(scan[0]!.state);
                undo(scan);
                deciding += early.length ? 1 : 0;
                field.blur();
                if (!early.length) { on.scan!(text(scan), ''); return; }
                var said = false;
                on.scan!(text(scan), text(early), function (n) {
                    if (said) return false;
                    said = true;
                    deciding--;
                    var own = n ? early!.slice(-n) : [];
                    // Not over what came into the field meanwhile
                    if (n && field.value === scan[0]!.state.value) on.back(own[0]!.state);
                    undo(own);
                    return !undecided() && !!on.left && on.left();
                });
                return;
            }
            // Corrected by hand: what was typed before is no scan
            if (e.key === 'Backspace' || e.key === 'Delete') { keys = []; return; }
            if (!e.key || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
            if (!last || e.timeStamp - last.at >= SAME) begun = e.timeStamp;
            if (!fast) keys = keys.filter(function (k) { return e.timeStamp - k.at < SAME; });
            keys.push({ key: e.key, at: e.timeStamp, first: !fast, state: on.state(), undo: [] });
        });
        // The Enter of a scan has come, but not yet the answer which of the early keys belong to it
        function undecided() { return deciding > 0; }
        // A promise for when the keys typed last are those of a scan that was taken, or typed by hand for certain
        function ended(): Promise<void> {
            return !undecided() && !open(performance.now()) ? Promise.resolve()
                : new Promise<void>(function (resolve) { setTimeout(resolve, 20); }).then(ended);
        }
        return { undecided: undecided, ended: ended };
    };
    // A maker's code: by the format the camera read it in (BarcodeScanner's names); not known, 8, 12, 13 or 14 digits with
    // their check digit (EAN, UPC, GTIN; 8 also as UPC-E). ITF is one as the ITF-14 of a carton, a GTIN: shops and
    // couriers use ITF of other lengths. The labels of this app are Code 128 or QR, never one.
    window.scanKeys.maker = function (code, format) {
        if (format && format !== 'itf') return ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'databar', 'databar_exp'].indexOf(format) >= 0;
        if (!(format ? /^\d{14}$/ : /^(\d{8}|\d{12,14})$/).test(code)) return false;
        var d = code.split('').map(Number), m = d.slice(1, 7), f = m[5]!;
        function valid(digits: (number | undefined)[]) {
            var sum = 0;
            for (var i = digits.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) sum += digits[i]! * weight;
            return (10 - sum % 10) % 10 === digits[digits.length - 1];
        }
        return valid(d) || d.length === 8 && valid([d[0]].concat(f < 3 ? [m[0], m[1], f, 0, 0, 0, 0, m[2], m[3], m[4]]
            : f === 3 ? [m[0], m[1], m[2], 0, 0, 0, 0, 0, m[3], m[4]] : f === 4 ? [m[0], m[1], m[2], m[3], 0, 0, 0, 0, 0, m[4]]
            : [m[0], m[1], m[2], m[3], m[4], 0, 0, 0, 0, f], [d[7]]));
    };
    window.scanKeys.reader = reader;
    window.scanKeys.kind = kind;
}());
