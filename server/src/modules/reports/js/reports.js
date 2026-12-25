// Reports, every tab: printing with the active filter named on paper, the pagers, and the filters above the lists with
// their counts, remembered per tab. Loaded last by server/src/modules/reports/view/page.ts, after the script of
// the tab.
function printReport() {
    window.print();
}

// The audit history as it is printed: a page of its own that has all the entries (view/audit.ts). Its times are written by then.
if (document.querySelector('.il-sheet[data-print]')) window.addEventListener('load', printReport);

// How many of the rows are shown, in what the list is of
function shownOf(shown, all) {
    return {
        items:   t('{0} of {1} items', shown, all),
        entries: t('{0} of {1} entries', shown, all),
        locations: t('{0} of {1} locations', shown, all),
        serials: t('{0} of {1} serial numbers', shown, all)
    }[document.getElementById('print-filter').dataset.unit];
}

// Names the active filter on paper, so that a partial list does not look complete.
// Runs after the print handler in site.js, when every matching row is visible.
window.addEventListener('beforeprint', function () {
    var active = [];
    document.querySelectorAll('input[id^="f-"], select[id^="f-"]').forEach(function (el) {
        if (el.type === 'checkbox') {
            if (el.checked) active.push(el.labels[0].textContent);
        } else if (el.value.trim()) {
            active.push(el.getAttribute('aria-label') + ': ' + (el.selectedOptions ? el.selectedOptions[0].text : el.value.trim()));
        }
    });
    var rows  = Array.from(document.querySelectorAll('.page-content tbody[id] tr, .barcode-card'));
    var shown = rows.filter(function (row) { return getComputedStyle(row).display !== 'none'; }).length;
    var line  = document.getElementById('print-filter');
    var ticked = document.querySelectorAll('.barcode-card.ticked').length;
    line.textContent = ticked ? t('{0} selected', ticked)
        : active.length ? shownOf(shown, rows.length) + ' - ' + active.join(', ') : '';
});

// What is folded away in a row is read on paper too, and folded again after it
var _unfolded = [];
window.addEventListener('beforeprint', function () {
    _unfolded = Array.from(document.querySelectorAll('.page-content table details:not([open])'));
    _unfolded.forEach(function (el) { el.open = true; });
});
window.addEventListener('afterprint', function () {
    _unfolded.forEach(function (el) { el.open = false; });
});

