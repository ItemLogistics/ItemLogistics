// m0010_no_tunnels: the settings of the tunnels are deleted, among them the token and the private SSH key, counted and never
// logged, and nothing else changes; the file is wiped, so neither these nor values replaced earlier stay in the file or its
// -wal; without room for the wipe the migration alone zeroes what it deletes; at a start, at a restore, on a database of a
// release before the migrator, and again after a release before this one wrote them once more. A migrator of that release finds the result newer, starts and changes nothing.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type MigrateOptions, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import { TUNNEL_SETTINGS } from '../src/db/migrations/m0010-no-tunnels.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { currentShape, digest, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0010_no_tunnels');
/** The migrator of a release with tunnels. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO10: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);

/** Text that must not survive: a token replaced before the update, and what m0010 deletes. */
const OLD_TOKEN = 'old-token-marker-51fe', TOKEN = `token-marker-9a07${'.'.repeat(80)}`, KEY = 'private-key-marker-c3d4';
const MARKERS = [OLD_TOKEN, TOKEN, KEY];
const VALUES: Record<(typeof TUNNEL_SETTINGS)[number], string | null> = {
    'tunnel.autostart': 'named', 'tunnel.token': TOKEN, 'tunnel.url': 'https://named.example.test', 'tunnel.lt.subdomain': null, 'tunnel.serveo.subdomain': 'shop',
    'serveo.ssh.public': 'ssh-rsa AAAA test', 'serveo.ssh.private': `-----BEGIN OPENSSH PRIVATE KEY-----\n${KEY}\n`, 'privacy.tunnels': 'false',
};
/** Settings of others, some with names that come close */
const KEPT = { 'privacy.maps': 'false', 'https.enabled': 'true', 'tunnel': 'x', 'tunnel.tokens': 'x', 'serveo.ssh': 'x' };

function migrateIn(file: string, mode: Mode = 'start', more: Partial<MigrateOptions> = {}): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations: UPTO10, ...more }), lines };
}

function withDb<T>(file: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db));
const settingsOf = (file: string): Record<string, unknown> => withDb(file, (db) =>
    Object.fromEntries(db.prepare('SELECT Key, Value FROM AppSettings ORDER BY Id').all().map((r) => [String(r['Key']), r['Value']])));
const put = (db: DatabaseSync, values: Record<string, string | null>): void => {
    for (const [key, value] of Object.entries(values)) db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, 'x')").run(key, value);
};
function markersIn(file: string): string[] {
    const bytes = [file, `${file}-wal`].filter((f) => existsSync(f)).map((f) => readFileSync(f).toString('latin1')).join('');
    return MARKERS.filter((m) => bytes.includes(m));
}

/** A database of a release with tunnels that were used; a longer token took the place of the first one. */
function usedDb(t: T, migrations: readonly Migration[] | null = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    if (migrations !== null) assert.equal(migrateIn(file, 'start', { migrations }).code, 0);
    withDb(file, (db) => {
        put(db, { ...VALUES, 'tunnel.token': OLD_TOKEN, ...KEPT });
        // It does not fit in the old cell, so the old value stays in a freeblock of the page
        db.prepare("UPDATE AppSettings SET Value = ? WHERE Key = 'tunnel.token'").run(TOKEN);
    });
    return file;
}
const withoutTunnels = (settings: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(settings).filter(([key]) => !Object.hasOwn(VALUES, key)));

test('m0010 leaves the tables as they are', () => {
    assert.deepEqual(headSchema(UPTO10), headSchema(BEFORE));
});

