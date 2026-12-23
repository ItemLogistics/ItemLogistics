// The webhook endpoints of the Settings page in Node (src/notify/endpoints.ts, #65 step 6d): the list, the create with
// its body binding and address rules, and the delete, answered as the .NET handlers answered them (the records of
// tests/contract/expected), behind the key and the Admin role the .NET app forwards; a body the client cuts off, and a
// delete during a send.
import { serve } from '@hono/node-server';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { finish, TARGETS } from '../src/db/notify-queue.ts';
import { openDb } from '../src/db/sqlite.ts';
import { apiDate } from '../src/lib/answers.ts';
import { isJsonType } from '../src/lib/json-body.ts';
import { maxLeaseMs } from '../src/notify/rules.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { newKey } from './helpers.ts';
import {
    addEndpoint, deliveries, fact, harness, MINUTE, notify, notifyDb, NOW, rows, SECOND, setting, sql, type LogLine, until,
} from './notify-helpers.ts';
import { contractRecords, repositoryTexts } from './texts-helpers.ts';

const KEY = newKey();
const JSON_TYPE = 'application/json; charset=utf-8';

interface Call {
    readonly method?: 'GET' | 'POST';
    readonly roles?: string;
    readonly culture?: string;
    readonly body?: string | Uint8Array;
    readonly type?: string | null;
    readonly key?: string | null;
    readonly headers?: Record<string, string>;
}

function app(file: string | null) {
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const ctx: NotifyContext | null = file === null ? null : { file, second: SECOND, outbound: 'loopback', now: () => NOW, log };
    const hono = createApp(KEY, repositoryTexts(), log, { notify: ctx });
    const call = (path: string, options: Call = {}) => {
        const headers: Record<string, string> = { 'X-Internal-Roles': options.roles ?? 'Admin', 'X-Internal-Culture': options.culture ?? 'en',
            ...options.headers };
        if (options.key !== null) headers['X-Internal-Key'] = options.key ?? KEY;
        const method = options.method ?? 'POST';
        if (method === 'POST' && options.type !== null) headers['Content-Type'] = options.type ?? 'application/json';
        return hono.request(path, { method, headers, body: method === 'GET' ? undefined : (options.body ?? '') });
    };
    const create = (body: unknown, options: Call = {}) =>
        call('/api/webhooks', { ...options, body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body) });
    const list = (options: Call = {}) => call('/api/webhooks', { ...options, method: 'GET' });
    return { call, create, list, lines, hono };
}

/** Status, content type and body text, as the contract compares them. */
const answer = async (res: Response): Promise<[number, string | null, string]> => [res.status, res.headers.get('content-type'), await res.text()];
const endpoints = (file: string) => rows(file, 'SELECT * FROM WebhookEndpoints ORDER BY Id');

test('the three routes need the key and the Admin role; without a database 503; a non-integer id matches nothing', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    const { call } = app(file);
    const routes: [string, 'GET' | 'POST', string][] = [['/api/webhooks', 'GET', ''], ['/api/webhooks', 'POST', '{"url":"https://a.test/"}'],
        ['/api/webhooks/2/delete', 'POST', '']];
    for (const [path, method, body] of routes) {
        assert.equal((await call(path, { method, body, key: null })).status, 401, path);
        assert.equal((await call(path, { method, body, key: 'wrong' })).status, 401, path);
        for (const roles of ['', 'Staff', 'Manager,Staff', 'admin', 'Viewer'])
            assert.deepEqual(await answer(await call(path, { method, body, roles })), [403, null, ''], `${method} ${path} ${roles}`);
        assert.equal((await call(path, { method, body, roles: 'Manager,Admin' })).status, 200, `${method} ${path}`);
        assert.equal((await app(null).call(path, { method, body })).status, 503, path);
    }
    for (const bad of ['abc', '1.5', '99999999999', '0x1']) assert.equal((await call(`/api/webhooks/${bad}/delete`)).status, 404, bad);
    assert.equal(endpoints(file).length, 1, 'only the create of Manager,Admin');
});

