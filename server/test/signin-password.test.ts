// The password hashes of #65 step 8h (signin/password.ts): the stored ones of tests/fixtures/node-password-hashes.json still
// verify, so the form stays (RECORD=1 writes the file; the C# hasher checked these too, until step 14), and malformed stored
// hashes are a wrong password.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { dummyVerify, hashPassword, verifyPassword } from '../src/signin/password.ts';

const FILE = new URL('../../tests/fixtures/node-password-hashes.json', import.meta.url);
type Hashes = { password: string; hash: string }[];
const PASSWORDS = ['Local-Test-Only-42!', 'Pässwört-Ünïcødé-42!'];

test('stored hashes, one of a password outside ASCII, verify; a wrong or changed password does not', async () => {
    // Written only on purpose: a fixture made from the code under test would prove nothing
    assert.ok(existsSync(FILE) || process.env['RECORD'] === '1', `${FILE} is missing: RECORD=1 writes it`);
    if (process.env['RECORD'] === '1') {
        const made = await Promise.all(PASSWORDS.map(async (password) => ({ password, hash: await hashPassword(password) })));
        writeFileSync(FILE, `${JSON.stringify(made, null, 2)}\n`);
    }
    const hashes = JSON.parse(readFileSync(FILE, 'utf8')) as Hashes;
    assert.deepEqual(hashes.map((h) => h.password), PASSWORDS);
    for (const { password, hash } of hashes) {
        assert.equal(await verifyPassword(hash, password), true, password);
        assert.equal(await verifyPassword(hash, `${password} `), false, password);
        assert.equal(await verifyPassword(hash, password.normalize('NFD')), password === password.normalize('NFD'), password);
    }
});

test('a stored hash without exactly one colon, with bad base64 or a key of another length is a wrong password', async () => {
    const [{ password, hash }] = JSON.parse(readFileSync(FILE, 'utf8')) as [Hashes[number]];
    const [salt, key] = hash.split(':') as [string, string];
    for (const stored of ['', 'x', `${salt}`, `${salt}:${key}:`, `:${key}`, `${salt}:`, `${salt}!:${key}`, `${salt}:${key.slice(0, -1)}`,
        `${salt}:${Buffer.from('short').toString('base64')}`, `${salt}:${key}${key}`])
        assert.equal(await verifyPassword(stored, password), false, stored);
    // White space inside base64 is skipped, as Convert.FromBase64String does
    assert.equal(await verifyPassword(`${salt.slice(0, 4)} ${salt.slice(4)}:${key}`, password), true);
});

test('a new hash has the .NET form and a new salt each time; dummyVerify is always false', async () => {
    const [a, b] = [await hashPassword('secret'), await hashPassword('secret')];
    for (const h of [a, b]) assert.match(h, /^[A-Za-z0-9+/]{22}==:[A-Za-z0-9+/]{43}=$/);
    assert.notEqual(a, b);
    assert.equal(await verifyPassword(a, 'secret'), true);
    assert.equal(await dummyVerify('secret'), false);
});