for (const mode of ['start', 'restore'] as const)
    test(`at a ${mode}: the settings of the tunnels are gone, counted, every other row kept; no text left in the file or -wal`, (t) => {
        const file = usedDb(t);
        assert.deepEqual(markersIn(file), MARKERS, 'the test data holds every marker before the update');
        const before = digestOf(file), settings = settingsOf(file);
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.deepEqual(result.lines.filter((l) => l['event'] === 'tunnels-removed'), [{ level: 'info', event: 'tunnels-removed', token: 1, key: 1, settings: 8 }]);
        assert.ok(result.lines.some((l) => l['event'] === 'wiped'));
        assert.deepEqual(markersIn(file), []);
        assert.ok(!MARKERS.some((m) => JSON.stringify(result.lines).includes(m)));
        assert.deepEqual(settingsOf(file), withoutTunnels(settings));
        // A restore gives every account a new stamp and sets the mark of the mails, so Users and NodeState are left out there
        const { AppSettings: _a, Users: users, NodeState: marks, ...rest } = digestOf(file).tables;
        const { AppSettings: _b, Users: hadUsers, NodeState: had, ...was } = before.tables;
        assert.deepEqual(rest, was);
        if (mode === 'start') assert.deepEqual([users, marks], [hadUsers, had]);
        if (UPTO10.length === MIGRATIONS.length) withDb(file, (db) => assert.equal(shapeOf(db), currentShape()));
        assert.ok(migrateIn(file, mode).lines.some((l) => l['event'] === 'up-to-date'));
    });

test('without room for the wipe, the migration itself zeroes what it deletes', (t) => {
    const file = usedDb(t);
    // Room for the copy, none for the wipe
    let asked = 0;
    const result = migrateIn(file, 'start', { statfs: () => ({ bavail: asked++ === 0 ? 1e9 : 1, bsize: 4096 }) });
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l['event'] === 'tunnels-removed'));
    assert.ok(result.lines.some((l) => l['event'] === 'wipe-skipped'));
    // The token replaced before the update was freed without secure_delete: only the wipe removes it
    assert.deepEqual(markersIn(file).filter((m) => m !== OLD_TOKEN), []);
});

test('a database without tunnels, and one of a release before the migrator', (t) => {
    const none = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', none);
    const old = usedDb(t, null);
    const settings = withoutTunnels(settingsOf(old));
    for (const [file, token, count] of [[none, 0, 0], [old, 1, 8]] as const) {
        const result = migrateIn(file);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.deepEqual(result.lines.filter((l) => l['event'] === 'tunnels-removed').map((l) => [l['token'], l['key'], l['settings']]), [[token, token, count]]);
    }
    const now = settingsOf(old);
    for (const key of Object.keys(KEPT)) assert.equal(now[key], settings[key], key);
    assert.ok(!Object.keys(now).some((key) => Object.hasOwn(VALUES, key)));
    assert.deepEqual(markersIn(old), []);
});

test('the release before finds the result newer and no tunnel; what it saves then is deleted again at the next start', (t) => {
    const file = usedDb(t);
    assert.equal(migrateIn(file).code, 0);
    const was = digestOf(file), settings = settingsOf(file);
    const older = migrateIn(file, 'start', { migrations: BEFORE });
    assert.equal(older.code, 0, JSON.stringify(older.lines.at(-1)));
    assert.equal(older.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0010_no_tunnels');
    assert.deepEqual(digestOf(file), was);
    withDb(file, (db) => put(db, { 'tunnel.token': TOKEN, 'serveo.ssh.private': KEY, 'privacy.tunnels': 'true' }));
    // No room for the wipe, so secure_delete alone has to zero them
    let asked = 0;
    const again = migrateIn(file, 'start', { statfs: () => ({ bavail: asked++ === 0 ? 1e9 : 1, bsize: 4096 }) });
    assert.equal(again.code, 0, JSON.stringify(again.lines.at(-1)));
    assert.deepEqual(again.lines.filter((l) => l['event'] === 'dropped-again').map((l) => [l['tables'], l['settings']]), [['none', 3]]);
    assert.ok(again.lines.some((l) => l['event'] === 'wipe-skipped'));
    assert.deepEqual(settingsOf(file), settings);
    assert.deepEqual(markersIn(file), []);
});
