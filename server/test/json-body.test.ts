// The binders of the routes of #65 step 7 (src/lib/json-body.ts, src/lib/query.ts): the field types as System.Text.Json's
// web defaults bind them (the answers of .NET 11), record defaults, the required option, both phases around the
// module check and both ways to answer a binding error. The webhook create of 6d binds through the same binder
// (notify-endpoints.test.ts keeps its cases).
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { empty } from '../src/lib/answers.ts';
import { bindBody, bindJson, type Fields, type OnError, type Phase } from '../src/lib/json-body.ts';
import { bindQuery, bindRouteQuery } from '../src/lib/query.ts';
import { repositoryTexts } from './texts-helpers.ts';

const COST = { unitCost: 'decimal', months: 'int', flag: 'bool', name: 'string?' } as const;
const json = <F extends Fields>(text: string, fields: F) => bindJson(new TextEncoder().encode(text), fields);
/** What the record binds as text, as the .NET probe printed it: unitCost|months|flag|name; 'error' for a JsonException. */
function probe(text: string): string {
    const b = json(text, COST);
    return b === null ? 'error' : `${b.unitCost.toJson()}|${b.months}|${b.flag ? 'True' : 'False'}|${b.name ?? '<null>'}`;
}

test('the field types as System.Text.Json binds them (checked against .NET 11)', () => {
    const cases: [string, string][] = [
        ['{"unitCost":1.250}', '1.250|0|False|<null>'], ['{"unitCost":"1.5"}', '1.5|0|False|<null>'], ['{"unitCost":1e2}', '100|0|False|<null>'],
        ['{"unitCost":1.0e1}', '10|0|False|<null>'], ['{"unitCost":" 1.5"}', 'error'], ['{"unitCost":"1e2"}', '100|0|False|<null>'],
        ['{"unitCost":"+1.5"}', '1.5|0|False|<null>'], ['{"unitCost":".5"}', '0.5|0|False|<null>'], ['{"unitCost":"5."}', '5|0|False|<null>'],
        ['{"unitCost":1e40}', 'error'], ['{"unitCost":null}', 'error'], ['{"unitCost":-0.0}', '0.0|0|False|<null>'],
        ['{"unitCost":"-0.0"}', '0.0|0|False|<null>'],
        ['{"months":"30"}', '0|30|False|<null>'], ['{"months":" 30"}', 'error'], ['{"months":"+30"}', '0|30|False|<null>'],
        ['{"months":"030"}', '0|30|False|<null>'], ['{"months":30.0}', 'error'], ['{"months":"30.0"}', 'error'],
        ['{"months":2147483648}', 'error'], ['{"months":"2147483648"}', 'error'], ['{"months":-2147483648}', '0|-2147483648|False|<null>'],
        ['{"months":-0}', '0|0|False|<null>'], ['{"months":1e1}', 'error'], ['{"months":null}', 'error'], ['{"months":"-5"}', '0|-5|False|<null>'],
        ['{"months":"\\u0033"}', '0|3|False|<null>'], ['{"months":"NaN"}', 'error'], ['{"months":"٣٠"}', 'error'],
        ['{}', '0|0|False|<null>'], ['{"flag":"true"}', 'error'], ['{"flag":1}', 'error'], ['{"flag":true,"FLAG":false}', '0|0|False|<null>'],
        ['{"name":5}', 'error'], ['{"name":null}', '0|0|False|<null>'], ['{"NAME":"a","name":"b"}', '0|0|False|b'],
        ['{"unitCost":1,"unitCost":2}', '2|0|False|<null>'], ['null', 'error'], ['[]', 'error'], ['"x"', 'error'],
        ['{"x":{"y":1}}', '0|0|False|<null>'], ['{"ſame":"x"}', '0|0|False|<null>'],
    ];
    for (const [text, want] of cases) assert.equal(probe(text), want, text);
});

test('nullable fields, record defaults and the required option', () => {
    const fields = { a: 'int?', b: 'bool?', c: 'decimal?', grace: { type: 'int', default: 24 } } as const;
    assert.deepEqual(json('{}', fields), { a: null, b: null, c: null, grace: 24 });
    assert.deepEqual(json('{"a":null,"b":null,"c":null,"grace":0}', fields), { a: null, b: null, c: null, grace: 0 });
    assert.equal(json('{"grace":null}', fields), null, 'an int with a default is still no int?');
    // Four required switches (POST /api/lookup/sources): all four or a binding error
    const sources: Fields = Object.fromEntries(['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'].map((n) => [n, { type: 'bool', required: true } as const]));
    assert.deepEqual(json('{"openlibrary":true,"upcitemdb":false,"openfoodfacts":true,"PUBCHEM":false}', sources),
        { openlibrary: true, upcitemdb: false, openfoodfacts: true, pubchem: false });
    assert.equal(json('{}', sources), null, '{}');
    assert.equal(json('{"openlibrary":true}', sources), null, 'one of four');
    assert.equal(json('{"openlibrary":true,"upcitemdb":false,"openfoodfacts":true,"pubchem":null}', sources), null, 'null');
    assert.equal(json('{"openlibrary":true,"upcitemdb":false,"openfoodfacts":true,"pubchem":"true"}', sources), null, 'a string');
    // A bool without a default binds false from {}, which is why the switches are required
    assert.deepEqual(json('{}', { on: 'bool' }), { on: false });
});