test('module off: 404 without a body for each route, nothing written; a body that does not bind fails first', async (t) => {
    const file = notifyDb(t);
    const id = addEndpoint(file, 'https://hooks.example.test/inventory');
    const { list, create, call } = app(file);
    for (const off of [null, 'false', 'TRUE']) {
        if (off === null) sql(file, "DELETE FROM AppSettings WHERE Key = 'module.webhooks.enabled'");
        else setting(file, 'module.webhooks.enabled', off);
        assert.deepEqual(await answer(await list()), [404, null, ''], `list ${off}`);
        for (const body of [{}, { url: 'https://a.test/' }, { url: 'ftp://a.test/' }]) assert.deepEqual(await answer(await create(body)), [404, null, ''], `create ${off}`);
        assert.deepEqual(await answer(await call(`/api/webhooks/${id}/delete`)), [404, null, ''], `delete ${off}`);
    }
    assert.equal((await create('{"url":5}')).status, 400, 'as the minimal API bound the body before the handler');
    assert.equal((await create('{}', { type: 'text/plain' })).status, 415);
    assert.equal(endpoints(file).length, 1);
});

test('list: every endpoint by id, the dates of the API, signed, never the secret; the record of the contract', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    const { list } = app(file);
    assert.deepEqual(await answer(await list()), [200, JSON_TYPE, '[]']);
    // The seeded row of the contract (seed-contract.mjs): signed, off, never sent
    sql(file, `INSERT INTO WebhookEndpoints (Id, Url, Events, Secret, Enabled, CreatedAt) VALUES (1, 'https://hooks.example.test/inventory', 'all',
        'seeded-secret', 0, '2026-01-01 00:00:00')`);
    const recorded = contractRecords('api-modules')['webhooks|admin|en']!;
    const [status, type, text] = await answer(await list({ culture: 'de' }));
    assert.deepEqual([status, type, JSON.parse(text)], [recorded.status, JSON_TYPE, recorded.body]);
    assert.equal(text, '[{"id":1,"url":"https://hooks.example.test/inventory","events":"all","enabled":false,"lastStatus":null,"lastSentAt":null,"signed":true}]');

    const sent = [['2026-12-15 12:00:00', '2026-12-15T12:00:00.000Z'], ['2026-12-15 12:00:00.1234567', '2026-12-15T12:00:00.123Z'],
        ['2026-12-15 23:59:59.9999999', '2026-12-15T23:59:59.999Z'], ['2026-12-15T08:30:05.5', '2026-12-15T08:30:05.500Z']];
    for (const [i, [stored]] of sent.entries())
        sql(file, `INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt, LastStatus, LastSentAt) VALUES (?, ?, ?, 1,
            '2026-01-01 00:00:00', ?, ?)`, `http://127.0.0.1:9/<h\u00e4ok>&${i}`, ' item.checkout ', i === 0 ? ' \u0085 ' : i === 1 ? null : 's', i === 3 ? 'error' : '200', stored!);
    const body = await (await list()).text();
    assert.ok(!body.includes('seeded-secret'), 'no secret');
    assert.match(body, /"url":"http:\/\/127\.0\.0\.1:9\/<häok>&0"/, 'the relaxed encoder of the minimal API');
    const got = JSON.parse(body) as Record<string, unknown>[];
    assert.deepEqual(got.slice(1).map((r) => [r['id'], r['events'], r['enabled'], r['lastStatus'], r['lastSentAt'], r['signed']]),
        sent.map(([, api], i) => [i + 2, ' item.checkout ', true, i === 3 ? 'error' : '200', api, i >= 2]));
    assert.deepEqual([apiDate(null), apiDate('2026-12-15 12:00:00Z'), apiDate('2026-12-15T12:00:00.000+01:00')],
        [null, '2026-12-15T12:00:00.000Z', '2026-12-15T11:00:00.000Z']);
    assert.throws(() => apiDate('yesterday'));
});

