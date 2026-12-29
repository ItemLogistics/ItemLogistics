// The parts of site.js that every page uses: times in the zone of the settings, messages, dark mode, the pages of a long list,
// what maintenance and a safety data sheet say about an item. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, elementPage, storage } from './element-page.mjs';

process.env.TZ = 'Asia/Tokyo';    // the zone of the visitor's own device
const NIGHT = '2026-01-31T23:05:00Z';
const plain = text => text.replace(/\s/g, ' ');    // Intl puts narrow blanks before AM and PM
const site = (body, own) => elementPage(['site.js'], body, own);
const named = (id, more = {}) => element('div', { attributes: { id }, ...more });

// ── Times ──

test('a time is written in the zone of the settings, in the four forms', () => {
    const { fmtUtc } = site([], { APP_TZ: 'America/New_York' });
    const forms = { date: 'Jan 31, 2026', datetime: 'Jan 31, 2026, 6:05 PM', 'datetime-short': 'Jan 31, 6:05 PM', time: '6:05 PM' };
    for (const [form, text] of Object.entries(forms)) assert.equal(plain(fmtUtc(NIGHT, form)), text, form);
    for (const form of [undefined, null, '', 'something else']) assert.equal(fmtUtc(NIGHT, form), forms.date, String(form));
    assert.equal(fmtUtc(new Date(NIGHT)), forms.date);
    // A second time in the same form, on another day
    assert.equal(plain(fmtUtc('2026-07-01T12:00:00Z', 'datetime')), 'Jul 1, 2026, 8:00 AM');
});

test('without a zone, and with one that does not exist, the zone of the device counts', () => {
    for (const zone of ['', undefined, 'Mars/Olympus']) {
        const { fmtUtc } = site([], { APP_TZ: zone });
        assert.equal(plain(fmtUtc(NIGHT, 'datetime')), 'Feb 1, 2026, 8:05 AM', String(zone));
        assert.equal(fmtUtc(NIGHT), 'Feb 1, 2026', String(zone));
    }
});

test('the language of the page writes the time; no time and no real one is an empty text', () => {
    const { fmtUtc } = site([], { APP_TZ: 'Europe/Berlin', APP_LOCALE: 'de' });
    assert.match(plain(fmtUtc(NIGHT, 'datetime')), /^1\. Feb\. 2026, 0?0:05$/);
    for (const none of [null, undefined, '', 'yesterday', new Date(NaN)]) assert.equal(fmtUtc(none, 'time'), '', String(none));
});

const time = (datetime, form, name = 'js-dt') => element('time', { attributes: { class: name, ...(datetime ? { datetime } : {}), ...(form ? { 'data-fmt': form } : {}) } });

test('the times of a page are written once it is loaded, those of a new part when it is asked for', () => {
    const day = time(NIGHT), hour = time(NIGHT, 'time'), other = time(NIGHT, null, 'other'), empty = time(null), later = time(NIGHT);
    const page = site([element('p', { children: [day, hour, other, empty] })], { APP_TZ: 'UTC' });
    assert.equal(day.textContent, '');
    page.document.fire('DOMContentLoaded');
    assert.deepEqual([day, hour, other, empty].map(one => plain(one.textContent)), ['Jan 31, 2026', '11:05 PM', '', '']);
    day.textContent = 'untouched';
    page.hydrateDates(element('div', { children: [later] }));
    assert.deepEqual([day.textContent, later.textContent], ['untouched', 'Jan 31, 2026']);
});

// ── Messages ──

// Bootstrap's toasts, which note how they are made and shown
function toasts() {
    const made = [];
    return { made, bootstrap: { Toast: class { constructor(of, options) { this.note = [of, options.delay]; } show() { made.push(this.note); } } } };
}

