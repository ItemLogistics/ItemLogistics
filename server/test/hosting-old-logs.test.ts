// The log files under their name from before #344 (hosting/old-logs.ts): they stay 30 days after their last line, only they
// go, and nothing is followed.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { logFileIn } from '../src/hosting/log-file.ts';
import { KEEP_MS, removeOldLogs } from '../src/hosting/old-logs.ts';
import { tempFolder } from './db-helpers.ts';

const NOW = Date.UTC(2027, 1, 1);
/** A root for logs with old files, each with the age of its last line in days, and what a start says. */
function logs(root: string, files: Record<string, number>) {
    const folder = join(root, 'inventorystore');
    mkdirSync(folder, { recursive: true });
    for (const [name, days] of Object.entries(files)) {
        writeFileSync(join(folder, name), 'a line\n');
        const at = new Date(NOW - days * 86_400_000);
        utimesSync(join(folder, name), at, at);
    }
    const said: string[] = [];
    return { folder, said, start: () => removeOldLogs(logFileIn(root), (level, msg) => void said.push(`${level} ${msg}`), NOW) };
}

test('the old files go together once the last line is 30 days old, with one line in the log', (t) => {
    assert.equal(KEEP_MS, 30 * 86_400_000);
    const young = logs(tempFolder(t), { 'inventorystore.log': 29, 'inventorystore.log.1': 60, 'inventorystore.log.2': 90 });
    young.start();
    assert.equal(readdirSync(young.folder).length, 3);
    assert.deepEqual(young.said, []);
    const old = logs(tempFolder(t), { 'inventorystore.log': 31, 'inventorystore.log.1': 60, 'inventorystore.log.2': 90 });
    old.start();
    assert.equal(existsSync(old.folder), false);
    old.start();
    assert.deepEqual(old.said, ['info the log files of an earlier release are removed']);
});

test('another file keeps the folder, and a link is not followed', (t) => {
    const mixed = logs(tempFolder(t), { 'inventorystore.log': 31, 'notes.txt': 400 });
    mixed.start();
    assert.deepEqual(readdirSync(mixed.folder), ['notes.txt']);
    const root = tempFolder(t);
    const elsewhere = logs(join(root, 'elsewhere'), { 'inventorystore.log': 31 });
    mkdirSync(join(root, 'logs'));
    symlinkSync(elsewhere.folder, join(root, 'logs', 'inventorystore'));
    removeOldLogs(logFileIn(join(root, 'logs')), (level, msg) => void elsewhere.said.push(`${level} ${msg}`), NOW);
    assert.deepEqual([readdirSync(elsewhere.folder), elsewhere.said], [['inventorystore.log'], []]);
});

test('an error is a warning, and the start goes on', () => {
    const said: string[] = [];
    // A path that no file can have
    removeOldLogs('/none\0/itemlogistics/itemlogistics.log', (level, msg) => void said.push(`${level} ${msg}`), NOW);
    assert.deepEqual(said, ['warn the log files of an earlier release could not be removed']);
});
