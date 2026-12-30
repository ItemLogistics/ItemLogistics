// "Not in the list" (#462): what was scanned in a scan view and is no row of its list. A line stays until it is closed, scanned into the
// list after all or taken along to another view, also after the booking: the thing lies on the table and nobody booked it.
//
// box: the element for them. look: the classes of the list (scanList). on: what a line can do, by scan-switch.js: judge(item), details(line),
// has(view), called(view), barred() and open(view, code), drawn() after each change, and intoCheck(line) and put(line) of scan-in.js for what is on the shelf.
// The same thing is one line however often it is scanned, and stays the same object: a request about it goes on (put). scans: what stands on it, so
// that the label of a box can be taken back (sameBox in scan-camera.js). A note is not a line: the text about a label that is not used here, which the next one replaces.
window.scanLines = function (box, look, on) {
    const FIRST = 20, h = scanListCore.h, icon = scanListCore.icon;
    let lines: ScanLine[] = [], shown = FIRST;    // the newest first

    const news = h('div', { class: 'visually-hidden', role: 'status' }), note = h('div', { class: 'text-muted mb-2 d-none', role: 'status', 'data-scan-note': true }), rows = h('div');
    box.replaceChildren(note, rows, news);

    let judgedIn: ScanView | null = null;    // the view they were judged in

    const isEqual = (a: Omit<ScanLine, 'scans'>, b: Omit<ScanLine, 'scans'>) => a.says === b.says && a.opens === b.opens;

    /** What helps: another view, or the prepared order. Not offered while there is no such view. */
    function help(line: ScanLine): ElementChild[] {
        const check = line.isOnShelf ? on.intoCheck(line) : null;
        if (check) {
            const go = h('button', { type: 'button', class: look.btn, 'data-line-check': true }, h('span', { class: 'il-put' }, h('span', { class: 'fw-semibold' }, t('From the shelf into check')), h('span', { class: 'small' }, check.name || t('Choose where the items go'))));
            go.disabled = !check.name || line.isSending === true;
            go.addEventListener('click', () => {
                line.isSending = true;
                draw();
                on.put(line).then((isDone) => { line.isSending = false; if (isDone) remove(line); else draw(); });
            });
            return [go];
        }
        if (line.opens === 'order' && line.order) {
            const link = h('span');
            link.innerHTML = orderLink(line.order, look.btn);
            return [link];
        }
        if (!line.opens || !on.has(line.opens)) return [];
        const why = on.barred(), go = h('button', { type: 'button', class: look.btn, 'data-line-open': line.opens }, line.opens === 'takeout' ? t('Take Out') : t('Open {0}', on.called(line.opens)));
        go.disabled = !!why;
        go.addEventListener('click', () => { const view = line.opens!; remove(line); on.open(view, line.code); });
        return [go, why ? h('div', { class: 'text-muted small w-100' }, why) : null];
    }
    function node(line: ScanLine): HTMLElement {
        const close = h('button', { type: 'button', class: look.close, 'data-line-close': true, title: t('Close'), 'aria-label': t('Close') + ': ' + line.name }, icon('bi-x-lg'));
        const details = line.item || line.machine ? h('button', { type: 'button', class: look.btn, 'data-line-details': true, 'aria-label': t('Details') + ': ' + line.name }, t('Details')) : null;
        close.addEventListener('click', () => {
            const at = lines.indexOf(line);
            remove(line);
            // By keyboard it goes on with the next one
            box.querySelectorAll<HTMLElement>('[data-line-close]')[Math.min(at, lines.length - 1)]?.focus();
        });
        details?.addEventListener('click', () => on.details(line));
        return h('div', { class: 'scan-line', 'data-line': line.key },
            h('div', { class: 'd-flex align-items-start gap-2' },
                h('div', { class: 'flex-grow-1 text-break' }, h('div', { class: 'fw-semibold' }, line.name), h('div', null, line.says)), close),
            h('div', { class: 'scan-line-do' }, ...help(line), details));
    }
    function draw() {
        const more = lines.length > shown ? h('button', { type: 'button', class: look.btn + ' w-100', 'data-line-more': true }, t('Show more')) : null;
        more?.addEventListener('click', () => { const at = shown; shown += FIRST; draw(); box.querySelectorAll<HTMLElement>('[data-line-close]')[at]?.focus(); });
        rows.replaceChildren(...lines.length === 0 ? [] : [
            h('div', { class: 'fw-semibold mb-2' }, t('Not in the list'), ' ', h('span', { class: 'badge bg-secondary' }, lines.length)), ...lines.slice(0, shown).map(node), ...more ? [more] : []]);
        on.drawn();
    }
    function remove(line: ScanLine) {
        lines = lines.filter((other) => other !== line);
        if (lines.length === 0) shown = FIRST;
        draw();
    }

    // It would be a row now, but nobody scanned it since
    function judged(line: ScanLine, item: ItemStatus) {
        const is = on.judge(item);
        Object.assign(line, { item, says: is.says ?? t('Not taken. Scan it again.'), opens: is.opens, order: is.order, isOnShelf: is.isOnShelf });
        if (is.is === 'line') settle(line);
    }
    /** It is no longer on the shelf: what was sent about it is over, and would be another piece the next time it lies there. */
    function settle(line: ScanLine) { if (!line.isOnShelf && !line.isSending) delete line.sent; }

    return {
        add(line, scan) {
            const old = lines.find((other) => other.key === line.key), isNew = !old || !isEqual(old, line);
            const now: ScanLine = Object.assign(old ?? { ...line, scans: [] }, { opens: undefined, order: undefined, item: undefined, machine: undefined, isOnShelf: undefined }, line);
            now.scans = [...now.scans, scan];
            settle(now);
            lines = [now, ...lines.filter((other) => other !== old)];
            news.textContent = line.name + ': ' + line.says;
            draw();
            return isNew;
        },
        taken(key) {
            const line = lines.find((other) => other.key === key);
            if (line) remove(line);
        },
        uncount(scan, key) {
            const line = lines.find((other) => other.scans.includes(scan) && (scan !== null || other.key === key));
            if (!line) return false;
            line.scans.splice(line.scans.indexOf(scan), 1);
            if (line.scans.length === 0) remove(line);
            return true;
        },
        renew(id) {
            for (const line of lines) if (line.item?.id === id) itemStatus(id, line.item.unit).then((item) => {
                if (!item || !lines.includes(line)) return;
                judged(line, item);
                draw();
            }).catch(() => { /* the line stays as it is */ });
        },
        // What does not fit one view can fit the next one
        judge(view) {
            const isOther = judgedIn !== null && judgedIn !== view;
            judgedIn = view;
            if (!isOther) return;
            for (const line of lines) if (line.item) judged(line, line.item);
            draw();
        },
        isOnShelf: () => lines.some((line) => line.isOnShelf),
        note(text) {
            note.textContent = text ?? '';
            note.classList.toggle('d-none', !text);
        },
        size: () => lines.length,
        draw
    };
};
