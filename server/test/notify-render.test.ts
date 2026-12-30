// What a notification becomes (src/notify/render.ts): every push text against the pushes .NET sent in the contract
// recordings (tests/contract/expected/writes-ntfy.json, #65 step 6a), the list texts restated from the xUnit tests of
// BatchPush that step 6c removed (ScanMoveTests, ScanRequestTests), WebhookEndpoint.Subscribes, and the webhook body
// byte for byte.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    batchBody, batchTitle, BadRow, envelope, isBlank, noticePush, stjTimestamp, subscribes, TEST_DATA, TEST_PUSH, testPush, trimNet, type ItemPush,
    type NoticeSwitches,
} from '../src/notify/render.ts';
import { ntfyPost } from '../src/notify/adapters/ntfy.ts';
import { repositoryTexts } from './texts-helpers.ts';

const ALL: NoticeSwitches = { checkout: true, checkin: true, lost: true, lowstock: true, login: true, software: true };
const NONE: NoticeSwitches = { checkout: false, checkin: false, lost: false, lowstock: false, login: false, software: false };
const expected = (name: string): Record<string, Record<string, unknown>> =>
    JSON.parse(readFileSync(new URL(`../../tests/contract/expected/${name}.json`, import.meta.url), 'utf8')) as Record<string, Record<string, unknown>>;
const by = 'Bob Builder';
const out = (item: string, quantity: number, who = by): ItemPush => ({ out: true, item, who, quantity });

test('every push .NET sent in the contract recordings, from the payloads .NET will queue', () => {
    const recorded = expected('writes-ntfy');
    const cases: [string, string, unknown][] = [
        ['ntfy-checkout|staff|en', 'checkout', { item: 'N Drill', by, client: null }],
        ['ntfy-checkin|staff|de', 'checkin', { item: 'N Level', by }],
        ['ntfy-lost|manager|en', 'lost', { item: 'N Radio', by }],
        ['ntfy-consume-low|staff|en', 'lowstock', { itemId: 90, item: 'N Glue', available: 3, minimum: 4 }],
        ['ntfy-kit-checkout|staff|en', 'checkout', { item: 'N Site Kit', by, client: null }],
        ['ntfy-kit-checkin|staff|en', 'checkin', { item: 'N Return Kit', by }],
        ['ntfy-scan-three|staff|en', 'batch', { pushes: [out('N Scan Saw', 2), out('N Scan Lamp', 1), out('N Scan Meter', 1)] }],
        ['ntfy-scan-single|staff|en', 'batch', { pushes: [out('N Scan Single', 1)] }],
        ['ntfy-login|anonymous|en', 'login', { user: 'Page ntfyLogin' }],
    ];
    assert.equal(cases.length + 1, Object.keys(recorded).length, 'every recorded case');
    for (const [key, name, payload] of cases) {
        const [push] = recorded[key]!['pushes'] as Record<string, unknown>[];
        assert.deepEqual(noticePush(name, payload, ALL), { title: push!['title'], body: push!['body'], tags: push!['tags'], priority: push!['priority'] }, key);
    }
    const [test] = recorded['ntfy-test|admin|en']!['pushes'] as Record<string, unknown>[];
    assert.deepEqual(TEST_PUSH, { title: test!['title'], body: test!['body'], tags: test!['tags'], priority: test!['priority'] });
});

