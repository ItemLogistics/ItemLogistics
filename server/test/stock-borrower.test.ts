// Who takes a piece and for which job (#65 step 10, stock/borrower.ts): the client of a number ignoring case also beyond A
// to Z, a number typed as the name of a checkout, and the job number (JobNumberFormatTests of the .NET app).
// Runs on both databases: the plan of the query is asked of SQLite
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { all, type Db } from '../src/db/db.ts';
import { equalsIgnoreCase, trimNet, upperOrdinal } from '../src/lib/dotnet-case.ts';
import { clientById, clientByNumber, findBorrower, JOB_NUMBER_LENGTH, jobNumber, jobSuffix } from '../src/stock/borrower.ts';
import { onlySqlite, openDb } from './any-db.ts';
import { signinDb, write } from './signin-helpers.ts';
import { watched } from './stock-helpers.ts';

function clients(t: TestContext): Db {
    const file = signinDb(t);
    const add = 'INSERT INTO Clients (Id, Number, FirstName, LastName, CreatedAt, UpdatedAt) VALUES (?, ?, ?, ?, ?, ?)';
    const at = '2026-01-01 00:00:00';
    write(file,
        [add, 1, 'K-1', 'Ada', 'Example', at, at], [add, 2, 'KÜ-2', 'Bob', ' ', at, at], [add, 3, null, 'Cy', null, at, at],
        [`INSERT INTO Clients (Id, Number, FirstName, LastName, Phone, Email, DateOfBirth, Address, Notes, CreatedAt, UpdatedAt)
            VALUES (4, 'K-4', 'Dee', 'Full', '01', 'dee@example.test', '1990-05-06', 'Street 1', 'Note', ?, ?)`, at, '2026-01-02 00:00:00.5']);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    return db;
}

test('clientById: every column and the name shown; an unknown Id is null', (t) => {
    const db = clients(t);
    assert.deepEqual(clientById(db, 4), {
        id: 4, number: 'K-4', firstName: 'Dee', lastName: 'Full', phone: '01', email: 'dee@example.test', dateOfBirth: '1990-05-06',
        address: 'Street 1', notes: 'Note', createdAt: '2026-01-01 00:00:00', updatedAt: '2026-01-02 00:00:00.5', displayName: 'Dee Full',
    });
    assert.deepEqual(clientById(db, 3), {
        id: 3, number: null, firstName: 'Cy', lastName: null, phone: null, email: null, dateOfBirth: null, address: null, notes: null,
        createdAt: '2026-01-01 00:00:00', updatedAt: '2026-01-01 00:00:00', displayName: 'Cy',
    });
    assert.equal(clientById(db, 9), null);
});

test('clientByNumber: the whole number, ignoring case and the spaces around it', (t) => {
    const db = clients(t);
    const id = (text: string) => clientByNumber(db, text)?.id ?? null;
    assert.deepEqual(['K-1', 'k-1', ' K-1\u00a0', 'kü-2', 'KÜ-2'].map(id), [1, 1, 1, 2, 2]);
    assert.deepEqual(['K', 'K-', 'K-11', 'KU-2', 'Ada', '', ' ', '%', "K-1' OR 1=1"].map(id), Array(9).fill(null));
});

