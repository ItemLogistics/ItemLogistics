// Settings > Locations (admins and managers): the question before a location is deleted, the window that renames a location or
// puts two together, the one that puts a location into another one (#23), the one with the items of a location, and the switch
// that makes a location a check place (#9), with the window that asks for another place for its items. Loaded by the Settings page on
// that tab only, after settings-catalog.js, which has the pages of the list and what the windows with items share.

document.getElementById('addLocationModal')!.addEventListener('shown.bs.modal', function () {
    document.getElementById('add-loc-name')!.focus();
});

function confirmDeleteLocation(data: DOMStringMap): boolean {
    var items = +data.count!, pieces = +(data.pieces || 0), boxes = +(data.boxes || 0), orders = +(data.orders || 0);
    return confirm((items
        ? tn(items, 'Delete location \'{1}\'? {0} item will have no location.', 'Delete location \'{1}\'? {0} items will have no location.', data.name)
        : t('Delete location \'{0}\'?', data.name)) + (pieces ? ' ' + tn(pieces, '{0} single piece loses its own shelf and is then where its item is.',
        '{0} single pieces lose their own shelf and are then where their item is.') : '') + (boxes ? ' ' + tn(boxes, '{0} location in it is then nowhere.',
        '{0} locations in it are then nowhere.') : '') + (data.conditions ? ' ' + t('Conditions that lose their standard location: {0}.', data.conditions) : '') + (orders ? ' ' + tn(orders, '{0} open prepared order there then has no location.',
        '{0} open prepared orders there then have no location.') : '') + ' ' + t('Its printed label stops working.'));
}

// Every location of the list, those of the other pages too: the pager only hides them. above: the Ids of the places it is in,
// check: a check place, as its switch stands now
function listedLocations() {
    return Array.from(document.querySelectorAll<HTMLElement>('#locs-tbody button[data-above]')).map(function (b) {
        return { id: b.dataset.id!, name: b.dataset.name!, above: b.dataset.above!.split(' '), check: b.closest('tr')!.querySelector<HTMLInputElement>('[data-check-place]')!.checked };
    });
}

// Where a location can be: not in itself, in what is in it or in a check place. The place it is in now is always there, so that a
// form sent as it was opened changes nothing.
function openPutLocationModal(data: DOMStringMap): void {
    const now = data.above!.split(' ')[0]!, select = document.getElementById('putLocParent') as HTMLSelectElement;
    settingsField('putLocId').value = data.id!;
    settingsField('putLocName').value = data.name!;
    const possible = listedLocations().filter((l) => l.id === now || (l.id !== data.id && !l.above.includes(data.id!) && !l.check));
    select.replaceChildren(select.options[0]!, ...possible.map((l) => new Option(l.name, l.id)));
    select.value = now;
    openSettingsWindow('putLocationModal');
}

// ── Another name ──
// The old name is selected, to be typed over
document.getElementById('renameLocationModal')!.addEventListener('shown.bs.modal', () => {
    settingsField('renameLocTo').focus();
    settingsField('renameLocTo').select();
});

function openRenameLocationModal(data: DOMStringMap): void {
    settingsField('renameLocId').value = data.id!;
    for (const field of ['renameLocFromDisplay', 'renameLocTo']) settingsField(field).value = data.name!;
    checkNewLocationName();
    openSettingsWindow('renameLocationModal');
}

// A name that is already in use merges both locations. The server only does that if it gets the id of the other one.
function checkNewLocationName(): void {
    const id = +settingsField('renameLocId').value, from = settingsField('renameLocFromDisplay').value, name = settingsField('renameLocTo').value.trim();
    // Both, because the server does not treat ß and ẞ or SS as the same
    const same = listedLocations().map((l) => ({ id: +l.id, name: l.name }))
        .filter((l) => l.id !== id && l.name.toLowerCase() === name.toLowerCase() && l.name.toUpperCase() === name.toUpperCase());
    const other = name === from ? undefined : same.find((l) => l.name === name) ?? same.sort((a, b) => a.id - b.id)[0];

    settingsField('renameLocMerge').disabled = !other;
    settingsField('renameLocMerge').value = other ? String(other.id) : '';
    document.getElementById('renameLocHint')!.classList.toggle('d-none', !!other);
    document.getElementById('renameLocWarning')!.classList.toggle('d-none', !other);
    if (other) document.getElementById('renameLocWarning')!.textContent =
        t('\'{0}\' already exists. Its items and those of \'{1}\' are put together, and \'{1}\' is deleted. The label of \'{1}\' stops working and must be replaced.', other.name, from);
    document.getElementById('renameLocSubmit')!.textContent = other ? t('Merge') : t('Rename');
}