test('the texts of NtfyService, the client of a checkout, and nothing when a switch is off', () => {
    assert.deepEqual(noticePush('checkout', { item: 'Drill', by: 'Anna', client: 'ACME' }, ALL),
        { title: 'Item Checked Out', body: 'Anna (ACME) checked out Drill', tags: 'arrow_up', priority: 'default' });
    assert.deepEqual(noticePush('lowstock', { itemId: 1, item: 'Glue', available: -2, minimum: 0 }, ALL)?.body, 'Glue is low: -2 available (min 0)');
    assert.deepEqual(noticePush('checkin', { item: null, by: 'Anna' }, ALL)?.body, 'Anna returned ', 'null is empty, as in C#');
    for (const [name, payload] of [['checkout', { item: 'a', by: 'b', client: null }], ['checkin', { item: 'a', by: 'b' }],
        ['lost', { item: 'a', by: 'b' }], ['lowstock', { itemId: 1, item: 'a', available: 1, minimum: 2 }], ['login', { user: 'u' }],
        ['batch', { pushes: [out('a', 1), out('b', 2)] }]] as const)
        assert.equal(noticePush(name, payload, NONE), null, name);
    // A piece is named by its serial number, in a list too: two pieces are two lines, never "2x" (#10)
    const [a, b] = ['Drill (S/N A)', 'Drill (S/N B)'] as const;
    assert.deepEqual([noticePush('checkout', { item: a, by: 'Anna', client: null, quantity: 1 }, ALL)?.body, noticePush('checkin', { item: a, by: 'Anna', quantity: 1 }, ALL)?.body,
        noticePush('lost', { item: a, by: 'Anna', quantity: 1 }, ALL)?.body, noticePush('batch', { pushes: [out(a, 1, 'Anna'), out(b, 1, 'Anna'), out('Drill', 1, 'Anna')] }, ALL)?.body],
    ['Anna checked out Drill (S/N A)', 'Anna returned Drill (S/N A)', 'Drill (S/N A) (last with Anna) marked as lost', 'Anna checked out 1x Drill (S/N A)\nAnna checked out 1x Drill (S/N B)\nAnna checked out 1x Drill']);
    // A list keeps only the kinds that are switched on
    const mixed = { pushes: [out('Saw', 2), { out: false, item: 'Lamp', who: 'Ben', quantity: 1 }, { out: false, item: 'Meter', who: 'Ben', quantity: 3 }] };
    assert.deepEqual(noticePush('batch', mixed, { ...ALL, checkout: false }),
        { title: '4 Items Returned', body: 'Ben returned 1x Lamp\nBen returned 3x Meter', tags: 'white_check_mark', priority: 'low' });
    assert.deepEqual(noticePush('batch', mixed, { ...ALL, checkin: false }), { title: 'Item Checked Out', body: 'Bob Builder checked out Saw', tags: 'arrow_up', priority: 'default' });
    assert.deepEqual(noticePush('batch', mixed, ALL)?.priority, 'default');
    assert.deepEqual(noticePush('batch', mixed, ALL)?.tags, 'arrows_counterclockwise');
});

