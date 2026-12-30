// The licence keys (#459) on their ways between SQLite and PostgreSQL: `database move`, the copy before a migration, `database put-back` and the way back
// with `database use` take each as it is stored, encrypted, and licence.key stays in the data folder, where no command makes, writes or removes one.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { keyFileToEncrypt, LICENCE_KEY_FILE } from '../src/db/licence-key-file.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { licenceKeys } from '../src/stock/licence-key.ts';
import { companies } from './db-next-cases.ts';
import { command, dataFolder, onFile } from './postgres-move-cases.ts';
import { onPostgres, testDatabase } from './postgres-helpers.ts';
import { migrateTo, valuesOf } from './postgres-migrate-cases.ts';

const KEY = 'M4RK3R–Köln', ADD = "INSERT INTO SoftwareEntries (Name, Seats, LicenceKey, CreatedAt, UpdatedAt) VALUES ('Office', 5, ?, '2026-12-20 08:00:00', '2026-12-20 08:00:00')";
const inFile = (file: string): unknown => onFile(file, (db) => db.prepare('SELECT LicenceKey FROM SoftwareEntries').get()!['LicenceKey']);
const inPostgres = (address: string): string => valuesOf(address, 'SELECT "LicenceKey" FROM "SoftwareEntries"').join();

test('moved, copied, put back and with the old file again: a licence key stays the same encrypted text, and the file of the key as it is', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const { data, file } = dataFolder(t), address = testDatabase(t), env = { ITEMLOGISTICS_DATABASE: address, ITEMLOGISTICS_DATA: data };
    const keys = licenceKeys(() => data, () => {}), stored = keys.encrypt(KEY), text = (): string => readFileSync(join(data, LICENCE_KEY_FILE), 'utf8'), saved = text();
    onFile(file, (db) => db.prepare(ADD).run(stored));
    const moved = await command(['database', 'move', '--from', file], env);
    assert.equal(moved.code, 0, moved.out);
    assert.deepEqual([inPostgres(address), keys.open(inPostgres(address)), text()], [stored, { key: KEY }, saved]);

    const later = migrateTo(address, [...MIGRATIONS, companies], 'start', undefined, { copyTo: data });
    assert.equal(later.code, 0, later.reason);
    const copy = join(data, 'backups', readdirSync(join(data, 'backups')).find((name) => name.endsWith('.db'))!);
    assert.equal(inFile(copy), stored);
    assert.ok(!readFileSync(copy).includes('M4RK3R'));
    const empty = testDatabase(t), back = await command(['database', 'put-back', '--from', copy], { ...env, ITEMLOGISTICS_DATABASE: empty });
    assert.equal(back.code, 0, back.out);
    assert.deepEqual([inPostgres(empty), text()], [stored, saved]);

    const used = await command(['database', 'use', '--db', file], { ITEMLOGISTICS_DATA: data });
    assert.equal(used.code, 0, used.out + used.err);
    assert.deepEqual([inFile(file), text(), keyFileToEncrypt(data).keys.length], [stored, saved, 1]);
    assert.ok(![moved, back, used].some(({ out, err }) => (out + err).includes(stored) || (out + err).includes(saved.split(' ').at(-1)!.trim())));
});

test('without a licence key, and with one whose file is gone, no command makes a file', { ...onPostgres, timeout: 300_000 }, async (t) => {
    for (const stored of [null, `v1.0123abcd.${Buffer.alloc(40).toString('base64url')}`]) {
        const { data, file } = dataFolder(t), address = testDatabase(t);
        onFile(file, (db) => db.prepare(ADD).run(stored));
        const moved = await command(['database', 'move', '--from', file], { ITEMLOGISTICS_DATABASE: address, ITEMLOGISTICS_DATA: data });
        assert.equal(moved.code, 0, moved.out);
        assert.deepEqual([inPostgres(address), readdirSync(data).filter((name) => name.includes('licence'))], [stored ?? '', []]);
    }
});
