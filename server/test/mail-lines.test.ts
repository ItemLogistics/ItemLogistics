// The lines and texts of the mails about events (notify/mail-lines.ts, mail-text.ts, mail-options.ts, #13): pure cases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { noticeLines, readReported, reportedText, settle, walk, type MailRow, type MailStates } from '../src/notify/mail-lines.ts';
import { extraAddresses, MAIL_EVENTS, mailEvents, mailLanguage, mailOff, mailRecipients, summaryMode, type MailEvent } from '../src/notify/mail-options.ts';
import { accountLink, eventsMail, summaryMail } from '../src/notify/mail-text.ts';
import { BadRow } from '../src/notify/render.ts';
import { openDb, type At } from './any-db.ts';
import { person } from './mail-helpers.ts';
import { notifyDb, setting } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const texts = (lang: string) => ({ lang, t: repositoryTexts().translator(lang), tn: repositoryTexts().plural(lang) });
const EN = texts('en'), DE = texts('de');
let nextId = 1;
const row = (name: string, payload: unknown, options: Partial<MailRow> = {}): MailRow =>
    ({ Id: nextId++, Kind: 'notice', Name: name, Payload: typeof payload === 'string' ? payload : JSON.stringify(payload), CreatedAt: 1_000, ...options });
const said = (r: MailRow, p = EN): string[] => noticeLines(r, p.t).map((l) => `${l.event}: ${l.text}`);

