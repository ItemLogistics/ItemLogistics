// A barcode scanner (USB or Bluetooth) types like a keyboard, faster than a person, and ends with Enter. While "Scan
// several" is on, its codes are taken wherever the cursor is, also when no field has it: no field needs the cursor, so
// the on-screen keyboard of a phone or tablet stays closed. The same test as in sendScansTo (site.js): keys less than
// 50 ms apart, at least three, then Enter.
//
// scanKeys(isActive, on): on.code(code) a scan; on.typed(text) a person types while no field has the cursor (a keyboard,
// not the scanner): the page puts it into its search field, and the next keys follow there.
// - No field, or a button, has the cursor: the keys of a scan do nothing else, and its Enter presses no button.
// - A field that takes scans itself (data-own-scans: the search field, "Where to", the job number) is left alone.
// - Any other field (the quantity of a row): it gets back what it had, as in sendScansTo.
(function () {
    var GAP = 50, LEAST = 3;
    var HUMAN = 1000;    // keys of a person this close belong together

    // What came before Enter. key(): a key, at its time, typed into place (an element), whose field had `before`;
    // fast: it came as fast as a scanner types; ended: the keys before it, if it did not. enter(): the scan the keys
    // before it make, { code, place, before }, or null. A scan stays one when the element with the cursor changes in
    // the middle of it: the list redraws its rows when the answer to the scan before comes.
    function reader() {
        var burst = null;
        return {
            key: function (key, at, place, before) {
                var fast = !!burst && at - burst.at < GAP;
                var ended = fast ? null : burst;
                if (!fast) burst = { code: '', place: place, before: before };
                burst.code += key;
                burst.at = at;
                return { fast: fast, ended: ended };
            },
            enter: function (at) {
                var done = burst;
                burst = null;
                return done && at - done.at < GAP && done.code.length >= LEAST ? done : null;
            },
            reset: function () { burst = null; }
        };
    }

    // own: takes scans itself; field: has a value to keep; none: the keys go nowhere (the page, a button, a switch)
    function kind(el) {
        if (!el || !el.matches) return 'none';
        if (el.isContentEditable || el.matches('select')) return 'skip';
        if (!el.matches('input:not([type=radio]):not([type=checkbox]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color]):not([type=file]), textarea')) return 'none';
        return el.hasAttribute('data-own-scans') ? 'own' : 'field';
    }

    window.scanKeys = function (isActive, on) {
        var keys = reader();
        // Before the handlers of the page, so that the Enter of a scan presses no button and reaches no field
        window.addEventListener('keydown', function (e) {
            var place = e.target, what = kind(place);
            if (!isActive() || what === 'own' || what === 'skip' || e.ctrlKey || e.altKey || e.metaKey) { keys.reset(); return; }
            if (e.key === 'Enter') {
                var scan = keys.enter(e.timeStamp);
                if (!scan) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                if (scan.before !== null && scan.place.value !== scan.before) scan.place.value = scan.before;
                on.code(scan.code);
                return;
            }
            if (!e.key || e.key.length !== 1) return;
            var typed = keys.key(e.key, e.timeStamp, place, what === 'field' ? place.value : null);
            if (what !== 'none') return;
            // A scanner: a space must not press the button that has the cursor
            if (typed.fast) { e.preventDefault(); return; }
            // A person types on a keyboard: from now on into the search field, with what was typed before
            var before = typed.ended;
            if (before && before.place === place && e.timeStamp - before.at < HUMAN) {
                keys.reset();
                on.typed(before.code);
            }
        }, true);
    };
    window.scanKeys.reader = reader;
    window.scanKeys.kind = kind;
}());
