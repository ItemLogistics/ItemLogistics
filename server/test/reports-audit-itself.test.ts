// What Reports > Audit history says of the entries of the history about itself (#236, src/modules/audit/itself.ts): the real ones, as
// a restore (src/audit/carry.ts), the note of the last entry (src/audit/head-note.ts) and the check by hand write them, so that a new value there is
// missed here.
// Runs on both databases: a restore, with a damaged file, is a case of a SQLite file
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { cutHistory } from '../src/audit/cut.ts';
import { HeadKeeper } from '../src/audit/head-note.ts';
import { SERVER } from '../src/audit/who.ts';
import { checkLines, checkNow } from '../src/modules/audit/check-now.ts';
import { historyReport, type ReportOptions } from '../src/modules/audit/report.ts';
import { aboutItself } from '../src/modules/audit/itself.ts';
import { accessTo, type At, fileOf, onlySqlite } from './any-db.ts';
import { NO_QUERY } from './audit-report-helpers.ts';
import { lines, on, OTHER_SERVER, recording, tamper } from './audit-restore-helpers.ts';
import { allOn } from './pages-helpers.ts';
import { textsOf } from './report-helpers.ts';
import { change, damageTable } from './restore-helpers.ts';

/** The newest entries of the report, each with its action and its lines. Times are those of today, so they are only a mark here. */
async function told(file: At, count = 1, lang = 'en'): Promise<(readonly [string, readonly string[]])[]> {
    const options: ReportOptions = { texts: textsOf(lang), modules: allOn(), zone: 'Europe/Berlin', ownZone: true, hosted: false, viewer: null };
    const { rows } = await accessTo(file).readPaged((db) => historyReport(db, NO_QUERY, options));
    return rows.slice(0, count).map(({ action, changes }) => [action, changes.map((line) => line.replace(/(: )[^:]*\d{4} \d\d:\d\d$/, '$1<time>').replace(/(: )[0-9a-f]{12}$/, '$1<sum>'))]);
}
async function restored(t: TestContext, prepare: (s: Awaited<ReturnType<typeof recording>>) => Promise<string>): Promise<At> {
    const s = await recording(t), upload = await prepare(s);
    assert.equal(await s.restore(upload), null);
    return s.live;
}

test('a restore says whose history is there, how many entries came along and which fault there was', onlySqlite('a restore puts a SQLite file back'), async (t) => {
    const current = await restored(t, async (s) => {
        const upload = s.backup();
        await s.rename(s.screws, 'A');
        await s.rename(s.screws, 'B');
        return upload;
    });
    assert.deepEqual(await told(current), [['BackupRestored', ['Last entry of the backup: <time>', 'Audit history from: The data before the restore', 'Entries that were not in the backup: 2']]]);
    assert.deepEqual(await told(current, 1, 'de'), [['Sicherung eingespielt', ['Letzter Eintrag der Sicherung: <time>', 'Änderungsnachweis aus: Daten vor dem Einspielen', 'Einträge, die nicht in der Sicherung waren: 2']]]);

    const joined = await restored(t, async (s) => {
        const upload = s.backup(OTHER_SERVER);
        await on(upload).rename(s.screws, 'There');
        await s.rename(s.screws, 'A');
        tamper(s.live, "UPDATE AuditEntries SET Username = 'x' WHERE Id = 3");
        tamper(upload, 'DELETE FROM AuditValues WHERE EntryId = 2');
        return upload;
    });
    const [[, said]] = await told(joined) as [[string, string[]]];
    assert.deepEqual([said[1], ...said.slice(3)], ['Audit history from: The backup, with entries of the data before the restore',
        'Fault in the data before the restore: entry 3 was changed', 'Fault in the backup: the values of entry 2 are missing']);
    assert.match(said[2]!, /^Entries that were not in the backup: \d$/);

    const lost = await restored(t, async (s) => {
        const upload = s.backup();
        await s.rename(s.screws, 'A');
        damageTable(fileOf(s.live), 'AuditValues');
        return upload;
    });
    assert.deepEqual(await told(lost), [['BackupRestored', ['Last entry of the backup: <time>', 'Audit history from: The backup', 'The history since the backup could not be taken over.']]]);
});

test('a missing end and a protection that was put back', async (t) => {
    const s = await recording(t), keeper = new HeadKeeper(accessTo(s.live), '1.0', () => {});
    for (const name of ['A', 'B', 'C']) await s.rename(s.screws, name);
    await keeper.keep();
    tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId > 3; DELETE FROM AuditEntries WHERE Id > 3');
    await keeper.keep();
    assert.deepEqual(await told(s.live), [['HistoryGap', ['Entries up to 5 were expected, the last one here is 3.', 'Check value of the expected entry: <sum>', 'Last known entry: <time>', 'Check value of the last entry here: <sum>']]]);
    assert.deepEqual((await told(s.live, 1, 'de'))[0]![1][0], 'Erwartet wurden Einträge bis 5, der letzte hier ist 3.');
    // None of its values is left out without a line that says it
    assert.deepEqual(Object.keys(lines(s.live).at(-1)!.data.values!), ['expected', 'expectedHash', 'expectedAt', 'last', 'lastHash']);
});