/** An app with one route that binds its body or query in a phase and answers errors one way; the module is on or off. */
function app(phase: Phase, onError: OnError, moduleOn: boolean) {
    const hono = new Hono();
    const check = (c: Parameters<typeof empty>[0]) => () => (moduleOn ? null : empty(c, 404));
    hono.post('/body', async (c) => {
        const t = repositoryTexts().translator(c.req.header('X-Lang') ?? 'en');
        const bound = await bindBody(c, { fields: COST, phase, onError }, t, check(c));
        return bound instanceof Response ? bound : c.json({ months: bound.months });
    });
    hono.get('/query', async (c) => {
        const t = repositoryTexts().translator(c.req.header('X-Lang') ?? 'en');
        const bound = await bindRouteQuery(c, { fields: { itemId: 'int', name: 'string' }, phase, onError }, t, check(c));
        return bound instanceof Response ? bound : c.json(bound);
    });
    const send = async (path: string, init: RequestInit = {}): Promise<[number, string | null, string]> => {
        const res = await hono.request(path, init);
        return [res.status, res.headers.get('content-type'), await res.text()];
    };
    return {
        body: (body: string, type = 'application/json', lang = 'en') =>
            send('/body', { method: 'POST', body, headers: { 'Content-Type': type, 'X-Lang': lang } }),
        query: (q: string, lang = 'en') => send(`/query${q}`, { headers: { 'X-Lang': lang } }),
    };
}

const JSON_TYPE = 'application/json; charset=utf-8';
const NOT_VALID = '{"error":"The request is not valid."}';

test('phase binding binds before the module check, phase handler after it', async () => {
    assert.deepEqual(await app('binding', 'aspnet', false).body('{"months":"x"}'), [400, null, ''], 'binding: the body fails first');
    assert.deepEqual(await app('binding', 'aspnet', false).body('{"months":1}'), [404, null, ''], 'binding: then the module');
    assert.deepEqual(await app('handler', 'json', false).body('{"months":"x"}'), [404, null, ''], 'handler: the module first');
    assert.deepEqual(await app('handler', 'json', true).body('{"months":"x"}'), [400, JSON_TYPE, NOT_VALID], 'handler: then the body');
    assert.deepEqual(await app('binding', 'aspnet', false).query('?name=a'), [400, null, ''], 'query, binding: before the module');
    assert.deepEqual(await app('handler', 'aspnet', false).query('?name=a'), [404, null, ''], 'query, handler: after the module');
    assert.deepEqual(await app('binding', 'aspnet', true).query('?itemid=+7&NAME=a&name=b'), [200, 'application/json', '{"itemId":7,"name":"a,b"}']);
});

test('onError aspnet answers as .NET in Production, json with the decided text in the visitor\'s language', async () => {
    const aspnet = app('binding', 'aspnet', true);
    assert.deepEqual(await aspnet.body('{"months":5}', 'text/plain'), [415, null, '']);
    assert.deepEqual(await aspnet.body('nope'), [400, null, '']);
    assert.deepEqual(await aspnet.body('null'), [400, null, '']);
    assert.deepEqual(await aspnet.body('{"months":5}'), [200, 'application/json', '{"months":5}']);
    const asJson = app('binding', 'json', true);
    assert.deepEqual(await asJson.body('{"months":5}', 'text/plain'), [400, JSON_TYPE, NOT_VALID]);
    assert.deepEqual(await asJson.body('{"unitCost":"1,5"}'), [400, JSON_TYPE, NOT_VALID]);
    // the minimal API's relaxed encoder (ü as it is), as Results.BadRequest writes it
    assert.deepEqual(await asJson.body('[]', 'application/json', 'de'), [400, JSON_TYPE, '{"error":"Die Anfrage ist ungültig."}']);
    assert.deepEqual(await asJson.query('?itemId=1'), [400, JSON_TYPE, NOT_VALID], 'a missing required string');
});

