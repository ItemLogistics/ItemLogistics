// Who may manage the protected accounts and values (accounts/protected.ts): everybody, but where the server is hosted for
// others (PROFESSIONAL_SERVICES_HOSTED) only the first account.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayManageProtected } from '../src/accounts/protected.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { notifyDb, sql } from './notify-helpers.ts';

test('mayManageProtected: by account and environment', (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    const file = notifyDb(t);
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (90, 'second', 'x', 0, 1, '2026-01-05 00:00:00')");
    const may = (id: number | null): boolean => dbAccess(file).read((db) => mayManageProtected(db, id));
    delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
    assert.deepEqual([may(1), may(90), may(null)], [true, true, true]);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    assert.deepEqual([may(1), may(90), may(null)], [true, false, false]);
});
