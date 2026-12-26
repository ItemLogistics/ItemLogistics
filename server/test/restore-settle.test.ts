// What becomes of the safety copy of a restore (src/restore/settle.ts, #65 step 11): each row of its table once, and what the
// server does with the rest of a stopped restore at its start.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { asSqlite } from '../src/db/sqlite.ts';
import { settleSafetyCopy } from '../src/restore/settle.ts';
import { clearTransfers, receive, roomIn, transferFolder } from '../src/restore/transfer.ts';
import { fileOf } from './any-db.ts';
import { fileHash, MAIN } from './db-helpers.ts';
import { freePort, start } from './helpers.ts';
import { change, damageTable, site, type Site } from './restore-helpers.ts';
import { open } from './signin-helpers.ts';

/** A site with an earlier .bak and the safety copy of a restore. */
function stopped(t: { after(fn: () => void): void }, sql?: string): Site & { old: string } {
    const s = site(t);
    const old = s.oldBak();
    copyFileSync(s.backup(sql), `${fileOf(s.live)}.bak.new`);
    writeFileSync(`${fileOf(s.live)}.bak.tmp`, 'half');
    return { ...s, old };
}
const NEW_STAMPS = "UPDATE Users SET SecurityStamp = 'new' || Id";

test('the same accounts: nothing was copied, the safety copy goes', (t) => {
    const s = stopped(t);
    // A password changed since then does not mislead: the other accounts are the same
    change(fileOf(s.live), "UPDATE Users SET SecurityStamp = 'changed' WHERE Id = 1");
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), s.old);
    assert.equal(s.event('restore-settled')!['copied'], false);
});

test('other stamps, or a damaged safety copy of data that is readable now: copied, it becomes the .bak', (t) => {
    const s = stopped(t, NEW_STAMPS);
    const [hash, wal] = [fileHash(`${fileOf(s.live)}.bak.new`), `${s.bak}-wal`];
    writeFileSync(wal, 'the journal of the earlier one');
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), hash);
    assert.ok(!existsSync(wal), 'no old journal is played into it');

    const damaged = stopped(t);
    damageTable(`${fileOf(damaged.live)}.bak.new`, 'Users');
    settleSafetyCopy(fileOf(damaged.live), damaged.log);
    assert.deepEqual(damaged.copies(), ['inventory.db.bak']);
    assert.notEqual(fileHash(damaged.bak), damaged.old);
});

test('both damaged: nothing was copied', (t) => {
    const s = stopped(t);
    damageTable(fileOf(s.live), 'Users');
    damageTable(`${fileOf(s.live)}.bak.new`, 'Users');
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), s.old);
});

test('the data in use damaged, the safety copy not: kept under a name of its own, both named in an error', (t) => {
    const s = stopped(t);
    const hash = fileHash(`${fileOf(s.live)}.bak.new`);
    writeFileSync(`${fileOf(s.live)}.bak.kept`, 'one from before');
    damageTable(fileOf(s.live), 'Users');
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak', 'inventory.db.bak.kept', 'inventory.db.bak.kept-2']);
    assert.equal(fileHash(`${fileOf(s.live)}.bak.kept-2`), hash);
    assert.equal(fileHash(s.bak), s.old);
    const line = s.event('restore-damaged-later')!;
    assert.deepEqual([line.level, line['file'], line['copy']], ['error', fileOf(s.live), `${fileOf(s.live)}.bak.kept-2`]);
});

test('somebody still writes: nothing is decided until that has ended', (t) => {
    const s = stopped(t);
    const other = asSqlite(open(s.live));
    try {
        other.exec('BEGIN IMMEDIATE');
        settleSafetyCopy(fileOf(s.live), s.log);
        assert.deepEqual(s.copies(), ['inventory.db.bak', 'inventory.db.bak.new']);
        assert.equal(s.event('restore-open')!.level, 'warn');
        other.exec("UPDATE Users SET SecurityStamp = 'new' || Id; COMMIT");
    } finally {
        other.close();
    }
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.equal(s.event('restore-settled')!['copied'], true);
    assert.notEqual(fileHash(s.bak), s.old);
});

