// Who gets the mails about events and the summary (notify/mail-people.ts, #13): the ticked roles as stored, and the
// accounts they stand for.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { isMailAddress, mailRoles, mailUsers } from '../src/notify/mail-people.ts';
import { isAddress } from '../src/notify/send-one.ts';
import { openDb, type At } from './any-db.ts';
import { notifyDb, setting, sql } from './notify-helpers.ts';
import { ALEX, KIM, SAM } from './signin-helpers.ts';

function setUp(t: { after(fn: () => void): void }): { file: At; read: <T>(fn: (db: Db) => T) => T } {
    const file = notifyDb(t);
    return {
        file,
        read: (fn) => {
            const db = openDb(file, { readOnly: true });
            try {
                return fn(db);
            } finally {
                db.close();
            }
        },
    };
}

const email = (file: At, id: number, address: string | null): void => sql(file, 'UPDATE Users SET Email = ? WHERE Id = ?', address, id);

function addUser(file: At, id: number, role: number, address: string | null, active = 1): void {
    sql(file, `INSERT INTO Users (Id, Username, Email, PasswordHash, Role, IsActive, CreatedAt)
        VALUES (?, ?, ?, 'x', ?, ?, '2026-01-05 00:00:00')`, id, `user${id}`, address, role, active);
}

test('a usable address: one address, exactly one @, at most 320 characters', () => {
    for (const ok of ['anna@example.test', 'a+b@example.test', "o'neil@example.test", 'jürgen@example.test', `${'a'.repeat(313)}@b.test`])
        assert.equal(isMailAddress(ok), true, ok);
    for (const bad of ['', ' ', 'anna', 'anna@b@c.test', 'a@b.test,c@d.test', 'a@b.test;c@d.test', 'a@b.test,', 'a@b.test\r\nBcc: x', 'a@b.test\n',
        `${'a'.repeat(314)}@b.test`])
        assert.equal(isMailAddress(bad), false, JSON.stringify(bad));
    assert.equal(isAddress('anna'), true, 'a mail sent at once leaves the rest to the mail service, as before');
});

test('the ticked roles are the stored numbers; no row, an empty one and unknown names tick nothing', (t) => {
    const { file, read } = setUp(t);
    assert.deepEqual(read(mailRoles), [], 'no row');
    const cases: [string | null, number[]][] = [[null, []], ['', []], [',', []], ['Admin', [0]], ['Admin,Manager', [0, 1]], ['Staff, Admin ', [0, 3]],
        ['Viewer', [2]], ['Admin,Admin', [0]], ['admin', []], ['0', []], ['Owner,Manager', [1]], ['Admin,Manager,Viewer,Staff', [0, 1, 2, 3]]];
    for (const [stored, expected] of cases) {
        setting(file, 'email.roles', stored);
        assert.deepEqual(read(mailRoles), expected, JSON.stringify(stored));
    }
});

test('only active accounts with a ticked role and a usable address, by id', (t) => {
    const { file, read } = setUp(t);
    email(file, ALEX.id, 'Alex@Example.test');
    email(file, SAM.id, 'sam@example.test');
    email(file, KIM.id, 'kim@example.test'); // a suspended viewer
    addUser(file, 9, 1, 'alex@example.test'); // shares alex's address
    addUser(file, 5, 1, 'mona@example.test');
    addUser(file, 6, 1, null);
    addUser(file, 7, 1, '');
    addUser(file, 8, 1, 'two@example.test,three@example.test');
    addUser(file, 10, 1, 'no address');
    const alex = { id: ALEX.id, address: 'Alex@Example.test' };
    const mona = { id: 5, address: 'mona@example.test' };
    const twin = { id: 9, address: 'alex@example.test' };
    assert.deepEqual(read(mailUsers), [], 'nobody without a ticked role');

    setting(file, 'email.roles', 'Manager');
    assert.deepEqual(read(mailUsers), [mona, twin]);
    setting(file, 'email.roles', 'Viewer');
    assert.deepEqual(read(mailUsers), [], 'suspended');
    setting(file, 'email.roles', 'Admin,Manager,Viewer,Staff');
    assert.deepEqual(read(mailUsers), [alex, { id: SAM.id, address: 'sam@example.test' }, mona, twin]);

    sql(file, 'UPDATE Users SET IsActive = 0 WHERE Id = 5');
    sql(file, 'UPDATE Users SET Role = 3 WHERE Id = 9');
    setting(file, 'email.roles', 'Admin,Manager');
    assert.deepEqual(read(mailUsers), [alex], 'a suspension and a changed role count at the next read');
});