// Until step 10f every number was read and compared in code. The index gives the same client: here every number of a list of
// awkward ones asks for every other, in several spellings.
test('clientByNumber finds the client the look at every number found', (t) => {
    const file = signinDb(t);
    const numbers = ['K-1', 'k-1', 'K-10', 'Kunde%', 'kunde_', 'KUNDE\\', '%', '_', '\\', 'Ä-1', 'ä-1', 'A-1', 'Ä%1', 'ä_1', 'ÄÄ', 'äÄ', 'ß-1', 'SS-1', 'ſ', 'S', 'K', '\u212a', 'İ', 'i', 'ı',
        'I', 'σ', 'ς', 'Σ', 'ǆ', 'ǅ', '😀1', '😀2', '𐐨', '𐐀', 'e\u0301', 'é', 'É', 'a b', 'a  b', '1', '01', '1.0', '', "O'Brien", 'x'.repeat(3000), `ä${'x'.repeat(3000)}`, `Ä${'X'.repeat(3000)}`,
        `ä${'x'.repeat(2999)}y`];
    // Twice, so that the first of two equal ones is asked for too; the second half in another order
    [...numbers, ...numbers.toReversed()].forEach((number, i) => write(file, [
        'INSERT INTO Clients (Id, Number, FirstName, CreatedAt, UpdatedAt) VALUES (?, ?, ?, ?, ?)', 200 - i, number, `Client ${i}`, '2026-01-01 00:00:00', '2026-01-01 00:00:00']));
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    const look = (text: string): number | null => {
        const found = all(db, 'SELECT "c"."Id", "c"."Number" FROM "Clients" AS "c" WHERE "c"."Number" IS NOT NULL ORDER BY "c"."Number" COLLATE NOCASE, "c"."Id"')
            .find((r) => equalsIgnoreCase(String(r['Number']), trimNet(text)));
        return found === undefined ? null : Number(found['Id']);
    };
    for (const number of numbers)
        for (const text of [number, number.toUpperCase(), number.toLowerCase(), ` ${number} `, `${number}x`, number.slice(1)])
            assert.equal(clientByNumber(db, text)?.id ?? null, look(text), JSON.stringify(text.slice(0, 40)));
});

test('clientByNumber finds a number of ASCII characters by the index, without a look at every client', onlySqlite('it reads the plan SQLite makes'), (t) => {
    const file = clients(t), { db, statements } = watched(file);
    for (const [text, reads] of [['k-1', 2], ['nobody', 1]] as const) {
        statements.length = 0;
        clientByNumber(db, text);
        assert.equal(statements.length, reads, text);
        for (const sql of statements) {
            const plan = all(file, `EXPLAIN QUERY PLAN ${sql}`, 1).map((r) => String(r['detail']));
            assert.ok(plan.length === 1 && plan[0]!.startsWith('SEARCH '), `${sql}: ${plan.join('; ')}`);
        }
    }
});

test('no character beyond ASCII has one of ASCII as its upper case, nor a longer one: what clientByNumber builds on', () => {
    for (let code = 0x80; code <= 0x10ffff; code++) {
        if (code >= 0xd800 && code <= 0xdfff) continue;
        const ch = String.fromCodePoint(code), upper = upperOrdinal(ch);
        if (upper.length !== ch.length || upper.codePointAt(0)! < 0x80) assert.fail(`U+${code.toString(16)} becomes ${JSON.stringify(upper)}`);
    }
});

test('findBorrower: a number typed as the name stands for its client, a chosen client stays', (t) => {
    const db = clients(t);
    assert.deepEqual(findBorrower(db, null, ' k-1 '), { clientId: 1, name: 'Ada Example' });
    assert.deepEqual(findBorrower(db, null, 'KÜ-2'), { clientId: 2, name: 'Bob' }, 'a blank last name is left out');
    assert.deepEqual(findBorrower(db, 3, 'K-1'), { clientId: 3, name: 'K-1' });
    assert.deepEqual(findBorrower(db, 3, null), { clientId: 3, name: '' });
    assert.deepEqual(findBorrower(db, null, 'Ada Example '), { clientId: null, name: 'Ada Example ' }, 'any other name as it was sent');
    assert.deepEqual([null, '', '  '].map((name) => findBorrower(db, null, name)),
        [{ clientId: null, name: '' }, { clientId: null, name: '' }, { clientId: null, name: '  ' }]);
});

test('jobNumber: trimmed, blank is none, cut to 50 characters without half a character at the end', () => {
    assert.deepEqual([null, undefined, '', '   ', '\u00a0\t'].map(jobNumber), Array(5).fill(null));
    assert.equal(jobNumber('  J-1042 '), 'J-1042');
    assert.equal(jobNumber('7'.repeat(200)), '7'.repeat(JOB_NUMBER_LENGTH));
    assert.equal(jobNumber('7'.repeat(50)), '7'.repeat(50));
    assert.equal(jobNumber(`${'7'.repeat(49)}😀`), `${'7'.repeat(49)}\ufffd`);
});

test('jobSuffix: only with a job number', () => {
    assert.equal(jobSuffix(null), '');
    assert.equal(jobSuffix('J-320'), ' (job J-320)');
});
