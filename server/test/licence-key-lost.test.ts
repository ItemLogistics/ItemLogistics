// The licence keys (#459) while licence.key is missing, another one or damaged: none is given out, no plain text takes its place, and all else goes on,
// so that another key can be entered, one removed and an entry deleted. The file is never made in a read, and never written once it is there. Then what
// Settings > Database says about it, and the backup of another server. The file itself: licence-key.test.ts.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { keyFileToEncrypt, LICENCE_KEY_FILE, readKeyFile } from '../src/db/licence-key-file.ts';
import { encrypted, licenceKeys } from '../src/stock/licence-key.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { folderOf, onlySqlite, POSTGRES, whole } from './any-db.ts';
import { tempFolder } from './db-helpers.ts';
import { assets, fingerprintLib, texts } from './pages-helpers.ts';
import { site } from './restore-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { licence, withSoftware } from './software-helpers.ts';
import { justSent, longer, NOW, rows, setting, sql } from './step7-helpers.ts';

const KEY = 'licence-key-lost-'.padEnd(43, 'k'), KIM = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url');
const NOT_SAVED = "The licence key cannot be saved, so nothing was saved. The file licence.key in the data folder of the server cannot be made or read; the server's log names the reason.";
const NOT_READ = 'This licence key cannot be read. The file licence.key in the data folder of the server is missing or is another one. Put the right file back, or enter the key again.';
const NICHT_LESBAR = 'Dieser Lizenzschlüssel ist nicht lesbar. Die Datei licence.key im Datenordner des Servers fehlt oder ist eine andere. Die richtige Datei zurücklegen oder den Schlüssel neu eingeben.';

function fixture(t: TestContext) {
    const s = withSoftware(t), folder = folderOf(s.file), path = join(folder, LICENCE_KEY_FILE), lines: unknown[] = [];
    setting(s.file, 'module.audit.enabled', 'true');
    const app = createApp(KEY, texts, (level, msg, fields = {}) => void lines.push([level, msg, fields]), { assets, db: longer(s.access), now: () => NOW });
    return {
        ...s, folder, path, lines,
        ask: async (at: string, body?: unknown, lang = 'en'): Promise<[number, string]> => {
            const res = await app.request(`http://node${at}`, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body),
                headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, ...justSent(), 'Content-Type': 'application/json', [ROLES_HEADER]: 'Manager', [USER_HEADER]: KIM } });
            if (at.endsWith('/key')) assert.match(res.headers.get('cache-control') ?? '', /no-store/);
            return [res.status, await res.text()];
        },
        file: s.file,
        text: (): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null),
        shown: (): number => rows(s.file, "SELECT Id FROM AuditEntries WHERE Action = 'LicenceKeyShown'").length,
        /** Puts another key into the place of the file, as the app would make one. */
        another: (): string => {
            const other = tempFolder(t);
            keyFileToEncrypt(other);
            writeFileSync(path, readFileSync(join(other, LICENCE_KEY_FILE)), { mode: 0o600 });
            return readFileSync(path, 'utf8');
        },
    };
}

/** What can have become of the file; made: whether the app may make a new one. */
const LOST: readonly [string, (s: ReturnType<typeof fixture>) => void, string, boolean][] = [
    ['missing', (s) => rmSync(s.path), 'licence.key is missing', true],
    ['another one', (s) => void s.another(), 'licence.key is another one: it has no line with the key', false],
    ['damaged', (s) => writeFileSync(s.path, `${s.text()!}half a li`), 'line 3 of licence.key is no key', false],
    ['a folder', (s) => { rmSync(s.path); mkdirSync(s.path); }, 'licence.key is no file', false],
];