test('old entries that were deleted: how many, and from when until when', async (t) => {
    const s = await recording(t);
    await s.rename(s.screws, 'A');
    change(s.live, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.keep', '1', 'x')");
    const before = lines(s.live).length;
    await cutHistory(accessTo(s.live), () => {}, () => Date.now() + 800 * 86_400_000);
    assert.deepEqual(await told(s.live), [['HistoryShortened', [`Number of deleted entries: ${before}`, 'Oldest deleted entry: <time>', 'Newest deleted entry: <time>']]]);
    assert.deepEqual((await told(s.live, 1, 'de'))[0]![1][0], `Anzahl der gelöschten Einträge: ${before}`);
    assert.deepEqual(Object.keys(lines(s.live).at(-1)!.data.values!), ['entries', 'from', 'to']);
});

test('a check by hand: the sentences of its screen (audit-check-now.test.ts), each value told or part of another one', async (t) => {
    const s = await recording(t), access = accessTo(s.live), keeper = new HeadKeeper(access, '1.0', () => {});
    /** The check, and that the report says of it what its screen says */
    const checked = async (lang: string): Promise<string[]> => {
        const values = await checkNow(access, SERVER, () => {}), [[action, said]] = await told(s.live, 1, lang) as [[string, string[]]];
        const shown = access.read((db) => checkLines(db, textsOf(lang), values)).map((line) => line.replace(/(: )[0-9a-f]{12}$/, '$1<sum>'));
        assert.deepEqual([action, shown], [lang === 'de' ? 'Nachweis geprüft' : 'HistoryChecked', said]);
        assert.deepEqual(lines(s.live).at(-1)!.data.values, values);
        return said;
    };
    assert.deepEqual(await checked('en'), ['2 entries checked. None of them was changed.',
        'The end of the history could not be compared, as the server has no usable note of the last entry. Entries removed there would not be noticed.']);
    await keeper.keep();
    assert.deepEqual(await checked('de'), ['3 Einträge geprüft. Keiner wurde geändert oder entfernt.']);
    await s.rename(s.screws, 'A');
    tamper(s.live, "UPDATE AuditEntries SET Username = 'x' WHERE Id = 5");
    assert.deepEqual(await checked('en'), ['Entries checked without a fault: 4', 'Entry 5 was changed. Entries after this one could not be judged.']);
    tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId > 2; DELETE FROM AuditEntries WHERE Id > 2');
    const [checks, end, value, ...more] = await checked('de');
    assert.deepEqual([checks, end, more], ['Ohne Fehler geprüfte Einträge: 2', 'Erwartet wurden Einträge bis 3, der letzte hier ist 2.', []]);
    assert.match(value!, /^Prüfwert des erwarteten Eintrags: <sum>$/);
});

test('the values the other tests do not make, and what the app never writes', () => {
    const { t } = textsOf('en'), say = { t, time: String, sum: String };
    const asked = (action: string, values: Record<string, unknown>) => Object.keys(values).map((name) => aboutItself(action, values, name, say));
    assert.deepEqual(asked('HistoryGap', { backupSet: '20261225-1' }), [{ field: 'Backup set with the newer entries', now: '20261225-1' }]);
    assert.deepEqual(asked('HistoryUnprotected', { repaired: 'then', triggers: ['TR_A', 'TR_B'] }), [{ field: 'Protection put back', now: 'then' }, { field: 'Protection that was missing', now: 'TR_A, TR_B' }]);
    assert.deepEqual(asked('BackupRestored', { fault: 'missing', faultAt: 7, takenOver: 0 }), [{ field: 'Fault in the data before the restore', now: 'entries are missing before number 7' }, null, null]);
    // A cut whose entry is missing, behind a fault: how many were deleted is a line of its own
    assert.deepEqual(asked('HistoryChecked', { entries: 4, fault: 'cut', faultAt: 5 }), [{ field: 'Entries checked without a fault', now: '4' }, { sentence: 'Old entries were deleted, and the history does not say so.' }, null]);
    assert.deepEqual(asked('HistoryChecked', { entries: 4, fault: 'changed', faultAt: 7, deleted: 2, deletedAt: 'then', erased: 3 }), [{ field: 'Entries checked without a fault', now: '4' },
        { sentence: 'Entry 7 was changed. Entries after this one could not be judged.' }, null, { field: 'Number of deleted entries', now: '2' }, null, { field: 'Entries without values, as a client or an account was deleted', now: '3' }]);
    assert.deepEqual(asked('HistoryChecked', { fault: 'unreadable' }), [{ sentence: "The history could not be read to its end. The database is damaged or cannot be read; the server's log names the reason." }]);
    // Not known: describe.ts shows it as it is
    assert.deepEqual(asked('HistoryChecked', { entries: 'x', fault: 'toString', faultAt: 7, expected: 5, last: 'x', deletedAt: 'then', gaps: null, note: 1, expectedHash: 1, other: 1 }), Array(10).fill(undefined));
    assert.deepEqual(asked('BackupRestored', { fault: 'toString', faultAt: 7, history: 'constructor', note: 'x', other: 1 }), Array(5).fill(undefined));
    assert.deepEqual(asked('HistoryGap', { expected: 'x', last: 3, lastHash: 5 }), Array(3).fill(undefined));
    assert.deepEqual(asked('Updated', { last: 3, expected: 5 }), Array(2).fill(undefined));
});