// ── The items of a location ──
let areCountsOld = false;    // the numbers in the table, after a change
const locationItems = settingsItemWindow({
    window: 'manageLocationModal', prefix: 'mgr', name: 'mgr-loc-name', list: 'mgr-at-list',
    nothing: t('No items at this location.'), everything: t('All items are already at this location'),
    reads: 'LocationItemsJson', key: 'location', sets: 'SetItemLocation',
    lists(answer) {
        const { atLocation, others, pieces } = answer as LocationItems;
        return { items: atLocation, others: others.map((item) => ({ ...item, at: item.location })), pieces };
    },
    change: (name, isIn) => ({ newLocation: isIn ? name : '' }),
    changed() { areCountsOld = true; },
});
const reloadLocations = () => { window.location.href = '/Settings?tab=locations'; };
document.getElementById('manageLocationModal')!.addEventListener('hidden.bs.modal', () => { if (areCountsOld) reloadLocations(); });

function openManageLocationModal(name: string): void { locationItems.open(name, name); }
function mgrAddItem(): void { locationItems.add(); }

// ── The check place ──
var _checkSwitch: HTMLInputElement | null = null;    // the switch whose items need another place first

// Closed without another place for the items: the location stays as it was
document.getElementById('checkPlaceModal')!.addEventListener('hidden.bs.modal', function () {
    if (_checkSwitch) _checkSwitch.checked = false;
    _checkSwitch = null;
});

function checkPlaceNote(message: string, type: 'success' | 'danger'): void {
    var note = document.getElementById('check-place-note')!;
    note.className = 'alert alert-' + type;
    note.textContent = message;
}

async function setCheckPlace(input: HTMLInputElement): Promise<void> {
    var on = input.checked;
    input.disabled = true;
    try {
        var data = await postSettings<CheckPlaceSet>('SetCheckPlace', { id: input.dataset.checkPlace!, on: String(on) });
        if (data.success) { checkPlaceNote(data.message!, 'success'); return; }
        input.checked = !on;
        if (data.items) askNewPlace(input, data); else checkPlaceNote(data.error || t('Action failed.'), 'danger');
    } catch (e) {
        input.checked = !on;
        checkPlaceNote(settingsFailure(e), 'danger');
    } finally {
        input.disabled = false;
    }
}

// The items that have their usual place there, and where to put them: every other location that is no check place
function askNewPlace(input: HTMLInputElement, { error = '', items = [], more }: CheckPlaceSet): void {
    _checkSwitch = input;
    document.getElementById('check-place-why')!.textContent = error;
    document.getElementById('check-place-error')!.classList.add('d-none');
    var names = items.map(function (i) { return i.name; });
    if (more) names.push(t('... and {0} more', more));
    document.getElementById('check-place-items')!.replaceChildren(...names.map(function (name) {
        var line = document.createElement('li');
        line.textContent = name;
        return line;
    }));
    var places = Array.from(document.querySelectorAll<HTMLInputElement>('#locs-tbody [data-check-place]')).filter(function (other) { return other !== input && !other.checked; });
    document.getElementById('check-place-to')!.replaceChildren(...places.map(function (other) {
        return new Option(other.dataset.name, other.dataset.checkPlace);
    }));
    (document.getElementById('check-place-save') as HTMLButtonElement).disabled = !places.length;
    openSettingsWindow('checkPlaceModal');
}

async function moveAndSetCheckPlace(): Promise<void> {
    var button = document.getElementById('check-place-save') as HTMLButtonElement, error = document.getElementById('check-place-error')!;
    var failed = '';
    button.disabled = true;
    try {
        var data = await postSettings<CheckPlaceSet>('SetCheckPlace', { id: _checkSwitch!.dataset.checkPlace!, on: 'true', moveTo: (document.getElementById('check-place-to') as HTMLSelectElement).value });
        // The numbers in the table are old now
        if (data.success) { reloadLocations(); return; }
        failed = data.error || t('Action failed.');
    } catch (e) {
        failed = settingsFailure(e);
    }
    button.disabled = false;
    error.textContent = failed;
    error.classList.remove('d-none');
}