test('parts of machines (#11): installed, taken out, also into check, and lost; a list of only such rows has titles of its own', () => {
    const machine = 'Laptop T14 (S/N 5CG123)', item = 'RAM 8 GB', anna = 'anna';
    const [inn, back] = [{ title: 'Item Installed', body: `anna installed RAM 8 GB in ${machine}`, tags: 'arrow_up', priority: 'default' },
        { title: 'Item Taken Out', body: `anna took RAM 8 GB out of ${machine}`, tags: 'white_check_mark', priority: 'low' }];
    assert.deepEqual(noticePush('checkout', { item, by: anna, client: null, quantity: 4, machine }, ALL), inn);
    assert.deepEqual(noticePush('checkin', { item, by: anna, quantity: 4, machine }, ALL), back);
    assert.deepEqual(noticePush('checkin', { item, by: anna, quantity: 4, check: 'Returns', machine }, ALL), { ...back, body: `${back.body} (in check: Returns)` });
    assert.deepEqual(noticePush('lost', { item, by: machine, quantity: 1, machine }, ALL),
        { title: 'Item Marked Lost', body: `RAM 8 GB (last installed in ${machine}) marked as lost`, tags: 'x', priority: 'high' });
    const put: ItemPush = { out: true, item, who: anna, quantity: 4, machine }, took: ItemPush = { ...put, out: false, quantity: 2 }, disk = { ...put, item: 'Disk', quantity: 1 };
    const said = (pushes: readonly ItemPush[], on = ALL): unknown[] => {
        const push = noticePush('batch', { pushes }, on);
        return [push?.title, push?.body, push?.tags, push?.priority];
    };
    assert.deepEqual(noticePush('batch', { pushes: [put] }, ALL), inn);
    assert.deepEqual(noticePush('batch', { pushes: [took] }, ALL), back);
    assert.deepEqual(said([put, disk, put]), ['9 Parts Installed', `anna installed 8x RAM 8 GB in ${machine}\nanna installed 1x Disk in ${machine}`, 'arrow_up', 'default']);
    assert.deepEqual(said([took, { ...took, machine: 'PC (S/N 1)' }, { ...took, check: 'Returns' }]), ['6 Parts Taken Out',
        `anna took 2x RAM 8 GB out of ${machine}\nanna took 2x RAM 8 GB out of PC (S/N 1)\nanna took 2x RAM 8 GB out of ${machine} (in check: Returns)`, 'white_check_mark', 'low']);
    assert.deepEqual(said([took, put]), ['6 Parts Installed or Taken Out', `anna took 2x RAM 8 GB out of ${machine}\nanna installed 4x RAM 8 GB in ${machine}`, 'arrows_counterclockwise', 'default']);
    // With a loan in the list the titles are those of every list
    assert.deepEqual(said([put, out('Saw', 1)]).slice(0, 2), ['5 Items Checked Out', `anna installed 4x RAM 8 GB in ${machine}\nBob Builder checked out 1x Saw`]);
    assert.equal(said([{ out: false, item, who: 'Sam', quantity: 4 }, put])[0], '8 Items Checked Out or Returned');
    // The switches are those of check-out and check-in; what is left decides about the title
    assert.deepEqual(said([took, put], { ...ALL, checkout: false }), Object.values(back));
    assert.deepEqual(said([{ out: false, item, who: 'Sam', quantity: 4 }, put, disk], { ...ALL, checkin: false })[0], '5 Parts Installed');
    for (const [name, payload] of [['checkout', { item, by: anna, client: null, machine }], ['checkin', { item, by: anna, machine }], ['lost', { item, by: anna, machine }], ['batch', { pushes: [put, took] }]] as const) {
        assert.equal(noticePush(name, payload, NONE), null, name);
        const wrong = name === 'batch' ? { pushes: [{ ...put, machine: 7 }] } : { ...payload, machine: 7 };
        assert.throws(() => noticePush(name, wrong, ALL), BadRow, name);
    }
});

test('software and licences (#459): the lines as they were planned, cut below what ntfy takes, the others counted', () => {
    const lines = (n: number): string[] => Array.from({ length: n }, (_, i) => `Program ${String(i + 1).padStart(3, '0')} \u{1F600} expires on Dec 31, 2026`);
    assert.deepEqual(noticePush('software', { lines: lines(2), count: 2 }, ALL), { title: 'Software or licence due', body: lines(2).join('\n'), tags: 'calendar', priority: 'default' });
    assert.equal(noticePush('software', { lines: lines(2), count: 2 }, { ...ALL, software: false }), null);
    for (const count of [200, 1_234]) {
        const body = noticePush('software', { lines: lines(200), count }, ALL)!.body, shown = body.split('\n').slice(0, -1);
        assert.ok(Buffer.byteLength(body) <= 4_000 && Buffer.byteLength(body) > 3_900, String(Buffer.byteLength(body)));
        assert.deepEqual([shown, body.split('\n').at(-1)], [lines(shown.length), `…and ${count - shown.length} more`]);
    }
});

