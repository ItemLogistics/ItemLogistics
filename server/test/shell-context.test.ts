// The shell context (pages/context.ts): the X-Internal-Shell header decodes to the context the .NET app sent; a
// missing header, one that is not base64url of UTF-8 JSON, another version or a field of the wrong type is a
// ShellError, never an empty context.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { decodeShell, encodeShell, parseShell, requestShell, SHELL_HEADER, ShellError, buildContext } from '../src/pages/context.ts';
import { CULTURE_HEADER, ROLES_HEADER } from '../src/visitor.ts';
import { assets, shell, texts } from './pages-helpers.ts';

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');

test('a header decodes to the context the .NET app sent', () => {
    for (const value of [shell(), shell({ user: { displayName: 'Ünal Ğ', name: 'ünal ğ' }, update: { version: '26.1', url: 'https://example.invalid/r' } })]) {
        assert.deepEqual(decodeShell(encodeShell(value)), value);
        assert.deepEqual(parseShell(JSON.parse(JSON.stringify(value))), value);
    }
    // Members the version does not know are left out
    assert.deepEqual(decodeShell(b64(JSON.stringify({ ...shell(), later: 1 }))), shell());
});

test('a missing or unreadable header and another version are ShellErrors', () => {
    const good = shell();
    const bad = [undefined, '', 'not base64!', b64('{'), b64('[]'), b64('null'), Buffer.from([0xff, 0xfe]).toString('base64url'),
        b64(JSON.stringify({ ...good, v: 2 })), b64(JSON.stringify({ ...good, v: undefined })), b64(JSON.stringify({ ...good, year: '2026' })),
        b64(JSON.stringify({ ...good, year: 2026.5 })), b64(JSON.stringify({ ...good, https: 'false' })), b64(JSON.stringify({ ...good, user: {} })),
        b64(JSON.stringify({ ...good, update: { version: 1, url: 'x' } })), b64(JSON.stringify({ ...good, tz: undefined }))];
    for (const header of bad) assert.throws(() => decodeShell(header), ShellError, String(header));
});

test('a page route reads the header, and a signed-in context needs the database', async () => {
    const app = new Hono();
    app.get('/', (c) => {
        try {
            const ctx = buildContext(c, { texts, assets, db: null }, requestShell(c));
            return c.json({ lang: ctx.lang, roles: ctx.roles, modules: ctx.modules, currency: ctx.currency });
        } catch (error) {
            return c.text(error instanceof ShellError ? 'shell' : 'other', 500);
        }
    });
    const anonymous = await app.request('/', { headers: { [SHELL_HEADER]: encodeShell(shell()), [CULTURE_HEADER]: 'de', [ROLES_HEADER]: 'Admin' } });
    assert.deepEqual(await anonymous.json(), { lang: 'de', roles: [], modules: {}, currency: '$' });
    assert.equal(await (await app.request('/')).text(), 'shell');
    const signed = await app.request('/', { headers: { [SHELL_HEADER]: encodeShell(shell({ user: {} })), [ROLES_HEADER]: 'Admin' } });
    assert.equal(await signed.text(), 'other');
});
