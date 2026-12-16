// The page of "Scan several" for the script tests: elements, keys, a barcode scanner and a list stand-in (#8). Not a
// test itself; imported by scan-several.test.mjs and scan-several-list.test.mjs.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
// An element as far as these scripts use it
export function element(tag = 'div', type = '', attributes = {}) {
    const el = {
        tag, type, value: '', own: '', children: [], listeners: {}, attributes: { ...attributes }, isContentEditable: false, dataset: {},
        classes: new Set(),
        get textContent() { return this.own + this.children.map(c => c.textContent).join(''); },
        set textContent(text) { this.own = text; this.children = []; },
        classList: null,
        appendChild(child) { this.children.push(child); return child; },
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
        tn: (n, one, many) => (n === 1 ? one : many).replace('{0}', n),
        addEventListener: (type, listener) => { if (type === 'keydown') keydown.push(listener); },
        ...more
    };
    page.window = page;
    page.document = { body: element('body'), addEventListener() {}, createElement: tag => element(tag) };
    page.document.activeElement = page.document.body;
    page.keydown = keydown;
    vm.createContext(page);
    for (const name of names)
        vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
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
// the client as in scan-list.js. clock: the time Date.now() gives, to be moved on by the test.
export function several({ locked = '', answers = {}, target = null } = {}) {
    let on, base = null;
    const clock = { now: 1e12 }, sent = [];
    const send = { disabled: false, click: () => { if (on.canSend()) sent.push(taken.length); } };
    load(['scan-keys.js', 'scan-several.js'], {
        scanList: (box, look, events) => { on = events; return list; },
        findItems: code => answers[code] ?? Promise.reject('No item found.'),
        scanFeedback: { play: kind => played.push(kind), wake() {} },
        clientPick: { IDLE: 10 * 60 * 1000 },
        Date: { now: () => clock.now }
    });
    const played = [], taken = [], alerts = [];
    const list = {
        add: item => { if (item.itemType === 2) { on.kit(item); return false; } taken.push(item.name); return true; },
        setPlace: place => { taken.push('@' + place.name); return true; },
        setClient(client, keep) {
            base = client ? { person: client.displayName, clientId: client.id } : null;
            if (keep) return;
            if (client) target = base; else if (target && target.clientId) target = null;
        },
        target: () => target, locked: () => locked, lockedScan: () => 'Scan it again afterwards.', reopen: () => null, size: () => taken.length
    };
    const alertBox = element(), box = element();
    box.querySelector = selector => selector === '[data-act=send]' ? send : null;
    // The client picked for everything, as clientPick has it: when it was last used, how often it changed by hand, and
    // when a client was let go of so. As on the pages, a change is passed on to the list while the list is on.
    let client = null, hand = 0, gone = -1, lastUse = 0, scanned = clock.now;
    const clients = [], field = element('input', 'text');
    const picked = {
        get: () => client,
        set: (c, byHand) => { if (byHand) hand++; if (byHand && client && !c) gone = hand; client = c; lastUse = clock.now; clients.push(c && c.displayName); if (scans.on()) scans.client(c); },
        touch() { scanned = clock.now; if (client) lastUse = clock.now; },
        used: () => client ? lastUse : 0, scanned: () => scanned, hand: () => hand, late: since => since !== undefined && since !== hand,
        removed: since => gone > since,
        byHand(left) { const mine = ++hand, was = gone; if (left) gone = hand; return () => { if (hand === mine) { hand--; gone = was; } }; }
    };
    const scans = page.scanSeveral(box, { chosen: 'btn' }, {
        alert: (message, type) => { alertBox.textContent = message; alertBox.classList.remove('d-none'); alerts.push([message, type]); },
        hide: () => alertBox.classList.add('d-none'), alertBox, picked,
        field, active: () => true, begin() {}, pick: found => taken.push(`choose 1 of ${found.length}`), clear() {}, switched() {}, openKit() {}
    });
    scans.toggle();
    const settled = () => new Promise(resolve => setTimeout(resolve, 30));
    return { scans, played, taken, alerts, alertBox, box, clients, field, settled, clock, sent, send, events: () => on, target: () => target,
        setLocked: why => { locked = why; }, picked,
        // Typed into "Where to" (scan-list.js): a name, or emptied, while the field keeps the cursor. Gives back what
        // scan-list.js calls when the keys were a scanner's.
        type: text => { const undo = on.typed(); target = text ? { person: text, clientId: null } : null; return undo; },
        // Released by the timer or by closing the window (not by hand), as clientPick does
        release: () => { client = null; if (scans.on()) scans.client(null); } };
}
export const later = (value, ms) => new Promise(resolve => setTimeout(() => resolve(value), ms));
// Arrays of the page, comparable with those of the test
export const plain = value => JSON.parse(JSON.stringify(value));

