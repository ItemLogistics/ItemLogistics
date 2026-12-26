// The public stock page: pages through the item rows. Loaded by server/src/modules/public-view/view.ts after site.js.
// Embedded in another site, the browser does not keep the language cookie, so the link would do nothing.
if (window.self !== window.top) document.querySelectorAll('a[hreflang]').forEach(function (a) { a.remove(); });

// One pager for all groups together: a group is seen while one of its rows is on this page. The page has the bar with the
// buttons as soon as it has an item.
(function () {
    const groups = Array.from(document.querySelectorAll<HTMLElement>('.section-card'), (card) => ({ card, rows: Array.from(card.querySelectorAll<HTMLElement>('.item-row')) }));
    const count = groups.reduce((sum, { rows }) => sum + rows.length, 0);
    if (count === 0) return;

    const part = (name: string) => document.getElementById(`pub-${name}`)!;
    const back = part('prev') as HTMLButtonElement, on = part('next') as HTMLButtonElement;
    let perPage = 50, page = 1;

    function show(wanted: number) {
        const last = Math.ceil(count / perPage);
        page = Math.max(1, Math.min(wanted, last));
        const before = (page - 1) * perPage, end = Math.min(before + perPage, count);
        let no = 0;
        for (const { card, rows } of groups) {
            let seen = 0;
            for (const row of rows) {
                const isHere = no >= before && no < end;
                row.style.display = isHere ? '' : 'none';
                if (isHere) seen++;
                no++;
            }
            card.style.display = seen > 0 ? '' : 'none';
        }
        part('range').textContent = t('Showing {0}–{1} of {2}', before + 1, end, count);
        part('lbl').textContent = last > 1 ? `${page} / ${last}` : '';
        back.disabled = page === 1;
        on.disabled = page === last;
    }

    window.pubPgSz = (size) => {
        perPage = parseInt(size, 10) || 10;
        show(1);
    };
    window.pubPgGo = (by) => show(page + by);
    show(1);
}());
