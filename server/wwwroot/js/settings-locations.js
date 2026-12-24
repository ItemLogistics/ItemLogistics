// Settings > Locations (admins and managers): the question before a location is deleted, the window that renames a location or
// puts two together, the one that puts a location into another one (#23), the one with the items of a location, and the switch
// that makes a location a check place (#9), with the window that asks for another place for its items. The pages of the list are in settings-catalog.js. Loaded by
// the Settings page on that tab only.
var _mgrLocation = '';
var _mgrModal = null;
var _mgrChanged = false;

// The numbers in the table are old then
document.getElementById('manageLocationModal').addEventListener('hidden.bs.modal', function () {
    if (_mgrChanged) window.location.href = '/Settings?tab=locations';
});

document.getElementById('addLocationModal').addEventListener('shown.bs.modal', function () {
    document.getElementById('add-loc-name').focus();
});

function confirmDeleteLocation(data) {
    var items = +data.count, pieces = +(data.pieces || 0), boxes = +(data.boxes || 0);
    return confirm((items
        ? tn(items, 'Delete location \'{1}\'? {0} item will have no location.', 'Delete location \'{1}\'? {0} items will have no location.', data.name)
        : t('Delete location \'{0}\'?', data.name)) + (pieces ? ' ' + tn(pieces, '{0} single piece loses its own shelf and is then where its item is.',
        '{0} single pieces lose their own shelf and are then where their item is.') : '') + (boxes ? ' ' + tn(boxes, '{0} location in it is then nowhere.',
        '{0} locations in it are then nowhere.') : '') + ' ' + t('Its printed label stops working.'));
}

// Every location of the list, those of the other pages too: the pager only hides them. above: the Ids of the places it is in,
// check: a check place, as its switch stands now
function listedLocations() {
    return Array.from(document.querySelectorAll('#locs-tbody button[data-above]')).map(function (b) {
        return { id: b.dataset.id, name: b.dataset.name, above: b.dataset.above.split(' '), check: b.closest('tr').querySelector('[data-check-place]').checked };
    });
}

// Where a location can be: not in itself, in what is in it or in a check place. The place it is in now is always there, so that a
// form sent as it was opened changes nothing.
function openPutLocationModal(data) {
    var now = data.above.split(' ')[0], select = document.getElementById('putLocParent');
    document.getElementById('putLocId').value = data.id;
    document.getElementById('putLocName').value = data.name;
    select.replaceChildren.apply(select, [select.options[0]].concat(listedLocations().filter(function (l) {
        return l.id === now || (l.id !== data.id && !l.above.includes(data.id) && !l.check);
    }).map(function (l) { return new Option(l.name, l.id); })));
    select.value = now;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('putLocationModal')).show();
}

function openRenameLocationModal(data) {
    document.getElementById('renameLocId').value = data.id;
    document.getElementById('renameLocFromDisplay').value = data.name;
    document.getElementById('renameLocTo').value = data.name;
    checkNewLocationName();
    new bootstrap.Modal(document.getElementById('renameLocationModal')).show();
    setTimeout(() => document.getElementById('renameLocTo').select(), 300);
}

// A name that is already in use merges both locations. The server only does that if it gets the id of the other one.
function checkNewLocationName() {
    var id    = +document.getElementById('renameLocId').value;
    var from  = document.getElementById('renameLocFromDisplay').value;
    var name  = document.getElementById('renameLocTo').value.trim();
    var all   = listedLocations().map(l => ({ id: +l.id, name: l.name }));
    // Both, because the server does not treat ß and ẞ or SS as the same
    var same  = all.filter(l => l.id !== id && l.name.toLowerCase() === name.toLowerCase() && l.name.toUpperCase() === name.toUpperCase());
    var other = name === from ? null : same.find(l => l.name === name) || same.sort((a, b) => a.id - b.id)[0];

    document.getElementById('renameLocMerge').disabled = !other;
    document.getElementById('renameLocMerge').value = other ? other.id : '';
    document.getElementById('renameLocHint').classList.toggle('d-none', !!other);
    document.getElementById('renameLocWarning').classList.toggle('d-none', !other);
    if (other) document.getElementById('renameLocWarning').textContent =
        t('\'{0}\' already exists. Its items and those of \'{1}\' are put together, and \'{1}\' is deleted. The label of \'{1}\' stops working and must be replaced.', other.name, from);
    document.getElementById('renameLocSubmit').textContent = other ? t('Merge') : t('Rename');
}