test('a message stands over the page as text, in its colour, for 3.5 seconds, and is taken away after that', () => {
    const { made, bootstrap } = toasts(), container = named('toast-container'), page = site([container], { bootstrap });
    page.showToast('Item <b>added</b>');
    page.showToast('Not saved', 'danger');
    const [first, second] = container.children;
    assert.deepEqual(made, [[first, 3500], [second, 3500]]);
    assert.deepEqual([first, second].map(one => one.className), ['success', 'danger'].map(type => `toast align-items-center text-bg-${type} border-0`));
    assert.equal(first.getAttribute('role'), 'alert');
    assert.match(first.innerHTML, /<div class="toast-body">Item &lt;b&gt;added&lt;\/b&gt;<\/div>/);
    assert.match(first.innerHTML, /<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"><\/button>/);
    first.fire('hidden.bs.toast');
    assert.deepEqual(container.children, [second]);
});

test('a page without a place for messages does without them', () => {
    const { made, bootstrap } = toasts();
    site([], { bootstrap }).showToast('Item added');
    assert.deepEqual(made, []);
});

test('a message for the next page is shown there, once', () => {
    const sessionStorage = storage(), next = () => {
        const { made, bootstrap } = toasts(), page = site([named('toast-container')], { bootstrap, sessionStorage });
        page.document.fire('DOMContentLoaded');
        return made.map(([one]) => [one.className.match(/text-bg-(\w+)/)[1], one.innerHTML.match(/toast-body">(.*?)</)[1]]);
    };
    site([], { sessionStorage }).showFlashToast('Client saved.');
    assert.deepEqual(next(), [['success', 'Client saved.']]);
    assert.deepEqual(next(), []);
    site([], { sessionStorage }).showFlashToast('Client deleted.', 'secondary');
    assert.deepEqual(next(), [['secondary', 'Client deleted.']]);
    sessionStorage.setItem('_flash', '{ no JSON');
    assert.deepEqual(next(), []);
    assert.deepEqual(sessionStorage.kept, {});
});

test('a browser that keeps nothing shows the page all the same', () => {
    const refuse = () => { throw new Error('denied'); }, sessionStorage = { getItem: refuse, setItem: refuse, removeItem: refuse }, icon = named('theme-icon');
    const page = site([icon], { sessionStorage });
    page.showFlashToast('Client saved.');
    page.document.fire('DOMContentLoaded');
    assert.equal(icon.className, 'me-2 bi bi-moon');
});

// ── Dark mode, printing and the camera button ──

test('the button turns the page dark and light, keeps the choice and shows what it does next', () => {
    const icon = named('theme-icon'), page = site([icon]), html = page.document.documentElement;
    const now = () => [html.getAttribute('data-bs-theme'), page.localStorage.kept['it-theme'], icon.className];
    page.toggleTheme();
    assert.deepEqual(now(), ['dark', 'dark', 'me-2 bi bi-sun']);
    page.toggleTheme();
    assert.deepEqual(now(), ['light', 'light', 'me-2 bi bi-moon']);
    // A page that was loaded dark (theme.js)
    html.setAttribute('data-bs-theme', 'dark');
    page.document.fire('DOMContentLoaded');
    assert.equal(icon.className, 'me-2 bi bi-sun');
    // The Terminal has no such button
    const bare = site();
    bare.toggleTheme();
    assert.equal(bare.document.documentElement.getAttribute('data-bs-theme'), 'dark');
});

test('the camera button opens the scan window, or the overview with it', () => {
    const asked = [], here = site([], { openScannerModal: (...all) => asked.push(all), location: { href: '/Inventory', pathname: '/Inventory' } });
    here.quickScan();
    assert.deepEqual([JSON.parse(JSON.stringify(asked)), here.location.href], [[[null, { views: 'tap' }]], '/Inventory']);
    const without = site([], { location: { href: '/Inventory', pathname: '/Inventory' } });
    without.quickScan();
    assert.equal(without.location.href, '/?scan=1');
});

// ── The pages of a long list ──

const BAR = ['range', 'lbl', 'prev', 'next', 'bar'];
/** A list of so many rows with its bar "x-pg": state() is what is seen of it, the numbers of the rows first. */
function paged(count, size, bar = BAR) {
    const list = named('x-rows', { children: Array.from({ length: count }, (_, i) => element('div', { attributes: { class: 'd-flex' }, own: { no: i + 1 } })) });
    const parts = Object.fromEntries(bar.map(part => [part, named(`x-pg-${part}`)])), page = site([list, ...Object.values(parts)]);
    page.pgInit('x-pg', 'x-rows', size);
    const rows = () => list.children.filter(row => row.style.display !== 'none').map(row => row.no);
    const state = () => ({ rows: rows(), range: parts.range.textContent, page: parts.lbl.textContent, prev: !parts.prev.disabled, next: !parts.next.disabled, bar: parts.bar.style.display !== 'none' });
    return { page, list, rows, state };
}
const from = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

test('a long list is turned by pages, up to its ends', () => {
    const { page, list, state } = paged(23);
    assert.deepEqual(state(), { rows: from(1, 10), range: 'Showing 1–10 of 23', page: '1 / 3', prev: false, next: true, bar: true });
    // The class of a row can say "display: flex !important"
    assert.deepEqual(list.children.map(row => row.style.important), list.children.map(row => row.no > 10));
    page.pgGo('x-pg', 1);
    assert.deepEqual(state(), { rows: from(11, 20), range: 'Showing 11–20 of 23', page: '2 / 3', prev: true, next: true, bar: true });
    page.pgGo('x-pg', 5);
    assert.deepEqual(state(), { rows: from(21, 23), range: 'Showing 21–23 of 23', page: '3 / 3', prev: true, next: false, bar: true });
    page.pgGo('x-pg', -Infinity);
    assert.deepEqual(state().rows, from(1, 10));
});

test('another number of rows begins at the first page; what is no number is 10', () => {
    const { page, state } = paged(23, 5);
    assert.deepEqual([state().rows, state().page], [from(1, 5), '1 / 5']);
    page.pgGo('x-pg', 2);
    page.pgSz('x-pg', '20');
    assert.deepEqual([state().rows, state().page], [from(1, 20), '1 / 2']);
    page.pgSz('x-pg', 100);
    assert.deepEqual(state(), { rows: from(1, 23), range: 'Showing 1–23 of 23', page: '', prev: false, next: false, bar: true });
    page.pgSz('x-pg', 'all');
    assert.deepEqual(state().rows, from(1, 10));
});

test('a filter begins at the first page and counts only what fits; a list without rows has no bar', () => {
    const { page, state } = paged(23, 5), even = row => row.no % 2 === 0;
    page.pgGo('x-pg', 1);
    page.pgFilter('x-pg', even);
    assert.deepEqual(state(), { rows: [2, 4, 6, 8, 10], range: 'Showing 1–5 of 11', page: '1 / 3', prev: false, next: true, bar: true });
    page.pgGo('x-pg', 1);
    assert.deepEqual(state().rows, [12, 14, 16, 18, 20]);
    page.pgFilter('x-pg', () => false);
    assert.deepEqual(state(), { rows: [], range: '', page: '', prev: false, next: false, bar: false });
    page.pgFilter('x-pg', null);
    assert.deepEqual([state().rows, state().bar], [from(1, 5), true]);
    // Begun anew, it has no filter and is on its first page
    page.pgFilter('x-pg', even);
    page.pgInit('x-pg', 'x-rows', 3);
    assert.deepEqual(state().rows, [1, 2, 3]);
});

test('rows that go or come count with the next look, and the page moves back when its rows are gone', () => {
    const { page, list, state } = paged(11, 5);
    page.pgGo('x-pg', 2);
    assert.deepEqual(state().rows, [11]);
    list.children.at(-1).remove();
    page.pgGo('x-pg', 0);
    assert.deepEqual([state().rows, state().page], [from(6, 10), '2 / 2']);
});

test('a list without a bar, a list that is not there and one nobody knows do no harm', () => {
    const { page, rows } = paged(12, 5, []);
    assert.deepEqual(rows(), from(1, 5));
    page.pgInit('gone-pg', 'gone-rows', 5);
    page.pgGo('gone-pg', 1);
    page.pgGo('nobody', 1); page.pgSz('nobody', 5); page.pgFilter('nobody', null);
    page.pgPrintAll(); page.pgRestoreAll();
    assert.deepEqual(rows(), from(1, 5));
});

test('paper gets every row that fits the filter and the light page, the screen its page of them again', () => {
    const { page, rows } = paged(23, 5), html = page.document.documentElement;
    html.setAttribute('data-bs-theme', 'dark');
    page.pgFilter('x-pg', row => row.no > 3);
    page.pgGo('x-pg', 1);
    page.fire('beforeprint');
    assert.deepEqual([rows(), html.getAttribute('data-bs-theme')], [from(4, 23), 'light']);
    page.fire('afterprint');
    assert.deepEqual([rows(), html.getAttribute('data-bs-theme')], [from(9, 13), 'dark']);
});

// ── Maintenance and safety data sheets ──

test('maintenance: away before everything else, overdue, due within 14 days, and nothing without the module', () => {
    const inDays = days => { const day = new Date(); day.setDate(day.getDate() + days); return day; };
    const iso = day => [day.getFullYear(), day.getMonth() + 1, day.getDate()].map(part => String(part).padStart(2, '0')).join('-');
    const pretty = day => day.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
    const { maintenanceWarning: on } = site([], { modules: { maintenance: true } }), says = item => { const said = on(item); return said && [said.text, said.cls]; };
    const due = days => says({ nextMaintenanceDue: iso(inDays(days)) });
    assert.deepEqual(due(-1), [`Maintenance overdue - service was due ${pretty(inDays(-1))}.`, 'alert-danger']);
    for (const days of [0, 14]) assert.deepEqual(due(days), [`Maintenance due soon - service is due ${pretty(inDays(days))}.`, 'alert-warning']);
    assert.equal(due(15), null);
    assert.equal(site([], { modules: { maintenance: true }, APP_LOCALE: 'de' }).maintenanceWarning({ nextMaintenanceDue: '2026-01-31' }).text, 'Maintenance overdue - service was due 31. Jan. 2026.');
    assert.deepEqual(says({ maintenanceOut: true, nextMaintenanceDue: iso(inDays(-1)) }), ['This item is currently out for maintenance.', 'alert-info']);
    for (const item of [null, {}, { nextMaintenanceDue: null }, { nextMaintenanceDue: 'soon' }]) assert.equal(says(item), null);
    for (const modules of [undefined, {}, { maintenance: false }]) assert.equal(site([], { modules }).maintenanceWarning({ maintenanceOut: true }), null);
});

test('the day of the maintenance is the same one west of UTC', () => {
    const zone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
        const said = site([], { modules: { maintenance: true } }).maintenanceWarning({ nextMaintenanceDue: '2026-01-31' });
        assert.equal(said.text, 'Maintenance overdue - service was due Jan 31, 2026.');
    } finally { process.env.TZ = zone; }
});

test('a pictogram has its picture by a word in its name, whatever its case', () => {
    const { ghsPictogramImg } = site();
    for (const [name, picture] of [['Explosive', 'GHS01'], ['FLAMMABLE', 'GHS02'], ['Compressed Gas', 'GHS04'], ['Acute Toxicity', 'GHS06'], ['Environmental Hazard', 'GHS09'], ['Harmful to health', 'GHS08']])
        assert.equal(ghsPictogramImg(name), `/img/ghs/${picture}.svg`, name);
    for (const name of ['Other', '', null]) assert.equal(ghsPictogramImg(name), null);
});

test('the pictograms of an item are drawn once each, in the size asked for, while the module is on', () => {
    const place = element('span', { own: { innerHTML: 'old' } }), page = site([], { modules: { sds: true }, t: text => `t:${text}` });
    assert.equal(page.renderPictograms(place, ' Flammable; Toxic;;Other; flammable ;Acute toxicity', 30), 2);
    assert.equal(place.innerHTML, '');
    assert.deepEqual(place.children.map(({ src, alt, title, width, height, className }) => ({ src, alt, title, width, height, className })), [['GHS02', 'Flammable'], ['GHS06', 'Toxic']]
        .map(([picture, name]) => ({ src: `/img/ghs/${picture}.svg`, alt: `t:${name}`, title: `t:${name}`, width: 30, height: 30, className: 'ghs-pictogram' })));
    const small = element('span');
    page.renderPictograms(small, 'Corrosive');
    assert.equal(small.children[0].width, 20);
    // Without names, without the module and without a place: nothing, and what was there goes
    for (const [names, modules] of [[null, { sds: true }], ['', { sds: true }], ['Toxic', { sds: false }], ['Toxic', undefined]]) {
        const empty = element('span', { own: { innerHTML: 'old' } });
        assert.deepEqual([site([], { modules }).renderPictograms(empty, names), empty.innerHTML, empty.children], [0, '', []]);
    }
    assert.equal(page.renderPictograms(null, 'Toxic'), 0);
});

test('the signal word: red for danger, else yellow, hidden without one', () => {
    const { applySignalBadge } = site([], { t: text => `t:${text}` }), badge = element('span', { attributes: { class: 'badge d-none' } });
    const after = signal => { applySignalBadge(badge, signal); return [badge.textContent, badge.className]; };
    assert.deepEqual(after('Danger'), ['t:Danger', 'badge text-bg-danger']);
    assert.deepEqual(after('Warning'), ['t:Warning', 'badge text-bg-warning']);
    assert.deepEqual(after(''), ['', 'badge text-bg-warning d-none']);
    assert.deepEqual(after('danger'), ['t:danger', 'badge text-bg-danger']);
    assert.doesNotThrow(() => applySignalBadge(null, 'Danger'));
});

test('a booking is sent as JSON with POST, and the job number comes from its field', async () => {
    const sent = [], page = site([element('input', { attributes: { id: 'job' }, own: { value: '  J-7 ' } })],
        { fetch: (url, init) => { sent.push([url, init.method, new Headers(init.headers).get('Content-Type'), init.body]); return Promise.resolve({ ok: true }); } });
    await page.apiSend('/api/inventory/checkout', { itemId: 1 });
    assert.deepEqual(sent, [['/api/inventory/checkout', 'POST', 'application/json', '{"itemId":1}']]);
    assert.deepEqual([page.jobNumberFrom('job'), page.jobNumberFrom('gone')], ['J-7', '']);
    page.clearJobNumber('job'); page.clearJobNumber('gone');
    assert.equal(page.jobNumberFrom('job'), '');
});
