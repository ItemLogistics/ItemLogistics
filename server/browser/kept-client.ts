// The client that is kept (#199): there is one, scanned or picked once for everything that follows. The bar "For: ..." in the desk
// (#desk-for, pages/layout/desk.ts) and the one of the scan window (scanner.js) show it, and it fills the form of each item that is
// opened. It is kept for this tab and this account (data-keep) until it is let go of, the account signs out, or nothing was
// scanned or booked for 10 minutes (clientPick, client-pick.js). Whoever may not book has no bar and none is kept.
//
// The form of an item always shows whom it is for. Whoever types a name there, picks another client or empties the field has chosen
// for this item: the client kept no longer changes that form, until it was booked or another item is opened.
window.keptClient = (function () {
    var box = document.getElementById('desk-for'), key = box && box.dataset.keep;
    var FORMS: [string, string][] = [['co-by', 'co-client-id'], ['kit-co-by', 'kit-co-client-id']];    // the borrower of an item and of a kit
    var shown: ClientChosen | null = null;    // the client the forms were filled with last
    var isApart = false; // the client is only for the items that come
    // What a booking is sent to: it counts as a use of the client, wherever it is made (apiSend, site.js)
    var BOOKS = /^\/api\/(scan\/|inventory\/((checkout|checkin|lost|found|writeoff|consume|restock|move)\b|maintenance\/|kit\/(checkout|checkin|lost|reconcile)\b))/;

    clientPick.forget(key);
    var store: ClientPickStore | '' | null | undefined = key && {
        read: function () {
            try {
                var kept = JSON.parse(sessionStorage.getItem(key!)!) as ReturnType<ClientPickStore['read']>;
                return kept && kept.id > 0 && kept.displayName && typeof kept.displayName === 'string' && Number(kept.at) ? kept : null;
            } catch (x) { return null; }
        },
        write: function (kept) {
            try { if (kept) sessionStorage.setItem(key!, JSON.stringify(kept)); else sessionStorage.removeItem(key!); } catch (x) { /* for this page only */ }
        }
    };
    var kept = clientPick(null, null, null, store || null) as /* fill, next, isIn and lapsed are put on it below */ KeptClient;

    // The forms that are there: the field of the borrower and the hidden one of its client
    function forms(): KeptClientForm[] {
        return FORMS.map(function (ids) { return { name: ids[0], by: document.getElementById(ids[0]) as HTMLInputElement, id: document.getElementById(ids[1]) as HTMLInputElement }; })
            .filter(function (form) { return form.by && form.id; });
    }
    function has(form: KeptClientForm, client: ClientChosen | null) { return form.by.value === (client ? client.displayName : '') && String(form.id.value) === (client ? String(client.id) : ''); }
    // "For: ..." of a consumable (inventory-book.js) shows the client kept, or nobody as long as none is
    function used() { return typeof _forClient === 'undefined' ? null : _forClient; }
    function isUsedFor(client: ClientChosen | null) { var now = used() && used()!.get(); return !!used() && (now ? now.id : null) === (client ? client.id : null); }

    // fresh: the forms that are to be filled whatever they show, by the name of their field: they were just booked; true: all, as
    // another item was opened. Any other one is filled only while it still shows what it was filled with. A client for the items
    // that come (next) takes the one before out of the form that is open, which is for nobody then. A hidden one, as nothing is left
    // to hand out, is filled: it is there again once a piece came back
    function fill(fresh?: true | string[]) {
        var now = kept.get(), was = shown, isNext = isApart && !(was && now && was.id === now.id);
        shown = now;
        forms().forEach(function (form) {
            var isNew = fresh === true || !!fresh && fresh.includes(form.name);
            var client = isNext && !form.by.closest('form')!.classList.contains('d-none') ? null : now;
            if (!isNew && !has(form, was) || has(form, client)) return;
            form.by.dispatchEvent(new Event('scan-taken'));    // client-pick.js: no hits for what was there
            form.by.value = client ? client.displayName : '';
            form.id.value = client ? client.id : '';
            if (client) document.getElementById(form.name.replace('by', 'client-err'))?.classList.add('d-none');
        });
        if (used() && (fresh === true || now !== was && isUsedFor(was))) used()!.set(isNext ? null : now);
        window.servicePick?.check();
    }
    if (box) {
        kept.view(box, { isQuiet: true, bar: 'desk-for', close: 'desk-for-off' }, { changed: function () { fill(); } });
        var touch = kept.touch;
        kept.touch = function () { touch(); if (kept.get() && isUsedFor(kept.get())) used()!.touch(); };
        var send = window.apiSend;
        window.apiSend = function (url, body) { if (BOOKS.test(url)) kept.touch(); return send(url, body); };
    }

    kept.fill = fill;
    // Keeps a client scanned or chosen in the desk for the items that come, not for the one that is open: there is no form in it, or
    // a scan was lost since
    kept.next = function (client, byHand) { isApart = true; kept.set(client, byHand); isApart = false; };
    // The field of a borrower shows the client kept: nobody typed that
    kept.isIn = function (field) { return !!shown && forms().some(function (form) { return form.by === field && has(form, shown); }); };
    // The client kept is released by this call and was in the form that is to be booked: that of the borrower `field`, without one
    // that of a consumable. Then nothing may be booked
    kept.lapsed = function (field) {
        var mine = !!shown && (field ? kept.isIn(field) : isUsedFor(shown));
        return kept.expired() && mine;
    };
    return kept;
}());