test('create: the recorded refusals in the visitor\'s language; the insert as EF made it; {success, id}', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    const { create } = app(file);
    const records = contractRecords('unsafe-modules');
    const cases: [string, unknown][] = [['webhook-create-empty', {}], ['webhook-create-no-scheme', { url: 'hooks.example.test/inventory' }],
        ['webhook-create-path', { url: '/hooks/inventory' }], ['webhook-create-ftp', { url: 'ftp://hooks.example.test/inventory' }]];
    for (const [name, body] of cases) {
        for (const culture of ['en', 'de']) {
            const recorded = records[`${name}|admin|${culture}`]!;
            const [status, type, text] = await answer(await create(body, { culture }));
            assert.deepEqual([status, type, JSON.parse(text)], [recorded.status, JSON_TYPE, recorded.body], `${name} ${culture}`);
        }
    }
    assert.deepEqual(await answer(await create({ url: null }, { culture: 'de' })), [400, JSON_TYPE, '{"error":"Eine gültige, vollständige URL ist erforderlich."}']);
    assert.equal(endpoints(file).length, 0);

    assert.deepEqual(await answer(await create({ url: ' \u0085https://hooks.example.test/a\u00a0', events: '  ', secret: '\u2003' })),
        [200, JSON_TYPE, '{"success":true,"id":1}']);
    assert.deepEqual(await answer(await create({ URL: 'http://127.0.0.1:8080/b', Events: ' item.checkout,item.lowstock ', SECRET: ' s3cret ' })),
        [200, JSON_TYPE, '{"success":true,"id":2}']);
    assert.deepEqual(await answer(await create({ url: 'HTTPS://EXAMPLE.TEST/c', events: null })), [200, JSON_TYPE, '{"success":true,"id":3}']);
    assert.deepEqual(endpoints(file), [
        { Id: 1, Url: 'https://hooks.example.test/a', Events: 'all', Secret: null, Enabled: 1, CreatedAt: '2026-12-15 12:00:00', LastStatus: null, LastSentAt: null },
        { Id: 2, Url: 'http://127.0.0.1:8080/b', Events: 'item.checkout,item.lowstock', Secret: 's3cret', Enabled: 1, CreatedAt: '2026-12-15 12:00:00', LastStatus: null, LastSentAt: null },
        { Id: 3, Url: 'HTTPS://EXAMPLE.TEST/c', Events: 'all', Secret: null, Enabled: 1, CreatedAt: '2026-12-15 12:00:00', LastStatus: null, LastSentAt: null },
    ]);
    // AUTOINCREMENT, as EF made the table: an id is not used twice
    sql(file, 'DELETE FROM WebhookEndpoints WHERE Id = 3');
    assert.equal(await (await create({ url: 'https://example.test/d' })).text(), '{"success":true,"id":4}');
});

