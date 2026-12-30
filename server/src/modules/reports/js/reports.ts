// Reports, every tab: printing with the active filter named on paper, the pagers, and the filters above the lists with
// their counts, remembered per tab. Loaded last by server/src/modules/reports/view/page.ts, after the script of
// the tab.
function printReport() {
    window.print();
}

// The audit history as it is printed: a page of its own that has all the entries (view/audit.ts). Its times are written by then.
if (document.querySelector('.il-sheet[data-print]')) window.addEventListener('load', printReport);

// How many of the rows are shown, in what the list is of
function shownOf(shown: number, all: number): string {
    return {
        items:   t('{0} of {1} items', shown, all),
        entries: t('{0} of {1} entries', shown, all),
        locations: t('{0} of {1} locations', shown, all),
        serials: t('{0} of {1} serial numbers', shown, all),
        seals: t('{0} of {1} seals', shown, all)
    }[document.getElementById('print-filter')!.dataset.unit as 'items'];
}

// Names the active filter on paper, so that a partial list does not look complete.
// Runs after the print handler in site.js, when every matching row is visible.
window.addEventListener('beforeprint', function () {
    var active: string[] = [];
    document.querySelectorAll<ReportField>('input[id^="f-"], select[id^="f-"]').forEach(function (el) {
        if (el.type === 'checkbox') {
            if (el.checked) active.push(el.labels![0]!.textContent);
        } else if (el.value.trim()) {
            active.push(el.getAttribute('aria-label') + ': ' + (el.selectedOptions ? el.selectedOptions[0]!.text : el.value.trim()));
        }
    });
    var rows  = Array.from(document.querySelectorAll('.page-content tbody[id] tr, .barcode-card'));
    var shown = rows.filter(function (row) { return getComputedStyle(row).display !== 'none'; }).length;
    var line  = document.getElementById('print-filter')!;
    var ticked = document.querySelectorAll('.barcode-card.ticked').length;
    line.textContent = ticked ? t('{0} selected', ticked)
        : active.length ? shownOf(shown, rows.length) + ' - ' + active.join(', ') : '';
});

// What is folded away in a row is read on paper too, and folded again after it
var _unfolded: HTMLDetailsElement[] = [];
window.addEventListener('beforeprint', function () {
    _unfolded = Array.from(document.querySelectorAll<HTMLDetailsElement>('.page-content table details:not([open])'));
    _unfolded.forEach(function (el) { el.open = true; });
});
window.addEventListener('afterprint', function () {
    _unfolded.forEach(function (el) { el.open = false; });
});