(function () {
    function debounce(fn, ms) {
        var t;
        return function () { clearTimeout(t); t = setTimeout(fn, ms); };
    }

    // The tab the page shows, which is not always the one its address names. Read from the choice the server marked, not
    // from the current one: after the back button the browser may put the choice made before leaving back in.
    var _served = document.querySelector('.page-sidenav-select option[selected]');
    var _tab = (_served && new URL(_served.value, window.location.href).searchParams.get('tab')) || 'stock';
    // The label sheets of the locations and of the serial numbers keep their filters apart from the one of the items
    var _unit = document.getElementById('print-filter')?.dataset.unit;
    var _storeKey = 'report-filters-' + _tab + (_unit === 'locations' || _unit === 'serials' ? '-' + _unit : '');

    var _filters = ['f-stock-q','f-lost-q','f-inv-q','f-bc-q','f-act-q',
        'f-stock-type','f-inv-type','f-inv-location','f-bc-location','f-act-action',
        'f-stock-low'
    ].map(function(id) { return document.getElementById(id); }).filter(Boolean);

    function saveFilters() {
        try {
            var s = {};
            _filters.forEach(function(el) { s[el.id] = el.type === 'checkbox' ? el.checked : el.value; });
            sessionStorage.setItem(_storeKey, JSON.stringify(s));
        } catch {}
    }

    function restoreFilters() {
        // Otherwise the browser's back button puts its own old values in later, without applying them.
        _filters.forEach(function(el) { el.autocomplete = 'off'; });
        // A remembered search could hide the one label that was asked for
        if (new URLSearchParams(window.location.search).has('pick')) return;
        try {
            var s = JSON.parse(sessionStorage.getItem(_storeKey) || '{}');
            _filters.forEach(function(el) {
                if (!(el.id in s)) return;
                if (el.type === 'checkbox') el.checked = s[el.id];
                else el.value = s[el.id];
                // The list no longer offers the remembered choice
                if (el.selectedIndex === -1) el.value = '';
            });
        } catch {}
    }

    // Nothing left by the filters of a list: said below it, with the way to take them all back
    function noMatch(list, none, apply) {
        showNoMatch(list, none, function () {
            _filters.forEach(function(el) { if (el.type === 'checkbox') el.checked = false; else el.value = ''; });
            apply();
            saveFilters();
            _filters[0].focus();
        });
    }

    // Init pagers before filters so pgFilter finds them when filters apply on load.
    [['stock-pg','stock-tbody'],['rco-pg','rco-tbody'],['rlost-pg','rlost-tbody'],
     ['rinv-pg','rinv-tbody'],['rexp-pg','rexp-tbody'],['rexpiring-pg','rexpiring-tbody'],
     ['ract-pg','ract-tbody']].forEach(function(pair){
        if(document.getElementById(pair[1])) pgInit(pair[0],pair[1],50);
    });

    restoreFilters();

    // Map table element IDs → their pager IDs
    var _tablePagerIds = {
        'stock-table':    'stock-pg',
        'lost-table':     'rlost-pg',
        'inventory-table':'rinv-pg',
        'activity-table': 'ract-pg'
    };

    function filterTable(tableId, countId, getFilters, apply) {
        var pgId = _tablePagerIds[tableId];
        var hasPager = pgId && typeof window.pgFilter === 'function' && document.getElementById(pgId + '-bar');
        var rows = document.querySelectorAll('#' + tableId + ' tbody tr');
        var visible = 0;
        if (hasPager) {
            window.pgFilter(pgId, getFilters);
            visible = Array.from(rows).filter(getFilters).length;
        } else {
            rows.forEach(function (row) {
                var show = getFilters(row);
                row.style.display = show ? '' : 'none';
                if (show) visible++;
            });
        }
        noMatch(document.getElementById(tableId).closest('.table-responsive'), rows.length > 0 && !visible, apply);
        var countEl = document.getElementById(countId);
        if (countEl) {
            countEl.textContent = tableId === 'activity-table'
                ? visible === rows.length ? tn(rows.length, '{0} entry', '{0} entries') : t('{0} of {1} entries', visible, rows.length)
                : visible === rows.length ? tn(rows.length, '{0} item', '{0} items') : t('{0} of {1} items', visible, rows.length);
        }
    }

    // What a search field asks for: a product code finds both of its forms
    function typedIn(field) { return inBoth((field?.value || '').trim()).toLowerCase(); }
    function matches(row, q) {
        if (!q) return true;
        return (row.dataset.search || row.textContent).toLowerCase().includes(q);
    }

    // ---- Stock ----
    var stockQ    = document.getElementById('f-stock-q');
    var stockType = document.getElementById('f-stock-type');
    var stockLow  = document.getElementById('f-stock-low');
    if (stockQ || stockType || stockLow) {
        function applyStock() {
            var q   = typedIn(stockQ);
            var typ = (stockType?.value || '').toLowerCase();
            var low = stockLow?.checked || false;
            filterTable('stock-table', 'f-stock-count', function (row) {
                return matches(row, q)
                    && (!typ || (row.dataset.type || '').toLowerCase() === typ)
                    && (!low || row.dataset.low === 'true');
            }, applyStock);
        }
        function applyStockAndSave() { applyStock(); saveFilters(); }
        stockQ?.addEventListener('input', debounce(applyStockAndSave, 150));
        stockType?.addEventListener('change', applyStockAndSave);
        stockLow?.addEventListener('change', applyStockAndSave);
        applyStock();
    }

    // ---- Lost ----
    var lostQ = document.getElementById('f-lost-q');
    if (lostQ) {
        function applyLost() {
            var q = typedIn(lostQ);
            filterTable('lost-table', 'f-lost-count', function (row) { return matches(row, q); }, applyLost);
        }
        lostQ.addEventListener('input', debounce(function() { applyLost(); saveFilters(); }, 150));
        applyLost();
    }

    // ---- Inventory (Take) ----
    var invQ    = document.getElementById('f-inv-q');
    var invType = document.getElementById('f-inv-type');
    var invLoc  = document.getElementById('f-inv-location');
    if (invQ || invType || invLoc) {
        function applyInventory() {
            var q   = typedIn(invQ);
            var typ = (invType?.value || '').toLowerCase();
            var loc = invLoc?.value || '';
            filterTable('inventory-table', 'f-inv-count', function (row) {
                return matches(row, q)
                    && (!typ || (row.dataset.type || '').toLowerCase() === typ)
                    && (!loc || row.dataset.location === loc || [row.dataset.shelves, row.dataset.within].some(function (names) { return JSON.parse(names || '[]').includes(loc); }));
            }, applyInventory);
        }
        function applyInventoryAndSave() { applyInventory(); saveFilters(); }
        invQ?.addEventListener('input', debounce(applyInventoryAndSave, 150));
        invType?.addEventListener('change', applyInventoryAndSave);
        invLoc?.addEventListener('change', applyInventoryAndSave);
        applyInventory();
    }

    // ---- Barcodes ----
    var bcQ   = document.getElementById('f-bc-q');
    var bcLoc = document.getElementById('f-bc-location');
    if (bcQ || bcLoc) {
        function applyBarcodes() {
            var q   = typedIn(bcQ);
            var loc = bcLoc?.value || '';
            var cards = document.querySelectorAll('#barcode-grid .barcode-card');
            var visible = 0;
            cards.forEach(function (card) {
                var name = (card.dataset.name || '').toLowerCase();
                var sku  = (card.dataset.skuVal || '').toLowerCase();
                var show = (!q || name.includes(q) || sku.includes(q))
                        && (!loc || card.dataset.location === loc);
                card.style.display = show ? '' : 'none';
                if (show) visible++;
            });
            var countEl = document.getElementById('f-bc-count');
            if (countEl) countEl.textContent = shownOf(visible, cards.length);
            var grid = document.getElementById('barcode-grid');
            noMatch(grid, cards.length > 0 && !visible, applyBarcodes);
            grid.dispatchEvent(new Event('filtered'));
        }
        bcQ?.addEventListener('input', debounce(function() { applyBarcodes(); saveFilters(); }, 150));
        bcLoc?.addEventListener('change', function() { applyBarcodes(); saveFilters(); });
        applyBarcodes();
    }

    // ---- Activity ----
    var actQ      = document.getElementById('f-act-q');
    var actAction = document.getElementById('f-act-action');
    if (actQ || actAction) {
        function applyActivity() {
            var q   = (actQ?.value || '').toLowerCase().trim();
            var act = actAction?.value || '';
            filterTable('activity-table', 'f-act-count', function (row) {
                return matches(row, q)
                    && (!act || row.dataset.action === act);
            }, applyActivity);
        }
        function applyActivityAndSave() { applyActivity(); saveFilters(); }
        actQ?.addEventListener('input', debounce(applyActivityAndSave, 150));
        actAction?.addEventListener('change', applyActivityAndSave);
        applyActivity();
    }

})();
