// "Check now" of the audit history (#236, src/modules/audit/check-now.ts): what the check by hand says after a change, a cut and a
// missing end, in the answer, on the screen of the module and in the report; who may ask, and that only one runs at a time.
// Runs on both databases: only the pages of a SQLite file can be damaged here
import assert from 'node:assert/strict';
import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { cutHistory } from '../src/audit/cut.ts';
import { HeadKeeper } from '../src/audit/head-note.ts';
import { SERVER } from '../src/audit/who.ts';
import { HEAD_NOTE } from '../src/db/audit-head-file.ts';
import { checkNow } from '../src/modules/audit/check-now.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, failing, fileOf, folderOf, onlySqlite, POSTGRES } from './any-db.ts';
import { lines, on, recording, tamper } from './audit-restore-helpers.ts';
import { change, damageTable, value } from './restore-helpers.ts';
import { holdLock } from './signin-helpers.ts';
import { answer, JSON_TYPE, stepApp } from './step7-helpers.ts';
import { settingsOn } from './settings-helpers.ts';

const PATH = '/api/audit/check', SWITCH = 'module.audit.enabled';
const ALEX = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url');
interface Answer { sound: boolean; lines: string[]; checkedAt: string; facts: { entries: string; size: string; first: string | null; last: { id: number; at: string; hash: string } | null } }

const NOT_COMPARED = 'The end of the history could not be compared, as the server has no usable note of the last entry. Entries removed there would not be noticed.';

/** A site whose history has six entries: the beginning, the switch, and four names of an item. The last one is noted, as each minute. */
async function site(t: TestContext) {
    const s = await recording(t);
    change(s.live, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('general.timezone', 'Europe/Berlin', 'x')");
    for (const name of ['A', 'B', 'C', 'D']) await s.rename(s.screws, name);
    const log: Record<string, unknown>[] = [];
    const { call } = stepApp(s.live, undefined, undefined, { log: (level, text, fields) => void log.push({ level, text, ...fields }) }), keeper = new HeadKeeper(accessTo(s.live), '1.0', () => {});
    await keeper.keep();
    const ask = (culture = 'en') => call(PATH, { method: 'POST', body: {}, culture, headers: { [USER_HEADER]: ALEX } });
    return {
        ...s, call, keeper, ask,
        /** The warnings of the check in the log */
        warned: () => log.filter(({ event }) => event === 'audit-check' || event === 'audit-event'),
        checked: async (culture?: string): Promise<Answer> => {
            const res = await ask(culture);
            assert.equal(res.status, 200, await res.clone().text());
            return await res.json() as Answer;
        },
        /** The values of the last entry, which is that of the check, by alex. */
        told: (): Record<string, unknown> => {
            const { action, user, origin, type, about, data } = lines(s.live).at(-1)!;
            assert.deepEqual([action, user, origin, type, about], ['HistoryChecked', 'alex', 'page', 'Server', null]);
            return data.values!;
        },
        /** What the screen of the module shows of the last check: its lines, and whether they are an alarm. */
        screen: async (lang = 'en'): Promise<{ lines: string[]; alarm: boolean; hidden: boolean; page: string }> => {
            const app = settingsOn(s.live), page = await (await app.ask('?tab=modules&section=audit', { lang })).text();
            assert.deepEqual(app.lines, []);
            const box = /<div id="audit-result" class="([^"]*)">[\s\S]*?<\/i>\s*<div>([\s\S]*?)<\/div>\s*<\/div>/.exec(page)!;
            return { lines: [...`${box[2]!}</div>`.matchAll(/<div>([^<]*)<\/div>/g)].map((m) => m[1]!.replaceAll('&#39;', "'")), alarm: box[1]!.includes('il-note-alarm'), hidden: box[1]!.includes('d-none'), page };
        },
    };
}