(() => {
    // The tab the page shows, which is not always the one its address names. Read from the choice the server marked, not
    // from the current one: after the back button the browser may put the choice made before leaving back in.
    var _served = document.querySelector<HTMLOptionElement>('.page-sidenav-select option[selected]');
    var _tab = (_served && new URL(_served.value, window.location.href).searchParams.get('tab')) || 'stock';
    // The label sheets of the locations, the serial numbers and the seals keep their filters apart from the one of the items
    var _unit = document.getElementById('print-filter')?.dataset.unit;
    var _storeKey = 'report-filters-' + _tab + (_unit === 'locations' || _unit === 'serials' || _unit === 'seals' ? '-' + _unit : '');

    // Every list that is turned by pages, by how the ids of its rows and of its bar begin. First of all, as a filter works on the pages.
    for (const list of ['stock', 'rco', 'rlost', 'rinv', 'rpc', 'rsw', 'rexp', 'rexpiring', 'ract'])
        if (document.getElementById(`${list}-tbody`)) pgInit(`${list}-pg`, `${list}-tbody`, 50);

    // The filters. Each says whether a row has what is wanted: the text typed, in small letters, or the choice; it is not asked for nothing.
    const hasWords: ReportFilter = (row, words) => (row.dataset.search ?? '').toLowerCase().includes(words);
    const hasType: ReportFilter = (row, type) => row.dataset.type === type;
    // Where the item is, a shelf that single pieces of it have, or what one of these places is in
    const isAt: ReportFilter = ({ dataset }, place) => dataset.location === place
        || [dataset.shelves, dataset.within].some(names => names !== undefined && (JSON.parse(names) as string[]).includes(place));
    const LISTS: FilteredReport[] = [
        { name: 'stock', rows: 'stock-tbody', pager: 'stock-pg', filters: { q: hasWords, type: hasType, low: (row, low) => row.dataset.low === low } },
        { name: 'lost', rows: 'rlost-tbody', pager: 'rlost-pg', filters: { q: hasWords } },
        { name: 'inv', rows: 'rinv-tbody', pager: 'rinv-pg', filters: { q: hasWords, type: hasType, location: isAt } },
        { name: 'act', rows: 'ract-tbody', pager: 'ract-pg', filters: { q: hasWords, action: (row, action) => row.dataset.action === action } },
        { name: 'bc', rows: 'barcode-grid', filters: {
            q: ({ dataset }, words) => [dataset.name, dataset.skuVal].some(text => (text ?? '').toLowerCase().includes(words)),
            location: (card, place) => card.dataset.location === place,
        } },
    ];

    // A tab has one list with filters at most, and each of these can be searched
    const list = LISTS.find(({ name }) => document.getElementById(`f-${name}-q`));
    if (!list) return;
    const { name, pager } = list, isLog = name === 'act', isLabels = name === 'bc';
    const all = document.getElementById(list.rows)!, rows = [...all.children] as HTMLElement[];
    const box = all.closest('.table-responsive') ?? all, count = document.getElementById(`f-${name}-count`)!;
    const fields = Object.entries(list.filters).map(([end, has]) => ({ field: document.getElementById(`f-${name}-${end}`) as ReportField, has }))
        .filter(({ field }) => field);    // the choice of a place is missing while there is none

    /** What a field asks for, '' for nothing. */
    function wanted({ type, checked, value }: ReportField): string {
        if (type === 'checkbox') return checked ? 'true' : '';
        if (type !== 'search') return value;
        // A product code finds both of its forms; the log has words
        return (isLog ? value.trim() : inBoth(value.trim())).toLowerCase();
    }

    /** Shows the rows that have all that is asked for, with their number. */
    function show(): void {
        const asked = fields.map(({ field, has }) => ({ has, what: wanted(field) })).filter(({ what }) => what);
        const left = new Set(rows.filter(row => asked.every(({ has, what }) => has(row, what))));
        if (pager) pgFilter(pager, row => left.has(row));
        else for (const row of rows) row.style.display = left.has(row) ? '' : 'none';
        count.textContent = isLabels || left.size < rows.length ? shownOf(left.size, rows.length)
            : isLog ? tn(rows.length, '{0} entry', '{0} entries') : tn(rows.length, '{0} item', '{0} items');
        // Nothing left: said below the list, with the way to take all filters back
        showNoMatch(box, rows.length > 0 && left.size === 0, () => {
            for (const { field } of fields) if (field.type === 'checkbox') field.checked = false; else field.value = '';
            showAndKeep();
            fields[0]!.field.focus();
        });
        if (isLabels) box.dispatchEvent(new Event('filtered'));    // labels.js counts what is left
    }

    function showAndKeep(): void {
        show();
        const values = fields.map(({ field }) => [field.id, field.type === 'checkbox' ? field.checked : field.value]);
        try { sessionStorage.setItem(_storeKey, JSON.stringify(Object.fromEntries(values))); } catch { /* not allowed: not kept */ }
    }

    /** Sets the filters as they were left on this tab. */
    function setKept(): void {
        const kept = JSON.parse(sessionStorage.getItem(_storeKey) ?? '{}') as Record<string, string | boolean>;
        for (const { field } of fields) {
            const value = kept[field.id];
            if (typeof value === 'boolean') field.checked = value;
            else if (value !== undefined) field.value = value;
            // The list no longer offers the choice
            if (field.selectedIndex === -1) field.value = '';
        }
    }

    let typing = 0;
    for (const { field } of fields) {
        // Otherwise the browser's back button puts its own old values in later, without applying them.
        field.autocomplete = 'off';
        if (field.type !== 'search') field.addEventListener('change', showAndKeep);
        else field.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(showAndKeep, 150); });
    }
    // A remembered search could hide the one label that was asked for
    if (!new URLSearchParams(window.location.search).has('pick')) try { setKept(); } catch { /* nothing kept that can be read */ }
    show();
})();