test('create: the body is bound as the minimal API bound WebhookInput (checked against .NET 11)', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    const { create, lines } = app(file);
    // A content type that is not JSON, or that MediaTypeHeaderValue cannot parse: 415, empty
    for (const type of [null, 'text/plain', 'application/x-www-form-urlencoded', 'application/jsonx', 'json', 'application/json/x',
        'application/json; ;', 'application/json, text/plain', 'application/json; charset=utf 8'])
        assert.deepEqual(await answer(await create({ url: 'https://a.test/' }, { type })), [415, null, ''], String(type));
    for (const type of ['application/json; charset=utf-8', 'APPLICATION/JSON', 'application/problem+json', 'text/x+json ; q=1', 'application / json;',
        'application/json; charset=UTF-8; charset=bogus'])
        assert.equal((await create({ url: 'https://a.test/' }, { type })).status, 200, type);
    assert.deepEqual([isJsonType(undefined), isJsonType(' application/json '), isJsonType('application/json+x')], [false, true, false]);
    // Without a body (the forwarder sends Content-Length: 0 when Kestrel saw none) the JSON check was skipped: 400, any type
    for (const type of [null, 'text/plain', 'application/json'])
        assert.deepEqual(await answer(await create('', { type, headers: { 'Content-Length': '0' } })), [400, null, ''], `no body, ${type}`);

    const nest = (n: number): string => `${'['.repeat(n)}${']'.repeat(n)}`;
    const bytes = (...parts: (string | number[])[]): Uint8Array =>
        Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'utf8')] : p)));
    // Does not bind: 400, empty
    for (const body of ['', '   ', 'null', '[]', '"x"', '5', '{"url":5}', '{"events":5}', '{"secret":true}', '{"url":["a"]}', '{"url":{}}',
        '{"url":"\\ud800"}', '{"url":"a",}', '{/*c*/"url":"a"}', '{"url":"a"} x', '{"url":"a"}{}', '{"x":NaN}', '{"x":01}', '{"x":1.}',
        '{"url":"\t"}', '{"x":tru}', `{"x":${nest(64)}}`, '{"url":5,"url":"https://a.test/"}', bytes('{"url":"', [0xc3], '"}'),
        bytes('{"url":"https://a.test/', [0xed, 0xa0, 0x80], '"}'), bytes('{"url":"', [0xff], '","url":"https://a.test/"}')])
        assert.deepEqual(await answer(await create(body)), [400, null, ''], String(body).slice(0, 60));
    // Binds: the fields ignoring case, the last of a name counting, the rest skipped (even when .NET would not read it)
    const binds: [string | Uint8Array, string][] = [
        ['\ufeff{"url":"https://bom.test/"}', 'https://bom.test/'],
        ['{"URL":"https://case.test/"}', 'https://case.test/'],
        ['{"url":"https://a.test/","URL":"https://b.test/","url":"https://last.test/"}', 'https://last.test/'],
        ['{"ur\\u006c":"https://escaped.test/"}', 'https://escaped.test/'],
        [`{"x":${nest(63)},"url":"https://deep.test/"}`, 'https://deep.test/'],
        ['{"x":"\\ud800","x2":1e400,"x3":-0,"url":"https://skipped.test/"} ', 'https://skipped.test/'],
        [bytes('{"x":"', [0xff], '","url":"https://bytes.test/"}'), 'https://bytes.test/'],
        [bytes('{"x\u00e9', [0xff], '":{"y":["', [0xfe], '"]},"url":"https://nested.test/"}'), 'https://nested.test/'],
        // Only the bytes of a field itself must be UTF-8: a U+FFFD written as such binds
        [bytes('{"url":"https://a.test/', [0xef, 0xbf, 0xbd], '","url":"https://dup.test/","x":"', [0xff], '"}'), 'https://dup.test/'],
        ['{"url":"https://a.test/,{}[]:\\"x"}', 'https://a.test/,{}[]:"x'],
    ];
    for (const [body, url] of binds) {
        assert.equal((await create(body)).status, 200, String(body).slice(0, 60));
        assert.equal(rows(file, 'SELECT Url FROM WebhookEndpoints ORDER BY Id DESC LIMIT 1')[0]!['Url'], url);
    }
    // The charset of the Content-Type, as ReadFromJsonAsync reads it (checked against .NET 11): the encodings .NET has
    // are transcoded, what they cannot decode as U+FFFD ("?" in ASCII)
    const utf16 = (text: string, big = false): Uint8Array => {
        const b = Buffer.from(text, 'utf16le');
        return new Uint8Array(big ? b.swap16() : b);
    };
    const utf32 = (text: string): Uint8Array => {
        const b = Buffer.alloc([...text].length * 4);
        [...text].forEach((ch, i) => b.writeUInt32LE(ch.codePointAt(0)!, i * 4));
        return new Uint8Array(b);
    };
    const charsets: [string, Uint8Array, string][] = [
        ['utf-16', utf16('{"url":"https://utf16.test/\u4f8b\ud83d\ude00"}'), 'https://utf16.test/\u4f8b\ud83d\ude00'],
        ['UnicodeFFFE', utf16('\ufeff{"url":"https://be.test/\u00e9"}', true), 'https://be.test/\u00e9'],
        ['utf-16', new Uint8Array(Buffer.concat([utf16('{"url":"https://lone.test/'), Buffer.from([0x00, 0xd8]), utf16('"}')])), 'https://lone.test/\ufffd'],
        ['utf-32', utf32('{"url":"https://utf32.test/\ud83d\ude00"}'), 'https://utf32.test/\ud83d\ude00'],
        ['latin1', new Uint8Array(Buffer.from('{"url":"https://latin1.test/\u00e9\u0080"}', 'latin1')), 'https://latin1.test/\u00e9\u0080'],
        ['us-ascii', bytes('{"url":"https://ascii.test/', [0xe9, 0x80], '"}'), 'https://ascii.test/??'],
    ];
    for (const [charset, body, url] of charsets) {
        assert.equal((await create(body, { type: `application/json; charset=${charset}` })).status, 200, charset);
        assert.equal(rows(file, 'SELECT Url FROM WebhookEndpoints ORDER BY Id DESC LIMIT 1')[0]!['Url'], url, charset);
    }
    assert.deepEqual(await answer(await create(new Uint8Array(Buffer.concat([utf16('{"url":"https://a.test/"}'), Buffer.from([0x20])])),
        { type: 'application/json; charset=utf-16' })),
        [400, null, ''], 'a cut unit at the end');
    // Any other charset, a quoted or empty one too, fails as .NET threw: 500, logged
    const before = endpoints(file).length;
    for (const type of ['application/json; charset="utf-8"', 'application/json; charset=', 'application/json; charset=utf-7',
        'application/json; charset=windows-1252'])
        assert.deepEqual(await answer(await create({ url: 'https://a.test/' }, { type })), [500, null, ''], type);
    assert.equal(endpoints(file).length, before);
    assert.deepEqual(lines.map((l) => [l.level, l.msg]), Array(4).fill(['error', 'request failed']));
    // ASCII names only: U+017F is no s for .NET (checked against .NET 11), so these are skipped
    assert.equal((await create('{"url":"https://long-s.test/","\u017fecret":"k","event\u017f":"x","SECRET":null}')).status, 200);
    assert.deepEqual(rows(file, 'SELECT Url, Events, Secret FROM WebhookEndpoints ORDER BY Id DESC LIMIT 1')[0],
        { Url: 'https://long-s.test/', Events: 'all', Secret: null });
    assert.deepEqual(await answer(await create(bytes('{"x":"', [0xff], '","url":"', [0xef, 0xbf, 0xbd], '"}'))),
        [400, JSON_TYPE, '{"error":"A valid absolute URL is required."}'], 'U+FFFD binds, bad bytes elsewhere are not read');
    // Binds, but has no address
    for (const body of ['{"url":"https://a.test/","url":null}', '{"u r l":"https://a.test/"}', '{"url ":"https://a.test/"}'])
        assert.deepEqual(await answer(await create(body)), [400, JSON_TYPE, '{"error":"A valid absolute URL is required."}'], body);
});

