// What the camera reads for "Scan several" (scan-several.js, which comes after this file): the codes it counted lately, the two
// labels on the box of one piece, and the codes that are not found.
//
// messages: the message about the scans the list did not take (scan-messages.js). list: what "Scan several" does with a code:
//   take(find, query, from): it is looked up and goes into the list. problem(name, message, type): it is named, with the sound.
//   booked(): how many lists were booked. switches(): how often the switch between the list and one item was used.
window.scanCamera = function (messages, list) {
    var HOLD = 800;         // ms a code of the camera that is not found waits for a label to count before it is named
    var BACK = 500;         // ms more for a maker's code (a box turned slowly): its line and sound come only then
    var KNOWN = 200;        // codes of the camera whose answer is remembered
    var holding = 0, holds: Promise<unknown> = Promise.resolve();    // codes of the camera not found, waiting to be named (HOLD)
    var lately = new Map<string, ScanSeen>(); // the codes the camera counted, the last count last: code -> { code, at, known: Promise of true if it is known,
                            // item: Promise of { id, piece } if it is an item or a piece of one with a serial number, else of null,
                            // list: the number of lists booked when it went into the list by its SKU }
    var counts: ScanSeen[] = [];        // the last counts of the camera with their codes, also of a code that counted again since

    // A code the camera counted: when, and whether it is known once it is looked up. A later count of it wins in lately.
    function count(code: string, find: Promise<Found | FoundNothing | null>): ScanSeen {
        var known = find.then(function (f) { return !!f && !f.length && !!(f.id || f.displayName || f.contents || f.machine); }, function () { return false; });
        lately.delete(code);
        var item = find.then(function (f) { return f && f.id && !f.displayName && !f.contents ? { id: f.id, piece: hasNumber(f) } : null; }, function () { return null; });
        var seen: ScanSeen = { code: code, at: Date.now(), known: known, item: item };
        lately.set(code, seen);
        if (lately.size > KNOWN) lately.delete(lately.keys().next().value!);
        if (counts.push(seen) > KNOWN) counts.shift();
        return seen;
    }
    // A piece with a serial number (#10). One whose number was removed is refused, so its label is no scan of a box.
    function hasNumber(found: Found) { return !!found.unit && found.unit.state !== 'removed'; }
    // A box with the label of its item and the sticker of its serial number is one scan, the piece, in either order: they are in
    // one picture, or counted within HOLD of each other. Resolves for a piece with the count of the SKU label that is taken
    // back once the piece is in the list, for a SKU with true when its piece was read; else with null. The label of the SKU is
    // the same on every box in the picture, so its count is taken back only once, and only if it is of this list. The answers may
    // come long after the scans, so it goes by the times and the picture of this count (from.seen, from.beside: the counts of the
    // codes in it), not by what the camera reads meanwhile: the next box may have the same label.
    function sameBox(from: ScanFrom, found: FoundItem) {
        var mine = from.seen!, piece = hasNumber(found);
        var beside = from.beside!.filter(function (seen) { return !piece || from.counted!.indexOf(seen.code) >= 0; });
        var others = counts.filter(function (seen) {
            return seen.code !== mine.code && (beside.indexOf(seen) >= 0
                || Math.abs(seen.at - mine.at) <= HOLD && !(piece && beside.some(function (b) { return b.code === seen.code; })));
        });
        return Promise.all(others.map(function (seen) { return seen.item; })).then(function (items) {
            var fits = others.filter(function (seen, i) { return !!items[i] && items[i].id === found.id && items[i].piece === !piece && (!piece || seen.list === list.booked()); });
            return !fits.length ? null : piece ? fits[fits.length - 1] : true;
        });
    }
    // A code of the camera that is not found: not named at once. Beside a known label it is the other code on that box:
    // known are a code in its picture or one counted within HOLD before it or until it is named (it came into the picture
    // just before the label). A maker's code is also beside one read in the pictures of the last moment (near: a box
    // turned), and it waits HOLD and BACK. Alone, it is named with the other sound: the label of another box. Beside a
    // known label, a maker's code gets a quiet line, so that a box with only its maker's code is not lost without a word;
    // not when the list was booked meanwhile: that box was booked, and the message says so (#68). Any other code is
    // dropped (a serial number sticker).
    function hold(code: string, frame: string[], near: string[], format?: string) {
        var at = list.switches(), was = list.booked(), since = lately.has(code) ? lately.get(code)!.at : Date.now(), makers = scanKeys.maker(code, format);
        holding++;
        var held = new Promise(function (resolve) { setTimeout(resolve, makers ? HOLD + BACK : HOLD); }).then(function () {
            var others: Promise<boolean>[] = [];
            lately.forEach(function (seen, other) {
                if (other !== code && (frame.indexOf(other) >= 0 || seen.at >= since - HOLD || makers && near.indexOf(other) >= 0)) others.push(seen.known);
            });
            return Promise.all(others);
        }).then(function (answers) {
            holding--;
            if (at !== list.switches()) return;
            var lines = messages.lines(), named = function (l: ScanSeveralLine) { return l.names.join() === code; };
            if (answers.indexOf(true) < 0) { messages.drop(function (l) { return named(l) && messages.quiet(l); }); list.problem(code, t('No item found.'), 'danger'); }
            else if (makers && was === list.booked() && !lines.some(function (l) { return named(l) && l.message === t('No item found.'); })) messages.note(code, messages.quietText(), 'info');
        });
        holds = Promise.all([holds, held]);
    }

    // A label the camera counted, with the codes in its picture, those read in the pictures of the last moment, its format and
    // the codes of the picture that have counted too (BarcodeScanner)
    function camera(text: string, picture?: string[], near?: string[], format?: string, counted?: string[]) {
        var find = findItems(text), others = function (codes?: string[]) { return (codes || []).filter(function (c) { return c && c !== text; }); };
        var from: ScanFrom = { camera: true, frame: others(picture), near: others(near || picture), format: format, counted: others(counted || picture), seen: count(text, find), beside: [] };
        // Once all codes of the picture have counted
        Promise.resolve().then(function () { from.beside = from.frame!.map(function (c) { return lately.get(c); }).filter(Boolean) as ScanSeen[]; });
        list.take(find, text, from);
    }

    return {
        camera: camera, sameBox: sameBox, hold: hold,
        // How many codes wait to be named, and a promise for when they are
        holding: function () { return holding; },
        held: function () { return holds; }
    };
};