async function openManageLocationModal(name) {
    _mgrLocation = name;
    document.getElementById('mgr-loc-name').textContent = name;
    document.getElementById('mgr-loading').classList.remove('d-none');
    document.getElementById('mgr-content').classList.add('d-none');
    document.getElementById('mgr-error').classList.add('d-none');

    _mgrModal = _mgrModal || new bootstrap.Modal(document.getElementById('manageLocationModal'));
    _mgrModal.show();
    await mgrLoad();
}

async function mgrLoad() {
    var name = _mgrLocation;
    try {
        var res = await fetch('/Settings?handler=LocationItemsJson&location=' + encodeURIComponent(name));
        var data = await res.json();
        if (name !== _mgrLocation) return;    // another location was opened meanwhile
        renderMgrAtList(data.atLocation, data.pieces || []);
        renderMgrOthers(data.others);
        document.getElementById('mgr-loading').classList.add('d-none');
        document.getElementById('mgr-content').classList.remove('d-none');
    } catch {
        if (name !== _mgrLocation) return;
        document.getElementById('mgr-loading').classList.add('d-none');
        document.getElementById('mgr-error').textContent = t('Failed to load items.');
        document.getElementById('mgr-error').classList.remove('d-none');
    }
}

// pieces: single ones with a serial number that have their own shelf here, only to look at
function renderMgrAtList(items, pieces) {
    var el = document.getElementById('mgr-at-list');
    if (!items.length && !pieces.length) {
        el.innerHTML = '<p class="il-set-say">' + t('No items at this location.') + '</p>';
        return;
    }
    el.innerHTML = items.map(function (i) {
        return '<div class="il-set-item">' +
            '<div><b>' + escHtml(i.name) + '</b>' +
            (i.sku ? '<small>' + escHtml(i.sku) + '</small>' : '') + '</div>' +
            '<button type="button" class="btn il-btn il-btn-quiet il-btn-risk" onclick="mgrRemoveItem(' + i.id + ')">' + t('Remove') + '</button>' +
            '</div>';
    }).join('') + (pieces.length ? '<p class="il-set-say mt-3 mb-1">' +
        tn(pieces.length, '{0} piece with a serial number', '{0} pieces with a serial number') + '</p>' : '') + pieces.map(function (p) {
        return '<div class="il-set-item"><div><b>' + escHtml(p.name) + '</b><small>S/N ' + escHtml(p.serialNumber) + '</small></div></div>';
    }).join('');
}

function renderMgrOthers(items) {
    var sel = document.getElementById('mgr-add-select');
    sel.innerHTML = items.length
        ? items.map(function (i) {
            var label = escHtml(i.name) + (i.sku ? ' (' + escHtml(i.sku) + ')' : '') + (i.location ? ' - ' + escHtml(i.location) : '');
            return '<option value="' + i.id + '">' + label + '</option>';
          }).join('')
        : '<option value="">' + t('All items are already at this location') + '</option>';
    sel.disabled = !items.length;
}

async function mgrRemoveItem(itemId) {
    await mgrPost(itemId, '');
}

async function mgrAddItem() {
    var sel = document.getElementById('mgr-add-select');
    if (!sel.value) return;
    await mgrPost(parseInt(sel.value), _mgrLocation);
}