test('each notice gives its line, in both languages; a row without a quantity counts as 1', () => {
    const cases: [MailRow, string[], string[]][] = [
        [row('checkout', { item: 'Drill', by: 'Sam', client: null, quantity: 3 }), ['checkout: Sam checked out 3x Drill'], ['checkout: Sam hat 3x Drill ausgeliehen']],
        [row('checkout', { item: 'Drill', by: 'Sam', client: null }), ['checkout: Sam checked out 1x Drill'], ['checkout: Sam hat 1x Drill ausgeliehen']],
        [row('checkin', { item: 'Drill', by: 'Sam', quantity: 2 }), ['checkin: Sam returned 2x Drill'], ['checkin: Sam hat 2x Drill zurückgegeben']],
        [row('lost', { item: 'Drill', by: 'Sam', quantity: 1 }), ['lost: 1x Drill marked as lost, last with Sam'], ['lost: 1x Drill als verloren gemeldet, zuletzt bei Sam']],
        [row('checkin', { item: 'Drill', by: 'Sam', quantity: 2, check: 'Returns' }), ['checkin: Sam returned 2x Drill (in check: Returns)'], ['checkin: Sam hat 2x Drill zurückgegeben (in Prüfung: Returns)']],
        [row('lost', { item: 'Drill', by: 'In check: Returns', quantity: 1, check: 'Returns' }), ['lost: 1x Drill marked as lost, last with In check: Returns'],
            ['lost: 1x Drill als verloren gemeldet, zuletzt bei In Prüfung: Returns']],
        [row('batch', { pushes: [{ out: false, item: 'Saw', who: 'Kim', quantity: 1, check: 'Returns' }, { out: false, item: 'Saw', who: 'Kim', quantity: 1 }] }),
            ['checkin: Kim returned 1x Saw (in check: Returns)', 'checkin: Kim returned 1x Saw'], ['checkin: Kim hat 1x Saw zurückgegeben (in Prüfung: Returns)', 'checkin: Kim hat 1x Saw zurückgegeben']],
        [row('lowstock', { itemId: 7, item: 'Tape', available: 1, minimum: 5 }), ['lowstock: Low stock: Tape (1 left, minimum 5)'], ['lowstock: Knapp: Tape (noch 1, Mindestmenge 5)']],
        [row('login', { user: 'alex' }), ['login: alex signed in'], ['login: alex hat sich angemeldet']],
        [row('batch', { pushes: [{ out: true, item: 'Drill', who: 'Sam', quantity: 2 }, { out: false, item: 'Saw', who: 'Kim', quantity: 1 }] }),
            ['checkout: Sam checked out 2x Drill', 'checkin: Kim returned 1x Saw'], ['checkout: Sam hat 2x Drill ausgeliehen', 'checkin: Kim hat 1x Saw zurückgegeben']],
        // A piece is named by its serial number (#10)
        [row('checkin', { item: 'Drill (S/N FXC)', by: 'Sam', quantity: 1, check: 'Returns' }), ['checkin: Sam returned 1x Drill (S/N FXC) (in check: Returns)'],
            ['checkin: Sam hat 1x Drill (S/N FXC) zurückgegeben (in Prüfung: Returns)']],
        [row('lost', { item: 'Drill (S/N FXC)', by: 'Sam', quantity: 1 }), ['lost: 1x Drill (S/N FXC) marked as lost, last with Sam'], ['lost: 1x Drill (S/N FXC) als verloren gemeldet, zuletzt bei Sam']],
        // A part of a machine (#11)
        [row('checkout', { item: 'RAM', by: 'alex', client: null, quantity: 4, machine: 'PC (S/N 1)' }), ['checkout: alex installed 4x RAM in PC (S/N 1)'], ['checkout: alex hat 4x RAM in PC (S/N 1) eingebaut']],
        [row('checkin', { item: 'RAM', by: 'alex', quantity: 2, machine: 'PC (S/N 1)' }), ['checkin: alex took 2x RAM out of PC (S/N 1)'], ['checkin: alex hat 2x RAM aus PC (S/N 1) ausgebaut']],
        [row('checkin', { item: 'RAM', by: 'alex', quantity: 2, check: 'Returns', machine: 'PC (S/N 1)' }), ['checkin: alex took 2x RAM out of PC (S/N 1) (in check: Returns)'],
            ['checkin: alex hat 2x RAM aus PC (S/N 1) ausgebaut (in Prüfung: Returns)']],
        [row('lost', { item: 'RAM', by: 'PC (S/N 1)', quantity: 1, machine: 'PC (S/N 1)' }), ['lost: 1x RAM marked as lost, last installed in PC (S/N 1)'],
            ['lost: 1x RAM als verloren gemeldet, zuletzt eingebaut in PC (S/N 1)']],
        [row('batch', { pushes: [{ out: false, item: 'RAM', who: 'Sam', quantity: 1 }, { out: true, item: 'RAM', who: 'alex', quantity: 1, machine: 'PC (S/N 1)' }, { out: false, item: 'Disk', who: 'alex', quantity: 1, machine: 'PC (S/N 1)' }] }),
            ['checkin: Sam returned 1x RAM', 'checkout: alex installed 1x RAM in PC (S/N 1)', 'checkin: alex took 1x Disk out of PC (S/N 1)'],
            ['checkin: Sam hat 1x RAM zurückgegeben', 'checkout: alex hat 1x RAM in PC (S/N 1) eingebaut', 'checkin: alex hat 1x Disk aus PC (S/N 1) ausgebaut']],
        [row('batch', { pushes: [] }), [], []],
        [row('checkout', { item: null, by: 'Sam\r\nKim\u2028Lee', client: null, quantity: 1 }), ['checkout: Sam Kim Lee checked out 1x '], ['checkout: Sam Kim Lee hat 1x  ausgeliehen']],
        [row('checkout', { item: '{0} {9} }', by: '{1}', client: null, quantity: 1 }), ['checkout: {1} checked out 1x {0} {9} }'], ['checkout: {1} hat 1x {0} {9} } ausgeliehen']],
    ];
    for (const [r, en, de] of cases) assert.deepEqual([said(r), said(r, DE)], [en, de], `${r.Name} ${r.Payload}`);
});

test('a name of more than 200 characters is cut, in the lines and in the summary', () => {
    const [fits, long] = ['ü'.repeat(200), `${'x'.repeat(198)}😀y`];
    assert.deepEqual(said(row('login', { user: fits })), [`login: ${fits} signed in`]);
    assert.deepEqual(said(row('batch', { pushes: [{ out: true, item: long, who: long }] })), [`checkout: ${'x'.repeat(198)}… checked out 1x ${'x'.repeat(198)}…`], 'never half a character');
    const item = { id: 1, name: 'z'.repeat(5_000), date: '2026-12-24' };
    const m = summaryMail(EN, { low: [{ name: item.name, available: 1, minimum: 5 }], maintenance: [item], expired: [], expiring: [], software: [] }, null)!;
    const cut = `${'z'.repeat(199)}…`;
    assert.equal(m.text, `Low stock\n${cut} (1 left, minimum 5)\n\nMaintenance due\n${cut}: Dec 24, 2026`);
});

