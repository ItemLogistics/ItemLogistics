// The message of "Scan several" about the scans its list did not take (scan-several.js, which comes after this file): one line for
// each, so that all of them can be scanned again, until another message comes.
//
// look: the classes of the list (scanList). page: the page around it, with its line for messages (scanSeveral). openKit(kitId):
// the button beside a kit was pressed.
window.scanMessages = function (look, page, openKit) {
    var problems: ScanSeveralProblems | null = null;    // the scans the list did not take, while the message lists them:
                            // { lines: [{ names, message, kitId, type, text }], text }

    // A button that opens the kit on its card, one at a time
    function kitButton(kitId: number) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = look.chosen + ' px-3 flex-shrink-0';
        button.textContent = t('Open kit');
        button.addEventListener('click', function () { openKit(kitId); });
        return button;
    }
    // A line of the message with that button beside it, so that the newest rows stay in sight below
    function kitLine(text: string, kitId: number) {
        var line = document.createElement('div'), words = document.createElement('span');
        line.className = 'd-flex align-items-center justify-content-between gap-2 mt-1 scan-kit-line';
        words.textContent = text;
        line.appendChild(words);
        line.appendChild(kitButton(kitId));
        page.alertBox.appendChild(line);
        return line;
    }

    // The message still lists the scans the list did not take
    function listing() { return !!problems && !page.alertBox.classList.contains('d-none') && page.alertBox.textContent === problems.text; }

    // A scan the list did not take: named, so that it can be scanned again. Several are listed in one message, a kit with
    // its button, until another message comes. The shelves of an aisle the camera sees share one line ("LOC00007,
    // LOC00008: …"), so that they do not push the newest rows out of sight.
    function note(name: string | null | undefined, message: string, type: string, kitId?: number) {
        var lines = listing() ? problems!.lines : [], shared = message === t('“Where to” is already set.');
        var old = kitId ? null : lines.find(function (l) { return !l.kitId && l.message === message && (shared || l.names.join() === (name || '')); });
        var names = (old ? old.names : []).filter(function (n) { return n !== name; }).concat(name ? [name] : []);
        show(lines.filter(function (l) { return l !== old && !(kitId && l.kitId === kitId); })
            .concat([{ names: names, message: message, kitId: kitId || null, type: type }]));
    }
    // Named until the next scan; beside the scans the list did not take, if they are still listed
    function say(message: string) { if (listing()) note(null, message, 'info'); else page.alert(message, 'info'); }
    // The message has the colour of its newest line. With quiet lines among them it has theirs, and each of the others its
    // own (#68).
    function show(lines: ScanSeveralLine[]) {
        if (!lines.length) { problems = null; page.hide(); return; }
        lines.forEach(function (l) { l.text = (l.names.length ? l.names.join(', ') + ': ' : '') + l.message; });
        var calm = lines.some(quiet), own = function (l: ScanSeveralLine) { return calm && !quiet(l); };
        page.alert(lines[0]!.kitId || own(lines[0]!) ? '' : lines[0]!.text!, calm ? 'info' : lines[lines.length - 1]!.type);
        lines.forEach(function (l, i) {
            var div: HTMLElement | null = null;
            if (l.kitId) div = kitLine(l.text!, l.kitId);
            else if (i || own(l)) {
                div = document.createElement('div');
                div.textContent = l.text!;
                page.alertBox.appendChild(div);
            }
            if (own(l)) div!.className = (div!.className + ' bg-' + l.type + '-subtle text-' + l.type + '-emphasis rounded px-2').trim();
        });
        page.alertBox.scrollTop = page.alertBox.scrollHeight;    // a long list scrolls in its box, the newest line in sight
        problems = { lines: lines, text: page.alertBox.textContent };
    }

    // The quiet line of a maker's code beside a known label (hold in scan-camera.js). It goes when the code goes into the list after all,
    // or the list is emptied.
    function quietText() { return t('Unknown maker\'s code, not counted.'); }
    function quiet(l: ScanSeveralLine) { return l.message === quietText(); }
    // Lines that go: the scans meant by them were taken after all
    function drop(gone: (l: ScanSeveralLine) => boolean) {
        if (listing()) show(problems!.lines.filter(function (l) { return !gone(l); }));
    }

    return {
        kitLine: kitLine, listing: listing, note: note, say: say, show: show, quietText: quietText, quiet: quiet, drop: drop,
        // The lines the message lists now
        lines: function () { return listing() ? problems!.lines : []; },
        // What it lists is not asked about any more
        forget: function () { problems = null; }
    };
};
