// Terminal - a self-contained, touch-first checkout/consume screen.
// Talks to the same JSON /api/inventory endpoints as the in-app scanner, but with its own
// large-button DOM. Staff are limited to this page; Admin/Manager also get a Restock button.
(function () {
    var currentItem = null;
    var lastItem = null;       // stays after its card is gone, so that a location scanned next can take it
    var unbooked = nothingUnbooked;    // the item scanned last if nothing was done with it yet
    var cardItem = null;       // the item the fields were filled in for
    var listed = {};           // the location and the client in the list of matches, with the item of before
    var scanCtl = null;
    var videoEl = document.getElementById('term-scan-video');

    function $(id) { return document.getElementById(id); }
    var esc = window.escHtml;

    var alertTimer = null;
    var refusedScans = [];    // the lines of the alert while it lists scans the list could not take
    function showAlert(msg, type) {
        var el = $('term-alert');
        clearTimeout(alertTimer);
        refusedScans = [];
        el.className = 'alert term-card fs-5 py-3 alert-' + (type || 'danger');
        fillAlert(el, msg);
        if (type === 'success') alertTimer = setTimeout(function () { el.classList.add('d-none'); }, 2500);
    }
    function hideAlert() { refusedScans = []; $('term-alert').classList.add('d-none'); }

    function hideAllCards() {
        listed = {};
        ['term-result', 'term-notfound', 'term-picker', 'term-location'].forEach(function (id) { $(id).classList.add('d-none'); });
    }

    // ── Search / lookup ───────────────────────────────────────────────
    // One omni search box: try an exact SKU match first, then fall back to a name search.
    var searchInput = $('term-search-input');
    var liveTimer = null;
    var lookupNo = 0;    // the answer to an earlier lookup is ignored
    var pickNo = 0;      // the lookup the picked client is from
    var switchNo = 0;    // how often "Scan several" was switched on or off: an answer from before is not shown in the other mode

    // A scan whose answer came after the mode was switched: said, to be scanned again
    function switchedAway(name) { showAlert((name ? name + ': ' : '') + t('The mode was switched before the answer came. Scan it again.'), 'warning'); }

    window.termSearch = function () {
        var val = searchInput.value.trim();
        clearTimeout(liveTimer);
        if (!val) return;
        lookUp(findItems(val), val);
    };

    searchInput.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        termSearch();
        searchInput.select();    // the next scan replaces this code
    });

    sendScansTo(searchInput, function () { return !document.querySelector('.modal.show'); });

    // Live results as you type: show name/SKU matches in the picker without auto-opening,
    // so typing "hyd" surfaces "Hydrogen peroxide" before you finish.
    searchInput.addEventListener('input', function () {
        clearTimeout(liveTimer);
        var v = searchInput.value.trim();
        if (v.length < 2) { hideAllCards(); return; }
        liveTimer = setTimeout(function () { liveSearch(v); }, 250);
    });

    function liveSearch(q) {
        var no = lookupNo;
        apiGet('/api/inventory/search?q=' + encodeURIComponent(q))
            .then(function (results) {
                // Too late: the box changed or Enter started the real lookup.
                if (no !== lookupNo || searchInput.value.trim() !== q) return;
                lookupNo++;
                currentItem = null;
                if (results && results.length) {
                    showPicker(results);
                    // While a label is typed by hand, the item before it is still needed
                    if (!/^LOC?\d*$/i.test(q)) lastItem = null;
                }
                else { hideAllCards(); }
            })
            .catch(function () {});
    }

    // Shows what was found: one item, a list to choose from, or "not found".
    function lookUp(find, query) {
        if (listOn) { toList(find, query); return; }
        picked.touch();
        var no = ++lookupNo, at = switchNo;
        var before = unbooked;
        unbooked = unbookedAfter(find, before);
        if (!isLocationLabel(query)) lastItem = null;    // now, because a label can be scanned before the answer is here
        hideAlert();
        currentItem = null;    // an action that is still being sent must not bring the old card back
        find.then(function (found) {
            // Also if the next item was scanned meanwhile, otherwise it is booked on the client of before
            if (found && found.displayName) { takeClient(found, no, before); return; }
            if (no !== lookupNo && at !== switchNo) { switchedAway(query || found && (found.sku || found.name)); return; }
            if (no !== lookupNo) { if (!found || !found.id) missed(found && found.length ? t('Several matches. Scan it again.') : t('No item found.')); return; }
            if (found && found.contents) { showLocation(found); return; }
            if (found && found.id) { loadItem(found); return; }
            if (found && found.length) showPicker(found, before);
            else showNotFound();
            if (!listed.location) lastItem = null;
        }).catch(function (msg) {
            if (no !== lookupNo) { missed(msg); return; }
            hideAllCards();
            lastItem = null;
            showAlert(msg);
        });

        // It could have been the number of the next client, so it must not go unnoticed under the next item
        function missed(msg) { if (query) showAlert(query + ': ' + msg); }
    }

    // After an action. A lookup that was started meanwhile wins.
    function refresh(no) {
        picked.touch();
        if (!currentItem || no !== lookupNo) return;
        itemStatus(currentItem.id)
            .then(function (item) { if (no === lookupNo && item && item.id) loadItem(item); })
            .catch(function () {});
    }

    // After a request without an answer: new numbers, and what was typed stays for another try.
    function refreshKeepingTyped(no) {
        if (!currentItem || no !== lookupNo) return;
        var id = currentItem.id;
        itemStatus(id)
            .then(function (item) { if (no === lookupNo && currentItem && currentItem.id === id && item && item.id) loadItemKeepingTyped(item); })
            .catch(function () {});
    }

    // ── Rendering ─────────────────────────────────────────────────────
    function showNotFound() {
        hideAllCards();
        currentItem = null;
        $('term-notfound').classList.remove('d-none');
    }

    function showPicker(results, before) {
        hideAllCards();
        listed = { location: results.find(function (r) { return r.contents; }), client: results.find(function (r) { return r.displayName; }), before: before, items: results };
        $('term-picker-list').innerHTML = results.map(function (r) {
            if (r.contents) return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPickLocation()"><i class="bi bi-geo-alt"></i>' +
                '<span class="fw-semibold">' + esc(r.name) + '</span></button>';
            if (r.displayName) return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPickClient()"><i class="bi bi-person"></i>' +
                '<span class="fw-semibold">' + esc(r.displayName) + '</span></button>';
            var avail = r.availableQuantity > 0
                ? '<span class="badge bg-success ms-2">' + t('{0} avail', r.availableQuantity) + '</span>'
                : '<span class="badge bg-secondary ms-2">' + t('{0} avail', 0) + '</span>';
            var tags = (r.tags && r.tags.length && window.tagPillHtml)
                ? '<div class="d-flex flex-wrap gap-1 mt-1">' +
                    r.tags.map(function (t) { return window.tagPillHtml(t); }).join('') + '</div>'
                : '';
            return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPick(' + r.id + ')">' +
                '<span class="fw-semibold">' + esc(r.name) + '</span>' + avail +
                (r.location ? '<span class="text-muted ms-2">' + esc(r.location) + '</span>' : '') +
                tags +
                '</button>';
        }).join('');
        $('term-picker').classList.remove('d-none');
    }
    // In the list, a choice the list cannot take now is named like a scanned code
    window.termPick = function (id) {
        var chosen = (listed.items || []).find(function (r) { return r.id === id && !r.contents && !r.displayName; });
        if (listOn) toList(itemStatus(id), chosen && chosen.name); else lookUp(itemStatus(id));
    };
    window.termPickLocation = function () { if (listed.location) listOn ? toList(Promise.resolve(listed.location), listed.location.name) : showLocation(listed.location); };
    window.termPickClient = function () { if (listed.client) listOn ? toList(Promise.resolve(listed.client), listed.client.displayName) : takeClient(listed.client, ++lookupNo, listed.before); };

    // ── The client everything is booked on ────────────────────────────
    var picked = clientPick($('term-for'), {
        button: 'btn btn-link p-0 fs-6', bar: 'mb-0 py-2 px-3 fs-5', ask: 'd-flex gap-2', input: 'form-control term-input', close: 'btn btn-outline-secondary term-btn px-3'
    }, {
        changed: function (client) {
            if (client) pickNo = lookupNo;
            if ($('term-kit-alert')) $('term-kit-alert').classList.add('d-none');    // its button books on the client of before
            if (client) { $('term-client-input').value = ''; $('term-client-id').value = ''; $('term-client-dd').classList.add('d-none'); }
            showPicked();
            if (listOn) list.setClient(client);
        },
        failed: function (message) { showAlert(message); }
    });

    // The card asks for a name only if nobody is picked
    function showPicked() {
        var client = picked.get();
        ['term-client', 'term-kit-client'].forEach(function (id) { if ($(id)) $(id).classList.toggle('d-none', !!client); });
        $('term-checkout-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out');
        if ($('term-kit-text')) $('term-kit-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out Kit');
    }

    // A customer number was scanned. If an item was scanned just before, it is for this client.
    function takeClient(client, no, before) {
        if (no > pickNo) { picked.set(client); pickNo = no; }
        if (no !== lookupNo) return;
        hideAllCards();
        currentItem = null;
        before.then(function (item) { if (item && no === lookupNo) bringBack(item); });
    }

    function bringBack(item) {
        unbooked = Promise.resolve(item);
        if (cardItem !== item) { loadItem(item); return; }
        loadItemKeepingTyped(item);
    }

    // What was already typed for the item stays
    function loadItemKeepingTyped(item) {
        var typed = ['term-client-input', 'term-client-id', 'term-co-qty', 'term-co-job', 'term-adjust-qty', 'term-adjust-job', 'term-kit-co-qty', 'term-kit-job']
            .filter($).map(function (id) { return [id, $(id).value]; });
        loadItem(item);
        typed.forEach(function (field) { if ($(field[0])) $(field[0]).value = field[1]; });
    }

    function showLocation(location) {
        hideAllCards();
        $('term-location').classList.remove('d-none');
        var item = lastItem, no = lookupNo, mine = unbooked;
        showLocationCard($('term-location-box'), location, item,
            { title: 'fw-bold fs-3 lh-sm', move: 'btn btn-primary term-btn term-btn-lg w-100', row: 'btn btn-outline-secondary term-btn text-start' },
            {
                open: termPick,
                moved: function () {
                    showAlert(t('{0} moved to {1}.', item.name, location.name), 'success');
                    if (lastItem === item) lastItem = null;
                    if (unbooked === mine) unbooked = nothingUnbooked;
                    if (no !== lookupNo) return;    // the next item was scanned meanwhile
                    findLocation(location.code)
                        .then(function (now) { if (no === lookupNo && now) showLocation(now); })
                        .catch(function () {});
                },
                failed: function (message) { showAlert(message || t('Action failed.')); }
            });
    }

    function loadItem(item) {
        currentItem = lastItem = cardItem = item;
        hideAllCards();
        $('term-result').classList.remove('d-none');
        $('term-item-name').textContent = item.name;
        $('term-item-meta').textContent = (item.location || '') + (item.sku ? ' · ' + item.sku : '');

        // Scan warning
        if (item.scanWarning) {
            $('term-warning-text').textContent = item.scanWarning;
            $('term-warning').classList.remove('d-none');
        } else {
            $('term-warning').classList.add('d-none');
        }

        var mw = maintenanceWarning(item);
        $('term-maintenance-warning').classList.add('d-none');
        if (mw) {
            $('term-maintenance-text').textContent = mw.text;
            $('term-maintenance-warning').className = 'alert ' + mw.cls + ' py-2 px-3 fs-6';
        }

        updateStockBadge(item);

        var statsEl = $('term-stats');
        var isReusable = item.itemType === 1;
        var isKit = item.itemType === 2;
        var avail = (isReusable || isKit) ? item.availableQuantity : item.quantity;
        var outOfStock = avail <= 0;

        // Prominent out-of-stock banner at the top of the card.
        if (outOfStock) {
            $('term-stock-warning-text').textContent = isKit
                ? t('No complete kits available right now.')
                : isReusable
                    ? t('Out of stock - no units are available to check out.')
                    : t('Out of stock - there is nothing left to use.');
            $('term-stock-warning').classList.remove('d-none');
        } else {
            $('term-stock-warning').classList.add('d-none');
        }

        if (isKit) {
            statsEl.innerHTML =
                statCell(item.buildableQuantity, t('Kits'), item.buildableQuantity > 0 ? 'text-success' : 'text-danger') +
                statCell((item.components || []).length, t('Items'), 'text-muted');
            $('term-reusable').classList.add('d-none');
            $('term-consumable').classList.add('d-none');
            $('term-kit').classList.remove('d-none');
            renderKitTerminal(item);
        } else if (isReusable) {
            var html =
                statCell(item.quantity, t('Total'), '') +
                statCell(item.availableQuantity, t('Available'), 'text-success') +
                statCell(item.checkedOutCount, t('Out'), 'text-warning');
            if (item.lostCount > 0) html += statCell(item.lostCount, t('Lost'), 'text-danger');
            statsEl.innerHTML = html;
            $('term-reusable').classList.remove('d-none');
            $('term-consumable').classList.add('d-none');
            $('term-kit').classList.add('d-none');
            renderActive(item);
            resetCheckoutInputs();
            // Nothing available means nothing to hand out.
            $('term-checkout-btn').disabled = outOfStock;
        } else {
            var healthCls = item.quantity <= 0 ? 'text-danger' : (item.isLowStock ? 'text-warning' : '');
            statsEl.innerHTML =
                statCell(item.quantity, t('In Stock'), healthCls) +
                statCell(item.minimumQuantity, t('Min Qty'), 'text-muted');
            $('term-reusable').classList.add('d-none');
            $('term-consumable').classList.remove('d-none');
            $('term-kit').classList.add('d-none');
            $('term-adjust-qty').value = '1';
            clearJobNumber('term-adjust-job');
            // Can't use stock that isn't there; restock (+) stays enabled.
            $('term-consume-btn').disabled = outOfStock;
        }
    }

    function statCell(value, label, cls) {
        return '<div class="col-4"><div class="term-stat border">' +
            '<div class="term-stat-value ' + cls + '">' + value + '</div>' +
            '<div class="term-stat-label text-muted">' + label + '</div></div></div>';
    }

    function updateStockBadge(item) {
        var badge = $('term-stock-badge');
        var avail = (item.itemType === 1 || item.itemType === 2) ? item.availableQuantity : item.quantity;
        if (avail <= 0) { badge.className = 'badge fs-6 bg-danger'; badge.textContent = t('Out of stock'); }
        else if (item.isLowStock) { badge.className = 'badge fs-6 bg-warning text-dark'; badge.textContent = t('Low stock'); }
        else { badge.className = 'badge fs-6 d-none'; badge.textContent = ''; }
    }

    function renderActive(item) {
        var checkouts = item.activeCheckouts || [];
        var box = $('term-active');
        var list = $('term-active-list');
        if (!checkouts.length) { box.classList.add('d-none'); list.innerHTML = ''; return; }
        box.classList.remove('d-none');
        list.innerHTML = checkouts.map(function (c) {
            return '<div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item">' +
                '<div><span class="fw-semibold">' + esc(c.checkedOutBy) + '</span>' +
                '<span class="text-muted ms-1">×' + c.quantity + '</span>' +
                '<div class="text-muted small">' + window.fmtUtc(c.checkedOutAt, 'date') + '</div></div>' +
                '<button class="btn btn-success term-btn px-3" onclick="termCheckin(' + c.id + ')">' +
                '<i class="bi bi-box-arrow-in-down me-1"></i>' + t('Check In') + '</button>' +
                '</div>';
        }).join('');
    }

    function resetCheckoutInputs() {
        $('term-client-input').value = '';
        $('term-client-id').value = '';
        $('term-client-dd').classList.add('d-none');
        $('term-co-qty').value = '1';
        clearJobNumber('term-co-job');
        clearJobNumber('term-adjust-job');
    }

    window.termReset = function () {
        clearTimeout(liveTimer);
        lookupNo++;
        hideAllCards();
        hideAlert();
        currentItem = lastItem = null;
        unbooked = nothingUnbooked;
        searchInput.value = '';
        searchInput.focus();
    };

    window.termStep = function (id, delta) {
        var el = $(id);
        var v = (parseInt(el.value) || 1) + delta;
        if (v < 1) v = 1;
        el.value = v;
    };

    // ── Actions ───────────────────────────────────────────────────────
    function apiPost(url, body, btn) {
        if (btn) btn.disabled = true;
        var before = unbooked, no = lookupNo;
        unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
        return apiSend(url, body).catch(function (msg) {
            if (no === lookupNo) unbooked = before;
            if (msg === noAnswer()) refreshKeepingTyped(no);    // it may have been booked: the card shows what is true now
            throw msg;
        }).finally(function () { if (btn) btn.disabled = false; });
    }

    window.termCheckout = function () {
        if (!currentItem) return;
        var client = picked.get();
        var name = client ? client.displayName : $('term-client-input').value.trim();
        var clientId = client ? client.id : parseInt($('term-client-id').value) || null;
        var qty = parseInt($('term-co-qty').value) || 1;
        if (!name) { showAlert(t('Enter a borrower name first.'), 'warning'); $('term-client-input').focus(); return; }
        var no = lookupNo;
        apiPost('/api/inventory/checkout',
            { itemId: currentItem.id, checkedOutBy: name, clientId: clientId, quantity: qty, notes: null, jobNumber: jobNumberFrom('term-co-job') },
            $('term-checkout-btn'))
            .then(function (r) { return r.json(); })
            .then(function (record) { if (no === lookupNo) clearJobNumber('term-co-job'); showAlert(t('Checked out to {0}.', record.checkedOutBy), 'success'); refresh(no); })
            .catch(function (msg) { showAlert(msg || t('Check out failed.')); });
    };

    window.termCheckin = function (recordId) {
        var no = lookupNo;
        apiPost('/api/inventory/checkin', { recordId: recordId, notes: null })
            .then(function () { showAlert(t('Checked in.'), 'success'); refresh(no); })
            .catch(function (msg) { showAlert(msg || t('Check in failed.')); });
    };

    window.termConsume = function () {
        if (!currentItem) return;
        if (picked.expired()) { showAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
        var qty = parseInt($('term-adjust-qty').value) || 1;
        var client = picked.get(), no = lookupNo;
        apiPost('/api/inventory/consume', { itemId: currentItem.id, quantity: qty, notes: null, jobNumber: jobNumberFrom('term-adjust-job'), clientId: client && client.id }, $('term-consume-btn'))
            .then(function () { if (no === lookupNo) clearJobNumber('term-adjust-job'); showAlert(consumedText(qty, client), 'success'); refresh(no); })
            .catch(function (msg) { showAlert(msg || t('Consume failed.')); });
    };

    window.termRestock = function () {
        if (!currentItem || !window.termCanRestock) return;
        var qty = parseInt($('term-adjust-qty').value) || 1;
        clearJobNumber('term-adjust-job');
        var no = lookupNo;
        apiPost('/api/inventory/restock', { itemId: currentItem.id, quantity: qty, notes: null }, $('term-restock-btn'))
            .then(function () { showAlert(tn(qty, 'Restocked {0} unit.', 'Restocked {0} units.'), 'success'); refresh(no); })
            .catch(function (msg) { showAlert(msg || t('Restock failed.')); });
    };

    clientField($('term-client-input'), $('term-client-id'), $('term-client-dd'), { failed: function (message) { showAlert(message); } });

    // ── Kits ──────────────────────────────────────────────────────────
    // Builds the kit panel: contents summary, big checkout/consume/restock buttons, and any
    // kits currently out (with check-in). Members are never acted on individually here.
    function renderKitTerminal(item) {
        var comps = item.components || [];
        var checkouts = item.activeKitCheckouts || [];
        var avail = item.availableQuantity;

        var members = comps.map(function (c) {
            var short = c.availableQuantity < c.perKitQuantity;
            return '<div class="d-flex justify-content-between border-bottom py-1">' +
                '<span>' + esc(c.name) + '</span>' +
                '<span class="' + (short ? 'text-danger fw-semibold' : 'text-muted') + '">' +
                t('{0} needed · {1} avail', c.perKitQuantity, c.availableQuantity) + '</span></div>';
        }).join('');

        var checkoutsHtml = checkouts.length ? '<div class="mt-3"><div class="fw-semibold fs-6 mb-1">' + t('Kits out') + '</div>' +
            checkouts.map(function (k) {
                return '<div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item">' +
                    '<div><span class="fw-semibold">' + esc(k.checkedOutBy) + '</span>' +
                    '<span class="text-muted ms-1">×' + k.quantity + '</span></div>' +
                    '<button class="btn btn-success term-btn px-3" onclick="termKitCheckin(' + k.id + ')">' +
                    '<i class="bi bi-box-arrow-in-down me-1"></i>' + t('Check In') + '</button></div>';
            }).join('') + '</div>' : '';

        $('term-kit').innerHTML =
            '<div id="term-kit-alert" class="alert d-none py-2 px-3 fs-6"></div>' +
            '<div class="mb-2">' + (members || '<span class="text-muted">' + t('This kit has no items.') + '</span>') + '</div>' +
            '<div id="term-kit-client"><label class="form-label fs-6 fw-semibold mb-1">' + t('Borrower') + '</label>' +
            '<div class="position-relative mb-2"><input type="text" id="term-kit-by" class="form-control term-input" placeholder="' + esc(t('Search name…')) + '" autocomplete="off">' +
            '<input type="hidden" id="term-kit-client-id"><div id="term-kit-dd" class="client-list d-none"></div></div></div>' +
            (window.modules && window.modules.jobs
                ? '<input type="text" id="term-kit-job" class="form-control term-input mb-2" maxlength="50" placeholder="' + esc(t('Job number (optional)')) + '" aria-label="' + esc(t('Job number')) + '" autocomplete="off">'
                : '') +
            '<label class="form-label fs-6 fw-semibold mb-1">' + t('Number of kits') + '</label>' +
            '<div class="d-flex align-items-center gap-2 mb-2">' +
            '<div class="input-group" style="max-width:280px">' +
            '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep(\'term-kit-co-qty\',-1)">−</button>' +
            '<input type="number" id="term-kit-co-qty" class="form-control term-step-input" value="1" min="1">' +
            '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termStep(\'term-kit-co-qty\',1)">+</button>' +
            '</div></div>' +
            '<button class="btn btn-primary term-btn term-btn-lg w-100" onclick="termKitCheckout()" ' + (avail <= 0 ? 'disabled' : '') + '>' +
            '<i class="bi bi-box-arrow-up-right me-1"></i> <span id="term-kit-text" class="text-break"></span></button>' +
            checkoutsHtml;
        clientField($('term-kit-by'), $('term-kit-client-id'), $('term-kit-dd'), { failed: function (message) { kitAlert(item, message); } });
        showPicked();
    }

    function isShown(kit) { return !!currentItem && currentItem.id === kit.id; }

    function kitAlert(kit, msg, type) {
        // The next item may have been scanned before the answer came
        if (!isShown(kit)) { showAlert(kit.name + ': ' + msg, type); return; }
        var el = $('term-kit-alert');
        el.className = 'alert py-2 px-3 fs-6 alert-' + (type || 'danger');
        fillAlert(el, msg);
    }

    // Shortages with their buttons. Names in `html` must be escaped.
    function kitShortageAlert(html, type) {
        var el = $('term-kit-alert');
        el.className = 'alert py-2 px-3 fs-6 alert-' + type;
        el.innerHTML = html;
    }

    function kitShortageList(result) {
        return '<div class="fw-semibold mb-1">' + t('Some items are short:') + '</div><ul class="mb-0">' +
            (result.shortages || []).map(function (s) {
                return '<li>' + t('{0}: need {1}, {2} avail', esc(s.name), s.required, s.available) + '</li>';
            }).join('') + '</ul>';
    }

    // Runs a kit checkout/consume, surfacing the cancel / proceed-with-available choice on shortages.
    function runKitAction(path, body, okMsg) {
        var kit = currentItem, client = picked.get(), before = unbooked, no = lookupNo;
        apiPost('/api/inventory/kit/' + path, body, $('term-kit').querySelector('.term-btn-lg'))
            .then(function (r) { return r.json(); })
            .then(function (result) {
                if (result.needsConfirmation) {
                    if (isShown(kit)) unbooked = before;
                    if (!isShown(kit) || picked.get() !== client) {
                        kitAlert(kit, t('Action failed.') + ' ' + t('Some items are short:') + ' ' + (result.shortages || []).map(function (s) {
                            return t('{0}: need {1}, {2} avail', s.name, s.required, s.available);
                        }).join('; '));
                        return;
                    }
                    if (!result.allowPartial) {
                        kitShortageAlert(kitShortageList(result) + '<div class="mt-1">' + t('This kit must be complete.') + '</div>', 'danger');
                        return;
                    }
                    kitShortageAlert(kitShortageList(result) +
                        '<div class="mt-2 d-flex gap-2">' +
                        '<button class="btn btn-warning" id="term-kit-partial">' + t('Use what\'s available') + '</button>' +
                        '<button class="btn btn-outline-secondary" onclick="$id(\'term-kit-alert\').classList.add(\'d-none\')">' + t('Cancel') + '</button>' +
                        '</div>', 'warning');
                    $('term-kit-partial').onclick = function () {
                        if (picked.get() !== client) return;
                        body.allowPartialFallback = true;
                        apiPost('/api/inventory/kit/' + path, body, this)
                            .then(function () { showAlert(okMsg, 'success'); refresh(no); })
                            .catch(function (m) { kitAlert(kit, m || t('Action failed.')); });
                    };
                    return;
                }
                showAlert(okMsg, 'success');
                refresh(no);
            })
            .catch(function (m) { kitAlert(kit, m || t('Action failed.')); });
    }

    // Small helper so inline onclick can reach elements without polluting globals further.
    window.$id = function (id) { return document.getElementById(id); };

    window.termKitCheckout = function () {
        if (!currentItem) return;
        var client = picked.get();
        var by = client ? client.displayName : ($('term-kit-by').value || '').trim();
        var clientId = client ? client.id : parseInt($('term-kit-client-id').value) || null;
        var qty = parseInt($('term-kit-co-qty').value) || 1;
        if (!by) { kitAlert(currentItem, t('Enter a borrower name first.'), 'warning'); $('term-kit-by').focus(); return; }
        runKitAction('checkout', { kitId: currentItem.id, quantity: qty, checkedOutBy: by, clientId: clientId, jobNumber: jobNumberFrom('term-kit-job') }, t('Kit checked out to {0}.', by));
    };

    function doKitCheckin(kit, kitCheckoutId, usage) {
        var body = usage ? { kitCheckoutId: kitCheckoutId, usage: usage } : { kitCheckoutId: kitCheckoutId };
        var no = isShown(kit) ? lookupNo : -1;
        return (isShown(kit) ? apiPost : apiSend)('/api/inventory/kit/checkin', body)
            .then(function () { showAlert(t('Kit checked in.'), 'success'); refresh(no); })
            .catch(function (m) { kitAlert(kit, m || t('Check in failed.')); });
    }

    window.termKitCheckin = function (kitCheckoutId) {
        var kit = currentItem;
        if (!kit) return;
        // When reconciliation is on, ask how many consumables were used before checking in. The
        // meta endpoint returns enabled:false (or no lines) when there is nothing to reconcile.
        fetch('/api/inventory/kit/reconcile/meta/' + kitCheckoutId, { credentials: 'include' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (meta) {
                if (!meta || !meta.enabled || !(meta.lines || []).length) { doKitCheckin(kit, kitCheckoutId, null); return; }
                showKitReconcileModal(kit, kitCheckoutId, meta.mode || 'used', meta.lines);
            })
            .catch(function () { doKitCheckin(kit, kitCheckoutId, null); });
    };

    // Builds a touch-first modal listing each consumable with a big +/- stepper. The user counts up
    // from zero. "used" mode counts what got used; "remain" mode counts what came back unused.
    function showKitReconcileModal(kit, kitCheckoutId, mode, lines) {
        var existing = $('term-recon-modal');
        if (existing) existing.parentNode.removeChild(existing);

        var remainMode = (mode === 'remain');
        var title = remainMode ? t('How many came back unused?') : t('How many did you use?');

        // Each consumable gets its own full-width stepper row. The name/allocated sit above the
        // stepper so the big touch buttons never crowd out the number field.
        var rows = lines.map(function (l) {
            return '<div class="border-bottom py-3" ' +
                'data-id="' + l.consumableItemId + '" data-alloc="' + l.allocatedQuantity + '">' +
                '<div class="d-flex justify-content-between align-items-baseline mb-2">' +
                '<span class="fw-semibold fs-5">' + esc(l.name) + '</span>' +
                '<span class="text-muted">' + t('{0} went out', l.allocatedQuantity) + '</span></div>' +
                '<div class="input-group">' +
                '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termReconStep(this,-1)">−</button>' +
                '<input type="number" class="form-control term-step-input term-recon-input" value="0" min="0" max="' + l.allocatedQuantity + '">' +
                '<button class="btn btn-outline-secondary term-step-btn" type="button" onclick="termReconStep(this,1)">+</button>' +
                '</div></div>';
        }).join('');

        var html = '<div class="modal fade" id="term-recon-modal" tabindex="-1" aria-hidden="true">' +
            '<div class="modal-dialog modal-dialog-centered modal-lg"><div class="modal-content">' +
            '<div class="modal-header"><h5 class="modal-title fs-4">' + title + '</h5>' +
            '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="' + esc(t('Close')) + '"></button></div>' +
            '<div class="modal-body">' + rows + '</div>' +
            '<div class="modal-footer">' +
            '<button type="button" class="btn btn-outline-secondary term-btn" id="term-recon-skip">' + t('Skip for now') + '</button>' +
            '<button type="button" class="btn btn-primary term-btn" id="term-recon-confirm">' + esc(t('Confirm & check in')) + '</button>' +
            '</div></div></div></div>';

        var wrap = document.createElement('div');
        wrap.innerHTML = html;
        document.body.appendChild(wrap.firstChild);

        var el = $('term-recon-modal');
        var modal = bootstrap.Modal.getOrCreateInstance(el);
        el.addEventListener('hidden.bs.modal', function () { el.parentNode.removeChild(el); });

        $('term-recon-confirm').onclick = function () {
            var usage = Array.prototype.map.call(el.querySelectorAll('[data-id]'), function (row) {
                var alloc = parseInt(row.dataset.alloc, 10) || 0;
                var n = parseInt(row.querySelector('.term-recon-input').value, 10) || 0;
                n = Math.max(0, Math.min(alloc, n));
                return { consumableItemId: parseInt(row.dataset.id, 10), usedQuantity: remainMode ? (alloc - n) : n };
            });
            modal.hide();
            doKitCheckin(kit, kitCheckoutId, usage);
        };
        $('term-recon-skip').onclick = function () { modal.hide(); doKitCheckin(kit, kitCheckoutId, null); };

        modal.show();
    }

    window.termReconStep = function (btn, delta) {
        var input = btn.parentElement.querySelector('.term-recon-input');
        var max = parseInt(input.max, 10);
        var v = (parseInt(input.value, 10) || 0) + delta;
        input.value = Math.max(0, isNaN(max) ? v : Math.min(max, v));
    };

    // ── Scan several ──────────────────────────────────────────────────
    // Everything scanned goes into one list instead of onto the card, in the order it was scanned.
    var listOn = false, listTurn = Promise.resolve();
    var list = scanList($('term-list-box'),
        { btn: 'btn btn-outline-primary term-btn', chosen: 'btn btn-primary term-btn', remove: 'btn btn-outline-danger term-btn px-3',
          input: 'form-control term-input', big: 'btn btn-primary term-btn term-btn-lg w-100 mt-2', close: 'btn btn-outline-secondary term-btn px-3' },
        {
            done: function (message, kitsBack) {
                list.setClient(picked.get());
                showAlert(message, kitsBack.length ? 'info' : 'success');
                kitsBack.forEach(function (kit) { alertButton(t('All parts of kit {0} are back. Check the kit in to finish.', kit.name), t('Open kit'), kit.kitId); });
            },
            // Not now (a booking on its way or open) is a warning, not an error
            failed: function (message) { showAlert(message, message === list.locked() ? 'warning' : 'danger'); },
            notice: function (message) { showAlert(message, 'info'); },
            // A scanner typed into "Where to" or the job number: it is a scan like any other
            scan: function (code) { searchInput.value = code; termSearch(); },
            // The client in "Where to" is the client picked for everything, there is only one on the screen
            person: function (client) { var now = picked.get(); if ((now && now.id) !== (client && client.id)) picked.set(client); },
            kit: function (kit) { showAlert('', 'warning'); alertButton(t('{0} is a kit. Open the kit to check it out or return it.', kit.name), t('Open kit'), kit.id); },
            canSend: function () {
                if (!picked.expired()) return true;
                showAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning');
                return false;
            }
        }, { jobs: window.modules && window.modules.jobs, keep: $('term-list-box').dataset.keep,
             account: $('term-list-box').dataset.account, name: $('term-list-box').dataset.name });

    // A line of the alert with a button that opens the kit on its card
    function alertButton(text, label, kitId) {
        var line = document.createElement('div'), button = document.createElement('button');
        line.className = 'mt-1';
        line.textContent = text + ' ';
        button.type = 'button';
        button.className = 'btn btn-primary term-btn px-3 mt-1';
        button.textContent = label;
        button.addEventListener('click', function () { if (listOn) termToggleList(); lookUp(itemStatus(kitId)); });
        line.appendChild(button);
        $('term-alert').appendChild(line);
    }

    window.termToggleList = function () {
        listOn = !listOn;
        lookupNo++;
        switchNo++;
        hideAllCards();
        hideAlert();
        currentItem = lastItem = null;
        unbooked = nothingUnbooked;
        $('term-list').classList.toggle('d-none', !listOn);
        $('term-for').classList.toggle('d-none', listOn);    // "Where to" of the list says to whom, only once on the screen
        $('term-list-btn').className = 'btn term-btn w-100 mt-2 ' + (listOn ? 'btn-primary' : 'btn-outline-primary');
        $('term-list-btn').setAttribute('aria-pressed', String(listOn));
        $('term-list-text').textContent = listOn ? t('One at a time') : t('Scan several');
        if (listOn) list.setClient(picked.get(), !!list.target());
    };

    // A booking left open by an earlier page (a reload, a closed tab, the phone ended the app): the list shows it locked,
    // to be sent again or discarded. It is never sent by itself.
    (function () {
        var said = list.reopen();
        if (list.locked()) termToggleList();
        if (said) showAlert(said.text, said.warning ? 'warning' : 'info');
    }());

    // A scan the list cannot take now: named, to be scanned again afterwards. Several are listed in one alert.
    function refuseScan(code) {
        var line = (code ? code + ': ' : '') + list.lockedScan();
        var lines = refusedScans.filter(function (l) { return l !== line; }).concat(line);
        showAlert(lines[0], 'warning');
        lines.slice(1).forEach(function (l) {
            var div = document.createElement('div');
            div.textContent = l;
            $('term-alert').appendChild(div);
        });
        refusedScans = lines;
    }

    // A customer number picks the client, a shelf label is where it goes, several matches are asked about
    function toList(find, query) {
        if (list.locked()) { refuseScan(query); return; }
        picked.touch();
        lookupNo++;    // a live search that is still on its way must not show its matches over the list
        hideAlert();
        var at = switchNo;
        listTurn = listTurn.then(function () { return find; }).then(function (found) {
            // Switched to one at a time meanwhile: not into the hidden list. A client is picked in both modes.
            if (at !== switchNo) { if (found && found.displayName) picked.set(found); else switchedAway(query || found && (found.sku || found.name)); return; }
            if (list.locked()) { refuseScan(query || found && (found.sku || found.name || found.displayName)); return; }    // a booking began meanwhile
            if (found && found.displayName) picked.set(found);
            else if (found && found.contents) list.setPlace(found);
            else if (found && found.id) list.add(found);
            else if (found && found.length) { showPicker(found); return; }
            else throw t('No item found.');
            hideAllCards();
        }).catch(function (msg) { showAlert((query ? query + ': ' : '') + msg); });
    }

    // ── Camera scanning ───────────────────────────────────────────────
    window.termStartScan = function () {
        if (!window.isSecureContext) { showAlert(t('Camera needs HTTPS. Type the SKU instead.'), 'warning'); return; }
        // The scan button stays visible at all times, so guard against starting a second
        // camera session if one is already running.
        if (scanCtl) return;
        $('term-scan-wrap').classList.remove('d-none');
        scanCtl = BarcodeScanner.scanFromVideo(videoEl, {
            onResult: function (text) {
                termStopScan();
                searchInput.value = text;
                termSearch();
            },
            onError: function (err) {
                termStopScan();
                showAlert(t('Camera unavailable: {0}', err.message || err), 'warning');
            }
        });
    };

    window.termStopScan = function () {
        if (scanCtl) { scanCtl.stop(); scanCtl = null; }
        if (videoEl.srcObject) {
            videoEl.srcObject.getTracks().forEach(function (t) { t.stop(); });
            videoEl.srcObject = null;
        }
        // The green scan button lives next to the search box and is always available,
        // so we only need to close the live-camera card here.
        $('term-scan-wrap').classList.add('d-none');
    };

    // ── Theme toggle ──────────────────────────────────────────────────
    window.termToggleTheme = function () {
        var cur = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-bs-theme', cur);
        localStorage.setItem('it-theme', cur);
        syncThemeIcon();
    };
    function syncThemeIcon() {
        var dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
        var ic = $('term-theme-icon');
        if (ic) ic.className = dark ? 'bi bi-sun' : 'bi bi-moon';
    }
    syncThemeIcon();
})();
