// Settings > Categories and Settings > Tags: the windows that edit one and that put items into it, and the pages of the
// lists, that of Settings > Locations too. Loaded by the Settings page on these three tabs only.
document.addEventListener('DOMContentLoaded', function () {
    if (document.getElementById('cats-tbody')) pgInit('cats-pg', 'cats-tbody', 10);
    if (document.getElementById('tags-tbody')) pgInit('tags-pg', 'tags-tbody', 10);
    if (document.getElementById('locs-tbody')) pgInit('locs-pg', 'locs-tbody', 10);
});

var _mgrCatId = null;
var _mgrCatModal = null;

async function openManageCategoryModal(id, name) {
    _mgrCatId = id;
    document.getElementById('mgr-cat-name').textContent = name;
    document.getElementById('mgr-cat-loading').classList.remove('d-none');
    document.getElementById('mgr-cat-content').classList.add('d-none');
    document.getElementById('mgr-cat-error').classList.add('d-none');

    _mgrCatModal = _mgrCatModal || new bootstrap.Modal(document.getElementById('manageCategoryModal'));
    _mgrCatModal.show();
    await mgrCatLoad();
}

async function mgrCatLoad() {
    try {
        var res = await fetch('/Settings?handler=CategoryItemsJson&categoryId=' + _mgrCatId);
        var data = await res.json();
        renderMgrCatInList(data.inCategory);
        renderMgrCatOthers(data.others);
        document.getElementById('mgr-cat-loading').classList.add('d-none');
        document.getElementById('mgr-cat-content').classList.remove('d-none');
    } catch {
        document.getElementById('mgr-cat-loading').classList.add('d-none');
        document.getElementById('mgr-cat-error').textContent = t('Failed to load items.');
        document.getElementById('mgr-cat-error').classList.remove('d-none');
    }
}

function renderMgrCatInList(items) {
    var el = document.getElementById('mgr-cat-in-list');
    if (!items.length) {
        el.innerHTML = '<p class="text-muted small">' + t('No items in this category.') + '</p>';
        return;
    }
    el.innerHTML = items.map(function (i) {
        return '<div class="d-flex justify-content-between align-items-center border rounded px-3 py-2 mb-1">' +
            '<div><span class="fw-semibold">' + escHtml(i.name) + '</span>' +
            (i.sku ? '<span class="text-muted small ms-2">' + escHtml(i.sku) + '</span>' : '') + '</div>' +
            '<button class="btn btn-sm btn-outline-danger" onclick="mgrCatRemoveItem(' + i.id + ')">' + t('Remove') + '</button>' +
            '</div>';
    }).join('');
}

function renderMgrCatOthers(items) {
    var sel = document.getElementById('mgr-cat-add-select');
    sel.innerHTML = items.length
        ? items.map(function (i) {
            var label = escHtml(i.name) + (i.sku ? ' (' + escHtml(i.sku) + ')' : '') + (i.category ? ' - ' + escHtml(i.category) : '');
            return '<option value="' + i.id + '">' + label + '</option>';
          }).join('')
        : '<option value="">' + t('All items are already in this category') + '</option>';
    sel.disabled = !items.length;
}

async function mgrCatRemoveItem(itemId) {
    await mgrCatPost(itemId, 0);
}

async function mgrCatAddItem() {
    var sel = document.getElementById('mgr-cat-add-select');
    if (!sel.value) return;
    await mgrCatPost(parseInt(sel.value), _mgrCatId);
}

async function mgrCatPost(itemId, newCategoryId) {
    document.getElementById('mgr-cat-error').classList.add('d-none');
    var token = document.getElementById('af-token').value;
    // Only the request itself can fail for lack of a connection; the list loads again on its own.
    var data;
    try {
        var res = await apiFetch('/Settings?handler=SetItemCategory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'RequestVerificationToken': token },
            body: new URLSearchParams({ itemId: itemId, newCategoryId: newCategoryId, __RequestVerificationToken: token }).toString()
        });
        data = await res.json();
    } catch (e) {
        document.getElementById('mgr-cat-error').textContent = typeof e === 'string' ? e : t('Action failed.');
        document.getElementById('mgr-cat-error').classList.remove('d-none');
        return;
    }
    if (data.success) {
        await mgrCatLoad();
    } else {
        document.getElementById('mgr-cat-error').textContent = data.error || t('Action failed.');
        document.getElementById('mgr-cat-error').classList.remove('d-none');
        document.getElementById('mgr-cat-error').scrollIntoView({ block: 'nearest' });
    }
}

function openEditCategoryModal(id, name, color, locationRequired, numberTemplate) {
    document.getElementById('editCatId').value = id;
    document.getElementById('editCatName').value = name;
    document.getElementById('editCatLocationRequired').checked = locationRequired;
    var template = document.getElementById('editCatNumberTemplate');    // only when the module is on
    if (template) template.value = numberTemplate || '';
    selectSwatch('editCatSwatches', 'editCatColor', color || '');
    new bootstrap.Modal(document.getElementById('editCategoryModal')).show();
}

