// The stand-in page of desk-scan.test.mjs and desk-item.test.mjs, on a clock of the test: the field, the scan window that opens and
// closes within 300 ms as Bootstrap does it (it does not open while it closes), the view of an item, and a server that answers each
// code after its own time.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const FADE = 300;

// answers: code -> [ms until the answer, the answer or a message as text]. Everything that happens is in page.log.
// view: where an item is shown, 'window' or 'panel'; without it no item is, and the page only notes which one was opened.
export function desk(answers = {}, { mayBook = true, view } = {}) {
    let now = 1000, timers = [], menu = false;
    const log = [], on = { window: {}, document: {} };
    const listen = where => (type, f) => (on[where][type] ||= []).push(f);
    const tell = (where, type, e) => (on[where][type] || []).forEach(f => f(e));
    const element = (more = {}) => ({
        value: '', isContentEditable: false, classList: { add() {}, remove() {} }, listeners: {}, closest: () => null, matches: () => false,
        addEventListener(type, f) { (this.listeners[type] ||= []).push(f); }, setAttribute() {}, removeAttribute() {}, setSelectionRange() {},
        select() { this.selected = true; page.active = this; }, focus() { page.active = this; }, ...more
    });
    const inWindow = { closest: s => s === '.modal:not(.show)' && !shown ? modal : null };
    const field = element({ matches: () => true }), sku = element({ matches: () => true, ...inWindow }), body = element(), other = element({ matches: () => true });
    let shown = false, moving = false, second = false;    // second: another window is to be seen
    const viewEl = view ? { contains: el => !!el.inView } : null, win = view === 'window' ? { ...viewEl, isShown: false, classList: { contains: () => win.isShown }, addEventListener: (type, f) => listen('document')(type, f) } : null;
    const modal = { classList: { contains: () => shown }, contains: el => el === sku };
    const later = (f, ms = 0) => { const timer = { f, at: now + ms }; timers.push(timer); return timer; };
    const event = () => ({ target: modal, defaultPrevented: false });
    const page = {
        log, field, sku, body, other, active: body, listing: false, passed: [],
        performance: { now: () => now }, setTimeout: later, clearTimeout: timer => { timers = timers.filter(t => t !== timer); },
        t: (text, ...args) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]), location: {},
        addEventListener: listen('window'),
        document: {
            get activeElement() { return page.active; }, addEventListener: listen('document'), getElementById: id => id === 'desk-q' ? field : element(),
            querySelectorAll: () => [shown && modal, second && {}, win && win.isShown && win].filter(Boolean),
            querySelector: s => s === '#itemDetailModal' ? win : s === '.desk-several' ? (mayBook ? {} : null) : s === '.dropdown-menu.show' ? (menu ? {} : null) : null
        },
        deskField: {
            find: async text => ({ hits: answers[text]?.[2] || [], more: 0, rest: [] }), marked: () => undefined, picked: () => false, quiet() {},
            clear() { field.value = ''; page.coded = null; }, code(text) { page.coded = text; }, list: null,
            show(text, found, keep, add, message) { log.push(`hits ${found.hits.length}${found.rest.map(String)}${message ? ', ' + message : ''}${add ? ', add' : ''}`); },
            say(message, add) { log.push(`desk: ${message}${add ? ', add' : ''}`); }
        },
        apiGet: url => {
            const code = decodeURIComponent(url.split('=')[1]), [ms, answer] = answers[code] || [0, {}];
            return new Promise((resolve, reject) => later(() => typeof answer === 'string' ? reject(answer) : resolve({ items: [], ...answer }), ms));
        },
        canManage: true, isLocationLabel: () => false, listOn: () => page.listing,
        showToast: message => log.push('toast: ' + message), nameMissed: (code, message) => log.push(`window: ${code}: ${message}`), passOver: code => page.passed.push(code),
        // The view of an item: item-panel.js, inventory-detail.js and inventory-book.js
        Event: class { constructor(type) { this.type = type; } }, KeyboardEvent: class { constructor(type, how) { Object.assign(this, how, { type }); } }, _currentItemId: null, _itemReady: Promise.resolve(),
        itemView: {
            el: viewEl, inPanel: view === 'panel', isShown: () => page._currentItemId !== null, last: () => page.waiting || (page._currentItemId === null ? null : { id: page._currentItemId, at: page.shownAt }), hasTyped: () => page.typed,
            mayLeave(go, id) { if (!page.typed) return true; log.push(id ? `item ${id} waits` : 'typed'); page.goOn = go; page.waiting = id ? { id, at: now, waits: true } : null; if (id) page.shownAt = -Infinity; return false; }, wide: () => log.push('wide')
        },
        shownAt: -Infinity, typed: false, waiting: null, _detailModal: { hide() { page.hideItem(); } },
        openItemModal: async (id, how) => { if (id !== page._currentItemId && !page.itemView.mayLeave(() => page.openItemModal(id), id)) return; page.waiting = null; log.push(`item ${id}${how?.unit ? ` piece ${how.unit.id}` : ''}`); page.shownAt = now; page._currentItemId = id; if (win && !win.isShown) { win.isShown = true; tell('document', 'show.bs.modal', { target: win }); later(() => tell('document', 'shown.bs.modal', { target: win }), FADE); } },
        hideItem() { tell('document', 'hide.bs.modal', { target: win }); win.isShown = false; later(() => { page._currentItemId = null; tell('document', 'hidden.bs.modal', { target: win }); }, FADE); },
        itemStatus: async (id, piece) => ({ id, piece }), bookFor: (hit, byHand) => { if (!page.form) return false; log.push(`for ${hit.displayName}${byHand ? ' by hand' : ''}`); return true; },
        // kept-client.js: let go of by hand `letGo` times
        letGo: 0, touched: 0, keptClient: { touch() { page.touched++; }, hand: () => page.letGo, late: since => page.letGo > since, next: (client, byHand) => log.push(`kept ${client.displayName}${byHand ? ' by hand' : ''}`) },
        resetScanner() {}, opening() {}, showAlert: (id, message) => log.push('view: ' + message), scans: null, bsModal: null, nothingUnbooked() {}, bootstrap: { Modal: class { show() { page.show(); } } },
        // scanner.js
        modalEl: modal, skuInput: sku, windowUsed: -Infinity, lookupNo: 0,
        lookupBarcode: code => { page.windowUsed = now; log.push('look up ' + code); },
        openScannerModal: (code, from) => { if (page.show()) log.push('open' + (from?.item ? ` with item ${from.item.id}` + (from.item.piece ? ` piece ${from.item.piece.id}` : '') : '')); if (code) { sku.value = code; page.lookupBarcode(code); } },
        // Bootstrap
        show() {
            if (shown || moving) return false;
            tell('document', 'show.bs.modal', event());
            shown = moving = true;
            later(() => { moving = false; page.active = sku; tell('document', 'shown.bs.modal', event()); }, FADE);
            return true;
        },
        hide() {
            tell('document', 'hide.bs.modal', event());
            shown = false; moving = true;
            later(() => { moving = false; if (page.active === sku) page.active = body; tell('document', 'hidden.bs.modal', event()); }, FADE);
        },
        // Another window, such as that of an item, begins to close; next: once it is closed one more opens, as after Edit or
        // Save. Bootstrap shows that one after its backdrop, and only then it takes the cursor
        leave(next) {
            const old = { target: {}, defaultPrevented: false }, one = { target: {}, defaultPrevented: false };
            second = false;
            tell('document', 'hide.bs.modal', old);
            later(() => {
                if (next) {
                    tell('document', 'show.bs.modal', one);
                    later(() => { second = true; later(() => { page.active = page.body; tell('document', 'shown.bs.modal', one); }, FADE); }, FADE / 2);
                }
                log.push('closed');
                tell('document', 'hidden.bs.modal', old);
            }, FADE);
        },
        menu(is) { menu = is; },
        // Goes on for ms, one timer after the other, each with what follows from it
        async wait(ms) {
            const end = now + ms;
            for (;;) {
                for (let i = 0; i < 3; i++) await new Promise(setImmediate);
                const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!due) break;
                timers = timers.filter(t => t !== due);
                now = Math.max(now, due.at);
                due.f();
            }
            now = end;
        },
        // A key as the browser gives it; Enter in the search field of the open window looks its code up
        async key(key, gap = 8) {
            const e = { key, timeStamp: now, target: page.active, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
            tell('window', 'keydown', e);
            const at = page.active;
            if (!e.prevented && key.length === 1 && 'value' in at) {
                if (at.selected) at.value = '';
                at.selected = false;
                at.value += key;
                (at.listeners.input || []).forEach(f => f());
            } else if (!e.prevented && key === 'Enter' && at === sku) { page.lookupBarcode(sku.value); sku.selected = true; }
            await page.wait(gap);
        },
        async type(text) { for (const key of text) await page.key(key); },
        async scan(code) { await page.type(code); await page.key('Enter'); }
    };
    page.window = page;
    vm.createContext(page);
    vm.runInContext(readFileSync(new URL('../../server/wwwroot/js/desk-scan.js', import.meta.url), 'utf8'), page);
    return page;
}
// The label of a location opens the scan window, an item the view of it
export const place = id => ({ location: { id } }), item = (id, unit) => ({ items: [{ id, unit }] });