test('delete: the row, its open deliveries dropped as endpoint-gone (one being sent is left to the sender), its target state; other targets keep theirs', async (t) => {
    const file = notifyDb(t);
    const gone = addEndpoint(file, 'http://127.0.0.1:9/gone');
    const kept = addEndpoint(file, 'http://127.0.0.1:9/kept');
    const { call, lines } = app(file);
    const delivery = (target: number, state: string, token: string | null = null, lease: number | null = null, nextAt = NOW) => sql(file, `INSERT
        INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, ClaimToken, LeaseUntil, CreatedAt)
        VALUES (?, ?, 'webhook', ?, '{}', ?, 1, ?, ?, ?, ?, ?)`, rows(file, 'SELECT count(*) AS n FROM NotificationDeliveries')[0]!['n'] as number,
    newKey(), String(target), state, nextAt, NOW + 86_400_000, token, lease, NOW - 1_000);
    delivery(gone, 'pending');
    // A send cut by a stop (its lease ran out) is dropped; one going on now (its lease holds) is not
    delivery(gone, 'sending', 'claim-1', NOW - 1);
    delivery(gone, 'sending', 'claim-2', NOW + 30_000);
    delivery(gone, 'sent');
    delivery(kept, 'pending');
    // Not due yet (a retry an hour on), and a lease beyond the longest one (a clock set back): dropped as well
    delivery(gone, 'pending', null, null, NOW + 3_600_000);
    delivery(gone, 'sending', 'claim-3', NOW + maxLeaseMs(SECOND) + 60_000);
    const down = { state: 'down', reason: 'refused', since: 1, retryAt: NOW + 60_000, step: 2, fingerprint: null };
    sql(file, "INSERT INTO NodeState (Key, Value) VALUES ('notify.targets', ?)", JSON.stringify({ [`webhook:${gone}`]: down, [`webhook:${kept}`]: down }));

    const records = contractRecords('writes-webhooks')['webhook-delete|admin|en'] as unknown as { answer: { status: number; body: unknown } };
    const [status, type, text] = await answer(await call(`/api/webhooks/${gone}/delete`));
    assert.deepEqual([status, type, JSON.parse(text)], [records.answer.status, JSON_TYPE, records.answer.body]);
    assert.equal(text, '{"success":true}');
    assert.deepEqual(endpoints(file).map((r) => r['Id']), [kept]);
    assert.deepEqual(rows(file, 'SELECT Target, State, LastResult, DoneAt, ClaimToken, LeaseUntil, Body FROM NotificationDeliveries ORDER BY Id'), [
        { Target: String(gone), State: 'dropped', LastResult: 'endpoint-gone', DoneAt: NOW, ClaimToken: null, LeaseUntil: null, Body: '{}' },
        { Target: String(gone), State: 'dropped', LastResult: 'endpoint-gone', DoneAt: NOW, ClaimToken: null, LeaseUntil: null, Body: '{}' },
        { Target: String(gone), State: 'sending', LastResult: null, DoneAt: null, ClaimToken: 'claim-2', LeaseUntil: NOW + 30_000, Body: '{}' },
        { Target: String(gone), State: 'sent', LastResult: null, DoneAt: null, ClaimToken: null, LeaseUntil: null, Body: '{}' },
        { Target: String(kept), State: 'pending', LastResult: null, DoneAt: null, ClaimToken: null, LeaseUntil: null, Body: '{}' },
        { Target: String(gone), State: 'dropped', LastResult: 'endpoint-gone', DoneAt: NOW, ClaimToken: null, LeaseUntil: null, Body: '{}' },
        { Target: String(gone), State: 'dropped', LastResult: 'endpoint-gone', DoneAt: NOW, ClaimToken: null, LeaseUntil: null, Body: '{}' },
    ]);
    assert.deepEqual(JSON.parse(fact(file, 'notify.targets')!), { [`webhook:${kept}`]: down });
    assert.deepEqual(lines.map((l) => [l.level, l.msg, l['reason'], l['count']]), [['info', 'notify-dropped', 'endpoint-gone', 4]]);
    // The sender still holds its claim and writes how that send went
    const db = openDb(file);
    try {
        const id = Number(rows(file, "SELECT Id FROM NotificationDeliveries WHERE ClaimToken = 'claim-2'")[0]!['Id']);
        assert.equal(finish(db, { id, token: 'claim-2', state: 'sent', attempts: 0, nextAt: NOW, lastResult: '200', at: NOW }), true);
    } finally {
        db.close();
    }

    // An id that does not exist, and one again: success, as .NET answered (webhook-delete-missing)
    const missing = contractRecords('unsafe-modules')['webhook-delete-missing|admin|en']!;
    for (const path of ['/api/webhooks/999999/delete', `/api/webhooks/${gone}/delete`, '/api/webhooks/+0/delete', '/api/webhooks/-4/delete']) {
        const [s, ty, body] = await answer(await call(path));
        assert.deepEqual([s, ty, JSON.parse(body)], [missing.status, JSON_TYPE, missing.body], path);
    }
    assert.equal(lines.length, 1, 'nothing more dropped');
    assert.equal(endpoints(file).length, 1);
});

