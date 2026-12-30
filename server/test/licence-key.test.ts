// How a licence key is encrypted (#459, stock/licence-key.ts), and the file with the key for it (db/licence-key-file.ts): licence.key is made once,
// whole and never in the place of something else, and what cannot be read says so without anything of its content. What the bookings, the route and
// the settings do without the file is in licence-key-lost.test.ts, the updater in update-licence-key.test.ts.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import fs, { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isKeyFileDraft, KEY_FILE_MAX_BYTES, KeyFileError, keyFileToEncrypt, LICENCE_KEY_FILE, readKeyFile, type FileKey } from '../src/db/licence-key-file.ts';
import { encrypted, licenceKeys, opened, type Opened } from '../src/stock/licence-key.ts';
import { tempFolder } from './db-helpers.ts';

const AS_ROOT = process.getuid?.() === 0;
const newKey = (): { line: string; key: FileKey } => {
    const bytes = randomBytes(32), id = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
    return { line: `${id} ${bytes.toString('hex')}`, key: { id, bytes } };
};
const at = (dir: string): string => join(dir, LICENCE_KEY_FILE);
const put = (dir: string, text: string | Buffer, mode = 0o600): void => { writeFileSync(at(dir), text); chmodSync(at(dir), mode); };
/** Neither read nor made, for this reason; what is there stays as it is. */
function refused(dir: string, why: string | RegExp): void {
    const is = (): unknown => { const { ino, mode, mtimeMs, size } = lstatSync(at(dir)); return [ino, mode, mtimeMs, size, readdirSync(dir)]; };
    const before = is();
    for (const what of [readKeyFile, keyFileToEncrypt]) assert.throws(() => what(dir), (error) => {
        assert.ok(error instanceof KeyFileError);
        if (typeof why === 'string') assert.equal(error.message, why); else assert.match(error.message, why);
        return true;
    });
    assert.deepEqual(is(), before);
}
const whyOf = (found: Opened): string => ('key' in found ? assert.fail('it was read') : found.why);

