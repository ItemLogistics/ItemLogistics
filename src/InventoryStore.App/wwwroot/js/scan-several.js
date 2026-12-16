// "Scan several" on a page: the list of scan-list.js, the switch between it and one item at a time, and the ways into
// the list. A barcode scanner types item after item wherever the cursor is (scan-keys.js), the camera reads one label
// after the other, and a code can be typed into the search field. Each scan is looked up at once and goes into the list
// in the order it was scanned, also while the one before is still being looked up; a sound says whether the list took
// it (scan-feedback.js). Used by the Terminal and the scan window.
//
// box, look: as for scanList. page: what the page does around the list:
//   alert(message, type), hide(), alertBox: its line for messages and its element.
//   picked: the client picked for everything (clientPick); changed(client) of the page passes its changes on to client().
//   field: the search field, which takes scans itself.
//   active(): the keys are for this page now (no other window over it).
//   begin(): a scan begins, so what was looked up for one item before is void.
//   pick(found): several matches to choose from. clear(): the card or the choice of one item goes.
//   switched(on): the switch was used, the page shows the list or the card. openKit(kitId): a kit on its card.
//   done(): optional, a list was booked.
window.scanSeveral = function (box, look, page) {
    var SHOW = 150;         // ms before the scans being looked up are shown, so that the list does not jump at each scan
    var HOLD = 800;         // ms a code of the camera that is not found waits for a label to count before it is named
    var BACK = 500;         // ms after it is named in which a label that counts takes it back (a box turned slowly)
    var KNOWN = 200;        // codes of the camera whose answer is remembered
    var on = false, switches = 0, turn = Promise.resolve();
    var problems = null;    // the scans the list did not take, while the message lists them:
                            // { lines: [{ names, message, kitId, text }], type, text }
    var handed = false;     // the search field has the keys of a keyboard, without the on-screen one
    var waiting = 0, waitTimer = null;
    var holding = 0, holds = Promise.resolve();    // codes of the camera not found, waiting to be named (HOLD)
    var lately = new Map(); // the codes the camera counted, the last count last: code -> { at, known: Promise of true if it is known }
    var named = [];         // the codes of the camera last named as not found: { code, at }
    var used = Date.now();  // when the list was last scanned into or got its client (a booking reopened: the page opened);
                            // the client goes after 10 minutes without
    var stale = null;       // the "Where to" whose client went so: it stays on the screen, but nothing is booked on it
    var left = null;        // the scans not taken that were listed when the window was opened for one item: { lines, type }
    var keepKey = box.dataset.keep;

    var list = scanList(box, look, {
        done: function (message, kitsBack) {
            client(page.picked.get());
            page.alert(message, kitsBack.length ? 'info' : 'success');
            kitsBack.forEach(function (kit) { kitLine(t('All parts of kit {0} are back. Check the kit in to finish.', kit.name), kit.kitId); });
            if (page.done) page.done();
        },
        // Not now (a booking on its way or open) is a warning, not an error
        failed: function (message) { page.alert(message, message === list.locked() ? 'warning' : 'danger'); },
        notice: function (message) { page.alert(message, 'info'); },
        // A scanner typed into "Where to" or the job number: it is a scan like any other
        scan: code,
        // The client in "Where to" is the client picked for everything, there is only one on the screen. Emptied or typed
        // over, it is let go of by hand even if it was released already (closed window, 10 minutes): a customer number
        // answered later does not come back (#51).
        person: function (client) {
            used = Date.now();
            var now = page.picked.get();
            if (!client || (now && now.id) !== client.id) page.picked.set(client, true);
        },
        // Listed with the codes the list did not take; the sound comes with the answer (take)
        kit: function (kit) { note(null, t('{0} is a kit.', kit.name), 'warning', kit.id); },
        // Not while scans are being looked up: the list would be booked without them. Not on a client released (released()):
        // after 10 minutes without a scan, or while scans went on one at a time without it (it is to be picked again).
        canSend: function () {
            var why = waiting ? stillLooking() : !released() ? ''
                : Date.now() - page.picked.scanned() < clientPick.IDLE ? t('The client in “Where to” is no longer picked. Pick the client again. Nothing was booked.')
                : t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.');
            if (why) page.alert(why, 'warning');
            return !why;
        }
    }, { jobs: window.modules && window.modules.jobs, keep: keepKey, account: box.dataset.account, name: box.dataset.name });

    // Leaving the page now would lose the scans still being looked up
    window.addEventListener('beforeunload', function (e) {
        if (!waiting) return;
        e.preventDefault();
        e.returnValue = '';
    });

    function stillLooking() { return t('Scans are still being looked up. Nothing was booked.'); }

    // Under the heading of the list: how many scans are still being looked up, so that none looks lost
    var waitLine = document.createElement('div');
    waitLine.className = 'text-muted small mb-2 d-none';
    waitLine.setAttribute('role', 'status');
    if (box.firstElementChild) box.firstElementChild.after(waitLine);
    function wait(change) {
        waiting += change;
        clearTimeout(waitTimer);
        if (!waiting) {
            waitLine.classList.add('d-none');
            if (page.alertBox.textContent === stillLooking()) page.hide();    // Send can book them now
            return;
        }
        waitLine.textContent = tn(waiting, '{0} scan being looked up…', '{0} scans being looked up…');
        if (waitLine.classList.contains('d-none')) waitTimer = setTimeout(function () { waitLine.classList.remove('d-none'); }, SHOW);
    }

    // Nothing scanned for 10 minutes: the client in "Where to" is released, as the client picked for everything is
    // (clientPick), also while the scan window was closed. "Where to" stays as it is, so that the list does not turn into
    // something else (a return), but it is not booked on that client until it is picked again or "Where to" changes.
    // While that client is still the one picked for everything (scans one at a time keep it), it is not released.
    function released() {
        var target = list.target(), now = page.picked.get();
        if (!target || !target.clientId) return false;
        if (now && now.id === target.clientId) {
            used = Math.max(used, page.picked.used());
            if (stale === target) stale = null;
        }
        if (target !== stale && Date.now() - used >= clientPick.IDLE) stale = target;
        return target === stale;
    }
    // The client picked for everything changed. Released (null), "Where to" stays: only a client picked goes there.
    function client(picked) {
        if (!picked) { list.setClient(null, true); return; }
        list.setClient(picked);
        used = Date.now();
    }

    // A button that opens the kit on its card, one at a time
    function kitButton(kitId) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = look.chosen + ' px-3 flex-shrink-0';
        button.textContent = t('Open kit');
        button.addEventListener('click', function () { if (on) toggle(); page.openKit(kitId); });
        return button;
    }
    // A line of the message with that button beside it, so that the newest rows stay in sight below
    function kitLine(text, kitId) {
        var line = document.createElement('div'), words = document.createElement('span');
        line.className = 'd-flex align-items-center justify-content-between gap-2 mt-1 scan-kit-line';
        words.textContent = text;
        line.appendChild(words);
        line.appendChild(kitButton(kitId));
        page.alertBox.appendChild(line);
    }

    function sound(kind) { if (on && window.scanFeedback) scanFeedback.play(kind); }

    // The message still lists the scans the list did not take
    function listing() { return !!problems && !page.alertBox.classList.contains('d-none') && page.alertBox.textContent === problems.text; }

    // A scan the list did not take: named, so that it can be scanned again. Several are listed in one message, a kit with
    // its button, until another message comes. The shelves of an aisle the camera sees share one line ("LOC00007,
    // LOC00008: …"), so that they do not push the newest rows out of sight.
    function note(name, message, type, kitId) {
        var lines = listing() ? problems.lines : [], shared = message === t('“Where to” is already set.');
        var old = kitId ? null : lines.find(function (l) { return !l.kitId && l.message === message && (shared || l.names.join() === (name || '')); });
        var names = (old ? old.names : []).filter(function (n) { return n !== name; }).concat(name ? [name] : []);
        show(lines.filter(function (l) { return l !== old && !(kitId && l.kitId === kitId); })
            .concat([{ names: names, message: message, kitId: kitId || null }]), type);
    }
    function show(lines, type) {
        if (!lines.length) { problems = null; page.hide(); return; }
        lines.forEach(function (l) { l.text = (l.names.length ? l.names.join(', ') + ': ' : '') + l.message; });
        page.alert(lines[0].kitId ? '' : lines[0].text, type);
        lines.forEach(function (l, i) {
            if (l.kitId) { kitLine(l.text, l.kitId); return; }
            if (!i) return;
            var div = document.createElement('div');
            div.textContent = l.text;
            page.alertBox.appendChild(div);
        });
        page.alertBox.scrollTop = page.alertBox.scrollHeight;    // a long list scrolls in its box, the newest line in sight
        problems = { lines: lines, type: type, text: page.alertBox.textContent };
    }
    function problem(name, message, type) { note(name, message, type); sound('bad'); }

    // A scan whose answer came after the mode was switched: said, to be scanned again
    function switchedAway(name) { problem(name, t('The mode was switched before the answer came. Scan it again.'), 'warning'); }

    // A code the camera counted: when, and whether it is known once it is looked up. A later count of it wins.
    function counted(code, find) {
        var known = find.then(function (f) { return !!f && !f.length && !!(f.id || f.displayName || f.contents); }, function () { return false; });
        lately.delete(code);
        lately.set(code, { at: Date.now(), known: known });
        if (lately.size > KNOWN) lately.delete(lately.keys().next().value);
    }
    // A code of the camera that is not found, often the maker's EAN beside the label, coming into the picture just before
    // it or still in it after the label went (a box turned): not named at once. Dropped if a code of its picture is known,
    // or one counted within HOLD before or after it is known; named after HOLD otherwise, with the other sound. A label
    // that counts within BACK after that takes it back (camera()).
    function hold(code, beside) {
        var at = switches, since = lately.has(code) ? lately.get(code).at : Date.now();
        holding++;
        var held = new Promise(function (resolve) { setTimeout(resolve, HOLD); }).then(function () {
            var others = [];
            lately.forEach(function (seen, other) { if (other !== code && (seen.at >= since - HOLD || beside.indexOf(other) >= 0)) others.push(seen.known); });
            return Promise.all(others);
        }).then(function (answers) {
            holding--;
            if (answers.indexOf(true) >= 0 || at !== switches) return;
            problem(code, t('No item found.'), 'danger');
            named = named.filter(function (n) { return Date.now() - n.at < 10 * BACK; }).concat([{ code: code, at: Date.now() }]);
        });
        holds = Promise.all([holds, held]);
    }
    // A known label the camera counted at `at`: the codes named as not found just before are taken back
    function takeBack(at) {
        var back = named.filter(function (n) { return n.at >= at - BACK; }).map(function (n) { return n.code; });
        named = named.filter(function (n) { return back.indexOf(n.code) < 0; });
        if (!back.length || !listing()) return;
        show(problems.lines.map(function (l) {
            return l.kitId || l.message !== t('No item found.') ? l
                : { names: l.names.filter(function (n) { return back.indexOf(n) < 0; }), message: l.message, kitId: null };
        }).filter(function (l) { return l.names.length || l.kitId || l.message !== t('No item found.'); }), problems.type);
    }

    // A customer number answered after the client was let go of by hand (×, "Where to" emptied) is not picked again,
    // but named; one picked by hand meanwhile stays (#51). since: picked.hand() when it was scanned. True if it picks.
    function pick(found, query, since) {
        if (!page.picked.late(since)) { page.picked.set(found); return true; }
        if (!page.picked.get()) problem(null, t('{0}: ignored, the client was removed.', query || found.displayName), 'warning');
        return false;
    }

    // The same as "Where to" already is
    function same(found) {
        var target = list.target();
        return found.displayName ? target.clientId === found.id : !!target.place && target.place.id === found.id;
    }

    // A customer number picks the client, a shelf label is where it goes, several matches are asked about.
    // from: { camera, beside } for a code of the camera, with the other codes of its picture.
    function take(find, query, from) {
        from = from || {};
        find.catch(function () {});    // answered in its turn, after the scans before it: not an unhandled error meanwhile
        if (list.locked()) { problem(query, list.lockedScan(), 'warning'); return; }
        var since = page.picked.hand();
        released();    // ten minutes without a scan release the client before this scan counts
        used = Date.now();
        page.picked.touch();
        page.begin();    // a live search that is still on its way must not show its matches over the list
        if (!listing()) page.hide();
        // Typed or handed to the search field: it is in the list now, the field is free for the next one
        if (query && page.field.value.trim() === query) page.field.value = '';
        var at = switches;
        wait(1);
        turn = turn.then(function () { return find; }).then(function (found) {
            // Switched to one at a time meanwhile: not into the hidden list. A client is picked in both modes.
            if (at !== switches) { if (found && found.displayName) pick(found, query, since); else switchedAway(query || found && (found.sku || found.name)); return; }
            if (list.locked()) { problem(query || found && (found.sku || found.name || found.displayName), list.lockedScan(), 'warning'); return; }    // a booking began meanwhile
            // A camera that stays on sees the shelf labels of an aisle: it fills an empty "Where to", it never changes it.
            // The released client shown there is picked again.
            if (from.camera && found && (found.displayName || found.contents) && list.target() && !(same(found) && released())) {
                if (same(found)) sound('ok'); else problem(query, t('“Where to” is already set.'), 'warning');
                return;
            }
            var taken = true;
            if (found && found.displayName) { if (!pick(found, query, since)) return; }
            else if (found && found.contents) taken = list.setPlace(found);
            else if (found && found.id) taken = list.add(found);
            else if (found && found.length) { page.pick(found); sound('bad'); return; }
            else if (from.camera) { hold(query, from.beside || []); return; }
            else throw t('No item found.');
            sound(taken ? 'ok' : 'bad');
            page.clear();
        }).catch(function (msg) { problem(query, typeof msg === 'string' ? msg : t('Action failed.'), 'danger'); })
            .then(function () { wait(-1); });
    }

    function code(text) { take(findItems(text), text); }

    // A label the camera counted, with the codes still in the picture (BarcodeScanner)
    function camera(text, picture) {
        var find = findItems(text), at = Date.now();
        counted(text, find);
        lately.get(text).known.then(function (known) { if (known) takeBack(at); });
        take(find, text, { camera: true, beside: (picture || []).filter(function (c) { return c && c !== text; }) });
    }

    function toggle() {
        on = !on;
        switches++;
        problems = null;
        named = [];
        left = null;
        page.field.value = '';    // what was searched in the other mode is not in this one
        page.switched(on);
        if (!on) return;
        if (list.target()) list.setClient(page.picked.get(), true); else client(page.picked.get());
        // Scans need no field (scan-keys.js), and a field with the cursor keeps the on-screen keyboard open
        var focused = document.activeElement;
        if (focused && focused.matches && focused.matches('input, textarea')) focused.blur();
        // Switched on by a tap or a key: the sound can be readied now (a browser allows it only then)
        if (window.scanFeedback && (!navigator.userActivation || navigator.userActivation.isActive)) scanFeedback.wake();
    }

    // A booking left open by an earlier page (a reload, a closed tab, the phone ended the app): the list shows it locked,
    // to be sent again or discarded. It is never sent by itself.
    function start() {
        var said = list.reopen();
        if (list.locked() && !on) toggle();
        if (said) page.alert(said.text, said.warning ? 'warning' : 'info');
    }

    // Typed on a keyboard while no field had the cursor: into the search field. The keys come from a keyboard or a
    // scanner, so the on-screen one stays closed (inputmode none) until the field is tapped or left.
    function typed(append) {
        var field = page.field;
        handed = true;
        field.setAttribute('inputmode', 'none');
        if (document.activeElement !== field) field.focus();
        if (append) field.setSelectionRange(field.value.length, field.value.length); else field.select();
    }
    function free() { if (handed) { handed = false; page.field.removeAttribute('inputmode'); } }
    page.field.setAttribute('data-own-scans', '');
    page.field.addEventListener('pointerdown', free);
    page.field.addEventListener('blur', free);

    // Enter in the empty search field books the list when it is ready, without the mouse. Not while a scan is still being
    // looked up: the Enter is ignored, the list would be booked without it.
    function book() {
        if (waiting) return true;
        var send = box.querySelector('[data-act=send]');
        if (!list.size() || list.locked() || !send || send.disabled) return false;
        send.click();
        return true;
    }
    scanKeys(function () { return on && page.active(); }, { code: code, typed: typed, field: page.field, enter: book });

    return {
        list: list,
        on: function () { return on; },
        // Scans still being looked up or codes of the camera held, and a promise for when they are answered or named
        waiting: function () { return waiting + holding; },
        settled: function () { return turn.then(function () { return holds; }); },
        // The message still lists scans the list did not take
        listing: listing,
        client: client,
        // How often the switch was used: an answer from before is not shown in the other mode
        switches: function () { return switches; },
        toggle: toggle,
        take: take,
        code: code,
        camera: camera,
        switchedAway: switchedAway,
        start: start,
        // Opened for one item: one at a time all the same. The scans not taken that were still listed stay named.
        one: function () {
            var was = listing() ? problems : null;
            if (on) toggle();
            left = was;
        },
        // Then, and the list closed in this mode: the scans not taken, still named once (one()), and while a booking of
        // several waits on this device a note with a button that shows the booking
        held: function () {
            var kept = keepKey && window.scanListCore ? scanListCore.keeping.size(keepKey) : 0, was = left;
            left = null;
            if (on) return;
            if (was) { show(was.lines, was.type); problems = null; }    // seen now: not kept for the list
            if (!(kept || list.locked())) return;
            var words = document.createElement('div');
            words.textContent = t('A booking of several items is still open.') + ' ';
            if (was) page.alertBox.appendChild(words); else page.alert(words.textContent, 'warning');
            var button = document.createElement('button');
            button.type = 'button';
            button.className = look.chosen + ' px-3 mt-1';
            button.textContent = t('Show open booking');
            button.addEventListener('click', function () { if (!on) toggle(); start(); });
            page.alertBox.appendChild(button);
        }
    };
};
