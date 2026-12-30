// The page of "Scan several" for the script tests: elements, keys, a barcode scanner and a list stand-in (#8). Not a
// test itself; imported by scan-several.test.mjs, scan-several-list.test.mjs, scan-camera.test.mjs, scan-where-to.test.mjs, scan-install.test.mjs, scan-machine-form.test.mjs, scan-view-switch.test.mjs, scan-view-parts.test.mjs and scan-seal.test.mjs.
import vm from 'node:vm';
import { noQuantity, piecesFrom, webText } from './script-page.mjs';
// An element as far as these scripts use it
export function element(tag = 'div', type = '', attributes = {}) {
    const el = {
        tag, type, value: '', own: '', children: [], listeners: {}, attributes: { ...attributes }, isContentEditable: false, dataset: {},
        classes: new Set(),
        get textContent() { return this.own + this.children.map(c => c.textContent).join(''); },
        set textContent(text) { this.own = text; this.children = []; },
        classList: null, style: {},
        get parentElement() { return this.parent ?? null; },
        get className() { return [...this.classes].join(' '); },
        set className(names) { this.classes = new Set(names.split(' ').filter(Boolean)); },
        replaceChildren(...children) { this.own = ''; this.children = []; children.forEach(child => this.appendChild(child instanceof Object ? child : Object.assign(element('#text'), { own: String(child) }))); },
        // Only for one that is in another element
        put(at, gone, ...more) { const { children } = this.parent; more.forEach(child => { child?.remove?.(); }); children.splice(children.indexOf(this) + at, gone, ...more); more.forEach(child => { child.parent = this.parent; }); },
        after(other) { this.put(1, 0, other); }, before(other) { this.put(0, 0, other); }, replaceWith(other) { this.put(0, 1, other); this.parent = null; }, remove() { if (this.parent) this.put(0, 1); this.parent = null; },
        contains: () => false, closest: () => null, querySelectorAll: () => [],
        prepend(child) { child.remove(); this.children.unshift(child); child.parent = this; },
        appendChild(child) { child?.remove?.(); this.children.push(child); if (child) child.parent = this; return child; },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        removeAttribute(name) { delete this.attributes[name]; },
        hasAttribute(name) { return name in this.attributes; },
        getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
        addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
        focus() { page.document.activeElement = this; },
        blur() { if (page.document.activeElement === this) page.document.activeElement = page.document.body; },
        setSelectionRange() {}, select() { this.selected = true; },
        querySelector() { return null; },
        matches(selector) {
            if (selector === 'select') return tag === 'select';
            if (selector === '[data-qty]') return 'data-qty' in this.attributes;
            if (selector === 'input, textarea') return tag === 'input' || tag === 'textarea';
            if (selector.startsWith('input:not')) return tag === 'textarea' || tag === 'input' && !['radio', 'checkbox', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
            throw new Error('not in this test: ' + selector);
        }
    };
    el.classList = { add: c => el.classes.add(c), remove: c => el.classes.delete(c), contains: c => el.classes.has(c), toggle: (c, on) => on ? el.classes.add(c) : el.classes.delete(c) };
    return el;
}

export let page;
// The scripts in an empty page. window keydown listeners are kept to be called by press().
export function load(names, more = {}) {
    const keydown = [];
    page = {
        console, setTimeout, clearTimeout, Promise, Map, Date: more.Date || Date,
        navigator: more.navigator || {},
        t: (text, ...args) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]),
        tn: (n, one, many, ...args) => page.t(n === 1 ? one : many, n, ...args),
        addEventListener: (type, listener) => { if (type === 'keydown') keydown.push(listener); },
        ...more
    };
    page.window = page;
    page.document = { body: element('body'), addEventListener() {}, createElement: tag => element(tag), createTextNode: text => { const node = element('#text'); node.own = text; return node; }, ...more.byId && { getElementById: more.byId } };
    page.document.activeElement = page.document.body;
    page.keydown = keydown;
    vm.createContext(page);
    for (const name of names)
        vm.runInContext(webText(`js/${name}`), page);
    return page;
}