test('a notice that cannot be read is a bad row', () => {
    for (const r of [row('checkout', 'no json'), row('checkout', '[]'), row('checkout', 'null'), row('checkout', { by: 'Sam' }), row('checkout', { item: 'x', by: 'y', quantity: '3' }),
        row('checkout', { item: 'x', by: 'y', quantity: 1.5 }), row('batch', {}), row('batch', { pushes: [1] }), row('batch', { pushes: [{ item: 'x' }] }),
        row('checkin', { item: 'x', by: 'y', machine: 1 }), row('lowstock', { item: 'x', available: 1, minimum: 2 }), row('renamed', {}), row('checkout', '', { Payload: null })])
        assert.throws(() => noticeLines(r, EN.t), BadRow, `${r.Name} ${r.Payload}`);
});

const low = (item: number, options: Partial<MailRow> = {}): MailRow => row('lowstock', { itemId: item, item: `Item ${item}`, available: 1, minimum: 5 }, options);
const event = (name: string, item: unknown): MailRow => row(name, { item, actor: 'alex' }, { Kind: 'event' });
const walked = (rows: MailRow[], reported: [number, number][], options: { on?: MailEvent[] | null; minimum?: number | null } = {}) => {
    const list = new Map(reported);
    const { lines, low, bad } = walk(rows, list, {
        on: options.on === null ? null : new Set(options.on ?? MAIL_EVENTS), notBefore: 500, t: EN.t, minimum: () => (options.minimum === undefined ? 5 : options.minimum),
    });
    return { items: lines.map((l) => l.item), list: [...list], low: [...low].map(([item, line]) => [item, lines.indexOf(line)]), bad };
};

test('low stock is reported once, and again after the stock was above the minimum, in the order of the rows', () => {
    const restock = (quantity: number, name = 'item.restocked'): MailRow => event(name, { id: 7, name: 'Tape', quantity });
    assert.deepEqual(walked([low(7), low(7), low(8)], []), { items: [7, 8], list: [], low: [[7, 0], [8, 1]], bad: [] }, 'new ones, each once; the plan adds them');
    assert.deepEqual(walked([low(7), low(8)], [[7, 0], [9, 40]]), { items: [8], list: [[7, 0], [9, 40]], low: [[8, 0]], bad: [] }, 'in the list: no line');
    assert.deepEqual(walked([restock(6), low(7)], [[7, 0]]).items, [7], 'restocked above it, used up again');
    assert.deepEqual(walked([restock(6, 'item.updated'), low(7)], [[7, 0]]).items, [7], 'set above it in the item\'s form');
    assert.deepEqual(walked([low(7), restock(9), low(7)], []), { items: [7, 7], list: [], low: [[7, 1]], bad: [] }, 'both within one plan: the second line reports it');
    assert.deepEqual(walked([low(7), restock(9)], []), { items: [7], list: [], low: [], bad: [] }, 'told, but no longer low');
    assert.deepEqual(walked([low(7), restock(5)], []).low, [[7, 0]], 'up to the minimum only: still low');
    assert.deepEqual(walked([restock(5), low(7)], [[7, 0]]).items, [], 'up to the minimum only: still low');
    assert.deepEqual(walked([low(7), restock(9)], [[7, 0]]), { items: [], list: [], low: [], bad: [] });
    assert.deepEqual(walked([event('item.checkout', { id: 7, quantity: 9 }), low(7)], [[7, 0]]).items, [], 'another event says nothing about it');
    assert.deepEqual(walked([event('item.restocked', { id: 7, name: 'Tape' }), low(7)], [[7, 0]]), { items: [], list: [[7, 0]], low: [], bad: [] }, 'a kit\'s restock has no stock in it');
    assert.deepEqual(walked([row('item.updated', 'no json', { Kind: 'event' }), low(7)], [[7, 0]]).items, []);
    assert.deepEqual(walked([restock(1), low(7)], [[7, 0]], { minimum: null }).items, [7], 'an item that is gone');
});

