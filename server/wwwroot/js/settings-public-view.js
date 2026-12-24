// Settings > Public View (admins only): the switch of each item, the pages of the list and the code that embeds the page.
// Loaded by the Settings page on that tab only.
document.addEventListener('DOMContentLoaded', function () {
    if (document.getElementById('pubview-tbody')) pgInit('pubview-pg', 'pubview-tbody', 50);
});

function copyEmbedCode(btn) {
    var input = document.getElementById('embed-code');
    if (!input) return;
    navigator.clipboard.writeText(input.value).then(function () {
        btn.innerHTML = '<i class="bi bi-check" aria-hidden="true"></i>' + t('Copied');
        setTimeout(function () { btn.innerHTML = '<i class="bi bi-clipboard" aria-hidden="true"></i>'; }, 2000);
    });
}

(function () {
    var afToken = document.getElementById('af-token');
    document.querySelectorAll('.public-item-toggle').forEach(function (chk) {
        chk.addEventListener('change', function () {
            var itemId   = chk.dataset.itemId;
            var isPublic = chk.checked;
            var fd = new FormData();
            fd.append('itemId',   itemId);
            fd.append('isPublic', isPublic);
            if (afToken) fd.append('__RequestVerificationToken', afToken.value);
            fetch('?handler=TogglePublicItem', { method: 'POST', body: fd, credentials: 'include' })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (!d.success) { chk.checked = !isPublic; }
                    var countEl = document.getElementById('pubview-count');
                    if (countEl) {
                        var checks = document.querySelectorAll('.public-item-toggle:checked').length;
                        var total  = document.querySelectorAll('.public-item-toggle').length;
                        countEl.textContent = t('{0} of {1} shown', checks, total);
                    }
                })
                .catch(function () { chk.checked = !isPublic; });
        });
    });
})();