test('a database another program holds: the create waits with the event loop free, then writes', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    const { create } = app(file);
    const lock = new DatabaseSync(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    // The lock is held for 2.5 s of the create's 12 s and until 20 beats have come: a create that blocks the loop, or most of
    // it, gets none or too few in its 12 s and gives up. A machine that stands still for most of them spoils one round only
    for (let round = 0, done = false; !done; round++) {
        const began = performance.now();
        let beats = 0;
        const beat = setInterval(() => {
            if (++beats < 20 || performance.now() - began < 2_500) return;
            clearInterval(beat);
            lock.prepare('COMMIT').run();
        }, 10);
        const { status } = await create({ url: 'https://waited.test/' });
        const took = performance.now() - began;
        clearInterval(beat);
        done = status === 200;
        assert.ok(done || round < 2, `the create answered ${status} after ${took} ms and ${beats} beats`);
        if (done) assert.ok(took >= 2_400, `the create waited for the lock: ${took} ms`);
        else {
            if (lock.isTransaction) lock.prepare('COMMIT').run();
            lock.prepare('BEGIN IMMEDIATE').run();
        }
    }
    assert.equal(endpoints(file).length, 1);
    assert.equal(endpoints(file)[0]!['Url'], 'https://waited.test/');
});

test('a body the client cuts off is the client\'s doing: logged at debug, not as a failure; nothing written', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    const { hono, lines } = app(file);
    const server = serve({ fetch: hono.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
    t.after(() => new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
    }));
    if (!server.listening) await once(server, 'listening');
    const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
    await once(socket, 'connect');
    // As the forwarder does when the client hangs up or sends a body too large: the headers, part of the body, then gone
    socket.write(`POST /api/webhooks HTTP/1.1\r\nHost: node\r\nX-Internal-Key: ${KEY}\r\nX-Internal-Roles: Admin\r\n`
        + 'Content-Type: application/json\r\nContent-Length: 31000000\r\n\r\n{"url":');
    await once(server, 'request');
    socket.destroy();
    await until(() => lines.length > 0);
    assert.deepEqual(lines.map((l) => [l.level, l.msg, l['path']]), [['debug', 'request aborted', '/api/webhooks']]);
    assert.equal(endpoints(file).length, 0);
});

test('a delete during a send: the sender writes how the send went, but keeps no target state for the endpoint; its row goes as endpoint-gone', async (t) => {
    const file = notifyDb(t);
    const { call } = app(file);
    let id = 0;
    // The endpoint is deleted while its request is open, then the connection breaks: the target would be down
    const server = createServer((req) => void Promise.resolve(call(`/api/webhooks/${id}/delete`)).then(() => req.socket.destroy()));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
    }));
    id = addEndpoint(file, `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`);
    notify(file, 'event', 'item.checkout', { item: { id: 1 } });
    const h = harness(t, file);
    await h.run();
    assert.equal(endpoints(file).length, 0);
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['LastResult'], d['ClaimToken']]), [['pending', 'reset', null]], 'the sender wrote its result');
    const targets = (): unknown => JSON.parse(fact(file, TARGETS) ?? '{}');
    assert.deepEqual(targets(), {});
    // At its retry the row is resolved, and dropped: the endpoint is gone
    h.clock.add(MINUTE);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['LastResult']]), [['dropped', 'endpoint-gone']]);
    assert.deepEqual(targets(), {});
    assert.deepEqual(h.lines.filter((l) => l.msg.startsWith('notify-target-')), [], 'no target went down');
});
