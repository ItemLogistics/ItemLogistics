// The OpenAPI document of the Public API from Node (src/modules/public-api/openapi.ts, #65 step 7h, 11.6): the parsed
// document equals the parsed record of tests/contract/expected/api-v1.json (with the contract's mask), it is sent as
// Swashbuckle wrote it (two spaces, "[ ]") with its content type, and each operation documents 429 RATE_LIMITED.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OPENAPI_PATH, openApiText } from '../src/modules/public-api/openapi.ts';
import { stepApp, stepDb } from './step7-helpers.ts';

const committed = JSON.parse(readFileSync(new URL('../src/modules/public-api/openapi.json', import.meta.url), 'utf8')) as {
    info: { description: string };
    paths: Record<string, Record<string, { responses: Record<string, { headers?: Record<string, unknown> }> }>>;
};
// The contract's mask (info.version and the dates of the schema's example as the records hold them)
const { maskJson } = await import(new URL('../../tests/contract/lib/mask.mjs', import.meta.url).href) as { maskJson(value: unknown): unknown };
const records = JSON.parse(readFileSync(new URL('../../tests/contract/expected/api-v1.json', import.meta.url), 'utf8')) as
    Record<string, { status: number; type: string; body: unknown }>;

test('served as Swashbuckle wrote it, with its content type, to every request that reaches the app', async (t) => {
    const file = stepDb(t, 'api', false);
    for (const [roles, at] of [[null, file], ['Admin', file], ['Viewer', null]] as const) {
        const res = await stepApp(at).call(OPENAPI_PATH, { roles });
        assert.deepEqual([res.status, res.headers.get('content-type')], [200, 'application/json;charset=utf-8']);
        const text = await res.text();
        assert.equal(text, openApiText());
        assert.deepEqual(JSON.parse(text), committed);
    }
    assert.equal((await stepApp(file).call(OPENAPI_PATH, { key: null })).status, 401);
    const text = openApiText();
    assert.ok(!/\[\]|\{\}/.test(text), 'empty lists and objects as "[ ]" and "{ }"');
    assert.match(text, /^\{\n {2}"openapi": "3\.0\.4",\n {2}"info": \{\n {4}"title"/);
    assert.match(text, /"ApiKey": \[ \]/);
    assert.equal(openApiText({ a: [], b: {}, c: [[]] }), '{\n  "a": [ ],\n  "b": { },\n  "c": [\n    [ ]\n  ]\n}');
});

test('the parsed document is the parsed record', () => {
    const masked = maskJson(structuredClone(committed));
    const keys = Object.keys(records).filter((k) => k.startsWith('openapi|'));
    assert.ok(keys.length > 0);
    for (const key of keys) {
        assert.equal(records[key]!.status, 200, key);
        assert.deepEqual(records[key]!.body, masked, key);
    }
});

test('each of the five operations documents 429 with Retry-After; the description says so', () => {
    const operations = Object.values(committed.paths).flatMap((methods) => Object.values(methods));
    assert.equal(operations.length, 5);
    for (const operation of operations) {
        // After the answers .NET documented
        assert.equal(Object.keys(operation.responses).at(-1), '429');
        assert.ok(operation.responses['429']?.headers?.['Retry-After'], 'Retry-After');
    }
    assert.ok(committed.info.description.endsWith(' A key that sends too many requests gets 429 RATE_LIMITED; wait for Retry-After seconds.'));
});