test('query values as the minimal API binds them', () => {
    const fields = { id: 'int', n: 'int?', b: 'bool?', s: 'string' } as const;
    const q = (query: string) => bindQuery(`http://node/x${query}`, fields);
    assert.deepEqual(q('?id=+30&s=x'), { id: 30, n: null, b: null, s: 'x' });
    assert.deepEqual(q('?id=%2030%20&b=%20TRUE%20&s=x'), { id: 30, n: null, b: true, s: 'x' });
    assert.deepEqual(q('?id=1&n=-7&b=false&s=a+b'), { id: 1, n: -7, b: false, s: 'a b' });
    // As .NET 11 bound them: an empty int? or bool? is an error, an empty string is ""
    for (const bad of ['?s=x', '?id=&s=x', '?id=30.0&s=x', '?id=2147483648&s=x', '?id=1&id=2&s=x', '?id=1&n=x&s=x', '?id=1&b=1&s=x',
        '?id=1&b=yes&s=x', '?id=1', '?id=1&n=&s=x', '?id=1&n&s=x', '?id=1&n=%20&s=x', '?id=1&n=&n=&s=x', '?id=1&b=&s=x', '?id=1&b=%20&s=x'])
        assert.equal(q(bad), null, bad);
    for (const empty of ['?id=1&s=', '?id=1&s', '?id=1&s=&s='])
        assert.deepEqual(q(empty), { id: 1, n: null, b: null, s: '' }, empty);
    assert.deepEqual(q('?id=1&s=%20'), { id: 1, n: null, b: null, s: ' ' });
    assert.deepEqual(q('?id=1&s=&s=b&n=&n=3'), { id: 1, n: 3, b: null, s: 'b' }, 'several values: the empty ones left out');
    assert.deepEqual(q('?id=1&s=a&S=b'), { id: 1, n: null, b: null, s: 'a,b' });
    // string? (the name of the safety data lookup): missing is null, else as string
    const named = (query: string) => bindQuery(`http://node/x${query}`, { itemId: 'int', name: 'string?' } as const);
    assert.deepEqual(named('?itemId=1'), { itemId: 1, name: null });
    assert.deepEqual(named('?itemId=1&name='), { itemId: 1, name: '' });
    assert.deepEqual(named('?itemId=1&NAME=a+b&name=c'), { itemId: 1, name: 'a b,c' });
    assert.equal(named('?name=x'), null);
});

test('long: a whole number within 64 bits, also as text; above 2^53 the nearest number', () => {
    const long = (json: string) => bindJson(new TextEncoder().encode(`{"n":${json}}`), { n: 'long' } as const);
    for (const [json, n] of [['5', 5], ['-5', -5], ['"7"', 7], ['"+7"', 7], ['2147483648', 2_147_483_648], ['9007199254740991', Number.MAX_SAFE_INTEGER],
        ['9223372036854775807', 2 ** 63], ['-9223372036854775808', -(2 ** 63)]] as const) assert.deepEqual(long(json), { n }, json);
    for (const bad of ['9223372036854775808', '-9223372036854775809', '"9223372036854775808"', '1.5', '1e3', 'null', 'true', '""', '"x"', '[1]'])
        assert.equal(long(bad), null, bad);
    assert.deepEqual(bindJson(new TextEncoder().encode('{}'), { n: 'long' } as const), { n: 0 });
});

test('a list: its members bind as a body does, a null member stays null, null or a missing one is null', () => {
    const fields = { rows: { type: 'list', of: { itemId: 'int', quantity: { type: 'long', default: 1 }, note: 'string?' } }, to: 'string?' } as const;
    const bind = (json: string) => bindJson(new TextEncoder().encode(json), fields);
    assert.deepEqual(bind('{"rows":[{"itemId":1},{"ITEMID":2,"quantity":3,"note":"a,]}\\""}, null ,{}],"to":"x"}'), {
        rows: [{ itemId: 1, quantity: 1, note: null }, { itemId: 2, quantity: 3, note: 'a,]}"' }, null, { itemId: 0, quantity: 1, note: null }], to: 'x',
    });
    assert.deepEqual(bind('{"rows":[]}'), { rows: [], to: null });
    assert.deepEqual(bind('{"rows":[ \n ]}'), { rows: [], to: null });
    for (const none of ['{"rows":null}', '{}']) assert.deepEqual(bind(none), { rows: null, to: null }, none);
    for (const bad of ['{"rows":{}}', '{"rows":"x"}', '{"rows":5}', '{"rows":[1]}', '{"rows":["x"]}', '{"rows":[[]]}', '{"rows":[{"itemId":"x"}]}', '{"rows":[{"itemId":1},]}',
        '{"rows":[{"itemId":1.5}]}']) assert.equal(bind(bad), null, bad);
    // A list in a list
    const nested = { a: { type: 'list', of: { b: { type: 'list', of: { c: 'int' } } } } } as const;
    assert.deepEqual(bindJson(new TextEncoder().encode('{"a":[{"b":[{"c":1},{"c":2}]},{"b":null}]}'), nested), { a: [{ b: [{ c: 1 }, { c: 2 }] }, { b: null }] });
});