test('any other error: nothing is touched, a warning; what the restore found out itself counts more', (t) => {
    const s = stopped(t);
    change(fileOf(s.live), 'ALTER TABLE Users RENAME TO Accounts');
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak', 'inventory.db.bak.new']);
    assert.equal(s.event('restore-open')!.level, 'warn');
    settleSafetyCopy(fileOf(s.live), s.log, false);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), s.old);
    // It never throws: the server starts anyway
    copyFileSync(s.backup(), `${fileOf(s.live)}.bak.new`);
    change(fileOf(s.live), 'ALTER TABLE Accounts RENAME TO Users');
    const other = stopped(t, NEW_STAMPS);
    copyFileSync(other.bak, join(other.folder, 'aside'));
    settleSafetyCopy(join(other.folder, 'missing', 'inventory.db'), other.log);
});

test('the files of an upload lie closed to others in the data folder, and the start of the server deletes them', async (t) => {
    const s = site(t);
    const folder = transferFolder(fileOf(s.live));
    assert.equal(dirname(folder), join(s.folder, 'backups', 'transfer'));
    assert.equal(statSync(folder).mode & 0o777, 0o700);
    const file = join(folder, 'upload.db');
    const body = (...parts: string[]): ReadableStream<Uint8Array> => new Response(parts.join('')).body!;
    assert.equal(await receive(body('abc', 'def'), file, 6, 6), 'received');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(await receive(body('abcdefg'), `${file}2`, 6, null), 'large');
    assert.equal(await receive(body(''), `${file}3`, 6, null), 'empty');
    assert.equal(await receive(null, `${file}4`, 6, null), 'empty');
    assert.equal(await receive(body('abc'), `${file}5`, 6, 6), 'cut');
    const full = new ReadableStream<Uint8Array>({ pull: () => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })) });
    assert.equal(await receive(full, `${file}6`, 6, null), 'full');
    // A sender that says nothing more is given up; a slow one that goes on is not, however long the whole takes
    const slow = (pieces: number, every: number): ReadableStream<Uint8Array> => new ReadableStream({
        async pull(controller) {
            await new Promise((resolve) => setTimeout(resolve, pieces > 0 ? every : 60_000).unref());
            if (pieces-- > 0) controller.enqueue(new TextEncoder().encode('a'));
        },
    });
    const from = performance.now();
    assert.equal(await receive(slow(5, 300), `${file}7`, 6, 6, { silentMs: 1_000 }), 'cut');
    assert.ok(performance.now() - from >= 2_300, 'all five pieces were waited for');
    assert.equal(statSync(`${file}7`).size, 5);
    await assert.rejects(receive(body('abc'), file, 6, null), /EEXIST/, 'an error of the disk is not the visitor\'s');
    mkdirSync(join(s.folder, 'backups', 'pre-migrate'));
    clearTransfers(fileOf(s.live), s.log);
    assert.ok(!existsSync(join(s.folder, 'backups', 'transfer')));
    assert.ok(existsSync(join(s.folder, 'backups', 'pre-migrate')));
    assert.deepEqual(roomIn('/x', 10, () => ({ bavail: 256, bsize: 65536 })), { folder: '/x', free: 16, need: 17, enough: false });
});

test('the start of the server does both before it answers', async (t) => {
    const s = stopped(t, NEW_STAMPS);
    transferFolder(fileOf(s.live));
    const server = start(MAIN, { env: { ITEMLOGISTICS_DATA: s.folder, ITEMLOGISTICS_PROXY_PORT: String(await freePort()), ITEMLOGISTICS_LOG_DIR: join(s.folder, 'logs'), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback' } });
    // Ended here, not in t.after: the folder is removed first there, and a server that still writes into it can make that fail
    try {
        await server.ready;
        assert.deepEqual(s.copies(), ['inventory.db.bak']);
        assert.notEqual(fileHash(s.bak), s.old);
        assert.ok(!existsSync(join(s.folder, 'backups', 'transfer')));
    } finally {
        server.kill();
        await server.exited;
    }
});