test('in German: every title and body, tags and priority as in English', () => {
    const de = repositoryTexts().translator('de'), machine = 'Laptop (S/N 5)', titles = new Set<string>();
    const says = (name: string, payload: unknown, title: string, body: string): void => {
        const push = noticePush(name, payload, ALL, de), english = noticePush(name, payload, ALL);
        assert.deepEqual([push?.title, push?.body, push?.tags, push?.priority], [title, body, english?.tags, english?.priority]);
        titles.add(title);
    };
    says('checkout', { item: 'Säge', by: 'Anna', client: null }, 'Artikel ausgeliehen', 'Anna hat Säge ausgeliehen');
    says('checkout', { item: 'Säge', by: 'Anna', client: 'ACME' }, 'Artikel ausgeliehen', 'Anna (ACME) hat Säge ausgeliehen');
    says('checkin', { item: 'Säge', by: 'Anna' }, 'Artikel zurückgegeben', 'Anna hat Säge zurückgegeben');
    says('checkin', { item: 'Säge', by: 'Anna', check: 'Rücklauf' }, 'Artikel zurückgegeben', 'Anna hat Säge zurückgegeben (in Prüfung: Rücklauf)');
    says('checkout', { item: 'RAM', by: 'Anna', client: null, machine }, 'Artikel eingebaut', 'Anna hat RAM in Laptop (S/N 5) eingebaut');
    says('checkin', { item: 'RAM', by: 'Anna', machine }, 'Artikel ausgebaut', 'Anna hat RAM aus Laptop (S/N 5) ausgebaut');
    says('checkin', { item: 'RAM', by: 'Anna', machine, check: 'Rücklauf' }, 'Artikel ausgebaut', 'Anna hat RAM aus Laptop (S/N 5) ausgebaut (in Prüfung: Rücklauf)');
    says('lost', { item: 'Säge', by: 'Anna' }, 'Artikel als verloren gemeldet', 'Säge als verloren gemeldet, zuletzt bei Anna');
    says('lost', { item: 'RAM', by: machine, machine }, 'Artikel als verloren gemeldet', 'RAM als verloren gemeldet, zuletzt eingebaut in Laptop (S/N 5)');
    says('lost', { item: 'Säge', by: 'In check: Rücklauf', check: 'Rücklauf' }, 'Artikel als verloren gemeldet', 'Säge als verloren gemeldet, zuletzt in Prüfung: Rücklauf');
    says('lowstock', { itemId: 1, item: 'Leim', available: 2, minimum: 4 }, 'Bestand wird knapp', 'Knapp: Leim (noch 2, Mindestmenge 4)');
    says('login', { user: 'anna' }, 'Anmeldung', 'anna hat sich angemeldet');
    says('software', { lines: ['Debian 13 läuft am 31. Dez. 2026 ab'], count: 3 }, 'Software oder Lizenz fällig', 'Debian 13 läuft am 31. Dez. 2026 ab\n…und 2 weitere');
    const saw = out('Säge', 2, 'Anna'), back: ItemPush = { ...saw, out: false }, put: ItemPush = { ...saw, item: 'RAM', machine }, took: ItemPush = { ...put, out: false };
    says('batch', { pushes: [saw, out('Leim', 1, 'Anna')] }, '3 Artikel ausgeliehen', 'Anna hat 2x Säge ausgeliehen\nAnna hat 1x Leim ausgeliehen');
    says('batch', { pushes: [back, { ...back, item: 'Leim', check: 'Rücklauf' }] }, '4 Artikel zurückgegeben', 'Anna hat 2x Säge zurückgegeben\nAnna hat 2x Leim zurückgegeben (in Prüfung: Rücklauf)');
    says('batch', { pushes: [saw, back] }, '4 Artikel ausgeliehen oder zurückgegeben', 'Anna hat 2x Säge ausgeliehen\nAnna hat 2x Säge zurückgegeben');
    says('batch', { pushes: [put, put] }, '4 Teile eingebaut', 'Anna hat 4x RAM in Laptop (S/N 5) eingebaut');
    says('batch', { pushes: [took, { ...took, check: 'Rücklauf' }] }, '4 Teile ausgebaut', 'Anna hat 2x RAM aus Laptop (S/N 5) ausgebaut\nAnna hat 2x RAM aus Laptop (S/N 5) ausgebaut (in Prüfung: Rücklauf)');
    says('batch', { pushes: [put, took] }, '4 Teile eingebaut oder ausgebaut', 'Anna hat 2x RAM in Laptop (S/N 5) eingebaut\nAnna hat 2x RAM aus Laptop (S/N 5) ausgebaut');
    assert.match(batchBody([out('A'.repeat(50), 1), out('B', 1), out('C', 1)], 110, de), /\n…und 2 weitere$/);
    assert.deepEqual([testPush(de).title, testPush(de).body, testPush(de).tags], ['Testnachricht', 'Das ist eine Testnachricht von ItemLogistics.', TEST_PUSH.tags]);
    // One encoded word holds 75 characters (RFC 2047)
    for (const title of [...titles, testPush(de).title, ...[...titles].map((text) => text.replace(/\d+/, '99999'))]) {
        const header = ntfyPost({ server: 'http://127.0.0.1', topic: 'a', token: null, on: ALL, language: 'de' }, { ...TEST_PUSH, title }, 1).headers['Title']!;
        assert.ok(header.length <= 75 && /^[ -~]+$/.test(header), `${title}: ${header.length}`);
        assert.equal(header.startsWith('=?') ? Buffer.from(/^=\?UTF-8\?B\?([^?]*)\?=$/.exec(header)![1]!, 'base64').toString() : header, title);
    }
});