test('Show key without the right file: a refusal with a text, recorded by nobody and in the log without anything of it; the file is not made', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence({ key: 'M4RK3R-1' })), at = `/api/software/${id}/key`, saved = s.text()!, stored = s.sealed(id)!;
    let shown = 0;
    for (const [what, lose, why] of LOST) {
        lose(s);
        const before = [readdirSync(s.folder), whole(s.file)];
        s.lines.length = 0;
        assert.deepEqual(await s.ask(at), [400, NOT_READ], what);
        assert.deepEqual(await s.ask(at, undefined, 'de'), [400, NICHT_LESBAR], what);
        assert.deepEqual([[readdirSync(s.folder), whole(s.file)], s.shown()], [before, shown], what);
        assert.equal(s.lines.length, 2, what);
        for (const [level, msg, { path, reason }] of s.lines as [string, string, { path: string; reason: string }][]) {
            assert.deepEqual([level, msg, path, reason.startsWith(why)], ['warn', 'a licence key was not shown, as it cannot be read', at, true], reason);
            assert.ok(![saved.split(' ').at(-1)!.trim(), stored, stored.split('.')[2]!, 'M4RK3R'].some((secret) => JSON.stringify(s.lines).includes(secret)), what);
        }
        rmSync(s.path, { recursive: true, force: true });
        // Back in its place it works at once
        writeFileSync(s.path, saved, { mode: 0o600 });
        assert.deepEqual(await s.ask(at), [200, '{"key":"M4RK3R-1"}'], what);
        assert.equal(s.shown(), ++shown, what);
    }
    // One that is stored in another way is no key either, whatever it looks like
    for (const text of ['M4RK3R-1', stored.slice(0, -2), `${stored.slice(0, -1)}${stored.endsWith('A') ? 'Q' : 'A'}`]) {
        sql(s.file, 'UPDATE SoftwareEntries SET LicenceKey = ? WHERE Id = ?', text, id);
        assert.deepEqual(await s.ask(at), [400, NOT_READ]);
    }
    assert.equal(s.shown(), shown);
});

test('without the right file an entry can be changed, renewed, given another key, freed of it and deleted', async (t) => {
    for (const [what, lose, , isMade] of LOST) {
        const s = fixture(t), [id, second, third] = [await s.add('licence', licence({ key: 'OLD-1', endsOn: '2027-01-31' })), await s.add('licence', licence({ key: 'OLD-2' })), await s.add('licence', licence({ key: 'OLD-3' }))];
        const stored = [id, second, third].map(s.sealed), saved = s.text()!;
        lose(s);
        const lost = existsSync(s.path) && what !== 'a folder' ? s.text() : null;
        // An empty field keeps the one that is stored, and nothing asks for the file
        await s.change(id, licence({ key: '  ', endsOn: '2027-01-31', notes: 'x' }));
        await s.renew(id, '2027-01-31', '2028-01-31', { seats: 6 });
        assert.deepEqual([[id, second, third].map(s.sealed), s.stored()[0]!.at(-1), s.stored()[0]![4]], [stored, 'x', '2028-01-31'], what);
        await s.change(third, licence(), { removeKey: true });
        assert.equal(s.sealed(third), null);
        assert.ok(!existsSync(s.path) || !isMade, `${what}: nothing was encrypted, so there is no new file`);

        const works = what === 'missing' || what === 'another one';
        if (works) {
            // The same one again too: that it is the same cannot be known
            await s.change(second, licence({ key: 'OLD-2' }));
            await s.renew(id, '2028-01-31', '2029-01-31', { key: 'NEW-1' });
            assert.deepEqual([s.key(id), s.key(second)], ['NEW-1', 'OLD-2']);
            assert.notEqual(s.sealed(second), stored[1]);
            assert.deepEqual(await s.ask(`/api/software/${id}/key`), [200, '{"key":"NEW-1"}']);
            if (lost !== null) assert.equal(s.text(), lost, 'the file that is there is not written');
            // With the line of the old file below the new one everything can be read
            sql(s.file, 'UPDATE SoftwareEntries SET LicenceKey = ? WHERE Id = ?', stored[1]!, second);
            writeFileSync(s.path, `${s.text()!}${saved}`);
            assert.deepEqual([s.key(id), s.key(second)], ['NEW-1', 'OLD-2']);
        } else {
            for (const booking of [() => s.add('licence', licence({ key: 'M4RK3R' })), () => s.change(second, licence({ key: 'M4RK3R', notes: 'not saved' })), () => s.renew(id, '2028-01-31', '2029-01-31', { key: 'M4RK3R' })])
                await s.refused(booking, NOT_SAVED);
            assert.deepEqual([...new Set(s.keyLines)], [JSON.stringify(['warn', 'a licence key was not saved, as the file that encrypts it cannot be used', { reason: what === 'damaged' ? 'line 3 of licence.key is no key' : 'licence.key is no file' }])]);
            if (lost !== null) assert.equal(s.text(), lost, what);
        }
        await s.remove(second);
        assert.deepEqual([s.sealed(second), s.stored().length], [null, 2], what);
    }
});

