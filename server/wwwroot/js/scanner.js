(function () {
    var scanBtn       = document.getElementById('scanBtn');
    var scanStopBtn   = document.getElementById('scanStopBtn');
    var scannerIdle   = document.getElementById('scanner-idle');
    var scannerActive = document.getElementById('scanner-active');
    var scannerError  = document.getElementById('scanner-error');
    var scannerProc   = document.getElementById('scanner-processing');
    var scannerResult = document.getElementById('scanner-result');
    var captureInput  = document.getElementById('capture-input');
    var videoEl       = document.getElementById('scanner-video');
    var bsModal           = null;
    var scanCtl           = null;
    var scanning          = false;
    var currentItem       = null;
    var lastItem          = null; // stays after its card is gone, so that a location scanned next can take it
    var unbooked          = nothingUnbooked; // the item scanned last if nothing was done with it yet
    var cardItem          = null; // the item the fields were filled in for
    var listed            = {};   // the location and the client in the list of matches, with the item of before
    window.currentScannedSku = null;
    var pendingAddQuery   = '';
    var _scannerDidAction = false;
    var lookupNo          = 0;    // the answer to an earlier lookup is ignored
    var pickNo            = 0;    // the lookup the picked client is from
    var skuInput          = document.getElementById('modal-manual-sku');
    var modalEl           = document.getElementById('scannerModal');
    var closing           = false; // the scan window is being closed

    if (!window.isSecureContext) {
        document.getElementById('scanner-idle-label').textContent = t('Tap to take a photo of the barcode');
        scanBtn.innerHTML = '<i class="bi bi-camera me-1"></i> ' + t('Open Camera');
    }

    window.openScannerModal = function (sku) {
        resetScanner();
        lastItem = null;
        unbooked = nothingUnbooked;
        bsModal = bsModal || new bootstrap.Modal(modalEl);
        bsModal.show();
        opening(!!sku);
        if (sku) {
            skuInput.value = sku.trim();
            lookupBarcode(sku.trim());
            if (scans) scans.held();
        }
    };

    modalEl.addEventListener('shown.bs.modal', function () {
        if (!window.matchMedia('(pointer: fine)').matches) return;
        skuInput.focus();
        if (!scannerResult.classList.contains('d-none')) skuInput.select();
    });

    // In "Scan several" the list takes the keys of a scanner itself (scan-several.js)
    function isOnTop() { return modalEl.classList.contains('show') && document.querySelectorAll('.modal.show').length === 1; }
    sendScansTo(skuInput, function () { return isOnTop() && !listOn(); });

    window.closeModal = function () { stopLive(true); };

    modalEl.addEventListener('hidden.bs.modal', function () {
        stopLive(true);
        pickNo = ++lookupNo;    // a number that was scanned last must not pick a client for the next time
        closing = true;         // the list keeps its "Where to" for when the window opens again
        picked.release();
        closing = false;
        afterAction();
    });

    // Something was booked in the scan window: the page shows it after a reload, once the window closes with no list, no scans
    // being looked up (they may go into it) and none named as not taken. Those stay in the page for when it opens again.
    function afterAction() {
        if (!_scannerDidAction || modalEl.classList.contains('show')) return;
        if (scans && scans.waiting()) { scans.settled().then(afterAction); return; }
        if (scans && (scans.list.size() || scans.list.locked() || scans.listing())) return;
        _scannerDidAction = false;
        showFlashToast(t('Action completed.'));
        location.reload();
    }

    scanBtn.addEventListener('click', function () {
        if (window.isSecureContext) { startLive(); }
        else { captureInput.value = ''; captureInput.click(); }
    });

    scanStopBtn && scanStopBtn.addEventListener('click', function () { stopLive(true); });

    captureInput.addEventListener('change', function () {
        var file = captureInput.files[0];
        captureInput.value = '';
        if (!file) return;
        scannerIdle.classList.add('d-none');
        scannerProc.classList.remove('d-none');
        BarcodeScanner.scanFromImageFile(file)
            .then(function (text) {
                scannerProc.classList.add('d-none');
                skuInput.value = text;
                lookupBarcode(text);
            })
            .catch(function () {
                scannerProc.classList.add('d-none');
                document.getElementById('scanner-error-msg').textContent =
                    t('Could not read barcode - try again with the barcode clearly in frame.');
                scannerError.classList.remove('d-none');
                scannerIdle.classList.remove('d-none');
            });
    });

    function startLive() {
        scannerIdle.classList.add('d-none');
        scannerError.classList.add('d-none');
        scannerActive.classList.remove('d-none');
        scanCtl = BarcodeScanner.scanFromVideo(videoEl, {
            // In the list the camera stays on: one label after the other, each counted once while it is in the picture
            continuous: listOn,
            onResult: function (text, picture, near, format) {
                if (listOn()) { scans.camera(text, picture, near, format); return; }
                stopLive(false); skuInput.value = text; lookupBarcode(text);
            },
            onError: function (err) {
                stopLive(true);
                document.getElementById('scanner-error-msg').textContent = t('Camera unavailable: {0}', err.message || err);
                scannerError.classList.remove('d-none');
            }
        });
        scanning = true;
        scanBtn.classList.add('d-none');
    }

    function stopLive(showIdle) {
        scanning = false;
        scanBtn.classList.remove('d-none');
        if (scanCtl) { scanCtl.stop(); scanCtl = null; }
        if (videoEl.srcObject) {
            videoEl.srcObject.getTracks().forEach(function (t) { t.stop(); });
            videoEl.srcObject = null;
        }
        scannerActive.classList.add('d-none');
        if (showIdle) scannerIdle.classList.remove('d-none');
    }

    window.resetScanner = function () {
        lookupNo++;
        clearCard('');
        scannerResult.classList.add('d-none');
        scannerError.classList.add('d-none');
        scannerIdle.classList.remove('d-none');
        if (!listOn() || !scans.listing()) document.getElementById('scanner-action-alert').classList.add('d-none');    // scans not taken stay named
        skuInput.value = '';
        document.getElementById('checkout-client-input').value = '';
        document.getElementById('checkout-client-id').value = '';
        currentScannedSku = null;
    };

    // ── The client everything is booked on ───────────────────────────────────
    var picked = clientPick(document.getElementById('scan-for'), {
        button: 'btn btn-sm btn-link p-0', bar: 'mb-0 py-2 px-3', ask: 'd-flex gap-1', input: 'form-control form-control-sm', close: 'btn btn-sm btn-outline-secondary'
    }, {
        changed: function (client) {
            if (client) pickNo = lookupNo;
            if (listOn() && !closing) scans.client(client);
            ['checkout-client-input', 'checkout-client-id'].forEach(function (id) { document.getElementById(id).value = ''; });
            ['checkout-client-dd', 'checkout-client-err'].forEach(function (id) { document.getElementById(id).classList.add('d-none'); });
            document.getElementById('checkout-client').classList.toggle('d-none', !!client);    // asks for a name only if nobody is picked
            document.getElementById('checkout-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out');
        },
        failed: function (message) { showToast(message, 'danger'); }
    });

    // A customer number was scanned. If an item was scanned just before, it is for this client. Let go of by hand (×) meanwhile: named (#51).
    function takeClient(client, no, before, since, code) {
        if (no > pickNo && picked.late(since)) showActionAlert(t('{0}: ignored, the client was removed.', code || client.displayName), 'warning');
        else if (no > pickNo) { picked.set(client); pickNo = no; }
        if (no !== lookupNo) return;
        clearCard('');
        scannerResult.classList.add('d-none');
        scannerIdle.classList.remove('d-none');
        before.then(function (item) {
            if (!item || no !== lookupNo) return;
            unbooked = Promise.resolve(item);
            scannerResult.classList.remove('d-none');
            scannerIdle.classList.add('d-none');
            if (cardItem === item) currentItem = item;    // what was already typed for it stays
            loadItemStatus(item);
        });
    }

    // Empties the item card, so nothing of the item before stays visible.
    function clearCard(title) {
        currentItem = null;
        listed = {};
        document.getElementById('item-name').textContent = title;
        document.getElementById('item-meta').textContent = '';
        document.getElementById('item-stats').innerHTML = '';
        ['item-stock-badge', 'item-edit-link', 'item-image-container', 'scan-warning', 'scan-maintenance-warning',
         'reusable-actions', 'consumable-actions', 'not-found', 'search-results-picker', 'quick-add-form',
         'checkout-client-dd', 'checkout-client-err', 'scan-location'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.classList.add('d-none');
        });
        clearScanSafety();
    }

    skuInput.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        doManualSearch();
        skuInput.select();    // the next scan replaces this code
    });

    document.querySelectorAll('input[name="modal-search-type"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
            if (skuInput.value.trim() && !listOn()) doManualSearch();    // in the list it would be added once more
        });
    });

    window.doManualSearch = function () {
        var val = skuInput.value.trim();
        if (!val) return;
        var byName = document.getElementById('modal-search-name') && document.getElementById('modal-search-name').checked;
        if (byName && !isLocationLabel(val)) { searchByName(val); } else { lookupBarcode(val); }
    };

    // Shows what `find` returns: one item, a list to choose from, or "not found".
    function lookUp(title, query, search) {
        if (listOn()) { scans.take(search(), query); return; }
        picked.touch();
        var no = ++lookupNo, at = switches(), since = picked.hand();
        var before = unbooked, find = search();
        unbooked = unbookedAfter(find, before);
        if (!isLocationLabel(query)) lastItem = null;    // now, because a label can be scanned before the answer is here
        clearCard(title);
        scannerIdle.classList.add('d-none');
        scannerResult.classList.remove('d-none');
        document.getElementById('scanner-action-alert').classList.add('d-none');
        find.then(function (found) {
            // Also if the next item was scanned meanwhile, otherwise it is booked on the client of before
            if (found && found.displayName) { takeClient(found, no, before, since, query); return; }
            if (no !== lookupNo && at !== switches()) { scans.switchedAway(query || found && (found.sku || found.name)); return; }
            if (no !== lookupNo) { if (!found || !found.id) missed(found && found.length ? t('Several matches. Scan it again.') : t('No item found.')); return; }
            if (found && found.contents) { showLocation(found); return; }
            if (found && found.id) { loadItemStatus(found); return; }
            if (found && found.length) showPickDialog(found, query, before);
            else showNotFound(query);
            if (!listed.location) lastItem = null;
        }).catch(function (msg) {
            if (no !== lookupNo) { missed(msg); return; }
            lastItem = null;
            clearCard('');
            showActionAlert(msg);
        });

        function missed(msg) { if (query) showActionAlert(query + ': ' + msg); }
    }

    function searchByName(query) {
        currentScannedSku = null;
        lookUp(t('Searching…'), query, function () {
            // A scanned customer number works in this mode too
            return apiGet('/api/scan?code=' + encodeURIComponent(query)).then(function (found) {
                return found.client ? findItems(query) : findItemsByName(query);
            });
        });
    }

    // SDS ("hazmat") module: show a Safety section (signal word + GHS pictograms) for the scanned item.
    function clearScanSafety() {
        var section = document.getElementById('scan-sds-section');
        if (section) section.classList.add('d-none');
        var sig = document.getElementById('scan-sds-signal');
        if (sig) { sig.classList.add('d-none'); sig.textContent = ''; }
        var pic = document.getElementById('scan-sds-pictograms');
        if (pic) pic.innerHTML = '';
    }

    function loadScanSafety(itemId) {
        clearScanSafety();
        var section = document.getElementById('scan-sds-section');
        if (!section || !(window.modules && window.modules.sds)) return;
        fetch('/api/sds/item/' + itemId, { credentials: 'include' })
            .then(function (r) { return r.ok ? r.json() : []; })
            .then(function (rows) {
                rows = rows || [];
                if (!rows.length || !currentItem || currentItem.id !== itemId) return;
                var signal = (rows.find(function (r) { return r.signalWord; }) || {}).signalWord;
                var pics = rows.map(function (r) { return r.pictograms || ''; }).filter(Boolean).join('; ');
                window.applySignalBadge(document.getElementById('scan-sds-signal'), signal);
                var n = window.renderPictograms(document.getElementById('scan-sds-pictograms'), pics, 28);
                if (signal || n > 0) section.classList.remove('d-none');
            })
            .catch(function () {});
    }

    function loadItemStatus(item) {
        // What was typed for one item must not be booked on the next one
        if (!currentItem || currentItem.id !== item.id) {
            clearJobNumber('action-job');
            clearJobNumber('consume-job');
            ['action-qty', 'consume-qty'].forEach(function (id) { document.getElementById(id).value = '1'; });
            ['action-notes', 'consume-notes', 'checkout-client-input', 'checkout-client-id'].forEach(function (id) { document.getElementById(id).value = ''; });
        }
        clearCard(item.name);
        currentItem = lastItem = cardItem = item;
        currentScannedSku = item.sku || null;
        document.getElementById('item-meta').textContent =
            (item.location || '') + (item.sku ? ' · ' + item.sku : '');
        var editLink = document.getElementById('item-edit-link');
        editLink.href = '/Inventory/Edit?id=' + item.id;
        editLink.classList.remove('d-none');
        loadScanSafety(item.id);
        updateItemImage(item);

        if (item.scanWarning) {
            document.getElementById('scan-warning-text').textContent = item.scanWarning;
            document.getElementById('scan-warning').classList.remove('d-none');
        }

        var mw = maintenanceWarning(item);
        if (mw) {
            document.getElementById('scan-maintenance-text').textContent = mw.text;
            document.getElementById('scan-maintenance-warning').className = 'alert ' + mw.cls + ' py-2 px-3 mb-2';
        }

        var stats = document.getElementById('item-stats');
        if (item.itemType === 1) {
            stats.className = 'row g-2 text-center small';
            var statsHtml =
                '<div class="col-4"><div class="border rounded p-1"><div class="fw-bold">' + item.quantity + '</div><div class="text-muted">' + t('Total') + '</div></div></div>' +
                '<div class="col-4"><div class="border rounded p-1 border-success"><div class="fw-bold text-success">' + item.availableQuantity + '</div><div class="text-muted">' + t('Available') + '</div></div></div>' +
                '<div class="col-4"><div class="border rounded p-1 border-warning"><div class="fw-bold text-warning">' + outCount(item) + '</div><div class="text-muted">' + t('Out') + '</div></div></div>';
            if (item.lostCount > 0) {
                statsHtml += '<div class="col-4"><div class="border rounded p-1 border-danger"><div class="fw-bold text-danger">' + item.lostCount + '</div><div class="text-muted">' + t('Lost') + '</div></div></div>';
            }
            stats.innerHTML = statsHtml + checkLine(item);
            updateScanStockBadge(item);
            renderReusableActions(item);
        } else if (item.itemType === 2) {
            // A kit has no stock of its own, and it is handed out on the Terminal or in the inventory list
            stats.className = 'd-flex flex-wrap gap-2';
            stats.innerHTML = '<div class="stat-cell text-center"><div class="stat-cell-value">' + item.availableQuantity + '</div><div class="stat-cell-label">' + t('Available') + '</div></div>';
            updateScanStockBadge(item);
        } else {
            // Mimic the consumable detail view: stat cells + a single − / + stepper.
            var healthCls = item.quantity <= 0 ? 'text-danger' : (item.isLowStock ? 'text-warning' : '');
            stats.className = 'd-flex flex-wrap gap-2';
            stats.innerHTML =
                '<div class="stat-cell text-center"><div class="stat-cell-value ' + healthCls + '">' + item.quantity + '</div><div class="stat-cell-label">' + t('In Stock') + '</div></div>' +
                '<div class="stat-cell text-center"><div class="stat-cell-value text-muted">' + item.minimumQuantity + '</div><div class="stat-cell-label">' + t('Min Qty') + '</div></div>';
            updateScanStockBadge(item);
            document.getElementById('consumable-actions').classList.remove('d-none');
        }
    }

    function updateScanStockBadge(item) {
        var badge = document.getElementById('item-stock-badge');
        if (!badge) return;
        var avail = item.itemType === 0 ? item.quantity : item.availableQuantity;
        if (avail <= 0) {
            badge.className = 'badge bg-danger';
            badge.textContent = t('Out of Stock');
        } else if (item.isLowStock) {
            badge.className = 'badge bg-warning text-dark';
            badge.textContent = t('Low Stock');
        } else {
            badge.className = 'badge d-none';
            badge.textContent = '';
        }
    }

    function showNotFound(query) {
        pendingAddQuery = query || '';
        clearCard(t('Item not found'));
        document.getElementById('not-found').classList.remove('d-none');
    }

    function showLocation(location) {
        clearCard('');
        var box = document.getElementById('scan-location');
        box.classList.remove('d-none');
        var item = lastItem, no = lookupNo, mine = unbooked;
        showLocationCard(box, location, item,
            { title: 'fw-bold fs-5', move: 'btn btn-primary w-100', row: 'btn btn-sm btn-outline-secondary text-start' },
            {
                open: lookupById, scans: scans,
                moved: function (message) {
                    _scannerDidAction = true;
                    showActionAlert(message || t('{0} moved to {1}.', item.name, location.name), 'success');
                    if (lastItem === item) lastItem = null;
                    if (unbooked === mine) unbooked = nothingUnbooked;
                    if (no !== lookupNo) return;    // the next item was scanned meanwhile
                    findLocation(location.code)
                        .then(function (now) { if (no === lookupNo && now) showLocation(now); })
                        .catch(function () {});
                },
                failed: function (message) { showActionAlert(message || t('Action failed.')); }
            });
    }
    window.pickListedLocation = function () { if (listed.location) listOn() ? scans.take(Promise.resolve(listed.location), listed.location.name, { chosen: true }) : showLocation(listed.location); };
    window.pickListedClient = function () { if (listed.client) listOn() ? scans.take(Promise.resolve(listed.client), listed.client.displayName, { chosen: true }) : takeClient(listed.client, ++lookupNo, listed.before); };

    function showPickDialog(results, query, before) {
        pendingAddQuery = query || '';
        clearCard(t('Select an item'));
        listed = { location: results.find(function (r) { return r.contents; }), client: results.find(function (r) { return r.displayName; }), before: before, items: results };
        // The label of a location must not become the SKU of a new item. The list takes only items that are there.
        document.getElementById('picker-add-item').classList.toggle('d-none', !window.canManage || isLocationLabel(query) || listOn());
        var picker = document.getElementById('search-results-picker');
        picker.classList.remove('d-none');
        document.getElementById('search-results-list').innerHTML = results.map(function (r) {
            if (r.contents) return '<button class="btn btn-sm btn-outline-secondary w-100 text-start mb-1 py-1" onclick="pickListedLocation()">' +
                '<i class="bi bi-geo-alt me-1"></i><span class="fw-semibold">' + escHtml(r.name) + '</span></button>';
            if (r.displayName) return '<button class="btn btn-sm btn-outline-secondary w-100 text-start mb-1 py-1" onclick="pickListedClient()">' +
                '<i class="bi bi-person me-1"></i><span class="fw-semibold">' + escHtml(r.displayName) + '</span></button>';
            var avail = r.availableQuantity > 0
                ? '<span class="badge bg-success ms-1">' + t('{0} avail', r.availableQuantity) + '</span>'
                : '<span class="badge bg-secondary ms-1">' + t('{0} avail', 0) + '</span>';
            return '<button class="btn btn-sm btn-outline-secondary w-100 text-start mb-1 py-1" onclick="lookupById(' + r.id + ')">' +
                '<span class="fw-semibold">' + escHtml(r.name) + '</span>' + avail +
                (r.location ? '<span class="text-muted ms-2 small">' + escHtml(r.location) + '</span>' : '') +
                '</button>';
        }).join('');
    }

    window.showQuickAddForm = function () {
        document.getElementById('not-found').classList.add('d-none');
        var picker = document.getElementById('search-results-picker');
        if (picker) picker.classList.add('d-none');
        var qaForm = document.getElementById('quick-add-form');
        if (!qaForm) return;
        document.getElementById('qa-name').value = '';
        document.getElementById('qa-sku').value = window.currentScannedSku || '';
        document.getElementById('qa-location').value = '';
        document.getElementById('qa-qty').value = '1';
        document.getElementById('qa-type').value = '1';
        document.getElementById('qa-metadata-id').value = '';
        var nameErr = document.getElementById('qa-name-error');
        if (nameErr) nameErr.classList.add('d-none');
        qaForm.classList.remove('d-none');
        document.getElementById('qa-name').focus();
    };

    window.lookupScannedBarcode = function () {
        if (!window.currentScannedSku) {
            alert(t('No barcode to lookup'));
            return;
        }
        // Create/update hidden input with the scanned barcode
        var tempInput = document.getElementById('scanner-lookup-sku-temp');
        if (!tempInput) {
            tempInput = document.createElement('input');
            tempInput.type = 'hidden';
            tempInput.id = 'scanner-lookup-sku-temp';
            document.body.appendChild(tempInput);
        }
        tempInput.value = window.currentScannedSku;
        // Call the UPC lookup function of upc-lookup.js
        if (typeof openUpcLookup === 'function') {
            openUpcLookup('scanner-lookup-sku-temp', 'scanner-lookup-name');
        } else {
            alert(t('Lookup function not available'));
        }
    };

    window.lookupQaBarcode = function () {
        if (!window.currentScannedSku) {
            alert(t('No barcode to lookup'));
            return;
        }
        var tempInput = document.getElementById('scanner-lookup-sku-temp');
        if (!tempInput) {
            tempInput = document.createElement('input');
            tempInput.type = 'hidden';
            tempInput.id = 'scanner-lookup-sku-temp';
            document.body.appendChild(tempInput);
        }
        tempInput.value = window.currentScannedSku;
        if (typeof openUpcLookup === 'function') {
            openUpcLookup('scanner-lookup-sku-temp', 'scanner-lookup-name');
        } else {
            alert(t('Lookup function not available'));
        }
    };

    window.lookupById = function (id) {
        // A choice in the list of matches goes into the list. Opened for one item: one at a time.
        if (listOn() && modalEl.classList.contains('show')) {
            var chosen = (listed.items || []).find(function (r) { return r.id === id && !r.contents && !r.displayName; });
            scans.take(itemStatus(id), chosen && chosen.name, { chosen: true });
            return;
        }
        var one = !modalEl.classList.contains('show');
        if (one) { resetScanner(); opening(true); }
        bsModal = bsModal || new bootstrap.Modal(modalEl);
        bsModal.show();
        currentScannedSku = null;
        lookUp(t('Loading…'), '', function () { return itemStatus(id); });
        if (one && scans) scans.held();
    };

    window.lookupBarcode = function (query) {
        if (!query) return;
        currentScannedSku = isLocationLabel(query) ? null : query;
        lookUp(t('Looking up…'), query, function () { return findItems(query); });
    };

    // After an action: new numbers, but the message stays. A lookup that was started meanwhile wins.
    function refreshCurrentItem(no) {
        picked.touch();
        if (!currentItem || no !== lookupNo) return;
        itemStatus(currentItem.id)
            .then(function (item) { if (no === lookupNo && item && item.id) loadItemStatus(item); })
            .catch(function () {});
    }

    var quickAdding = false;    // one item at a time, whatever calls it
    window.doQuickAdd = function () {
        if (quickAdding) return;
        var name = document.getElementById('qa-name').value.trim();
        var nameErr = document.getElementById('qa-name-error');
        if (!name) { nameErr.classList.remove('d-none'); document.getElementById('qa-name').focus(); return; }
        nameErr.classList.add('d-none');
        var qty      = parseInt(document.getElementById('qa-qty').value) || 1;
        var type     = parseInt(document.getElementById('qa-type').value);
        var location = document.getElementById('qa-location').value.trim() || null;
        var sku      = document.getElementById('qa-sku').value.trim() || null;
        var metadataId = parseInt(document.getElementById('qa-metadata-id').value) || null;
        quickAdding = true;
        setBtn('btn-quick-add', true);
        var no = lookupNo;
        apiSend('/api/inventory/quick-add', { name: name, quantity: qty, itemType: type, location: location, sku: sku, metadataId: metadataId })
            .then(function (r) { return r.json(); })
            .then(function (status) {
                if (no === lookupNo) { unbooked = Promise.resolve(status); loadItemStatus(status); }
                showActionAlert(t('Item added successfully.'), 'success');
                _scannerDidAction = true;
                if (typeof loadAvailableItems === 'function') loadAvailableItems();
            })
            .catch(function (msg) { showActionAlert(msg || t('Failed to add item.')); })
            .finally(function () { quickAdding = false; setBtn('btn-quick-add', false); });
    };

    function renderReusableActions(item) {
        document.getElementById('reusable-actions').classList.remove('d-none');
        var checkouts = item.activeCheckouts || [];
        var listEl    = document.getElementById('checkout-list');
        var activeEl  = document.getElementById('active-checkouts');
        if (checkouts.length > 0) {
            activeEl.classList.remove('d-none');
            listEl.innerHTML = checkouts.map(function (c) {
                return '<div class="d-flex align-items-center justify-content-between border rounded p-1 mb-1 small">' +
                    '<div><span class="fw-semibold">' + escHtml(holderText(c)) + '</span>' +
                    '<span class="text-muted ms-1">x' + c.quantity + '</span>' +
                    '<div class="text-muted" style="font-size:0.7rem">' + window.fmtUtc(c.checkedOutAt, 'date') + '</div></div>' +
                    '<div class="d-flex gap-1">' +
                    '<button class="btn btn-xs btn-outline-success py-0 px-1" onclick="doCheckin(' + c.id + ',' + !!c.check + ')" title="' + escHtml(returnText(c)) + '"><i class="bi bi-box-arrow-in-down"></i></button>' +
                    '<button class="btn btn-xs btn-outline-danger py-0 px-1" onclick="doMarkLost(' + c.id + ')" title="' + escHtml(t('Mark Lost')) + '"><i class="bi bi-x-circle"></i></button>' +
                    '</div></div>';
            }).join('');
        } else {
            activeEl.classList.add('d-none');
        }
    }

    var alertTimer = null;
    function showActionAlert(msg, type) {
        var el = document.getElementById('scanner-action-alert');
        clearTimeout(alertTimer);
        el.className = 'alert alert-' + (type || 'danger') + ' py-2 px-3 mb-2';
        fillAlert(el, msg);
        if (type === 'success') alertTimer = setTimeout(function () { el.classList.add('d-none'); }, 3000);
    }

    function setBtn(id, loading) {
        var btn = document.getElementById(id);
        if (!btn) return;
        btn.disabled = loading;
    }

    function book(url, body) {
        var before = unbooked, no = lookupNo;
        unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
        return apiSend(url, body).catch(function (msg) {
            if (no === lookupNo) unbooked = before;
            if (msg === noAnswer()) refreshCurrentItem(no);    // it may have been booked: the card shows what is true now
            throw msg;
        });
    }

    window.doCheckout = function () {
        if (!currentItem) return;
        var client   = picked.get();
        var name     = client ? client.displayName : document.getElementById('checkout-client-input').value.trim();
        var clientId = client ? client.id : parseInt(document.getElementById('checkout-client-id').value) || null;
        var qty      = parseInt(document.getElementById('action-qty').value) || 1;
        var notes    = document.getElementById('action-notes').value.trim() || null;
        var nameErr  = document.getElementById('checkout-client-err');
        if (!name) { nameErr.classList.remove('d-none'); document.getElementById('checkout-client-input').focus(); return; }
        nameErr.classList.add('d-none');
        setBtn('btn-checkout', true);
        var no = lookupNo;
        book('/api/inventory/checkout', { itemId: currentItem.id, checkedOutBy: name, clientId: clientId, quantity: qty, notes: notes, jobNumber: jobNumberFrom('action-job') })
            .then(function () {
                if (no === lookupNo) {
                    document.getElementById('checkout-client-input').value = '';
                    document.getElementById('checkout-client-id').value = '';
                    document.getElementById('checkout-client-dd').classList.add('d-none');
                    clearJobNumber('action-job');
                }
                showActionAlert(client ? t('Checked out to {0}.', name) : t('Checked out successfully.'), 'success');
                _scannerDidAction = true;
                if (typeof loadAvailableItems === 'function') loadAvailableItems();
                refreshCurrentItem(no);
            })
            .catch(function (msg) { showActionAlert(msg || t('Check out failed.')); })
            .finally(function () { setBtn('btn-checkout', false); });
    };

    window.doCheckin = function (recordId, check) {
        var no = lookupNo;
        document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = true; });
        book('/api/inventory/checkin', { recordId: recordId, notes: null })
            .then(function () {
                showActionAlert(check ? t('Back in stock.') : t('Checked in successfully.'), 'success');
                _scannerDidAction = true;
                if (typeof loadAvailableItems === 'function') loadAvailableItems();
                refreshCurrentItem(no);
            })
            .catch(function (msg) {
                showActionAlert(msg || t('Check in failed.'));
                document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = false; });
            });
    };

    window.doMarkLost = function (recordId) {
        if (!confirm(t('Mark this item as lost?'))) return;
        var no = lookupNo;
        document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = true; });
        book('/api/inventory/lost', { recordId: recordId, notes: null })
            .then(function () {
                showActionAlert(t('Item marked as lost.'), 'success');
                _scannerDidAction = true;
                if (typeof loadAvailableItems === 'function') loadAvailableItems();
                refreshCurrentItem(no);
            })
            .catch(function (msg) {
                showActionAlert(msg || t('Action failed.'));
                document.querySelectorAll('#checkout-list button').forEach(function (b) { b.disabled = false; });
            });
    };

    window.doConsume = function () {
        if (!currentItem) return;
        if (picked.expired()) { showActionAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
        var qty   = parseInt(document.getElementById('consume-qty').value) || 1;
        var notes = document.getElementById('consume-notes').value.trim() || null;
        var client = picked.get();
        setBtn('btn-consume', true);
        var no = lookupNo;
        book('/api/inventory/consume', { itemId: currentItem.id, quantity: qty, notes: notes, jobNumber: jobNumberFrom('consume-job'), clientId: client && client.id })
            .then(function () {
                showActionAlert(consumedText(qty, client), 'success');
                _scannerDidAction = true;
                if (typeof loadAvailableItems === 'function') loadAvailableItems();
                refreshCurrentItem(no);
            })
            .catch(function (msg) { showActionAlert(msg || t('Consume failed.')); })
            .finally(function () { setBtn('btn-consume', false); });
    };

    window.doRestock = function () {
        if (!currentItem) return;
        // Shares the stepper's quantity/notes inputs with consume.
        var qty   = parseInt(document.getElementById('consume-qty').value) || 1;
        var notes = document.getElementById('consume-notes').value.trim() || null;
        setBtn('btn-restock', true);
        var no = lookupNo;
        clearJobNumber('consume-job');
        book('/api/inventory/restock', { itemId: currentItem.id, quantity: qty, notes: notes })
            .then(function () {
                showActionAlert(tn(qty, 'Restocked {0} unit.', 'Restocked {0} units.'), 'success');
                _scannerDidAction = true;
                if (typeof loadAvailableItems === 'function') loadAvailableItems();
                refreshCurrentItem(no);
            })
            .catch(function (msg) { showActionAlert(msg || t('Restock failed.')); })
            .finally(function () { setBtn('btn-restock', false); });
    };

    clientField(document.getElementById('checkout-client-input'), document.getElementById('checkout-client-id'), document.getElementById('checkout-client-dd'),
        { failed: function (message) { showActionAlert(message); } });

    // ── Scan several (scan-several.js), for those who may book ──────────────────
    var listBox = document.getElementById('scan-list-box'), actionAlert = document.getElementById('scanner-action-alert');
    var scans = listBox && scanSeveral(listBox,
        { btn: 'btn btn-outline-primary', chosen: 'btn btn-primary', remove: 'btn btn-outline-danger px-3',
          input: 'form-control', big: 'btn btn-primary btn-lg w-100 mt-2', close: 'btn btn-outline-secondary px-3' },
        {
            alert: showActionAlert, hide: function () { actionAlert.classList.add('d-none'); }, alertBox: actionAlert,
            picked: picked, field: skuInput, active: isOnTop,
            begin: function () { lookupNo++; },
            pick: function (found) { scannerResult.classList.remove('d-none'); showPickDialog(found, '', nothingUnbooked); },
            clear: function () { clearCard(''); scannerResult.classList.add('d-none'); },
            openKit: function (kitId) { lookupById(kitId); },
            done: function () { _scannerDidAction = true; if (typeof loadAvailableItems === 'function') loadAvailableItems(); },
            switched: function (on) {
                lookupNo++;
                clearCard('');
                scannerResult.classList.add('d-none');
                actionAlert.classList.add('d-none');
                lastItem = null;
                unbooked = nothingUnbooked;
                if (!scanning) scannerIdle.classList.remove('d-none');
                document.getElementById('scan-list').classList.toggle('d-none', !on);
                modalEl.classList.toggle('scan-listing', on);
                document.getElementById('scan-for').classList.toggle('d-none', on);    // "Where to" of the list says to whom
                var button = document.getElementById('scan-list-btn');
                button.className = 'btn btn-sm w-100 mt-2 ' + (on ? 'btn-primary' : 'btn-outline-primary');
                button.setAttribute('aria-pressed', String(on));
                document.getElementById('scan-list-text').textContent = on ? t('One at a time') : t('Scan several');
                document.getElementById('scanner-hint').textContent = on ? t('Hold the labels in front of the camera one after the other. Each counts once while it stays in the picture. For one more piece, take it out of the picture briefly.') : t('Point the camera at the barcode');
            }
        });
    function listOn() { return !!scans && scans.on(); }
    function switches() { return scans ? scans.switches() : 0; }
    // Switched on: a booking left open by an earlier page is shown locked
    window.toggleScanList = function () { if (!scans) return; scans.toggle(); if (scans.on()) scans.start(); };
    // The scan window opens: as when switched on. Opened for one item: one at a time, the booking is only named (held).
    function opening(one) {
        if (!scans) return;
        if (!one) scans.start();
        else scans.one();
    }

    window.showMetadataInfo = function () {
        if (!(window.modules && window.modules.lookup)) return;
        var item = currentItem || (typeof _currentItemData !== 'undefined' ? _currentItemData : null);
        if (!item) return;
        var img = document.getElementById('metadata-info-image');
        var placeholder = document.getElementById('metadata-info-placeholder');
        var brand = document.getElementById('metadata-info-brand');
        var category = document.getElementById('metadata-info-category');
        var desc = document.getElementById('metadata-info-description');

        if (item.metadataImageUrl) {
            img.src = item.metadataImageUrl;
            img.style.display = 'block';
            if (placeholder) placeholder.style.display = 'none';
        } else {
            img.style.display = 'none';
            if (placeholder) placeholder.style.display = 'block';
        }

        brand.textContent = item.metadataBrand || t('Not available');
        category.textContent = item.metadataCategory || t('Not available');
        desc.textContent = item.metadataDescription || t('Not available');

        bootstrap.Modal.getOrCreateInstance(document.getElementById('metadataInfoModal')).show();
    };

    function updateItemImage(item) {
        var container = document.getElementById('item-image-container');
        var img = document.getElementById('item-image');

        if (window.modules && window.modules.lookup && item.metadataImageUrl) {
            img.src = item.metadataImageUrl;
            container.classList.remove('d-none');
        } else {
            container.classList.add('d-none');
        }
    }
})();
