// The key of /api/local (accounts/local-key.ts): the cases of the .NET tests LocalApiSecretTests that are about the check. Making
// the file is not part of it.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LOCAL_KEY_FILE, localKeyFits, readLocalKey } from '../src/accounts/local-key.ts';
import { tempFolder } from './db-helpers.ts';

const KEY = '0123456789ABCDEF'.repeat(4);
const HERE = '127.0.0.1';

function folder(t: TestContext, content: string | null = KEY): string {
    const dir = tempFolder(t);
    if (content !== null) writeFileSync(join(dir, LOCAL_KEY_FILE), content);
    return dir;
}

test('only the content of the file fits', (t) => {
    const dir = folder(t);
    assert.equal(readLocalKey(dir), KEY);
    assert.equal(localKeyFits(HERE, KEY, dir), true);
    for (const header of [undefined, null, '', KEY.slice(1), `${KEY}0`, '0'.repeat(64), KEY.toLowerCase(), ` ${KEY}`, `${KEY}, ${KEY}`])
        assert.equal(localKeyFits(HERE, header, dir), false, String(header));
});

test('the file is read for each request, without the white space around the key', (t) => {
    const dir = folder(t, `${KEY}\r\n`);
    assert.equal(localKeyFits(HERE, KEY, dir), true);
    const other = 'fedcba9876543210'.repeat(4);
    writeFileSync(join(dir, LOCAL_KEY_FILE), other);
    assert.equal(localKeyFits(HERE, KEY, dir), false);
    assert.equal(localKeyFits(HERE, other, dir), true);
});

test('a damaged file fits nothing, not even its own content', (t) => {
    for (const content of ['', '\n', '1234', KEY.slice(1), `${KEY}0`, '\0'.repeat(64), 'x'.repeat(64), `${KEY}\n${KEY}`]) {
        const dir = folder(t, content);
        assert.equal(readLocalKey(dir), null, JSON.stringify(content));
        for (const header of [content, content.trim(), '', undefined, KEY])
            assert.equal(localKeyFits(HERE, header, dir), false, JSON.stringify([content, header]));
    }
});

test('the key is needed on this computer and useless elsewhere', (t) => {
    const dir = folder(t);
    for (const [address, local] of [['127.0.0.1', true], ['127.0.0.2', true], ['::1', true], ['0:0:0:0:0:0:0:1', true], ['::ffff:127.0.0.1', true],
        ['192.168.1.20', false], ['::ffff:192.168.1.20', false], ['::ffff:127.0.0.2', false], ['::', false], ['::1%eth0', false], ['0.0.0.0', false],
        ['fe80::1', false], ['127.0.0.1:80', false], ['127.1', false], ['localhost', false], ['127.example.com', false], ['', false],
        [null, false], [undefined, false]] as const) {
        assert.equal(localKeyFits(address, KEY, dir), local, String(address));
        for (const header of [undefined, '', '0'.repeat(64)]) assert.equal(localKeyFits(address, header, dir), false, String(address));
    }
});

test('without a file, or with a folder in its place, nothing fits', (t) => {
    const dir = folder(t, null);
    for (const make of [() => {}, () => mkdirSync(join(dir, LOCAL_KEY_FILE)), () => rmSync(dir, { recursive: true })]) {
        make();
        assert.equal(readLocalKey(dir), null);
        for (const header of ['', undefined, KEY]) assert.equal(localKeyFits(HERE, header, dir), false);
    }
});