test('nothing is wrong: the number of the entries, the facts, the entry of the check, and the same on the screen', async (t) => {
    const s = await site(t);
    assert.deepEqual([(await s.screen()).hidden, (await s.screen()).lines], [true, []]);
    assert.match((await s.screen()).page, /<dd id="audit-checked">Never<\/dd>/);
    const { facts, ...said } = await s.checked();
    assert.deepEqual({ ...said, checkedAt: '' }, { sound: true, lines: ['6 entries checked. None was changed or removed.'], checkedAt: '' });
    assert.ok(Math.abs(Date.parse(said.checkedAt) - Date.now()) < 60_000);
    assert.deepEqual(s.told(), { entries: 6 });
    const last = lines(s.live).at(-1)!;
    assert.deepEqual([facts.entries, facts.last!.id, facts.last!.hash], ['7', 7, last.hash], 'the check is an entry too');
    assert.match(facts.size, /^[1-9]\d* KB$/);
    assert.deepEqual(s.warned(), []);
    const screen = await s.screen();
    assert.deepEqual([screen.lines, screen.alarm, screen.hidden], [said.lines, false, false]);
    for (const part of [`<dd id="audit-entries">7</dd>`, '<span>No. 7</span>', `<code id="audit-hash">${last.hash}</code>`]) assert.ok(screen.page.includes(part), part);
    assert.deepEqual((await s.checked('de')).lines, ['7 Einträge geprüft. Keiner wurde geändert oder entfernt.']);
    assert.deepEqual((await s.screen('de')).lines, ['7 Einträge geprüft. Keiner wurde geändert oder entfernt.']);
});

test('a row that was changed, values that were changed or are gone, and a row that was taken out', async (t) => {
    const after = 'Entries after this one could not be judged.', whole = 'Entries checked without a fault: 3';
    for (const [sql, fault, line] of [
        ["UPDATE AuditEntries SET Username = 'eve' WHERE Id = 4", 'changed', `Entry 4 was changed. ${after}`],
        ["UPDATE AuditValues SET Data = replace(Data, 'B', 'X') WHERE EntryId = 4", 'values-changed', `Entry 4 was changed. ${after}`],
        ['DELETE FROM AuditValues WHERE EntryId = 4', 'values-missing', `The values of entry 4 are missing. ${after}`],
        ['DELETE FROM AuditValues WHERE EntryId = 4; DELETE FROM AuditEntries WHERE Id = 4', 'missing', `Entries are missing before 5. ${after}`],
    ] as const) {
        const s = await site(t);
        tamper(s.live, sql);
        const { sound, lines: said } = await s.checked();
        assert.deepEqual([sound, said], [false, [whole, line]], fault);
        const values = { entries: 3, fault, faultAt: fault === 'missing' ? 5 : 4 };
        assert.deepEqual(s.told(), values);
        assert.deepEqual(s.warned(), [{ level: 'warn', text: 'the check of the audit history found a fault', event: 'audit-check', ...values }]);
        const screen = await s.screen();
        assert.deepEqual([screen.lines, screen.alarm], [[whole, line], true]);
    }
    const s = await site(t);
    tamper(s.live, "UPDATE AuditEntries SET Username = 'eve' WHERE Id = 4");
    assert.deepEqual((await s.checked('de')).lines, ['Ohne Fehler geprüfte Einträge: 3', 'Eintrag 4 wurde geändert. Die Einträge danach lassen sich nicht beurteilen.']);
});