test('the file cannot be made: nothing is stored, no plain text either, and it works once it can', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence());
    // With PostgreSQL the data folder can be gone while the database is there
    assert.throws(() => licenceKeys(() => join(s.folder, 'gone'), () => {}).encrypt('M4RK3R'), { message: 'licence.key cannot be made (ENOENT)' });
    mkdirSync(s.path);
    for (const [path, more] of [['add', { kind: 'licence' }], ['change', { id, updatedAt: s.updatedAt(id), removeKey: false }]] as const) {
        const before = whole(s.file);
        assert.deepEqual(await s.ask(`/api/software/${path}`, { requestId: path, name: 'Adobe CC', seats: 5, key: 'M4RK3R', ...more }), [400, NOT_SAVED]);
        assert.equal(whole(s.file), before);
    }
    assert.deepEqual(s.lines, Array.from({ length: 2 }, () => ['warn', 'a licence key was not saved, as the file that encrypts it cannot be used', { reason: 'licence.key is no file' }]));
    rmSync(s.path, { recursive: true });
    // The same request again: it was refused, so it is not one that was done
    assert.equal((await s.ask('/api/software/change', { requestId: 'change', id, updatedAt: s.updatedAt(id), removeKey: false, name: 'Adobe CC', seats: 5, key: 'M4RK3R' }))[0], 200);
    assert.deepEqual([s.key(id), readKeyFile(s.folder)!.keys.length], ['M4RK3R', 1]);
});

test('the same key again changes nothing, and what looks like an encrypted one is a key as any other', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence({ key: 'AB-12', endsOn: '2027-01-31' })), stored = s.sealed(id)!, at = s.updatedAt(id), saved = s.text();
    await s.change(id, licence({ key: ' AB-12\n', endsOn: '2027-01-31' }));
    assert.deepEqual([s.sealed(id), s.updatedAt(id)], [stored, at]);
    await s.renew(id, '2027-01-31', '2028-01-31', { key: 'AB-12' });
    assert.equal(s.sealed(id), stored);
    // Typed from the database: it is encrypted once more, and comes back as typed
    await s.change(id, licence({ key: stored, endsOn: '2028-01-31' }));
    assert.ok(s.sealed(id) !== stored && s.key(id) === stored);
    assert.deepEqual(await s.ask(`/api/software/${id}/key`), [200, JSON.stringify({ key: stored })]);
    assert.equal(s.text(), saved);
});