function selectSwatch(containerId, inputId, color) {
    var container = document.getElementById(containerId);
    var input     = document.getElementById(inputId);
    if (!container || !input) return;
    input.value = color;
    container.querySelectorAll('.swatch-btn').forEach(function (btn) {
        var match = (btn.dataset.color || '') === (color || '');
        btn.style.border = match ? '2px solid #000' : '2px solid transparent';
        if (btn.dataset.color === '') btn.style.border = match ? '2px solid #000' : '2px solid #dee2e6';
    });
}

(function () {
    function initSwatches(containerId, inputId) {
        var container = document.getElementById(containerId);
        if (!container) return;
        container.querySelectorAll('.swatch-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectSwatch(containerId, inputId, btn.dataset.color || '');
            });
        });
    }
    initSwatches('addCatSwatches', 'addCatColor');
    initSwatches('editCatSwatches', 'editCatColor');
})();

// ── Tag manager ───────────────────────────────────────────────────────────────
var _mgrTagId = null;
var _mgrTagModal = null;

function openEditTagModal(id, name) {
    document.getElementById('editTagId').value = id;
    document.getElementById('editTagName').value = name;
    new bootstrap.Modal(document.getElementById('editTagModal')).show();
}

async function openManageTagModal(id, name) {
    _mgrTagId = id;
    document.getElementById('mgr-tag-name').textContent = name;
    document.getElementById('mgr-tag-loading').classList.remove('d-none');
    document.getElementById('mgr-tag-content').classList.add('d-none');
    document.getElementById('mgr-tag-error').classList.add('d-none');

    _mgrTagModal = _mgrTagModal || new bootstrap.Modal(document.getElementById('manageTagModal'));
    _mgrTagModal.show();
    await mgrTagLoad();
}

async function mgrTagLoad() {
    try {
        var res = await fetch('/Settings?handler=TagItemsJson&tagId=' + _mgrTagId);
        var data = await res.json();
        renderMgrTagInList(data.tagged);
        renderMgrTagOthers(data.others);
        document.getElementById('mgr-tag-loading').classList.add('d-none');
        document.getElementById('mgr-tag-content').classList.remove('d-none');
    } catch {
        document.getElementById('mgr-tag-loading').classList.add('d-none');
        document.getElementById('mgr-tag-error').textContent = t('Failed to load items.');
        document.getElementById('mgr-tag-error').classList.remove('d-none');
    }
}

function renderMgrTagInList(items) {
    var el = document.getElementById('mgr-tag-in-list');
    if (!items.length) {
        el.innerHTML = '<p class="text-muted small">' + t('No items have this tag.') + '</p>';
        return;
    }
    el.innerHTML = items.map(function (i) {
        return '<div class="d-flex justify-content-between align-items-center border rounded px-3 py-2 mb-1">' +
            '<div><span class="fw-semibold">' + escHtml(i.name) + '</span>' +
            (i.sku ? '<span class="text-muted small ms-2">' + escHtml(i.sku) + '</span>' : '') + '</div>' +
            '<button class="btn btn-sm btn-outline-danger" onclick="mgrTagSetItem(' + i.id + ', false)">' + t('Remove') + '</button>' +
            '</div>';
    }).join('');
}

function renderMgrTagOthers(items) {
    var sel = document.getElementById('mgr-tag-add-select');
    sel.innerHTML = items.length
        ? items.map(function (i) {
            return '<option value="' + i.id + '">' + escHtml(i.name) + (i.sku ? ' (' + escHtml(i.sku) + ')' : '') + '</option>';
          }).join('')
        : '<option value="">' + t('All items already have this tag') + '</option>';
    sel.disabled = !items.length;
}

async function mgrTagAddItem() {
    var sel = document.getElementById('mgr-tag-add-select');
    if (!sel.value) return;
    await mgrTagSetItem(parseInt(sel.value), true);
}

async function mgrTagSetItem(itemId, assigned) {
    document.getElementById('mgr-tag-error').classList.add('d-none');
    var token = document.getElementById('af-token').value;
    // Only the request itself can fail for lack of a connection; the list loads again on its own.
    var data;
    try {
        var res = await apiFetch('/Settings?handler=SetItemTag', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'RequestVerificationToken': token },
            body: new URLSearchParams({ itemId: itemId, tagId: _mgrTagId, assigned: assigned, __RequestVerificationToken: token }).toString()
        });
        data = await res.json();
    } catch (e) {
        document.getElementById('mgr-tag-error').textContent = typeof e === 'string' ? e : t('Action failed.');
        document.getElementById('mgr-tag-error').classList.remove('d-none');
        return;
    }
    if (data.success) {
        await mgrTagLoad();
    } else {
        document.getElementById('mgr-tag-error').textContent = data.error || t('Action failed.');
        document.getElementById('mgr-tag-error').classList.remove('d-none');
    }
}

// The buttons of the lists: what they work on is in their data attributes
[['.js-manage-category', function (d) { openManageCategoryModal(d.id, d.name); }],
 ['.js-edit-category', function (d) { openEditCategoryModal(d.id, d.name, d.color, d.locationRequired === 'true', d.template); }],
 ['.js-manage-tag', function (d) { openManageTagModal(d.id, d.name); }],
 ['.js-edit-tag', function (d) { openEditTagModal(d.id, d.name); }],
].forEach(function (one) {
    document.querySelectorAll(one[0]).forEach(function (btn) {
        btn.addEventListener('click', function () { one[1](btn.dataset); });
    });
});
