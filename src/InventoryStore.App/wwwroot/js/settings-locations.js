// Settings > Locations (admins and managers): the question before a location is deleted, the window that renames a location or
// puts two together, and the one with the items of a location. The pages of the list are in settings-catalog.js. Loaded by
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
    var items = +data.count;
    return confirm((items
        ? tn(items, 'Delete location \'{1}\'? {0} item will have no location.', 'Delete location \'{1}\'? {0} items will have no location.', data.name)
        : t('Delete location \'{0}\'?', data.name)) + ' ' + t('Its printed label stops working.'));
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
    // Every row of the list, those of the other pages too: the pager only hides them
    var all   = Array.from(document.querySelectorAll('#locs-tbody button[data-id]')).map(b => ({ id: +b.dataset.id, name: b.dataset.name }));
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
        renderMgrAtList(data.atLocation);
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

function renderMgrAtList(items) {
    var el = document.getElementById('mgr-at-list');
    if (!items.length) {
        el.innerHTML = '<p class="text-muted small">' + t('No items at this location.') + '</p>';
        return;
    }
    el.innerHTML = items.map(function (i) {
        return '<div class="d-flex justify-content-between align-items-center border rounded px-3 py-2 mb-1">' +
            '<div><span class="fw-semibold">' + escHtml(i.name) + '</span>' +
            (i.sku ? '<span class="text-muted small ms-2">' + escHtml(i.sku) + '</span>' : '') + '</div>' +
            '<button class="btn btn-sm btn-outline-danger" onclick="mgrRemoveItem(' + i.id + ')">' + t('Remove') + '</button>' +
            '</div>';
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

async function mgrPost(itemId, newLocation) {
    document.getElementById('mgr-error').classList.add('d-none');
    var token = document.getElementById('af-token').value;
    // Only the request itself can fail for lack of a connection; the list loads again on its own.
    var data;
    try {
        var res = await apiFetch('/Settings?handler=SetItemLocation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'RequestVerificationToken': token },
            body: new URLSearchParams({ itemId: itemId, newLocation: newLocation, __RequestVerificationToken: token }).toString()
        });
        data = await res.json();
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