const NOTE = 'The licence keys are encrypted in the backup. They can only be read with the file licence.key from the data folder of this server. It is not in the backup and needs a copy of its own.';
const FOLDER = 'Certificates and keys are in the data folder of this server and need a backup of their own', LOOK = 'The file licence.key in the data folder of this server is missing, damaged or another one. Put the right file back, or add its line to the file that is there.';
test('Settings > Database names the file while a licence key is stored, and says how many cannot be read', async (t) => {
    const s = settingsApp(t), folder = folderOf(s.file), path = join(folder, LICENCE_KEY_FILE), log = (): void => {};
    const page = async (lang = 'en', roles = 'Admin'): Promise<string> => (await (await s.ask('?tab=database', { lang, roles })).text()).replace(/&#x([0-9A-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16))).replaceAll('&#39;', "'");
    const add = (name: string, key: string | null): void => void sql(s.file, "INSERT INTO SoftwareEntries (Name, Seats, LicenceKey, CreatedAt, UpdatedAt) VALUES (?, 5, ?, '2026-12-01 08:00:00', '2026-12-01 08:00:00')", name, key);
    const note = (text: string): string => /<div class="il-note[^>]*data-licence-keys>[^]*?<\/div>\s*<\/div>/.exec(text)?.[0] ?? '';
    const none = await page();
    add('Debian', null);
    assert.equal(fingerprintLib.fingerprint(await page()).record.body, fingerprintLib.fingerprint(none).record.body, 'without a licence key nothing is another one');
    assert.ok(!none.includes(LICENCE_KEY_FILE) && !none.includes('data-licence-keys') && (!POSTGRES || none.includes(`${FOLDER}.</p>`)));
    assert.deepEqual(readdirSync(folder).filter((name) => name.includes('licence')), []);

    const keys = licenceKeys(() => folder, log);
    add('A', keys.encrypt('M4RK3R'));
    for (const on of ['true', 'false']) {
        setting(s.file, 'module.software.enabled', on);
        const now = await page();
        assert.ok(!note(now).includes('il-note-alarm'), on);
        if (POSTGRES) assert.ok(now.includes(`${FOLDER}, also the file licence.key: without it the licence keys cannot be read.</p>`) && note(now) === '');
        else assert.ok(note(now).includes(`<div>${NOTE}</div>`) && now.indexOf('data-licence-keys') < now.indexOf('handler=DownloadBackup'));
    }
    const german = await page('de');
    assert.ok(german.includes(POSTGRES ? 'brauchen eine eigene Sicherung, auch die Datei licence.key: Ohne sie sind die Lizenzschlüssel nicht lesbar.</p>' : 'Die Lizenzschlüssel sind in der Sicherung verschlüsselt.'));
    for (const roles of ['Manager', 'Viewer']) assert.ok(!(await page('en', roles)).includes(LICENCE_KEY_FILE), 'only for admins');

    const saved = readFileSync(path, 'utf8'), alarm = async (text: string): Promise<void> => {
        const now = note(await page());
        assert.ok(now.startsWith('<div class="il-note il-note-alarm"') && now.includes(`<strong>${text}</strong> ${LOOK}${POSTGRES ? '' : ` ${NOTE}`}</div>`), now);
    };
    rmSync(path);
    await alarm('1 licence key cannot be read.');
    assert.ok(!existsSync(path), 'a page makes no file');
    // One that is new can be read, the others cannot, also what is no encrypted key at all
    add('B', keys.encrypt('new'));
    add('C', 'M4RK3R');
    await alarm('2 licence keys cannot be read.');
    assert.ok(note(await page('de')).includes('<strong>2 Lizenzschlüssel sind nicht lesbar.</strong> Die Datei licence.key im Datenordner dieses Servers fehlt, ist beschädigt oder eine andere.'));
    sql(s.file, "DELETE FROM SoftwareEntries WHERE Name = 'C'");
    writeFileSync(path, `${readFileSync(path, 'utf8')}${saved}`);
    assert.ok(!note(await page()).includes('il-note-alarm'), 'with the line of the old file');
    writeFileSync(path, 'damaged');
    await alarm('2 licence keys cannot be read.');
    for (const text of [await page(), JSON.stringify(s.lines)]) assert.ok(!/M4RK3R|v1\./.test(text) && !text.includes(saved.split(' ').at(-1)!.trim()));
});

test('a backup of this server is read at once; of one of another server the keys, once its line is there', onlySqlite('a backup that is restored here is a SQLite file'), async (t) => {
    const s = site(t), other = tempFolder(t), path = join(s.folder, LICENCE_KEY_FILE);
    const keys = licenceKeys(() => s.folder, () => {}), theirs = encrypted('THEIRS', keyFileToEncrypt(other).keys[0]!);
    const add = (key: string): string => `INSERT INTO SoftwareEntries (Name, Seats, LicenceKey, CreatedAt, UpdatedAt) VALUES ('A', 5, '${key}', '2026-12-01 08:00:00', '2026-12-01 08:00:00')`;
    const stored = (): string => String(rows(s.live, 'SELECT LicenceKey FROM SoftwareEntries')[0]!['LicenceKey']);
    const own = s.backup(add(keys.encrypt('OURS'))), foreign = s.backup(add(theirs)), saved = readFileSync(path, 'utf8');
    assert.equal(await s.restore(own), null);
    assert.deepEqual([keys.open(stored()), readFileSync(path, 'utf8')], [{ key: 'OURS' }, saved]);
    assert.equal(await s.restore(foreign), null);
    assert.equal(stored(), theirs);
    assert.deepEqual([keys.open(stored()), readFileSync(path, 'utf8')], [{ why: `licence.key is another one: it has no line with the key ${theirs.split('.')[1]}` }, saved]);
    writeFileSync(path, saved + readFileSync(join(other, LICENCE_KEY_FILE), 'utf8'));
    assert.deepEqual([keys.open(stored()), keys.encrypt('x').slice(0, 12)], [{ key: 'THEIRS' }, `v1.${readKeyFile(s.folder)!.keys[0]!.id}.`]);
});
