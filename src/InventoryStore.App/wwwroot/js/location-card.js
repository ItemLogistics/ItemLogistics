// What the Terminal and the scan window show for a scanned location label: its name, what is in it, and the offer to
// move the item that was scanned before. `item` can be null.
// look: the classes of the buttons. open(id): an item of the list was chosen. moved(): done. failed(message): not done.
window.showLocationCard = function (box, location, item, look, on) {
    var isHere = item && item.location === location.name;
    var offer = '';
    if (isHere) {
        offer = '<div class="alert alert-info py-2 px-3 mb-3">' + t('{0} is already here.', escHtml(item.name)) + '</div>';
    } else if (item && location.canMove) {
        offer = '<div class="alert alert-primary py-2 px-3 mb-3">' +
            '<div><span class="fw-semibold">' + escHtml(item.name) + '</span> ' +
            '<span class="small">(' + (item.location ? t('now: {0}', escHtml(item.location)) : t('no location yet')) + ')</span></div>' +
            (item.checkedOutCount > 0 ? '<div class="small">' + t('This changes its usual place. What is checked out stays checked out.') + '</div>' : '') +
            '<button type="button" class="' + look.move + ' mt-2" data-move><i class="bi bi-geo-alt me-1"></i>' +
            t('Move to {0}', escHtml(location.name)) + '</button></div>';
    }
    var rows = location.contents.map(function (r) {
        return '<button type="button" class="' + look.row + '" data-item="' + r.id + '">' +
            '<span class="fw-semibold">' + escHtml(r.name) + '</span>' +
            '<span class="badge bg-' + (r.availableQuantity > 0 ? 'success' : 'secondary') + ' ms-2">' + t('{0} avail', r.availableQuantity) + '</span></button>';
    }).join('');

    box.classList.add('text-break');
    box.innerHTML = '<div class="' + look.title + ' mb-2"><i class="bi bi-geo-alt text-primary me-1"></i>' + escHtml(location.name) + '</div>' +
        offer +
        '<div class="text-muted small mb-1">' + (rows ? tn(location.contents.length, '{0} item has its place here:', '{0} items have their place here:') : t('Nothing has its place here.')) + '</div>' +
        '<div class="d-grid gap-1">' + rows + '</div>';

    box.querySelectorAll('[data-item]').forEach(function (button) {
        button.addEventListener('click', function () { on.open(+button.dataset.item); });
    });
    var move = box.querySelector('[data-move]');
    if (move) move.addEventListener('click', function () {
        move.disabled = true;
        apiSend('/api/inventory/move', { itemId: item.id, locationId: location.id })
            .then(on.moved, function (message) { move.disabled = false; on.failed(message); });
    });
};