// A key, as the browser gives it to the listeners of the window
export function press(key, at, target = page.document.activeElement) {
    const e = { key, timeStamp: at, target, prevented: false, stopped: false, ctrlKey: false, altKey: false, metaKey: false,
        preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    page.keydown.forEach(listener => listener(e));
    // What the browser does with it: a letter goes into the field that has the cursor now
    const field = page.document.activeElement;
    if (!e.prevented && key.length === 1 && field.tag === 'input') field.value += key;
    return e;
}
// A barcode scanner: 8 ms between the keys, then Enter
export function scanner(code, at, target) {
    const keys = [...code].map((key, i) => press(key, at + i * 8, target));
    return [...keys, press('Enter', at + code.length * 8, target)];
}

// A page with the list of "Scan several": the list is a stand-in that takes what it is given. Its "Where to" follows
// the client as in scan-list.js. clock: the time Date.now() gives, to be moved on by the test. timed: the timers of the page
// go off only in pass(ms), which moves them on by so much, and in over(), which waits for all of them. However busy the
// computer is, what is due after 800 ms has then happened after 850 and what is due after 1300 has not.
export function several({ locked = '', answers = {}, target = null, timed = false } = {}) {
    let on, base = null, at = 0;
    const due = [], answered = () => new Promise(resolve => setImmediate(resolve));
    const pass = async ms => {
        for (const end = at + ms; ; ) {
            await answered();
            const next = due.sort((a, b) => a.at - b.at)[0];
            if (!next || next.at > end) { at = end; return; }
            at = due.shift().at;
            next.work();
        }
    };
    const clock = { now: 1e12 }, sent = [];
    const send = { disabled: false, click: () => { if (on.canSend()) sent.push(taken.length); } };
    load(['scan-keys.js', 'scan-messages.js', 'scan-camera.js', 'scan-several.js'], {
        scanList: (box, look, events) => { on = events; return list; },
        findItems: code => answers[code] ?? Promise.reject('No item found.'),
        scanFeedback: { play: kind => played.push(kind), wake() {} },
        clientPick: { IDLE: 10 * 60 * 1000 },
        Date: { now: () => clock.now },
        ...timed && { setTimeout: (work, ms) => { const timer = { work, at: at + ms }; due.push(timer); return timer; }, clearTimeout: timer => { if (due.includes(timer)) due.splice(due.indexOf(timer), 1); } }
    });
    const played = [], taken = [], alerts = [];
    const list = {
        add: item => { if (item.itemType === 2) { on.kit(item); return false; } taken.push(item.unit ? item.name + ' ' + item.unit.serialNumber : item.name); return true; },
        uncount: item => { const last = taken.lastIndexOf(item.name); if (last >= 0) taken.splice(last, 1); },
        setPlace: place => { taken.push('@' + place.name); return true; },
        setClient(client, keep) {
            base = client ? { person: client.displayName, clientId: client.id } : null;
            if (keep) return;
            if (client) target = base; else if (target && target.clientId) target = null;
        },
        target: () => target, typed: () => Promise.resolve(), locked: () => locked, lockedScan: () => 'Scan it again afterwards.', reopen: () => null, size: () => taken.length
    };
    const alertBox = element(), box = element();
    box.querySelector = selector => selector === '[data-act=send]' ? send : null;
    // The client picked for everything, as clientPick has it: when it was last used, how often it changed by hand, and
    // when a client was let go of so. As on the pages, a change is passed on to the list while the list is on.
    let client = null, hand = 0, hands = 0, gone = -1, lastUse = 0, scanned = clock.now;
    const clients = [], field = element('input', 'text');
    const picked = {
        get: () => client,
        set: (c, byHand) => { if (byHand) hand = ++hands; if (byHand && client && !c) gone = hand; client = c; lastUse = clock.now; clients.push(c && c.displayName); if (scans.on()) scans.client(c); },
        touch() { scanned = clock.now; if (client) lastUse = clock.now; },
        used: () => client ? lastUse : 0, scanned: () => scanned, hand: () => hands, late: since => since !== undefined && hand > since,
        removed: since => gone > since,
        byHand(left) { const mine = ++hands, before = hand, was = gone; hand = mine; if (left) gone = hand; return () => { if (hand === mine) { hand = before; gone = was; } }; }
    };
    const scans = page.scanSeveral(box, { chosen: 'btn' }, {
        alert: (message, type) => { alertBox.textContent = message; alertBox.classList.remove('d-none'); alerts.push([message, type]); },
        hide: () => alertBox.classList.add('d-none'), alertBox, picked,
        field, active: () => true, begin() {}, pick: (found, query) => taken.push(`choose 1 of ${found.length} for ${query}`), clear() {}, switched() {}, openKit() {}
    });
    scans.toggle();
    const settled = () => new Promise(resolve => setTimeout(resolve, 30));
    return { scans, played, taken, alerts, alertBox, box, clients, field, settled, clock, pass, over: async () => { await pass(60000); await scans.settled(); }, sent, send, events: () => on, target: () => target,
        setLocked: why => { locked = why; }, picked,
        // Typed into "Where to" (scan-list.js): a name, or emptied, while the field keeps the cursor. Gives back what
        // scan-list.js calls when the keys were a scanner's.
        type: text => { const undo = on.typed(); target = text ? { person: text, clientId: null } : null; return undo; },
        // Released by the timer or by closing the window (not by hand), as clientPick does
        release: () => { client = null; if (scans.on()) scans.client(null); } };
}

// The page with the scripts themselves, for the scans typed into "Where to" and the job number (scanKeys.field): the real
// list, the real client picked for everything. codes: what the server knows, by its code: an item, a client (displayName),
// a shelf (contents), a client's machine (machine), GONE for the label of a deleted one, or a promise of one of these. type(field, keys): keys as [key, ms
// after the one before, optional: where in the text the cursor is, else at its end, optional: the end of the text selected
// from there], to the listeners in the browser's order. empty(field): emptied by hand. ms.at is the time of the page (event.timeStamp, performance.now()). A field that is
// left tells of its change. settled() fails after a minute and the page stops waiting, so that the run ends.
export const GONE = {};
// install: the page has "Install parts" as well (#11). views: it has a place for the scan views (#462), whose scanSwitch is in more.
// Or views is that place itself (ScanPageViews), for the scripts of the views (scan-view-switch.test.mjs).
// seals: the module of the seals is on (#460), and answers what is asked with sealAsk in more.
export function whole(codes, { statuses = () => null, keep, install = false, views = false, seals = false, more = {} } = {}) {
    const end = Date.now() + 60000, ms = { at: 10000 }, asked = [], find = code => { asked.push(code); return Promise.resolve(codes[code]); };
    const played = [], messages = [], cleared = [], known = found => !found ? {} : found.displayName ? { client: found } : found.contents ? { location: found } : found.machine ? { machines: [found.machine] } : { items: [found] };
    load(['client-pick.js', 'location-card.js', 'parts-card.js', 'unit-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js', 'scan-sending.js', 'scan-list.js', 'scan-keys.js', 'scan-messages.js', 'scan-camera.js', ...views.root ? ['scan-views.js', 'scan-lines.js', 'scan-in.js', 'scan-out.js', 'scan-review.js', 'scan-parts.js', 'scan-switch.js'] : [], 'scan-several.js', ...install ? ['install.js', 'machine-form.js'] : [], ...seals ? ['scan-seal.js'] : []], {
        setTimeout: (f, after) => after < 60000 && Date.now() < end ? setTimeout(f, after) : 0,    // nor the 10 minutes of the client
        performance: { now: () => ms.at }, piecesFrom, noQuantity, escHtml: text => text, modules: { jobs: true }, maintenanceWarning: () => null,
        fmtUtc: date => date.slice(0, 10), itemStatus: (id, unit) => { asked.push([id, unit && unit.id]); return Promise.resolve(statuses(id, unit)); },
        isLocationLabel: code => /^LOC\d{5,}$/i.test(code),
        findItems: code => find(code).then(found => { if (found === GONE) throw 'This location no longer exists.'; return found ?? []; }),
        apiGet: url => find(decodeURIComponent(url.split('=')[1])).then(found => ({ items: [], client: null, location: null, locationGone: found === GONE, ...(found === GONE ? {} : known(found)) })),
        scanFeedback: { play: kind => played.push(kind), wake() {} }, ...more
    });
    const all = el => [el, ...el.children.flatMap(all)], button = act => all(box).find(el => el.attributes['data-act'] === act);
    const box = element(), alertBox = element(), field = element('input', 'text'), pickBox = element();
    pickBox.querySelector = () => element('button');
    if (keep) box.dataset.keep = keep;
    if (views.root) box.querySelector = selector => selector === '[data-act=send]' ? button('send') : null;    // asked for once the list is in the box
    let scans = null;
    const picked = page.clientPick(pickBox, {}, { changed: client => { if (scans && scans.on()) scans.client(client); }, failed() {} });
    scans = page.scanSeveral(box, { btn: 'btn', chosen: 'btn', remove: 'btn', input: 'in', big: 'btn', close: 'btn' }, {
        alert: (message, type) => { alertBox.textContent = message; alertBox.className = 'alert-' + type; messages.push(message); },
        hide: () => alertBox.classList.add('d-none'), alertBox, picked, field, active: () => true, begin() {}, pick() {}, clear: () => cleared.push(messages.length), switched() {}, openKit() {}, ...views && { views: views.root ? views : {} }
    });
    page.scans = scans;
    const { settled } = scans;
    scans.settled = () => Promise.race([settled(), new Promise((_, fail) => { setTimeout(() => fail(new Error('still waiting')), 60000).unref(); })]);
    const input = label => all(box).find(el => el.attributes['aria-label'] === label);
    const who = input('Where to'), job = input('Job number');
    const tell = (el, e) => (el.listeners[e.type] || []).every(listener => { listener(e); return !e.stopped; });
    for (const el of [who, job].filter(Boolean)) {
        const { focus, blur } = el;
        let had = '';
        el.focus = () => { if (page.document.activeElement !== el) had = el.value; focus.call(el); };
        el.blur = () => { if (page.document.activeElement !== el) return; blur.call(el); if (el.value !== had) tell(el, { type: 'change' }); tell(el, { type: 'blur' }); };
    }
    const type = (el, keys) => {
        el.focus();
        for (const [key, after, place = el.value.length, end = place] of keys) {
            ms.at += after;
            const e = { type: 'keydown', key, timeStamp: ms.at, target: el, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
            page.keydown.forEach(listener => listener(e));
            if (!e.stopped) tell(el, e);
            if (e.prevented || key.length > 1 && key !== 'Backspace') continue;
            el.value = key === 'Backspace' ? el.value.slice(0, -1) : el.value.slice(0, place) + key + el.value.slice(end);
            tell(el, { type: 'input' });
        }
    };
    const empty = el => type(el, [...el.value].map(() => ['Backspace', 150]));
    scans.toggle();
    // A button of the list by its act, or of a row by its number; the rows as they are shown, the last scan first
    const row = el => 'data-i' in el.attributes, inRows = () => all(box).filter(row);
    const click = (act, i) => {
        const at = i === undefined ? null : inRows().find(el => el.attributes['data-i'] === String(i));
        const button = all(at || box).find(el => el.attributes['data-act'] === act), dataset = { act, record: button.attributes['data-record'], seal: button.attributes['data-seal'], place: button.attributes['data-place'] };
        const target = { dataset, disabled: button.disabled, closest: selector => selector === '[data-act]' ? target : at && { dataset: { i } } };
        box.listeners.click.forEach(listener => listener({ target }));
    };
    const rows = () => inRows().map(el => el.textContent);
    return { page, box, scans, field, picked, who, job, type, empty, ms, asked, played, messages, cleared, alertBox, find, click, rows, button };
}
// The keys of a scanner: gaps between the first keys, 8 ms between the others, then Enter
export const scanned = (code, slow = [], first = 1000) => [...code, 'Enter'].map((key, i) => [key, i === 0 ? first : slow[i - 1] ?? 8]);
export const later = (value, ms) => new Promise(resolve => setTimeout(() => resolve(value), ms));
// Arrays of the page, comparable with those of the test
export const plain = value => JSON.parse(JSON.stringify(value));

