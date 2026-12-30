// "Scan several" on a page: the list of scan-list.js, the switch between it and one item at a time, and the ways into
// the list. A barcode scanner types item after item wherever the cursor is (scan-keys.js), the camera reads one label
// after the other, and a code can be typed into the search field. Each scan is looked up at once and goes into the list
// in the order it was scanned, also while the one before is still being looked up; a sound says whether the list took
// it (scan-feedback.js). Used by the Terminal and the scan window. Its parts come before this file: the message about the scans
// the list did not take (scan-messages.js) and what the camera reads (scan-camera.js).
//
// box, look: as for scanList. page: what the page does around the list:
//   alert(message, type), hide(), alertBox: its line for messages and its element.
//   picked: the client picked for everything (clientPick); changed(client) of the page passes its changes on to client().
//   field: the search field, which takes scans itself.
//   active(): the keys are for this page now (no other window over it).
//   begin(): a scan begins, so what was looked up for one item before is void.
//   pick(found, query): several matches of query to choose from. clear(): the card or the choice of one item goes.
//   switched(on): the switch was used, the page shows the list or the card. openKit(kitId): a kit on its card.
//   done(): optional, a list was booked. views: optional, what the scan views need of the page (modules/scan-views/js/scan-switch.ts).
window.scanSeveral = function (box, look, page) {
    var SHOW = 150;         // ms before the scans being looked up are shown, so that the list does not jump at each scan
    var on = false, switches = 0, turn = Promise.resolve();
    var booked = 0;         // how many lists were booked: a quiet line held from before does not replace what was booked
    var handed = false;     // the search field has the keys of a keyboard, without the on-screen one
    var waiting = 0, waitTimer: number | null = null;
    var ignored: { id: number; text: string }[] = [];       // customer numbers answered too late, named: { id, text }; the line goes when that client is picked
    var choosing: { names: string | null | undefined; message: string; into?: boolean } | null = null;    // the line of the code whose matches are shown to choose from: { names, message }
    var lastKey = -Infinity, slowEnter = false;    // a code typed by hand ends with an Enter 50 ms or more after its last key
    var used = Date.now();  // when the list was last scanned into or got its client (a booking reopened: the page opened);
                            // the client goes after 10 minutes without
    var stale: ScanTarget | null = null;       // the "Where to" whose client went so: it stays on the screen, but nothing is booked on it
    var told = false;       // said once: how to move a location itself, for whoever scans a box and then a shelf (#23)
    var left: ScanSeveralLine[] | null = null;          // the scans not taken that were listed when the window was opened for one item
    var looking = '';       // the last text typed into "Where to" by hand and Enter, while it is being looked up (#11)
    var keepKey = box.dataset.keep;
    var messages = scanMessages(look, page, function (kitId) { if (on) toggle(); page.openKit(kitId); });
    var listing = messages.listing, kitLine = messages.kitLine, note = messages.note, say = messages.say, quiet = messages.quiet, drop = messages.drop;
    var views: ScanSwitch | null = null;    // the scan views (#462), only while their module is on
    var labels = scanCamera(messages, { take: take, problem: function (name, message, type) { if (!views || !views.unknown(name, message, true)) problem(name, message, type); }, booked: function () { return booked; }, switches: function () { return switches; } });

    var list = scanList(box, look, { field: page.field,
        done: function (message, kitsBack) {
            booked++;
            if (views) message = views.done(message);
            client(page.picked.get());
            page.alert(message, kitsBack.length ? 'info' : 'success');
            kitsBack.forEach(function (kit) { kitLine(t('All parts of kit {0} are back. Check the kit in to finish.', kit.name), kit.kitId); });
            if (page.done) page.done();
            if (views) views.booked();
        },
        // Not now (a booking on its way or open) is a warning, not an error
        failed: function (message) { page.alert(message, message === list.locked() ? 'warning' : 'danger'); if (views) views.failed(); },
        notice: function (message) { page.alert(message, 'info'); if (views) views.failed(); },
        unfit: function (row) { return !!views && views.unfit(row); },
        holds: function () { return !!views && views.isHeld(); },
        drawn: function () { if (views) views.drawn(); },
        details: function (item) { if (views) views.details(item); },
        start: function () { return views && views.start(); },
        outdated: function () { if (views) views.outdated(); },
        twice: say,
        // A scanner typed into "Where to" or the job number: it is a scan like any other
        // into: typed into "Where to", where the number of a machine is where the list goes (#11), unless what was typed there before is
        // still there and being looked up: then the scan is the next one after it
        scan: function (text, early, decided, into) { into = into && !(looking && ((list.target() || {}).person || '').startsWith(looking)); if (early) slowStart(text, early, decided!, into); else take(findItems(text), text, { into: into }); },
        into: function (find, text) { looking = text; take(find, text, { into: true, typed: true }); turn.then(function () { if (looking === text) looking = ''; }); },
        // The client in "Where to" is the client picked for everything, there is only one on the screen. Emptied or typed
        // over, it is let go of by hand even if it was released already (after 10 minutes): a customer number
        // answered later does not come back (#51).
        person: function (client) {
            used = Date.now();
            var now = page.picked.get();
            if (!client || (now && now.id) !== client.id) page.picked.set(client, true);
            if (client) forgive(client);
        },
        // Typed into "Where to": a customer number still being looked up is late, as after a change by hand. Not if the
        // keys were a scan (undone). A client it showed until now is let go of, but not for a change in the form of a machine (isForm).
        typed: function (isForm) { var was = list.target(); return page.picked.byHand(!isForm && !!was && !!was.clientId); },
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
    function wait(change: number) {
        waiting += change;
        clearTimeout(waitTimer!);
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
    function client(picked: ClientChosen | null) {
        if (!picked) { list.setClient(null, true); return; }
        list.setClient(picked);
        used = Date.now();
        forgive(picked);
    }

    function sound(kind: ScanSound) { if (on && window.scanFeedback) scanFeedback.play(kind); }

    function problem(name: string | null | undefined, message: string, type: string) { note(name, message, type); sound('bad'); }

    // A scan whose answer came after the mode was switched: said, to be scanned again
    function switchedAway(name: string | null | undefined) { problem(name, t('The mode was switched before the answer came. Scan it again.'), 'warning'); }

    // A client picked: the customer numbers of that client named as answered too late go
    function forgive(picked: ClientChosen) {
        var texts = ignored.filter(function (i) { return i.id === picked.id; }).map(function (i) { return i.text; });
        ignored = ignored.filter(function (i) { return i.id !== picked.id; });
        if (texts.length) drop(function (l) { return !l.names.length && texts.indexOf(l.message) >= 0; });
    }

    // A customer number answered after the client was let go of by hand (×, "Where to" emptied) is not picked again,
    // but named; one picked by hand meanwhile stays (#51). since: picked.hand() when it was scanned. True if it picks.
    // In the list, a client is picked by hand only when "Where to" shows one: emptied or typed in, the cursor still in it,
    // the late answer is named too, as removed only if a client was let go of meanwhile.
    function pick(found: FoundClient, query: string | null | undefined, since: number) {
        if (!page.picked.late(since)) { page.picked.set(found); return true; }
        var target = on ? list.target() : null, name = query || found.displayName;
        if (page.picked.get() && (!on || target && target.clientId)) return false;
        var text = page.picked.removed(since) ? t('{0}: ignored, the client was removed.', name) : t('{0}: ignored, “Where to” was changed meanwhile.', name);
        ignored.push({ id: found.id, text: text });
        problem(null, text, 'warning');
        return false;
    }

    // The place in "Where to", which was made a check place or is no longer one since its label was scanned (#9)
    function switched(found: Found) {
        var place = found.contents && list.target()!.place;
        return !!place && !!place.check !== !!found.check;
    }

    // The same as "Where to" already is
    function same(found: Found) {
        var target = list.target()!;
        return found.displayName ? target.clientId === found.id : !!target.place && target.place.id === found.id;
    }

    // A customer number picks the client, a shelf label is where it goes, several matches are asked about.
    // from: { camera, frame, near, format, counted } for a code of the camera, with the other codes of its picture and of the
    // last moment, the format it was read in, which of its picture have counted since they came into it, and seen, beside (sameBox in scan-camera.js);
    // { chosen } for a choice among the matches of a code, whose line then goes; { code } once slowStart knows the code; { into }
    // for a code typed into "Where to": a machine becomes the target (modules/machines/js/install.ts), but not over a name typed there;
    // typed: by hand, find gives null if it is no machine, { unknown } if nobody has it.
    function take(find: Promise<Found | FoundNothing | null>, query: string | null | undefined, from?: ScanFrom) {
        from = from || {};
        if (from.chosen && choosing) {
            var was = choosing;
            choosing = null;
            from.into = was.into;
            drop(function (l) { return l.names.join() === was.names && l.message === was.message; });
        }
        from.isByHand = !!(from.typed || slowEnter && query && page.field.value.trim() === query);
        var several = from.isByHand ? t('Several matches. Choose one.') : t('Several matches. Scan it again.');
        find.catch(function () {});    // answered in its turn, after the scans before it: not an unhandled error meanwhile
        if (views) views.scanned();
        var no = list.locked() ? list.lockedScan() : views ? views.holds() : '';
        if (no) { problem(query, no, 'warning'); return; }
        var since = page.picked.hand();
        released();    // ten minutes without a scan release the client before this scan counts
        used = Date.now();
        page.picked.touch();
        page.begin();    // a live search that is still on its way must not show its matches over the list
        if (!listing()) page.hide();
        // Typed or handed to the search field: it is in the list now, the field is free for the next one
        if (query && page.field.value.trim() === query) page.field.value = '';
        var at = switches, label: ScanSeen | true | null | undefined = null;
        wait(1);
        turn = turn.then(function () { return find; }).then(function (found) {
            // Late because "Where to" is being typed in: if that is a scan, it is not changed by hand after all. So the
            // answer waits until the scan has ended or the keys are certain to be typed by hand (#68).
            return from!.typed || found && found.displayName && page.picked.late(since) ? list.typed().then(function () { return found; }) : found;
        }).then(function (found) {
            // Only an item with numbered pieces has both labels (sameBox)
            return from!.camera && found && found.id && found.serials ? labels.sameBox(from!, found).then(function (other) { label = other; return found; }) : found;
        }).then(function (found) {
            query = from!.code || query;
            if (from!.typed && (!found || found.unknown) && at !== switches) return;
            // Switched to one at a time meanwhile: not into the hidden list. A client is picked in both modes.
            if (at !== switches) { if (found && found.displayName) pick(found, query, since); else switchedAway(query || found && (found.sku || found.name)); return; }
            // A booking began meanwhile, or the question about another client
            var no = list.locked() ? list.lockedScan() : views ? views.holds() : '';
            if (no) { problem(query || found && (found.sku || found.name || found.displayName), no, 'warning'); return; }
            if (from!.typed && !(list.typedIn(query!, found) && found)) return;
            if (label === true) return;    // the piece is in the list, or comes with its own scan
            // In a scan view the view says what it is
            var is = views ? views.take(found, query, from!, label, page.picked.late(since)) : 'go';
            if (is === 'done') { page.clear(); return; }
            // A camera that stays on sees the shelf labels of an aisle: it fills an empty "Where to", it never changes it.
            // The released client shown there is picked again, and the same shelf is taken again after it was switched.
            if (is === 'go' && from!.camera && found && (found.displayName || found.contents) && list.target() && !(same(found) && (switched(found) || released()))) {
                if (same(found)) sound('ok'); else problem(query, t('“Where to” is already set.'), 'warning');
                return;
            }
            var taken = true, now = list.target(), isInto = from!.into && window.partsInto && !(now && now.person && !now.clientId), machine = isInto && partsInto!.target(found);
            if (machine) taken = list.setMachine(machine);
            else if (found && found.displayName) { if (!pick(found, query, since)) return; }
            else if (found && found.contents) { var first = list.size() ? null : (list.target() || {}).place; taken = list.setPlace(found); }
            else if (found && found.id) {
                taken = list.add(found as FoundItem, from!.seen);
                if (!taken && views && list.view()) { views.refused(found as FoundItem, query); page.clear(); return; }
                if (taken && views && views.taken(found as FoundItem, query, label)) label = null;
                if (taken && label) { label.list = null; list.uncount(found as FoundItem, label); }
                else if (taken && from!.camera && found.serials && !found.unit) from!.seen!.list = booked;
            }
            // A number nobody has: is it a client's machine? (modules/machines/js/machine-form.ts)
            else if ((found && found.unknown || isInto && partsInto!.none(found)) && list.ask(query!, !!from!.typed)) { sound('bad'); page.clear(); return; }
            else if (found && found.length) { if (found[0]!.similar) several = t('No item found.'); page.pick(found, query || ''); choosing = { names: query, message: several, into: from!.into }; problem(query, several, 'warning'); return; }
            else if (found && found.machine) { problem(null, scanMachines.noRow(found.machine), 'warning'); page.clear(); return; }
            else if (from!.camera) { labels.hold(query!, from!.frame!, from!.near!, from!.format); return; }
            else throw t('No item found.');
            if (taken) drop(function (l) { return quiet(l) && l.names.join() === query; });
            sound(taken ? 'ok' : 'bad'); page.clear();
            if (taken && first && first.id !== found!.id && !found!.check && !told) { told = true; say(t('To move {0} itself, tap “{1}” first.', first.name, t('One at a time'))); }
        }).catch(function (msg) {
            var name = from!.code || query, text = typeof msg === 'string' ? msg : t('Action failed.');
            if (!views || at !== switches || !views.unknown(name, text, !!from!.camera)) problem(name, text, 'danger');
        })
            .then(function () { wait(-1); });
    }

    function code(text: string) { if (!window.sealAsk?.holds(text)) take(findItems(text), text); }

    // A scan into "Where to" or the job number, with keys typed less than 200 ms before it: the first keys of its code, sent
    // slowly, or typed by hand (#68). The server knows the code: with all of these keys, some or none. They are taken out
    // of the field only if they belong to it. None or several of these codes known: nothing is taken, the field stays.
    function slowStart(text: string, early: string, decided: ScanDecided, into: boolean) {
        var from: ScanFrom = { into: into }, codes: string[] = [], was = page.picked.get();
        // Typed over by hand before the scan: the client is let go of now, "Where to" could not say so when it was left. Its
        // keys counted as a change by hand when they came. Not one picked since then.
        function own(n: number) { if (decided(n) && was && page.picked.get() === was) page.picked.set(null); }
        for (var i = 0; i <= early.length; i++) if (early[i] !== ' ') codes.push(early.slice(i) + text);
        take(Promise.all(codes.map(function (c) {
            return apiGet<ScanAnswer>('/api/scan?code=' + encodeURIComponent(c)).then(function (found) { return (found.client || found.location || found.locationGone || found.items.length || (found.machines || []).length) && JSON.stringify(found); });
        })).then(function (known) {
            // With a zero in front a maker's code of 12 digits is the same code: then the zero is one of its keys
            var those = codes.filter(function (c, i) { return known[i] && known[codes.indexOf('0' + c)] !== known[i]; });
            if (those.length !== 1) throw those.length ? t('Several matches. Scan it again.') : t('No item found.');
            from.code = those[0]!;
            own(from.code.length - text.length);
            return findItems(from.code);
        }).catch(function (msg) { own(0); throw msg; }), early + text, from);
    }

    function toggle() {
        on = !on;
        switches++;
        messages.forget();
        ignored = [];
        choosing = null;
        left = null;
        page.field.value = '';    // what was searched in the other mode is not in this one
        page.switched(on);
        if (!on) return;
        if (list.target()) list.setClient(page.picked.get(), true); else client(page.picked.get());
        // Scans need no field (scan-keys.js), and a field with the cursor keeps the on-screen keyboard open
        var focused = document.activeElement as HTMLElement | null;
        if (focused && focused.matches && focused.matches('input, textarea')) focused.blur();
        // Switched on by a tap or a key: the sound can be readied now (a browser allows it only then)
        if (window.scanFeedback && (!navigator.userActivation || navigator.userActivation.isActive)) scanFeedback.wake();
        if (views) views.listed();
    }

    // A booking left open by an earlier page (a reload, a closed tab, the phone ended the app): the list shows it locked,
    // to be sent again or discarded. It is never sent by itself.
    function start() {
        var said = list.reopen();
        if (list.locked() && !on) toggle(); else if (on && views) views.listed();
        if (said) page.alert(said.text, said.warning ? 'warning' : 'info');
    }

    // A booking of several waits on this device or on this page
    function open() { return !!(keepKey && window.scanListCore && scanListCore.keeping.size(keepKey) || list.locked()); }

    // Typed on a keyboard while no field had the cursor: into the search field. The keys come from a keyboard or a
    // scanner, so the on-screen one stays closed (inputmode none) until the field is tapped or left.
    function typed(append: boolean) {
        var field = page.field;
        handed = true;
        field.setAttribute('inputmode', 'none');
        if (document.activeElement !== field) field.focus();
        if (append) field.setSelectionRange(field.value.length, field.value.length); else field.select();
    }
    function free() { if (handed) { handed = false; page.field.removeAttribute('inputmode'); } }
    // "Empty the list": the quiet lines go with it
    box.addEventListener('click', function (e) { if ((e.target as Element).closest && (e.target as Element).closest('[data-act=clear]') && !list.locked()) drop(quiet); });
    page.field.setAttribute('data-own-scans', '');
    page.field.addEventListener('pointerdown', free);
    page.field.addEventListener('blur', free);
    // An Enter in the search field, slow after the key before: typed by hand, so several matches are to be chosen from
    window.addEventListener('keydown', function (e) {
        slowEnter = e.key === 'Enter' && e.target === page.field && e.timeStamp - lastKey >= 50;
        lastKey = e.timeStamp;
    }, true);

    // Enter in the empty search field books the list when it is ready, without the mouse. Not while a scan is still being
    // looked up: the Enter is ignored, the list would be booked without it.
    function book() {
        if (waiting) return true;
        var send = box.querySelector<HTMLButtonElement>('[data-act=send]');
        if (!list.size() || list.locked() || !send || send.disabled) return false;
        send.click();
        return true;
    }
    scanKeys(function () { return on && page.active(); }, { code: code, typed: typed, field: page.field, enter: book });
    if (page.views && window.scanSwitch)
        views = window.scanSwitch({ list: list, look: look, page: page, account: box.dataset.account || '', name: box.dataset.name || '', on: function () { return on; }, toggle: toggle, client: client,
            booked: function () { return booked; }, sound: sound, wait: wait, send: box.querySelector<HTMLButtonElement>('[data-act=send]')! });

    return {
        views: views,
        list: list,
        on: function () { return on; },
        // Scans still being looked up or codes of the camera held, and a promise for when they are answered or named
        waiting: function () { return waiting + labels.holding(); },
        settled: function () { return turn.then(labels.held); },
        // The message still lists scans the list did not take
        listing: listing,
        client: client,
        // How often the switch was used: an answer from before is not shown in the other mode
        switches: function () { return switches; },
        toggle: toggle,
        take: take,
        code: code,
        camera: labels.camera,
        switchedAway: switchedAway,
        start: start,
        open: open,
        // Opened for one item: one at a time all the same. The scans not taken that were still listed stay named.
        one: function () {
            var was = listing() ? messages.lines() : null;
            if (on) toggle();
            left = was;
        },
        // Then, and the list closed in this mode: the scans not taken, still named once (one()), and while a booking of
        // several waits on this device a note with a button that shows the booking
        held: function () {
            var was = left;
            left = null;
            if (on) return;
            if (was) { messages.show(was); messages.forget(); }    // seen now: not kept for the list
            if (!open()) return;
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