test('switched off, too old or without mail: no line; the list of low items is kept all the same', () => {
    assert.deepEqual(walked([low(7), row('login', { user: 'a' })], [], { on: ['login'] }).items, [null], 'low stock off');
    assert.deepEqual(walked([low(7, { CreatedAt: 499 }), low(8, { CreatedAt: 500 })], []).items, [8], 'too old');
    assert.deepEqual(walked([low(8), row('gone', {}), event('item.restocked', { id: 7, quantity: 9 })], [[7, 0]], { on: null }), { items: [], list: [], low: [], bad: [] });
    const [a, b] = [row('checkout', 'no json'), low(7, { CreatedAt: null })];
    assert.deepEqual(walked([a, low(8), b], []), { items: [8], list: [], low: [[8, 0]], bad: [a.Id, b.Id] }, 'bad rows are passed over');
});

test('before each plan: items no longer low go, sent mails settle, and nobody told means not reported', () => {
    const states: Record<number, MailStates> = {
        10: { rows: 2, sent: 1, open: 1 }, 11: { rows: 2, sent: 0, open: 1 }, 12: { rows: 2, sent: 0, open: 0 }, 13: { rows: 0, sent: 0, open: 0 },
    };
    const list = new Map([[1, 0], [2, 10], [3, 11], [4, 12], [5, 13], [6, 0]]);
    assert.deepEqual([...settle(list, (item) => item !== 6, (mail) => states[mail]!)], [[1, 0], [2, 0], [3, 11], [5, 0]]);
});

test('the stored list: written and read back; anything else in it is dropped', () => {
    assert.deepEqual([...readReported(reportedText(new Map([[7, 0], [8, 41]])))], [[7, 0], [8, 41]]);
    for (const bad of [undefined, '', 'x', '[]', '[1]', 'null', '7', '{"a":1,"7":"x","8":-1,"9":1.5}']) assert.equal(readReported(bad).size, 0, String(bad));
});

test('one line is the subject itself, cut at 120 characters; more are counted', () => {
    assert.equal(eventsMail(EN, ['Sam checked out 1x Drill'], null).subject, 'Sam checked out 1x Drill');
    assert.equal(eventsMail(EN, ['a', 'b'], null).subject, '2 inventory messages');
    assert.equal(eventsMail(DE, ['a', 'b'], null).subject, '2 Meldungen aus dem Inventar');
    assert.equal(eventsMail(EN, ['x'.repeat(120)], null).subject.length, 120);
    const long = eventsMail(EN, [`${'x'.repeat(118)}😀${'y'.repeat(20)}`], null).subject;
    assert.equal(long, `${'x'.repeat(118)}…`, 'never half a character');
    assert.doesNotMatch(eventsMail(EN, ['a\r\nBcc: b@c.test'], null).subject, /[\r\n]/);
});

test('names are encoded in the HTML and stay as they are in the text; at most 200 lines', () => {
    const name = `<b>"Tom" & 'Jerry'</b>`;
    const line = noticeLines(row('checkout', { item: name, by: 'Sam\nx', client: null, quantity: 1 }), EN.t)[0]!.text;
    const m = eventsMail(EN, [line], { link: 'https://store.example.test/Account?a=1&b="' });
    assert.ok(m.html.includes('Sam x checked out 1x &lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;</p>'), m.html);
    assert.ok(!m.html.includes(name) && !/<img/i.test(m.html));
    assert.ok(m.html.includes('href="https://store.example.test/Account?a=1&amp;b=&quot;"'));
    assert.equal(m.text, `Sam x checked out 1x ${name}\n\nMy Account sets which of these mails arrive.\nhttps://store.example.test/Account?a=1&b="`);
    const many = eventsMail(DE, Array.from({ length: 230 }, (_, i) => `Zeile ${i + 1}`), null);
    const lines = many.text.split('\n');
    assert.deepEqual([lines.length, lines[199], lines[200], many.subject], [201, 'Zeile 200', '... und 30 weitere', '230 Meldungen aus dem Inventar']);
    assert.equal(eventsMail(EN, Array(200).fill('a'), null).text.split('\n').length, 200);
});

