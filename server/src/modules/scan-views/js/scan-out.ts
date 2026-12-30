// Another client in the view Check Out (#462): scanned while rows wait that are for somebody else. Nobody can know what is meant, the
// client for what comes next or the right one for these rows, so it is asked. Until it is answered no scan is taken and nothing is booked
// (isOpen). Whoever changes the client by hand has answered it.
//
// ask(client): the question. draw(): the list was drawn. next(): the client that waited for the booking, once. failed(): nothing was booked.
window.scanOut = function ({ list, look, page, send }) {
    const h = scanListCore.h;
    let asked: FoundClient | null = null, before: ScanTarget | null = null;    // whom it is about, and whom the rows were for then
    let waiting: FoundClient | null = null;                                    // picked once the list is booked

    const says = h('div', { class: 'fw-semibold mb-2' });
    const button = (look: string, what: string, go: () => void) => { const el = h('button', { type: 'button', class: look, 'data-ask': what }); el.addEventListener('click', go); return el; };
    const book = button(look.chosen ?? look.btn, 'book', () => {
        const next = asked!, target = before!;
        close();
        // Released after 10 minutes: picked again, as the button named that client
        if (target.clientId && page.picked.get()?.id !== target.clientId) page.picked.set({ id: target.clientId, displayName: target.person!, number: null });
        waiting = next;
        list.send();
        // Not sent, as something is still being looked up: the question stays
        if (list.locked() || waiting === null) return;
        waiting = null;
        ask(next);
    });
    const instead = button(look.btn, 'instead', () => { const client = asked!; close(); page.picked.set(client); });
    const cancel = button(look.btn, 'cancel', () => close());
    cancel.textContent = t('Cancel');
    const box = h('div', { class: 'scan-ask d-none', role: 'alert' }, says, h('div', { class: 'scan-ask-do' }, book, instead, cancel));
    send.before(box);

    function ask(client: FoundClient) {
        asked = client;
        before = list.target();
        list.draw();
        box.scrollIntoView({ block: 'nearest' });
    }
    function close() {
        asked = before = null;
        list.draw();
    }
    function draw() {
        const isOver = asked !== null && (list.target() !== before || list.size() === 0);
        // The rows went meanwhile, and that client was not taken
        if (isOver && list.size() === 0) page.alert(`${asked!.displayName}: ${t('Not taken. Scan it again.')}`, 'warning');
        if (isOver) { close(); return; }
        box.classList.toggle('d-none', asked === null);
        if (asked === null) return;
        const n = list.count(), who = before!.person!;
        says.textContent = tn(n, '{0} is for {1}. What about {2}?', '{0} are for {1}. What about {2}?', who, asked.displayName);
        book.textContent = t('Check out {0} to {1}', n, who);
        book.disabled = !list.isReady();
        instead.textContent = t('Check out to {0} instead', asked.displayName);
    }

    return {
        isOpen: () => asked !== null, ask, draw,
        next() {
            const client = waiting;
            waiting = null;
            return client;
        },
        // While a booking waits for its answer it can still be booked
        failed() { if (!list.locked()) waiting = null; }
    };
};
