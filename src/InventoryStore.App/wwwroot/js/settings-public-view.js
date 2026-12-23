// Settings > Public View (admins only): the switch of each item, the pages of the list, the code that embeds the page and
// the address of a running tunnel.
// Loaded by the Settings page on that tab only.
document.addEventListener('DOMContentLoaded', function () {
    if (document.getElementById('pubview-tbody')) pgInit('pubview-pg', 'pubview-tbody', 50);
});

function copyEmbedCode(btn) {
    var input = document.getElementById('embed-code');
    if (!input) return;
    navigator.clipboard.writeText(input.value).then(function () {
        btn.innerHTML = '<i class="bi bi-check"></i> ' + t('Copied');
        setTimeout(function () { btn.innerHTML = '<i class="bi bi-clipboard"></i>'; }, 2000);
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
                    var countEl = document.querySelector('.card-header .text-muted.small');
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

// A running tunnel gives the page an address for the internet, shown beside the direct link
(function () {
    var embed = document.getElementById('embed-code');
    if (!embed) return;
    fetch('/api/tunnel/status').then(function (r) { return r.json(); }).then(function (tunnel) {
        if (!tunnel.url) return;
        var link = document.createElement('a');
        link.href = link.textContent = tunnel.url + '/public';
        link.target = '_blank';
        var span = document.createElement('span');
        span.className = 'ms-3';
        span.innerHTML = '<i class="bi bi-cloud me-1"></i>';
        span.append(t('Tunnel:') + ' ', link);
        embed.closest('.card-body').querySelector('.form-text').append(' ', span);
    }).catch(function () {});    // without an answer the page shows no tunnel
})();