test('a payload of the wrong shape or an unknown name is a bad row', () => {
    for (const [name, payload] of [['checkout', []], ['checkout', null], ['checkout', { item: 1, by: 'b', client: null }],
        ['checkout', { item: 'a', by: 'b', client: 7 }], ['lowstock', { item: 'a', available: '1', minimum: 2 }],
        ['lowstock', { item: 'a', available: 1.5, minimum: 2 }], ['batch', { pushes: 'x' }], ['batch', { pushes: [{ out: 1, item: 'a', who: 'b', quantity: 1 }] }],
        ['nothing', {}], ['login', { user: false }], ['software', { lines: 'x', count: 1 }], ['software', { lines: [1], count: 1 }], ['software', { lines: ['a'] }]] as const)
        assert.throws(() => noticePush(name, payload, ALL), BadRow, `${name} ${JSON.stringify(payload)}`);
});

// ScanMoveTests.ThePushOfABatch_HasOneLinePerItemAndPerson_AndStaysBelowNtfysLimit
test('a list: one line per item and person, below ntfy\'s limit, "…and N more", nothing cut at the limit', () => {
    const pushes = [...Array.from({ length: 18 }, () => out('Drill', 1, 'Anna')), out('Drill', 2, 'Ben'), { out: false, item: 'Drill', who: 'Anna', quantity: 3 }];
    assert.equal(batchBody(pushes), 'Anna checked out 18x Drill\nBen checked out 2x Drill\nAnna returned 3x Drill');

    const many = Array.from({ length: 200 }, (_, i) => out(`Cordless screwdriver set number ${i + 1} with case`, 1, 'Müller Gebäudetechnik GmbH'));
    const body = batchBody(many);
    const lines = body.split('\n');
    assert.ok(Buffer.byteLength(body) <= 4096, `${Buffer.byteLength(body)} bytes`);
    assert.ok(Buffer.byteLength(body) <= 4000, 'below the 4000 bytes of BatchPush.MaxBytes');
    assert.equal(lines.at(-1), `…and ${200 - (lines.length - 1)} more`);
    assert.equal(lines[0], 'Müller Gebäudetechnik GmbH checked out 1x Cordless screwdriver set number 1 with case');

    // Right at the limit, nothing is cut (the limit in UTF-16 units of the uncut text plus 30, as the C# test has it)
    const exact = batchBody(many.slice(0, 3), batchBody(many.slice(0, 3), Number.MAX_SAFE_INTEGER).length + 30);
    assert.equal(exact.split('\n').length, 3);
    // One byte less than the uncut text: the last line gives way to the note
    const three = batchBody(many.slice(0, 3), Number.MAX_SAFE_INTEGER);
    assert.equal(batchBody(many.slice(0, 3), Buffer.byteLength(three)), three);
    assert.match(batchBody(many.slice(0, 3), Buffer.byteLength(three) - 1), /\n…and 1 more$/);
});

// ScanRequestTests.TheTitleOfABatchPush_CountsPieces_LikeItsLines
test('the title of a list counts pieces', () => {
    assert.deepEqual(batchTitle([out('Cable tester', 2, 'Grp'), out('Laptop', 2, 'Grp')]), { title: '4 Items Checked Out', tags: 'arrow_up' });
    assert.equal(batchTitle([out('Drill', 1, 'Anna'), { out: false, item: 'Saw', who: 'Ben', quantity: 2 }]).title, '3 Items Checked Out or Returned');
    assert.equal(batchTitle([{ out: false, item: 'Saw', who: 'Ben', quantity: 5 }, { out: false, item: 'Saw', who: 'Cem', quantity: 0 }]).title, '5 Items Returned');
});