test('old entries that were deleted at the end of the keep time are always told, and the noted one may be among them; without their entry it is a fault', async (t) => {
    const s = await site(t);
    change(s.live, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.keep', '1', 'x')");
    await cutHistory(accessTo(s.live), () => {}, () => Date.now() + 800 * 86_400_000);
    const { sound, lines: said } = await s.checked();
    assert.equal(sound, true);
    assert.match(said.join('|'), /^1 entries checked\. None of them was changed\. The 6 entries before them were deleted at the end of the keep time, the last time on \w{3} \d+, \d{4} \d\d:\d\d\.$/);
    assert.deepEqual(Object.keys(s.told()), ['entries', 'deleted', 'deletedAt']);
    assert.match((await s.checked('de')).lines.join('|'), /^2 Einträge geprüft\. Keiner davon wurde geändert\. Die 6 Einträge davor wurden nach Ablauf der Aufbewahrungszeit gelöscht, zuletzt am \d+\. \S+ \d{4} \d\d:\d\d\.$/);

    const cut = await site(t);
    tamper(cut.live, 'DELETE FROM AuditValues WHERE EntryId < 3; DELETE FROM AuditEntries WHERE Id < 3');
    const found = await cut.checked();
    assert.equal(found.sound, false);
    assert.deepEqual(found.lines, ['Entries checked without a fault: 0', 'Entries are missing before 3. Entries after this one could not be judged.']);
    assert.deepEqual(cut.told(), { entries: 0, fault: 'missing', faultAt: 3 });
    // The same with the line of a cut, but without an entry that says so
    tamper(cut.live, `INSERT INTO AuditCuts (At, EntryId, StartHash, LastId, LastHash, Entries) SELECT At, 6, 'x', 2, 'x', 2 FROM AuditEntries WHERE Id = 6`);
    const wrong = await cut.checked();
    assert.deepEqual([wrong.sound, wrong.lines[1]], [false, 'Old entries were deleted, and the history does not say so.']);
    assert.equal(cut.told()['fault'], 'cut');
    assert.equal((await cut.checked('de')).lines[1], 'Alte Einträge wurden gelöscht, ohne dass der Nachweis es enthält.');
});

test('an end that is missing is seen by the note beside the database, and told for good', async (t) => {
    const s = await site(t), noted = lines(s.live).at(-1)!.hash;
    tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId > 4; DELETE FROM AuditEntries WHERE Id > 4');
    const { sound, lines: said } = await s.checked();
    assert.deepEqual([sound, said], [false, ['Entries checked without a fault: 4', 'Entries up to 6 were expected, the last one here is 4.', `Check value of the expected entry: ${noted.slice(0, 12)}`]]);
    assert.deepEqual(s.told(), { entries: 4, expected: 6, expectedHash: noted, last: 4 });
    assert.equal((await s.screen()).alarm, true);
    // The server records the gap within a minute, and goes on from there
    await s.keeper.keep();
    assert.deepEqual((await s.checked()).lines, ['6 entries checked. None of them was changed.', 'Entries that tell of a gap or a fault: 1']);
    assert.deepEqual(s.told(), { entries: 6, gaps: 1 });
    assert.equal((await s.checked('de')).lines[1], 'Einträge, die von einer Lücke oder einem Fehler berichten: 1');
});

test('an end that was written anew so that the chain fits is named as such, also when more entries came since', async (t) => {
    for (const more of [0, 2]) {
        const s = await site(t), noted = lines(s.live).at(-1)!.hash;
        // Entry 6 is taken away, and another one put there
        tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId > 5; DELETE FROM AuditEntries WHERE Id > 5');
        for (let i = 0; i <= more; i++) await s.rename(s.screws, `New ${i}`);
        const { sound, lines: said } = await s.checked();
        assert.deepEqual([sound, said], [false, [`Entries checked without a fault: ${6 + more}`, 'Entry 6 is not the one that the server noted. The end of the history was removed or written anew.',
            `Check value of the expected entry: ${noted.slice(0, 12)}`]]);
        assert.deepEqual(s.told(), { entries: 6 + more, expected: 6, expectedHash: noted, last: 6 + more });
    }
});

test('without a note that can be used it says that the end was not compared, and does not claim that nothing was removed', async (t) => {
    for (const [note, spoil] of [
        ['missing', (path) => unlinkSync(path)], ['broken', (path) => writeFileSync(path, '{')],
        // With PostgreSQL a note about anything else counts as none (postgres-history-note.test.ts)
        ...(POSTGRES ? [] : [['other', (path: string, folder: string) => {
            writeFileSync(path, JSON.stringify({ file: 'other.db', startHash: null, id: 6, hash: 'a'.repeat(64), at: 'x' }));
            writeFileSync(join(folder, 'other.db'), '');
        }]]),
    ] as [string, (path: string, folder: string) => void][]) {
        const s = await site(t);
        tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId > 4; DELETE FROM AuditEntries WHERE Id > 4');
        spoil(join(folderOf(s.live), HEAD_NOTE), folderOf(s.live));
        const { sound, lines: said } = await s.checked();
        assert.deepEqual([sound, said], [true, ['4 entries checked. None of them was changed.', NOT_COMPARED]], note);
        assert.deepEqual(s.told(), { entries: 4, note });
        assert.deepEqual((await s.screen()).lines, said);
    }
});

test('times and numbers the app never writes: the fault is told, and the screen has a dash for what is no time', async (t) => {
    const s = await site(t);
    tamper(s.live, "UPDATE AuditEntries SET At = 'x' WHERE Id = 1");
    const first = await s.checked();
    assert.deepEqual([first.sound, first.lines[1], first.facts.first], [false, 'Entry 1 was changed. Entries after this one could not be judged.', null]);
    assert.match((await s.screen()).page, /<dd id="audit-first"><time>—<\/time><\/dd>/);
    // The entry of that check, which is the last one too
    for (const at of ['x', '+012345-01-01T00:00:00Z', '2026-13-45 10:00:00']) {
        tamper(s.live, `UPDATE AuditEntries SET At = '${at}' WHERE Id = 7`);
        const { page, alarm } = await s.screen();
        assert.match(page, /<dd id="audit-last"><span>No\. 7<\/span> · <time>—<\/time><\/dd>/, at);
        assert.match(page, /<dd id="audit-checked"><time>—<\/time><\/dd>/);
        assert.equal(alarm, true);
    }
    const far = await site(t);
    tamper(far.live, 'UPDATE AuditValues SET EntryId = 9007199254740999 WHERE EntryId = 6; UPDATE AuditEntries SET Id = 9007199254740999 WHERE Id = 6');
    const { sound, lines: said, facts } = await far.checked();
    assert.deepEqual([sound, said[0], facts.entries, facts.last!.id], [false, 'Entries checked without a fault: 5', '—', '9007199254740999']);
    assert.match(said[1]!, /^Entries are missing before 90071992547\d+\. Entries after this one could not be judged\.$/);
    assert.match((await far.screen()).page, /No\. 9007199254740999/);
});

test('a history that cannot be read is a fault with a warning in the log, never an error of the page', onlySqlite('it damages the pages of a SQLite file'), async (t) => {
    const s = await site(t), says = "The history could not be read to its end. The database is damaged or cannot be read; the server's log names the reason.";
    assert.equal((await s.checked()).sound, true);
    damageTable(fileOf(s.live), 'AuditValues');
    const { sound, lines: said } = await s.checked();
    assert.deepEqual([sound, said], [false, [says]]);
    const [found, notAdded] = s.warned();
    assert.deepEqual([found!['event'], found!['fault'], notAdded!['event'], notAdded!['action']], ['audit-check', 'unreadable', 'audit-event', 'HistoryChecked']);
    assert.match(String(found!['error']), /malformed/);
    const screen = await s.screen();
    assert.deepEqual([screen.lines, screen.alarm], [[says], true], 'the good result of the check before is not shown');
    damageTable(fileOf(s.live), 'AuditEntries');
    const { facts, ...worse } = await s.checked('de');
    assert.deepEqual([worse.lines, facts], [['Der Nachweis ließ sich nicht bis zum Ende lesen. Die Datenbank ist beschädigt oder nicht lesbar; der Grund steht im Log des Servers.'], { entries: '—', size: '—', first: null, last: null }]);
    assert.equal((await s.screen()).alarm, true);
});

test('the screen alone, without a check since the damage: what it says of the log is true', onlySqlite('it damages the pages of a SQLite file'), async (t) => {
    const s = await site(t);
    assert.equal((await s.checked()).sound, true);
    damageTable(fileOf(s.live), 'AuditValues');
    const app = settingsOn(s.live), page = await (await app.ask('?tab=modules&section=audit')).text();
    assert.match(page, /The history could not be read to its end\. [^<]*log names the reason\./);
    assert.deepEqual(app.lines.map(({ level, event, fault }) => [level, event, fault]), [['warn', 'audit-check', 'unreadable']]);
    assert.match(String(app.lines[0]!['error']), /malformed/);
    assert.deepEqual(s.warned(), [], 'nobody pressed the button');
});

test('damage only where the next entry goes: the older good result can still be read, but the screen shows the later check', onlySqlite('it damages the pages of a SQLite file'), async (t) => {
    const s = await site(t), says = "The history could not be read to its end. The database is damaged or cannot be read; the server's log names the reason.";
    assert.equal((await s.checked()).sound, true);
    for (let i = 0; i < 100; i++) await s.rename(s.screws, `Screws of the ${i}. box, ${'with a long name '.repeat(8)}`);
    damageTable(fileOf(s.live), 'AuditValues', 'last page');
    assert.deepEqual((await s.checked()).lines, [says]);
    assert.deepEqual(s.warned().map(({ event }) => event), ['audit-check', 'audit-event']);
    assert.match(String(value(s.live, "SELECT v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Action = 'HistoryChecked'")), /"entries":6/, 'the good one is still there');
    const screen = await s.screen();
    assert.deepEqual([screen.lines, screen.alarm], [[says], true]);
    assert.doesNotMatch(screen.page, /<dd id="audit-checked">(?:Never|—)/);
});

for (const until of ['the next one', 'a backup is restored']) test(`a check whose entry could not be added is shown until ${until}`, onlySqlite(until !== 'the next one' && 'a restore puts a SQLite file back'), async (t) => {
    const s = await site(t), good = ['6 entries checked. None was changed or removed.'], changed = 'Entry 4 was changed. Entries after this one could not be judged.';
    const fails = async () => {
        const room = failing(s.live, 'BEFORE INSERT', 'AuditValues', 'the disk is full');
        assert.equal((await s.checked()).lines.at(-1), changed);
        assert.equal((await s.screen()).lines.at(-1), changed);
        room();
    };
    const upload = until === 'the next one' ? null : s.backup();
    assert.deepEqual((await s.checked()).lines, good);
    tamper(s.live, "UPDATE AuditEntries SET Username = 'eve' WHERE Id = 4");
    await fails();
    if (upload === null) {
        tamper(s.live, "UPDATE AuditEntries SET Username = 'alex' WHERE Id = 4");
        await s.checked();
        return assert.equal((await s.screen()).alarm, false, 'the next check counts');
    }
    assert.equal(await s.restore(upload), null);
    assert.notEqual((await s.screen()).lines.at(-1), changed, 'it was about the data before');
});

test('a restore that found a fault or lost entries is counted, one that did not is none', onlySqlite('a restore puts a SQLite file back'), async (t) => {
    const s = await site(t), upload = s.backup();
    assert.equal(await s.restore(upload), null);
    assert.deepEqual((await s.checked()).lines, ['7 entries checked. None was changed or removed.']);
    await s.rename(s.screws, 'E');
    damageTable(fileOf(s.live), 'AuditValues');
    assert.equal(await s.restore(upload), null);
    assert.equal((await s.checked()).lines[1], 'Entries that tell of a gap or a fault: 1');
});

test('the values of a deleted client are told by their number, and are no fault', async (t) => {
    const s = await site(t), id = await on(s.live).client('Nadia');
    await on(s.live).forget(id);
    const { sound, lines: said } = await s.checked();
    assert.deepEqual([sound, said.length, said[1]], [true, 2, 'Entries without values, as a client or an account was deleted: 1']);
});

test('a history nothing can be added to still gives the answer, with a warning in the log', async (t) => {
    const s = await site(t);
    failing(s.live, 'BEFORE INSERT', 'AuditValues', 'the disk is full');
    const res = await s.ask();
    assert.deepEqual([res.status, ((await res.json()) as Answer).lines], [200, ['6 entries checked. None was changed or removed.']]);
    assert.equal(lines(s.live).length, 6);
    assert.deepEqual(s.warned().map(({ level, event, action, error }) => [level, event, action, error]), [['warn', 'audit-event', 'HistoryChecked', 'the disk is full']]);
});

test('a check nobody waits for any more ends, adds nothing, and the next one goes on', async (t) => {
    const s = await site(t), left = new AbortController();
    // The visitor leaves when the check begins
    const { call } = stepApp(s.live, undefined, (db) => ({ ...db, readPaged: (body) => (left.abort(), db.readPaged(body)) }));
    assert.equal((await call(PATH, { method: 'POST', body: {}, signal: left.signal })).status, 400);
    assert.equal(lines(s.live).length, 6);
    assert.equal((await call(PATH, { method: 'POST', body: {} })).status, 200);
    await assert.rejects(checkNow(accessTo(s.live), SERVER, () => {}, left.signal), { name: 'AbortError' });
});

test('for an Admin alone, with the key; not there while the module is off; without a database 503', async (t) => {
    const s = await site(t), post = (o: object = {}) => s.call(PATH, { method: 'POST', body: {}, ...o });
    assert.equal((await post({ key: null })).status, 401);
    for (const roles of [null, 'Manager', 'Staff', 'Viewer', 'Manager,Staff', '', 'admin']) assert.deepEqual(await answer(await post({ roles })), [403, null, ''], String(roles));
    assert.equal(lines(s.live).length, 6, 'nothing was checked');
    assert.equal((await stepApp(null).call(PATH, { method: 'POST', body: {} })).status, 503);
    for (const off of ["'false'", 'NULL']) {
        change(s.live, `UPDATE AppSettings SET Value = ${off} WHERE Key = '${SWITCH}'`);
        assert.deepEqual(await answer(await post()), [404, null, '']);
    }
});

test('one at a time: a second one is a 409 with a text, and the next one goes on', async (t) => {
    const s = await site(t);
    // The first one waits for the lock with its entry
    const lock = await holdLock(s.live), first = s.ask();
    const second = await s.ask('de');
    await lock.release();
    assert.deepEqual(await answer(second), [409, JSON_TYPE, '{"error":"Der Nachweis wird bereits geprüft. Nach dem Ende der Prüfung erneut versuchen."}']);
    assert.equal((await first).status, 200);
    assert.equal((await s.checked()).sound, true);
});