test('the file is made by the first who encrypts, for its owner alone, and stays the same one', (t) => {
    const dir = tempFolder(t), before = process.umask(0);
    try {
        assert.equal(readKeyFile(dir), null);
        assert.deepEqual(readdirSync(dir), [], 'reading makes none');
        const made = keyFileToEncrypt(dir), text = readFileSync(at(dir), 'utf8');
        assert.equal(statSync(at(dir)).mode & 0o7777, 0o600);
        assert.match(text, /^# [^\n]+\n[0-9a-f]{8} [0-9a-f]{64}\n$/);
        assert.deepEqual([made.keys.length, made.isOpen, made.keys[0]!.bytes.length], [1, false, 32]);
        assert.equal(made.keys[0]!.id, createHash('sha256').update(made.keys[0]!.bytes).digest('hex').slice(0, 8));
        assert.deepEqual([readKeyFile(dir), keyFileToEncrypt(dir)], [made, made]);
        assert.deepEqual([readFileSync(at(dir), 'utf8'), readdirSync(dir)], [text, [LICENCE_KEY_FILE]]);
        const other = tempFolder(t);
        assert.notEqual(keyFileToEncrypt(other).keys[0]!.id, made.keys[0]!.id);
    } finally {
        process.umask(before);
    }
});

test('many at the same time, in processes of their own: one file, and each has the key that is in it', async (t) => {
    const dir = tempFolder(t), go = join(tempFolder(t), 'go'), file = pathToFileURL(join(import.meta.dirname, '../src/db/licence-key-file.ts')).href;
    const code = `import { existsSync } from 'node:fs'; import { keyFileToEncrypt } from ${JSON.stringify(file)};
        process.stdout.write('ready\\n'); while (!existsSync(${JSON.stringify(go)})); process.stdout.write(keyFileToEncrypt(${JSON.stringify(dir)}).keys.map(({ id }) => id).join());`;
    let ready = 0;
    const all = Array.from({ length: 6 }, () => new Promise<string>((resolve, reject) => {
        const child = execFile(process.execPath, ['--input-type=module', '-e', code], (error, stdout, stderr) => (error === null ? resolve(stdout.split('\n')[1]!) : reject(new Error(stderr))));
        child.stdout!.once('data', () => { if (++ready === 6) writeFileSync(go, ''); });
    }));
    const ids = await Promise.all(all);
    assert.deepEqual(ids, ids.map(() => readKeyFile(dir)!.keys[0]!.id));
    assert.deepEqual([readKeyFile(dir)!.keys.length, readdirSync(dir)], [1, [LICENCE_KEY_FILE]]);
});

test('somebody who makes the file in between is the one: it is neither replaced nor added to', (t) => {
    const dir = tempFolder(t), { line, key } = newKey(), link = fs.linkSync;
    t.mock.method(fs, 'linkSync', (from: string, to: string) => { put(dir, line); link(from, to); });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.deepEqual(keyFileToEncrypt(dir).keys, [key]);
    assert.deepEqual([readFileSync(at(dir), 'utf8'), readdirSync(dir)], [line, [LICENCE_KEY_FILE]]);
});

test('the first line encrypts and each of them decrypts; empty lines and those with # say nothing', (t) => {
    const dir = tempFolder(t), old = newKey(), now = newKey();
    put(dir, `${old.line}\n`);
    const keys = licenceKeys(() => dir, () => assert.fail('nothing to say')), before = keys.encrypt('of the old one');
    put(dir, `# new\r\n\r\n  ${now.line.toUpperCase()}\t\r\n#${newKey().line}\n${old.line.replace(' ', ' \t ')}`);
    const after = keys.encrypt('of the new one');
    assert.deepEqual([before, after].map((stored) => stored.slice(0, 12)), [`v1.${old.key.id}.`, `v1.${now.key.id}.`]);
    assert.deepEqual([keys.open(before), keys.open(after)], [{ key: 'of the old one' }, { key: 'of the new one' }]);
    put(dir, now.line);
    assert.deepEqual([keys.open(before), keys.open(after)], [{ why: `licence.key is another one: it has no line with the key ${old.key.id}` }, { key: 'of the new one' }]);
});

test('a file that is not one with keys cannot be read, and is left as it is', (t) => {
    const { line, key } = newKey(), hex = key.bytes.toString('hex');
    for (const [text, why] of [
        ['', 'licence.key has no key'], ['\n# none\n', 'licence.key has no key'], [`${line}\nx`, 'line 2 of licence.key is no key'], [hex, 'line 1 of licence.key is no key'],
        [line.slice(0, -1), 'line 1 of licence.key is no key'], [`${line}0`, 'line 1 of licence.key is no key'], [`# x\n00000000 ${hex}`, 'line 2 of licence.key is no key'],
        [`${line} more`, 'line 1 of licence.key is no key'], [randomBytes(200), /^line \d+ of licence\.key is no key$/],
        [`${line}\n${'#'.repeat(KEY_FILE_MAX_BYTES)}`, 'licence.key is larger than 65536 bytes'],
    ] as const) {
        const dir = tempFolder(t);
        put(dir, text);
        refused(dir, why);
    }
    const largest = tempFolder(t);
    put(largest, `${line}\n`.padEnd(KEY_FILE_MAX_BYTES, '#'));
    assert.deepEqual(keyFileToEncrypt(largest).keys, [key]);

    // A link is not followed, not even one that leads to nothing or to a good file
    const target = tempFolder(t), linked = tempFolder(t), nowhere = tempFolder(t), folder = tempFolder(t), pipe = tempFolder(t);
    put(target, line);
    symlinkSync(at(target), at(linked));
    refused(linked, 'licence.key is a link');
    symlinkSync(join(target, 'nothing'), at(nowhere));
    refused(nowhere, 'licence.key is a link');
    assert.deepEqual(readdirSync(target), [LICENCE_KEY_FILE]);
    mkdirSync(at(folder));
    refused(folder, 'licence.key is no file');
    execFileSync('mkfifo', [at(pipe)]);
    refused(pipe, 'licence.key is no file');
    // A data folder that is a link is another matter
    const dataLink = join(target, 'data');
    symlinkSync(tempFolder(t), dataLink);
    assert.deepEqual(keyFileToEncrypt(dataLink), readKeyFile(dataLink));
});

test('a folder or a file that nobody may write or read: no key, and nothing is left', { skip: AS_ROOT && 'root may read and write everything' }, (t) => {
    const dir = tempFolder(t), closed = tempFolder(t);
    chmodSync(dir, 0o500);
    try {
        assert.throws(() => keyFileToEncrypt(dir), new KeyFileError('licence.key cannot be made (EACCES)'));
        assert.deepEqual(readdirSync(dir), []);
    } finally {
        chmodSync(dir, 0o700);
    }
    put(closed, newKey().line, 0);
    refused(closed, 'licence.key cannot be opened (EACCES)');
});

test('a disk that is full or fails at any step: no key that is not on the disk, and no half a file', (t) => {
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    const fails = (name: 'openSync' | 'writeFileSync' | 'fsyncSync' | 'linkSync', times: number, code = 'ENOSPC'): void => {
        const real = fs[name] as (...args: unknown[]) => unknown;
        let calls = 0;
        t.mock.method(fs, name, (...args: unknown[]) => {
            if (name === 'openSync' && args[1] !== 'wx') return real(...args);
            if (++calls === times) throw Object.assign(new Error('of the system'), { code });
            return real(...args);
        });
        syncBuiltinESMExports();
    };
    // The first sync is for the draft, the second for the file under its name and the third for the folder
    for (const [name, times, message, isThere] of [['openSync', 1, 'made', false], ['writeFileSync', 1, 'made', false], ['fsyncSync', 1, 'made', false], ['linkSync', 1, 'made', false],
        ['fsyncSync', 2, 'written to the disk', true], ['fsyncSync', 3, 'written to the disk', true]] as const) {
        const dir = tempFolder(t);
        fails(name, times);
        assert.throws(() => keyFileToEncrypt(dir), new KeyFileError(`licence.key cannot be ${message} (ENOSPC)`));
        t.mock.restoreAll();
        syncBuiltinESMExports();
        assert.deepEqual(readdirSync(dir), isThere ? [LICENCE_KEY_FILE] : [], `${name} ${times}`);
        assert.equal(keyFileToEncrypt(dir).keys.length, 1, 'the next one works');
    }
    // Where nothing can be written, the file that is there is on the disk
    const dir = tempFolder(t);
    put(dir, newKey().line);
    fails('fsyncSync', 1, 'EROFS');
    assert.equal(keyFileToEncrypt(dir).keys.length, 1);
});

test('a file that others may read is used, and the log has it once', (t) => {
    const dir = tempFolder(t), lines: unknown[] = [], keys = licenceKeys(() => dir, (...line) => void lines.push(line));
    put(dir, newKey().line, 0o640);
    const stored = keys.encrypt('AB-12');
    assert.deepEqual([keys.open(stored), keys.open(stored)], [{ key: 'AB-12' }, { key: 'AB-12' }]);
    assert.deepEqual(lines, [['warn', 'other users of this computer can read or change licence.key in the data folder: give it the mode 0600', {}]]);
    assert.equal(statSync(at(dir)).mode & 0o777, 0o640);
});

test('without a file that can be used nothing is encrypted, and the log says why', (t) => {
    const dir = tempFolder(t), lines: unknown[] = [], keys = licenceKeys(() => dir, (...line) => void lines.push(line)), stored = keys.encrypt('AB-12');
    assert.deepEqual(lines, []);
    put(dir, 'S3CR3T');
    assert.throws(() => keys.encrypt('AB-12'), KeyFileError);
    assert.deepEqual(lines, [['warn', 'a licence key was not saved, as the file that encrypts it cannot be used', { reason: 'line 1 of licence.key is no key' }]]);
    assert.deepEqual(keys.open(stored), { why: 'line 1 of licence.key is no key' });
    fs.rmSync(at(dir));
    assert.deepEqual([keys.open(stored), existsSync(at(dir))], [{ why: 'licence.key is missing' }, false]);
});

test('every text comes back as it was typed, and is another one in the database each time', () => {
    const { key } = newKey(), file = { keys: [key], isOpen: false };
    const seen = new Set<string>();
    for (const text of ['A', 'AB-12', 'x'.repeat(4_000), 'ß'.repeat(4_000), 'Schlüssel für Köln\nzweite Zeile\t–', '\u{1F511}\u0301', ' \r\n', `v1.${key.id}.${Buffer.alloc(40).toString('base64url')}`, encrypted('AB-12', key)]) {
        for (let i = 0; i < 2; i++) {
            const stored = encrypted(text, key);
            assert.match(stored, new RegExp(`^v1\\.${key.id}\\.[A-Za-z0-9_-]+$`));
            assert.equal(Buffer.from(stored.split('.')[2]!, 'base64url').length, 12 + Buffer.byteLength(text) + 16);
            assert.ok(!seen.has(stored) && (text.length === 1 || !stored.includes(text)));
            seen.add(stored);
            assert.deepEqual(opened(stored, file), { key: text });
        }
    }
});

test('a stored text that was changed, cut, made for something else or is no encrypted one is never given out', () => {
    const { key } = newKey(), other = newKey().key, file = { keys: [other, key], isOpen: false }, stored = encrypted('AB-12', key), sealed = Buffer.from(stored.split('.')[2]!, 'base64url');
    const as = (bytes: Buffer, id = key.id): string => `v1.${id}.${bytes.toString('base64url')}`;
    assert.deepEqual(opened(as(sealed), file), { key: 'AB-12' });
    // Every single byte counts: of what is random, of the text and of the tag
    for (let i = 0; i < sealed.length; i++) {
        const changed = Buffer.from(sealed);
        changed[i]! ^= 1;
        assert.equal(whyOf(opened(as(changed), file)), 'what is stored is damaged', String(i));
    }
    for (let length = 0; length < sealed.length; length++) assert.equal(whyOf(opened(as(sealed.subarray(0, length)), file)), length > 28 ? 'what is stored is damaged' : 'what is stored is no encrypted key', String(length));
    assert.equal(whyOf(opened(as(Buffer.concat([sealed, Buffer.alloc(1)])), file)), 'what is stored is damaged');
    assert.equal(whyOf(opened(as(sealed, other.id), file)), 'what is stored is damaged');
    assert.equal(whyOf(opened(as(sealed, '0123abcd'), file)), 'licence.key is another one: it has no line with the key 0123abcd');
    // The same key for another purpose, and a shorter tag
    for (const [aad, tag] of [['ItemLogistics', 16], ['ItemLogistics licence key v1', 12], ['ItemLogistics licence key v1', 4]] as const) {
        const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key.bytes, iv, { authTagLength: tag });
        cipher.setAAD(Buffer.from(aad));
        const made = as(Buffer.concat([iv, cipher.update('x'.repeat(40)), cipher.final(), cipher.getAuthTag()]));
        assert.equal(whyOf(opened(made, file)), 'what is stored is damaged', `${aad} ${tag}`);
    }
    for (const text of ['', 'AB-12', 'v1.', `v1.${key.id}.`, `v1.${key.id}`, stored.replace('v1', 'v2'), stored.toUpperCase(), ` ${stored}`, `${stored}\n`, `${stored}=`, stored.replace(key.id, key.id.slice(1)), `${stored}.x`]) {
        const why = whyOf(opened(text, file));
        assert.equal(why, 'what is stored is no encrypted key', text);
    }
    // Two lines with the same id, which nobody has seen: each is tried
    assert.deepEqual(opened(stored, { keys: [{ id: key.id, bytes: other.bytes }, key], isOpen: false }), { key: 'AB-12' });
});

test('the names of a draft are those the updater leaves out, and no other', () => {
    for (const [name, is] of [['.licence.key.0123456789abcdef.new', true], ['licence.key', false], ['.licence.key.0123456789abcdef', false], ['x/.licence.key.0123456789abcdef.new', false], ['.licence.key.new', false], ['.licenceXkey.0123456789abcdef.new', false]] as const)
        assert.equal(isKeyFileDraft(name), is, name);
});
