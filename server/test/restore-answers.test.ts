// The kept answers of refused restores (modules/settings/restore-answers.ts) when a browser sends its request once more by itself, as it
// does when a connection breaks. Who may ask for one is in settings-database.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { failed } from '../src/modules/settings/answer.ts';
import { databaseHandlers } from '../src/modules/settings/database.ts';
import { RestoreAnswers } from '../src/modules/settings/restore-answers.ts';
import { TABS } from '../src/modules/settings/tabs.ts';
import { runner } from '../src/restore/children.ts';
import { fileOf } from './any-db.ts';
import { until } from './notify-helpers.ts';
import { backupOf } from './restore-helpers.ts';
import { settingsApp } from './settings-helpers.ts';

const SENDING = 'abcdef0123456789';

test('the answer to the first request does not count for the second, which is at work or done', async (t) => {
    let go = (): void => {};
    const waiting = new Promise<void>((resolve) => (go = resolve)), real = runner(() => {});
    let atWork = false;
    const { restoreAnswer, restoreBackup } = databaseHandlers({ run: async (...a) => {
        atWork = true;
        await waiting;
        return real(...a);
    } });
    const s = settingsApp(t, { tables: {
        tabs: TABS, get: { RestoreAnswer: { roles: ['Admin'], run: restoreAnswer } }, post: { RestoreBackup: { roles: ['Admin'], run: restoreBackup, body: 'raw' } },
    } });
    const upload = readFileSync(backupOf(fileOf(s.file)));
    const send = async (length: number): Promise<string | null> => {
        const plain = s.request(`?handler=RestoreBackup&sending=${SENDING}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(length) } });
        return (await s.app.request(new Request(plain, { body: upload, duplex: 'half' } as RequestInit))).headers.get('location');
    };
    const ask = async (): Promise<unknown> => (await s.ask(`?handler=RestoreAnswer&sending=${SENDING}`)).json();
    const cut = failed('database', 'The upload was not complete. Nothing was changed.').headers.get('location');
    assert.equal(await send(upload.length + 1), cut);
    assert.deepEqual(await ask(), { location: cut });
    const second = send(upload.length);
    await until(() => atWork);
    assert.deepEqual(await ask(), { location: null }, 'at work');
    go();
    assert.match((await second)!, /The%20data%20was%20restored/);
    assert.deepEqual(await ask(), { location: null }, 'done');
});

test('a first request that ends after the second has begun changes nothing', () => {
    const answers = new RestoreAnswers(), first = answers.begin('1:1', SENDING), second = answers.begin('1:1', SENDING);
    first('/first');
    assert.equal(answers.get('1:1', SENDING), null);
    second('/second');
    first('/first');
    assert.equal(answers.get('1:1', SENDING), '/second');
});

test('the answer to a restore that takes long is kept also when many others came meanwhile', () => {
    const answers = new RestoreAnswers(), long = answers.begin('1:1', 'long00000');
    for (let n = 0; n < 20; n++) answers.begin('1:1', `other000${n}`)('/other');
    long('/long');
    assert.deepEqual(['long00000', 'other0000', 'other0001'].map((name) => answers.get('1:1', name)), ['/long', null, '/other']);
});
