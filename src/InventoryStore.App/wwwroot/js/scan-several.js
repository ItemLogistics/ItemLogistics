// "Scan several" on a page: the list of scan-list.js, the switch between it and one item at a time, and the ways into
// the list. A barcode scanner types item after item wherever the cursor is (scan-keys.js), the camera reads one label
// after the other, and a code can be typed into the search field. Each scan is looked up at once and goes into the list
// in the order it was scanned, also while the one before is still being looked up; a sound says whether the list took
// it (scan-feedback.js). Used by the Terminal and the scan window.
//
// box, look: as for scanList. page: what the page does around the list:
//   alert(message, type), hide(), alertBox: its line for messages and its element.
//   picked: the client picked for everything (clientPick). field: the search field, which takes scans itself.
//   active(): the keys are for this page now (no other window over it).
//   begin(): a scan begins, so what was looked up for one item before is void.
//   pick(found): several matches to choose from. clear(): the card or the choice of one item goes.
//   switched(on): the switch was used, the page shows the list or the card. openKit(kitId): a kit on its card.
//   done(): optional, a list was booked.
window.scanSeveral = function (box, look, page) {
    var on = false, switches = 0, turn = Promise.resolve();
    var problems = null;    // the scans the list did not take, while the message lists them: { lines, text }
    var handed = false;     // the search field has the keys of a keyboard, without the on-screen one

    var list = scanList(box, look, {
        done: function (message, kitsBack) {
            list.setClient(page.picked.get());
            page.alert(message, kitsBack.length ? 'info' : 'success');
            kitsBack.forEach(function (kit) { kitLine(t('All parts of kit {0} are back. Check the kit in to finish.', kit.name), kit.kitId); });
            if (page.done) page.done();
        },
        // Not now (a booking on its way or open) is a warning, not an error
        failed: function (message) { page.alert(message, message === list.locked() ? 'warning' : 'danger'); },
        notice: function (message) { page.alert(message, 'info'); },
        // A scanner typed into "Where to" or the job number: it is a scan like any other
        scan: code,
        // The client in "Where to" is the client picked for everything, there is only one on the screen
        person: function (client) { var now = page.picked.get(); if ((now && now.id) !== (client && client.id)) page.picked.set(client); },
        kit: function (kit) { page.alert('', 'warning'); kitLine(t('{0} is a kit. Open the kit to check it out or return it.', kit.name), kit.id); },
        canSend: function () {
            if (!page.picked.expired()) return true;
            page.alert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning');
            return false;
        }
    }, { jobs: window.modules && window.modules.jobs, keep: box.dataset.keep, account: box.dataset.account, name: box.dataset.name });

    // A line of the message with a button that opens the kit on its card
    function kitLine(text, kitId) {
        var line = document.createElement('div'), button = document.createElement('button');
        line.className = 'mt-1';
        line.textContent = text + ' ';
        button.type = 'button';
        button.className = look.chosen + ' px-3 mt-1';
        button.textContent = t('Open kit');
        button.addEventListener('click', function () { if (on) toggle(); page.openKit(kitId); });
        line.appendChild(button);
        page.alertBox.appendChild(line);
    }

    function sound(kind) { if (on && window.scanFeedback) scanFeedback.play(kind); }

    // The message still lists the scans the list did not take
    function listing() { return !!problems && !page.alertBox.classList.contains('d-none') && page.alertBox.textContent === problems.text; }

    // A scan the list did not take: named, so that it can be scanned again. Several are listed in one message.
    function problem(name, message, type) {
        var line = (name ? name + ': ' : '') + message;
        var lines = (listing() ? problems.lines : []).filter(function (l) { return l !== line; }).concat(line);
        page.alert(lines[0], type);
        lines.slice(1).forEach(function (l) {
            var div = document.createElement('div');
            div.textContent = l;
            page.alertBox.appendChild(div);
        });
        problems = { lines: lines, text: page.alertBox.textContent };
        sound('bad');
    }

    // A scan whose answer came after the mode was switched: said, to be scanned again
    function switchedAway(name) { problem(name, t('The mode was switched before the answer came. Scan it again.'), 'warning'); }

    // A customer number picks the client, a shelf label is where it goes, several matches are asked about
    function take(find, query) {
        find.catch(function () {});    // answered in its turn, after the scans before it: not an unhandled error meanwhile
        if (list.locked()) { problem(query, list.lockedScan(), 'warning'); return; }
        page.picked.touch();
        page.begin();    // a live search that is still on its way must not show its matches over the list
        if (!listing()) page.hide();
        var at = switches;
        turn = turn.then(function () { return find; }).then(function (found) {
            // Switched to one at a time meanwhile: not into the hidden list. A client is picked in both modes.
            if (at !== switches) { if (found && found.displayName) page.picked.set(found); else switchedAway(query || found && (found.sku || found.name)); return; }
            if (list.locked()) { problem(query || found && (found.sku || found.name || found.displayName), list.lockedScan(), 'warning'); return; }    // a booking began meanwhile
            var taken = true;
            if (found && found.displayName) page.picked.set(found);
            else if (found && found.contents) taken = list.setPlace(found);
            else if (found && found.id) taken = list.add(found);
            else if (found && found.length) { page.pick(found); sound('bad'); return; }
            else throw t('No item found.');
            sound(taken ? 'ok' : 'bad');
            page.clear();
        }).catch(function (msg) { problem(query, typeof msg === 'string' ? msg : t('Action failed.'), 'danger'); });
    }

    function code(text) { take(findItems(text), text); }

    function toggle() {
        on = !on;
        switches++;
        problems = null;
        page.switched(on);
        if (!on) return;
        list.setClient(page.picked.get(), !!list.target());
        // Scans need no field (scan-keys.js), and a field with the cursor keeps the on-screen keyboard open
        var focused = document.activeElement;
        if (focused && focused.matches && focused.matches('input, textarea')) focused.blur();
        // Switched on by a tap or a key: the sound can be readied now (a browser allows it only then)
        if (window.scanFeedback && (!navigator.userActivation || navigator.userActivation.isActive)) scanFeedback.wake();
    }

    // Typed on a keyboard while no field had the cursor: into the search field. The keys come from a keyboard, so the
    // on-screen one stays closed (inputmode none) until the field is tapped or left.
    function typed(text) {
        var field = page.field;
        handed = true;
        field.setAttribute('inputmode', 'none');
        field.focus();
        field.value = text;
        field.setSelectionRange(text.length, text.length);
    }
    function free() { if (handed) { handed = false; page.field.removeAttribute('inputmode'); } }
    page.field.setAttribute('data-own-scans', '');
    page.field.addEventListener('pointerdown', free);
    page.field.addEventListener('blur', free);
    scanKeys(function () { return on && page.active(); }, { code: code, typed: typed });

    return {
        list: list,
        on: function () { return on; },
        // How often the switch was used: an answer from before is not shown in the other mode
        switches: function () { return switches; },
        toggle: toggle,
        take: take,
        code: code,
        switchedAway: switchedAway,
        // A booking left open by an earlier page (a reload, a closed tab, the phone ended the app): the list shows it
        // locked, to be sent again or discarded. It is never sent by itself.
        start: function () {
            var said = list.reopen();
            if (list.locked() && !on) toggle();
            if (said) page.alert(said.text, said.warning ? 'warning' : 'info');
        }
    };
};