test('subscribes as WebhookEndpoint.Subscribes', () => {
    for (const events of ['all', 'ALL', 'All']) assert.ok(subscribes(events, 'item.checkin'), events);
    assert.ok(subscribes('item.checkout, item.checkin', 'item.checkin'));
    assert.ok(subscribes(' ITEM.CHECKIN ,,', 'item.checkin'), 'case and spaces ignored, empty entries left out');
    assert.ok(subscribes('item.checkout,\u00a0item.checkin\u0085', 'item.checkin'), '.NET white space');
    assert.ok(!subscribes(' all', 'item.checkin'), '" all" is a list of one name');
    assert.ok(subscribes(' all', 'all'));
    assert.ok(!subscribes('item.checkout,all', 'item.checkin'), 'all inside a list is a name');
    assert.ok(!subscribes('', 'item.checkin'));
    assert.ok(!subscribes('item.checkout', 'item.checkouts'));
    assert.ok(!subscribes('\ufeffitem.checkin', 'item.checkin'), 'U+FEFF is no white space in .NET');
    assert.equal(trimNet('\u2028 a b\t\u3000'), 'a b');
    assert.ok(isBlank(null) && isBlank(' \u00a0\u0085') && !isBlank('\ufeff') && !isBlank('x'));
});

test('the timestamp as System.Text.Json writes a UTC DateTime: 0, 3 and 7 digits of fraction', () => {
    assert.equal(stjTimestamp(Date.UTC(2026, 11, 19, 9, 5, 7)), '2026-12-19T09:05:07Z');
    assert.equal(stjTimestamp(Date.UTC(2026, 11, 19, 9, 5, 7, 123)), '2026-12-19T09:05:07.123Z');
    assert.equal(stjTimestamp(Date.UTC(2026, 11, 19, 9, 5, 7, 120)), '2026-12-19T09:05:07.12Z');
    assert.equal(stjTimestamp(Date.UTC(2026, 11, 19, 9, 5, 7, 100)), '2026-12-19T09:05:07.1Z');
    assert.equal(stjTimestamp(Date.UTC(2026, 11, 19, 9, 5, 7, 123), 4567), '2026-12-19T09:05:07.1234567Z');
    assert.equal(stjTimestamp(Date.UTC(2026, 11, 19, 9, 5, 7, 0), 10), '2026-12-19T09:05:07.000001Z');
    // The form the contract checks (lib/receiver.mjs, timestampForm)
    for (const ms of [0, 1, 999, 1_700_000_000_123]) assert.match(stjTimestamp(ms), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,7})?Z$/);
});

test('the webhook body byte for byte, with the payload text as it was written', () => {
    const at = Date.UTC(2026, 11, 19, 9, 5, 7, 250);
    const data = '{"item":{"id":100,"name":"N Hook \\u0026 Drill","sku":null,"quantity":2},"actor":"c-staff","quantity":1}';
    assert.equal(envelope('item.checkout', at, data),
        '{"event":"item.checkout","timestamp":"2026-12-19T09:05:07.25Z","data":{"item":{"id":100,"name":"N Hook \\u0026 Drill","sku":null,"quantity":2},"actor":"c-staff","quantity":1}}');
    assert.equal(envelope('a<b"', at, '{}'), '{"event":"a\\u003Cb\\u0022","timestamp":"2026-12-19T09:05:07.25Z","data":{}}', 'the default encoder');

    // Against the recordings of .NET's deliveries: the same members in the same order, the same data
    for (const [file, key, name] of [['writes-webhooks', 'webhook-test|admin|en', 'test'], ['writes-notify', 'notify-checkout|staff|en', 'item.checkout'],
        ['writes-webhooks', 'webhook-consume|staff|en', 'item.consumed']] as const) {
        const [delivery] = expected(file)[key]!['deliveries'] as Record<string, unknown>[];
        const want = delivery!['body'] as Record<string, unknown>;
        const text = envelope(name, at, name === 'test' ? TEST_DATA : JSON.stringify(want['data']));
        const got = JSON.parse(text) as Record<string, unknown>;
        assert.deepEqual(Object.keys(got), ['event', 'timestamp', 'data'], key);
        assert.deepEqual({ ...got, timestamp: '<ts>' }, want, key);
        assert.equal(delivery!['timestampForm'], true);
    }
});