test('the footer: for users only, with a link only when there is a public address', () => {
    assert.ok(!eventsMail(EN, ['a'], null).html.includes('My Account'));
    const plain = eventsMail(DE, ['a'], { link: null });
    assert.ok(plain.text.endsWith('\n\nUnter „Mein Konto“ lässt sich einstellen, welche dieser E-Mails ankommen.'));
    assert.ok(!plain.html.includes('href'));
    assert.equal(accountLink(' https://store.example.test/ims// '), 'https://store.example.test/ims/Account');
});

test('the summary: only the parts with rows, 100 rows each, dates in the language; nothing to report is no mail', () => {
    const none = { low: [], maintenance: [], expired: [], expiring: [], software: [] };
    assert.equal(summaryMail(EN, none, null), null);
    const item = { id: 1, name: 'Glue <1>', date: '2026-12-24' };
    const m = summaryMail(DE, { ...none, low: [{ name: 'Tape', available: 1, minimum: 5 }], expiring: [item] }, null)!;
    assert.equal(m.subject, 'Zusammenfassung Inventar');
    assert.equal(m.text, 'Knapp\nTape (noch 1, Mindestmenge 5)\n\nLäuft innerhalb von 30 Tagen ab\nGlue <1>: 24. Dez. 2026');
    assert.ok(m.html.includes('Glue &lt;1&gt;: 24. Dez. 2026'));
    const all = summaryMail(EN, { ...none, maintenance: [item], expired: Array(103).fill(item) }, { link: null })!;
    assert.ok(all.text.startsWith('Maintenance due\nGlue <1>: Dec 24, 2026\n\nExpired\n'));
    assert.ok(all.text.includes('\n... and 3 more\n\nMy Account'));
});

function onDb<T>(file: At, fn: (db: Db) => T): T {
    const db = openDb(file, { readOnly: true });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}

test('the settings: defaults without a row, and only what this release writes counts', (t) => {
    const file = notifyDb(t);
    const read = () => onDb(file, (db) => ({ events: [...mailEvents(db)], mode: summaryMode(db), lang: mailLanguage(db), extra: extraAddresses(db), off: [...mailOff(db, 4)] }));
    assert.deepEqual(read(), { events: ['lost', 'lowstock'], mode: 'off', lang: 'en', extra: [], off: [] });
    for (const [key, value] of [['email.notify.checkout', 'true'], ['email.notify.lost', 'false'], ['email.notify.login', 'yes'], ['email.summary.mode', 'weekly'],
        ['email.language', 'de'], ['email.recipients', ' Desk@example.test, desk@EXAMPLE.test,,no address, a@b@c.test ,x@y.test'], ['email.off.4', 'lost, summary,later']] as const)
        setting(file, key, value);
    assert.deepEqual(read(), { events: ['checkout', 'lowstock'], mode: 'weekly', lang: 'de', extra: ['Desk@example.test', 'x@y.test'], off: ['lost', 'summary'] });
    setting(file, 'email.summary.mode', 'hourly');
    setting(file, 'email.language', 'fr');
    assert.deepEqual([read().mode, read().lang], ['off', 'en']);
});

test('one mail per address: an extra address wins, and users who share one get what either wants', (t) => {
    const file = notifyDb(t);
    setting(file, 'email.roles', 'Manager');
    person(file, 6, 1, 'Team@example.test', { off: 'lost,login' });
    person(file, 7, 1, 'team@example.test', { off: 'lost,checkout' });
    person(file, 8, 1, 'desk@example.test', { off: 'lost' });
    person(file, 9, 3, 'staff@example.test');
    setting(file, 'email.recipients', 'DESK@example.test');
    assert.deepEqual(onDb(file, mailRecipients), [
        { target: 'team@example.test', address: 'Team@example.test', user: 6, off: new Set(['lost']) },
        { target: 'desk@example.test', address: 'DESK@example.test', user: null, off: new Set() },
    ]);
});
