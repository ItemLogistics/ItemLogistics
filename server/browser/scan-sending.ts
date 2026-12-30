// The bookings of "Scan several" (scan-list.js, which comes after this file): the list is sent, once however often it is tried. It is
// kept on this device while it has no answer, and is then sent again or discarded, also by a later page or another tab.
//
// list: what it is told and asked: rows() and build() (what to send), booked(back): empty again (back: to the client picked for
// everything), emptyList(lasting), fill(booking, rows): shown again as it was sent, anew(asks): it is another request,
// refused(why, row): said under the button, changed(), draw() and
// renew(row, item): what is known of the item of a row now. on, options: as for scanList.
(function () {
    var core = window.scanListCore, keeping = core.keeping;

    window.scanSending = function (list, on, options) {
        var sending = false, checking = false;
        var pending: ScanListBooking | null = null;     // a booking without an answer: { at, n, target, body }. The list stays as it is until it is sent again or discarded.
        var keepKey = options && options.keep || null, kept: ScanListBooking | null = null;    // the booking kept on this device
        var requests = core.requests(options && options.account || '', options && options.name || '');
        var reopened = false;   // the open booking is from an earlier page
        var heard: ScanNews | null = null;       // what another tab learned about the open booking while this page asked about it itself

        // Why the list cannot be changed now, or '' when it can. Nothing is dropped without saying so.
        function busy() {
            return checking ? t('Checking whether the booking was saved. Wait a moment.')
                : sending ? t('A booking is being sent. Wait a moment.')
                : pending ? t('The open booking has to be sent again or discarded first.') : '';
        }
        // The same for a scan, which is not kept
        function busyScan() {
            return checking ? t('Checking whether the booking was saved. Scan it again afterwards.')
                : sending ? t('A booking is being sent. Scan it again afterwards.')
                : pending ? t('The open booking has to be sent again or discarded first. Scan it again afterwards.') : '';
        }

        // A reload or leaving the page would lose the list, unless it is kept on the device. Signing out here forgets every
        // booking the device keeps for the account, also those of other tabs, so it asks first.
        window.addEventListener('beforeunload', function (e) {
            var out = !!(window.signingOut && window.signingOut());
            var lost = (list.rows().length || pending) && (out || !(kept && keeping.has(keepKey!, kept.body.requestId)));
            if (!lost && !(out && keepKey && keeping.size(keepKey))) return;
            e.preventDefault();
            e.returnValue = '';
        });

        // Another tab of the account learned what became of the open booking: this copy goes, so that it is not booked
        // twice. A request of this page about it that is on its way answers for itself.
        window.addEventListener('storage', function (e) {
            var news = pending && keepKey && e.key === keepKey ? keeping.heard(e.newValue, pending.body.requestId) : null;
            if (news && (sending || checking)) heard = news;
            else if (news) dropped(news);
        });

        // Booked, discarded or refused in another tab: sent, the list is empty again; otherwise it can be brought back
        function dropped(news: ScanNews) {
            pending = null;
            kept = null;
            reopened = false;
            heard = null;
            if (news.news === 'booked') list.booked(true);
            else list.emptyList(true);
            list.draw();
            (on.notice || on.failed)(news.news === 'booked' ? t('This list was sent in another tab.')
                : news.news === 'discarded' ? t('This list was discarded in another tab.') : t('This list was refused in another tab: {0}', news.reason));
        }

        // The server is asked first. Saved: as after an answer. Not saved: the list can be changed again, and sending it
        // books it. No answer: it stays open.
        function discard() {
            if (!pending || sending || checking) return;
            var booking = pending;
            checking = true;
            list.draw();
            requests.discard(booking.body.requestId)
                .then(function (answer) {
                    checking = false;
                    if (answer && answer.booked) { finish(booking, answer.result, t('The booking had been saved after all.') + ' '); return; }
                    // Not booked, and the server will not book it any more. Another tab may have said so first: then it is its list.
                    var news = heard;
                    pending = null;
                    unkeep(booking, 'discarded');
                    if (news) { dropped(news); return; }
                    (on.notice || on.failed)(t('Not saved. The list can be changed again.'));
                    // Show what is out now, in case something changed meanwhile
                    list.rows().forEach(function (row) {
                        itemStatus(row.item.id, row.item.unit).then(function (item) {
                            if (item) list.renew(row, item);
                        }).catch(function () {});
                    });
                    list.changed();
                })
                .catch(function (e) {
                    checking = false;
                    if (heard) { dropped(heard); return; }    // another tab knows meanwhile
                    list.draw();
                    on.failed(e === requests.signedOut() ? t('Signed out. Sign in again in a new tab; the list stays here.')
                        : e === requests.otherAccount() ? e
                        : t('Whether the booking was saved cannot be checked now, so the list stays locked. {0}', typeof e === 'string' ? e : t('Action failed.')));
                });
        }

        // Booked: the list is empty again
        function finish(booking: ScanListBooking, result: ScanMoved | null, before?: string) {
            // What had to go into check instead, as its seal is not intact (#460), is not counted with the others, and named when its row did not say so
            var inCheck = result && result.inCheck || [], left = booking.n - inCheck.length;
            var says = inCheck.length && window.scanSeal && scanSeal!.counted(inCheck, list.rows(), booking.target) || inCheck.map(function (piece) { return piece.item + ': ' + t('In check: {0}', piece.place) + '.'; });
            pending = null;
            unkeep(booking, 'booked');
            // Like the card of one item: the next list is for someone or somewhere new, unless the page sets it again
            list.booked(false);
            if (left || !says.length) says.unshift(core.doneText(left, booking.target, booking.body));
            on.done((before || '') + says.join(' '), result && result.kitsBack || []);
        }

        function keep(booking: ScanListBooking) {
            if (!keepKey) return;
            kept = keeping.save(keepKey, { at: booking.at, n: booking.n, target: booking.target, body: booking.body,
                rows: list.rows().map(function (row) { return { item: row.item, quantity: row.quantity, recordId: row.recordId, moveAll: row.moveAll, toStock: row.toStock, seal: row.seal, sealAsked: row.sealAsked, isReturned: row.isReturned }; }) }) ? booking : null;
        }

        // news: what became of it, for the other tabs (see keeping.forget)
        function unkeep(booking: ScanListBooking, news?: ScanNews['news'] | null, reason?: string | null) {
            if (keepKey) keeping.forget(keepKey, booking.body.requestId, news, reason);
            kept = null;
            reopened = false;
            heard = null;
        }

        function send() {
            if (sending || checking) return;
            // The open booking goes again as it was, with its id: booked at most once
            if (!pending && on.canSend && !on.canSend()) return;
            var booking = pending || list.build();
            sending = true;
            keep(booking);
            list.draw();
            requests.send(booking.body)
                .then(function (result) {
                    sending = false;
                    finish(booking, result);
                })
                .catch(function (e) {
                    sending = false;
                    if (e && typeof e === 'object' && 'error' in e) {
                        // Refused: nothing was saved. The red row is brought into view, the reason is under the button too.
                        pending = null;
                        var row = e.row !== null && e.row !== undefined ? list.rows()[e.row] : null;
                        unkeep(booking, e.discarded ? 'discarded' : row ? 'refused' : null, e.error);
                        if (e.discarded) {
                            // Discarded before (another tab, another device, a Discard whose answer was lost): it may have
                            // been booked as another list, so it is not offered to send again, only to bring back
                            list.emptyList(true);
                            list.refused(t('This list was discarded, perhaps in another tab or on another device. Check before scanning it again.'));
                            return;
                        }
                        // Whether its seal is intact is a question in the row (#460), and no error
                        var asked = row && window.scanSeal ? scanSeal!.refused(row, e) : null;
                        if (row) row.error = asked === null ? e.error : null;
                        // The whole list refused: nothing was saved, so it is a new request. asks: the machine went to a client meanwhile
                        else list.anew(e.asks);
                        list.refused(t('Nothing was saved: {0}', asked || e.error), row ? e.row : null);
                        // In a view the row goes when it does not fit any more (#462), and what the page knew of a seal can be out of date
                        if (row && (booking.body.view || row.seal || row.sealAsked)) itemStatus(row.item.id, row.item.unit).then(function (item) { if (item && !busy()) list.renew(row!, item); }).catch(function () { /* it stays red */ });
                        return;
                    }
                    var message = typeof e === 'string' ? e : t('Action failed.');
                    // Without an answer the list stays as it is until it is sent again or discarded, so it cannot be booked twice
                    if (!requests.savedNothing(message)) pending = booking;
                    if (pending === booking && heard) { dropped(heard); return; }    // another tab knows meanwhile
                    if (pending !== booking) unkeep(booking);
                    // Sent again: whether the first one was saved is still not known
                    else if (message === requests.signedOut()) message = t('Signed out. Sign in again in a new tab; the list stays here.');
                    list.draw();
                    on.failed(message);
                });
        }

        // The oldest booking earlier pages left open on this device: locked again, to be sent again or discarded. Says
        // which were too old to send again (removed) and how many more wait: { text, warning }, or null.
        function reopen() {
            var open = keepKey && !list.rows().length && !pending ? keeping.open(keepKey, Date.now()) : null;
            if (!open) return null;
            if (open.booking) {
                var booking = open.booking;
                list.fill(booking, booking.rows.map(function (row) { return { item: row.item, quantity: row.quantity, recordId: row.recordId, moveAll: !!row.moveAll, toStock: row.toStock, seal: row.seal, sealAsked: row.sealAsked, isReturned: row.isReturned, error: null }; }));
                kept = pending = { at: booking.at, n: booking.n, target: booking.target, body: booking.body };
                reopened = true;
                list.draw();
            }
            return core.openText(open);
        }

        return {
            busy: busy, busyScan: busyScan, send: send, discard: discard, reopen: reopen,
            // On its way, or asked about
            isOut: function () { return sending || checking; },
            // Without an answer, and left so by an earlier page
            isOpen: function () { return !!pending; },
            isReopened: function () { return reopened; }
        };
    };
}());
