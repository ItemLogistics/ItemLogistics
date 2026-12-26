// The full-text search in the browser (#237), only on the pages while its module is on. window.searchText:
//   finder(text)        a function that says whether a text has every word of this one, as the server compares them (fold.ts)
//   items(text)         a promise of the items the full-text search finds: { ids, similar }; null when it cannot say, as its index
//                       is not ready or there was no answer
//   lit(text, query)    the text as HTML with the words of the query marked
//   past(text)          a promise of what the text finds in closed checkouts and in the activity log: { checkouts, log } or null.
//                       They never hold up or spoil the items: after an error, or when the site shows neither, it is null
//   groups(past, query) these two as elements for below the hits, in which a checkout opens its item and an entry the report
(function () {
    var OTHERS: Readonly<Record<string, string>> = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i', 'ς': 'σ' };
    function bare(text: string) { return text.normalize('NFKD').replace(/\p{M}+/gu, ''); }
    function fold(text: string) { return bare(bare(text).toLowerCase()).replace(/[ßæœøłđðþıς]/g, function (c) { return OTHERS[c]!; }); }
    function words(text: string) { return fold(text).split(/\s+/).filter(Boolean); }

    function finder(text: string) {
        var all = words(text);
        return function (other: string) {
            var folded = fold(other);
            return all.every(function (word) { return folded.includes(word); });
        };
    }

    function items(text: string) {
        return apiGet<SearchedItems>('/api/search/items?q=' + encodeURIComponent(text)).then(function (found) { return found.ids && found as SearchedItems & { ids: number[] }; }, function () { return null; });
    }

    // Each letter is folded alone, so that it is known where it came from
    function lit(text: string | null | undefined, query: string) {
        text = text || '';
        var folded = '', from: number[] = [], letters = Array.from(text), marked: boolean[] = [];
        letters.forEach(function (letter, i) {
            var part = fold(letter);
            for (var n = 0; n < part.length; n++) from.push(i);
            folded += part;
        });
        words(query).forEach(function (word) {
            for (var at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length))
                for (var i = from[at]!; i <= from[at + word.length - 1]!; i++) marked[i] = true;
        });
        return letters.map(function (letter, i) {
            return (marked[i] && !marked[i - 1] ? '<mark>' : '') + escHtml(letter) + (marked[i] && !marked[i + 1] ? '</mark>' : '');
        }).join('');
    }

    var none = false;    // both groups are off for this visitor: not asked again on this page
    function past(text: string) {
        if (none) return Promise.resolve(null);
        return apiGet<SearchedPast>('/api/search/past?q=' + encodeURIComponent(text)).then(function (found) {
            none = !found.on;
            return found;
        }, function () { return null; });
    }

    function group<Row>(title: string, rows: Row[], fill: (row: Row) => HTMLElement) {
        var box = document.createElement('div');
        box.className = 'desk-past';
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', title);
        box.innerHTML = '<div class="desk-past-title">' + escHtml(title) + '</div>';
        rows.forEach(function (row) { box.appendChild(fill(row)); });
        return box;
    }
    function element<Tag extends 'a' | 'button'>(tag: Tag, icon: string, name: string, below: string[]): HTMLElementTagNameMap[Tag] {
        var el = document.createElement(tag);
        el.className = 'desk-past-hit';
        el.innerHTML = '<i class="bi ' + icon + '"></i><span><b>' + name + '</b><small>' + below.filter(Boolean).join(' · ') + '</small></span>';
        return el;
    }
    function groups(found: SearchedPast | null, query: string) {
        var both: HTMLElement[] = [];
        if (found && found.checkouts && found.checkouts.length) both.push(group(t('Closed checkouts'), found.checkouts, function (r) {
            var el = element('button', 'bi-clock-history', lit(r.itemName, query), [lit(r.checkedOutBy, query), escHtml(r.standing + ' ' + fmtUtc(r.endedAt)),
                lit(r.jobNumber, query), lit(r.notes, query)]);
            el.type = 'button';
            el.addEventListener('click', function () { deskOpen({ item: { id: r.itemId } }); });
            return el;
        }));
        if (found && found.log && found.log.length) both.push(group(t('Activity log'), found.log, function (r) {
            var el = element('a', 'bi-journal-text', lit(r.details || r.action, query), [escHtml(r.action), lit(r.username, query), escHtml(fmtUtc(r.timestamp, 'datetime'))]);
            el.href = '/Reports?tab=activity&from=' + r.day + '&to=' + r.day;
            return el;
        }));
        return both;
    }

    window.searchText = { finder: finder, items: items, lit: lit, past: past, groups: groups };
}());
