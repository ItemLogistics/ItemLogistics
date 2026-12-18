// The fetch wrapper of the app's site.js (#65 step 5): which requests get the page's antiforgery token. The script runs
// in node:vm with a fake page; the fetch underneath records what it was given.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SITE = readFileSync(new URL('../../src/InventoryStore.App/wwwroot/js/site.js', import.meta.url), 'utf8');
const ORIGIN = 'https://inventory.example';

interface Sent { input: unknown; init: RequestInit | undefined }

// The page at ORIGIN/Inventory; its token is in #af-token, or only in a form field (the Terminal), or nowhere.
function page(token: 'layout' | 'form' | 'none' = 'layout') {
    const sent: Sent[] = [];
    const field = { value: 'TOKEN' };
    const context: Record<string, unknown> = {
        URL, Headers, Request, location: new URL('/Inventory', ORIGIN), t: (text: string) => text,
        addEventListener: () => {},
        document: {
            addEventListener: () => {},
            getElementById: (id: string) => (token === 'layout' && id === 'af-token' ? field : null),
            querySelector: (selector: string) => (token === 'form' && selector === 'input[name="__RequestVerificationToken"]' ? field : null),
        },
        fetch: (input: unknown, init?: RequestInit) => { sent.push({ input, init }); return Promise.resolve({ ok: true }); },
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(SITE, context);
    const fetch = context.fetch as (input: unknown, init?: RequestInit) => Promise<unknown>;
    // The token header the request went out with, or null
    const header = async (input: unknown, init?: RequestInit): Promise<string | null> => {
        await fetch(input, init);
        const last = sent.at(-1)!;
        return new Headers(last.init?.headers ?? (last.input instanceof Request ? last.input.headers : undefined)).get('RequestVerificationToken');
    };
    return { context, sent, header };
}

test('a changing request to the own origin gets the token, relative or absolute', async () => {
    const { header } = page();
    assert.equal(await header('/api/inventory/checkout', { method: 'POST' }), 'TOKEN');
    assert.equal(await header('api/x', { method: 'delete' }), 'TOKEN');
    assert.equal(await header(`${ORIGIN}/api/clients/1`, { method: 'PUT' }), 'TOKEN');
    assert.equal(await header(new URL('/Auth/Logout', ORIGIN), { method: 'POST' }), 'TOKEN');
    assert.equal(await header('/api/v1x', { method: 'POST' }), 'TOKEN');
});

test('never to another host or scheme, never to /api/v1 or /api/local', async () => {
    const { header } = page();
    for (const url of ['//other.example/api/x', 'https://other.example/api/x', 'http://inventory.example/api/x',
        'https://inventory.example:8443/api/x', '/api/v1/consumables/1/consume', '/API/V1/x', '/api/local/reset-admin', '/api/local'])
        assert.equal(await header(url, { method: 'POST' }), null, url);
});

test('never on GET or HEAD, and never over a header the caller set', async () => {
    const { header } = page();
    assert.equal(await header('/api/x'), null);
    assert.equal(await header('/api/x', { method: 'GET' }), null);
    assert.equal(await header('/api/x', { method: 'HEAD' }), null);
    assert.equal(await header('/api/x', { method: 'POST', headers: { RequestVerificationToken: 'MINE' } }), 'MINE');
    assert.equal(await header('/api/x', { method: 'POST', headers: new Headers({ requestverificationtoken: 'MINE' }) }), 'MINE');
});

test('Headers objects, header lists and Request objects keep what they carry', async () => {
    const { header, sent } = page();
    assert.equal(await header('/api/x', { method: 'POST', headers: new Headers({ 'Content-Type': 'application/json' }) }), 'TOKEN');
    assert.equal(new Headers(sent.at(-1)!.init!.headers).get('Content-Type'), 'application/json');
    assert.equal(await header('/api/x', { method: 'POST', headers: [['X-Requested-With', 'XMLHttpRequest']] }), 'TOKEN');
    assert.equal(new Headers(sent.at(-1)!.init!.headers).get('X-Requested-With'), 'XMLHttpRequest');
    // A Request with its own method and headers
    const own = new Request(`${ORIGIN}/api/x`, { method: 'DELETE', headers: { 'X-Scan-Account': '7' } });
    assert.equal(await header(own), 'TOKEN');
    assert.equal(new Headers(sent.at(-1)!.init!.headers).get('X-Scan-Account'), '7');
    assert.equal(sent.at(-1)!.input, own);
    assert.equal(await header(new Request(`${ORIGIN}/api/x`)), null);
    assert.equal(await header(new Request('https://other.example/api/x', { method: 'POST' })), null);
    assert.equal(await header(new Request(`${ORIGIN}/api/v1/x`, { method: 'POST' })), null);
});

test('the token of a form field when the page has no #af-token, nothing on a page without one', async () => {
    assert.equal(await page('form').header('/Auth/Logout', { method: 'POST' }), 'TOKEN');
    assert.equal(await page('none').header('/api/x', { method: 'POST' }), null);
});

test('a 400 without a word says the page is out of date', async () => {
    const throwIfFailed = page().context.throwIfFailed as (r: unknown) => Promise<unknown>;
    const answer = (status: number, text: string) => ({ ok: false, status, text: async () => text });
    await assert.rejects(throwIfFailed(answer(400, '')), (e: unknown) => e === 'This page is out of date. Reload it and try again.');
    await assert.rejects(throwIfFailed(answer(400, '  ')), (e: unknown) => e === 'This page is out of date. Reload it and try again.');
    await assert.rejects(throwIfFailed(answer(400, 'Quantity must be positive.')), (e: unknown) => e === 'Quantity must be positive.');
});