// A form sent to a handler of the page; the answer is its JSON
async function postLocationForm(handler, fields) {
    var token = document.getElementById('af-token').value;
    var res = await apiFetch('/Settings?handler=' + handler, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'RequestVerificationToken': token },
        body: new URLSearchParams(Object.assign({}, fields, { __RequestVerificationToken: token })).toString()
    });
    return res.json();
}

async function mgrPost(itemId, newLocation) {
    document.getElementById('mgr-error').classList.add('d-none');
    // Only the request itself can fail for lack of a connection; the list loads again on its own.
    var data;
    try {
        data = await postLocationForm('SetItemLocation', { itemId: itemId, newLocation: newLocation });
    } catch (e) {
        document.getElementById('mgr-error').textContent = typeof e === 'string' ? e : t('Action failed.');
        document.getElementById('mgr-error').classList.remove('d-none');
        return;
    }
    if (data.success) {
        _mgrChanged = true;
        await mgrLoad();
    } else {
        document.getElementById('mgr-error').textContent = data.error || t('Action failed.');
        document.getElementById('mgr-error').classList.remove('d-none');
        document.getElementById('mgr-error').scrollIntoView({ block: 'nearest' });
    }
}

var _checkSwitch = null;    // the switch whose items need another place first

// Closed without another place for the items: the location stays as it was
document.getElementById('checkPlaceModal').addEventListener('hidden.bs.modal', function () {
    if (_checkSwitch) _checkSwitch.checked = false;
    _checkSwitch = null;
});

function checkPlaceNote(message, type) {
    var note = document.getElementById('check-place-note');
    note.className = 'alert alert-' + type;
    note.textContent = message;
}

async function setCheckPlace(input) {
    var on = input.checked;
    input.disabled = true;
    try {
        var data = await postLocationForm('SetCheckPlace', { id: input.dataset.checkPlace, on: on });
        if (data.success) { checkPlaceNote(data.message, 'success'); return; }
        input.checked = !on;
        if (data.items) askNewPlace(input, data); else checkPlaceNote(data.error || t('Action failed.'), 'danger');
    } catch (e) {
        input.checked = !on;
        checkPlaceNote(typeof e === 'string' ? e : t('Action failed.'), 'danger');
    } finally {
        input.disabled = false;
    }
}

// The items that have their usual place there, and where to put them: every other location that is no check place
function askNewPlace(input, data) {
    _checkSwitch = input;
    document.getElementById('check-place-why').textContent = data.error;
    document.getElementById('check-place-error').classList.add('d-none');
    var names = data.items.map(function (i) { return i.name; });
    if (data.more) names.push(t('... and {0} more', data.more));
    document.getElementById('check-place-items').replaceChildren.apply(document.getElementById('check-place-items'), names.map(function (name) {
        var line = document.createElement('li');
        line.textContent = name;
        return line;
    }));
    var places = Array.from(document.querySelectorAll('#locs-tbody [data-check-place]')).filter(function (other) { return other !== input && !other.checked; });
    document.getElementById('check-place-to').replaceChildren.apply(document.getElementById('check-place-to'), places.map(function (other) {
        return new Option(other.dataset.name, other.dataset.checkPlace);
    }));
    document.getElementById('check-place-save').disabled = !places.length;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('checkPlaceModal')).show();
}

async function moveAndSetCheckPlace() {
    var button = document.getElementById('check-place-save'), error = document.getElementById('check-place-error');
    var failed = '';
    button.disabled = true;
    try {
        var data = await postLocationForm('SetCheckPlace', { id: _checkSwitch.dataset.checkPlace, on: true, moveTo: document.getElementById('check-place-to').value });
        // The numbers in the table are old now
        if (data.success) { window.location.href = '/Settings?tab=locations'; return; }
        failed = data.error || t('Action failed.');
    } catch (e) {
        failed = typeof e === 'string' ? e : t('Action failed.');
    }
    button.disabled = false;
    error.textContent = failed;
    error.classList.remove('d-none');
}
