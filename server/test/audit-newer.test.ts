// The audit history on the tables of a later release (src/audit/newer.ts, #50): after an update that failed the data can stay on them.
// The release from before goes on working, its entries say what it knows, and the log names once what they leave out. Without a
// migration it does not know, a table that does not fit stops the change, as ever.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { deleteUser } from '../src/accounts/users.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { checkHistory } from '../src/audit/check.ts';
import type { Db } from '../src/db/db.ts';
import { asSqlite, run } from '../src/db/sqlite.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { writeLogWith } from '../src/log.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { beginHistory, nextId } from './db-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { ALEX, english, rows, sql, stock } from './stock-helpers.ts';
import { justSent, NOW, setting } from './step7-helpers.ts';

const LATER = nextId('later'), KEY = 'newer-test-'.padEnd(43, 'k'), SECRET = 'not for the history';
interface Line { readonly event?: string; readonly migrations?: string; readonly columns?: string }
interface Kept { readonly table: string; readonly op: string; readonly old?: Record<string, unknown>; readonly new?: Record<string, unknown>; readonly hidden?: unknown }

/** The log of the server while the test runs, without the lines about anything else. */
function logged(t: TestContext): () => [string, string][] {
    const lines: Line[] = [];
    writeLogWith((_at, _level, line) => void lines.push(JSON.parse(line) as Line));
    t.after(() => writeLogWith());
    return () => lines.filter((line) => line.event === 'audit-later-tables').map((line) => [line.migrations!, line.columns!]);
}
/** The entries after the first: action, thing and the rows with what is stored of them. */
const entries = (file: string): [unknown, unknown, Kept[]][] => rows(file, `SELECT e.Action, e.EntityType, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
    WHERE e.Action <> 'HistoryStarted' ORDER BY e.Id`).map((row) => [row['Action'], row['EntityType'], (JSON.parse(String(row['Data'])) as { rows?: Kept[] }).rows ?? []]);
const fault = async (file: string): Promise<unknown> => (await dbAccess(file).readPaged((db) => checkHistory(db, null))).fault;

/** A database as a later release could leave it: columns more, one of them not at the end, a table more, each with a trigger that fills it. */
function later(t: TestContext, known: boolean) {
    const s = stock(t), drill = s.reusable('Drill', 5);
    s.client(7, 'K-7', 'Vera', 'Sommer');
    setting(s.file, 'module.audit.enabled', 'true');
    beginHistory(s.file);
    for (const statement of ['ALTER TABLE InventoryItems ADD COLUMN Colour TEXT', `ALTER TABLE CheckoutRecords ADD COLUMN Reason TEXT NOT NULL DEFAULT '${SECRET}'`,
        `ALTER TABLE Users ADD COLUMN Token TEXT NOT NULL DEFAULT '${SECRET}'`, 'CREATE TABLE Later (Id INTEGER PRIMARY KEY, Text TEXT)',
        `CREATE TRIGGER LaterRow AFTER INSERT ON CheckoutRecords BEGIN INSERT INTO Later (Text) VALUES ('${SECRET}'); END`,
        'DROP TABLE Tags', `CREATE TABLE Tags (Id INTEGER PRIMARY KEY AUTOINCREMENT, Shade TEXT NOT NULL DEFAULT '${SECRET}', Name TEXT NOT NULL)`]) sql(s.file, statement);
    if (known) sql(s.file, 'INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', LATER, '2027-01-01 00:00:00');
    return { ...s, drill };
}

test('sign in, book, take back and delete on the tables of a later release: what this one knows is in the history, and one line in the log', async (t) => {
    const lines = logged(t), s = later(t, true);
    sql(s.file, "UPDATE Users SET PasswordHash = 'h:right'");
    const app = createApp(KEY, texts, () => {}, {
        assets, db: s.access, sessions: createSessionStore(s.file, { now: () => NOW }), now: () => NOW,
        signin: { hash: async (password) => `h:${password}`, verify: async (stored, password) => stored === `h:${password}`, dummy: async () => false },
    });
    const signedIn = await app.request('http://node/Auth/Login', {
        method: 'POST', body: 'username=alex&password=right',
        headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', ...justSent(), 'Content-Type': 'application/x-www-form-urlencoded', [SHELL_HEADER]: encodeShell(shell({ path: '/Auth/Login', returnUrl: '%2F' })) },
    });
    assert.equal(signedIn.status, 200, await signedIn.text());

    const { record } = await s.book((c) => checkOut(c, { itemId: s.drill, checkedOutBy: 'Sam', quantity: 2, notes: null }));
    await s.book((c) => void checkIn(c, record.id, 'back again'));
    await s.access.write(ALEX, (db) => run(db, "INSERT INTO Tags (Name) VALUES ('red')"));
    await s.access.write(ALEX, (db) => run(db, "UPDATE Tags SET Name = 'blue', Shade = 'dark'"));
    // This release never does that; it is no change it can tell of
    await s.access.write(ALEX, (db) => [run(db, "UPDATE Tags SET Shade = 'light'"), run(db, "UPDATE Later SET Text = 'x'")]);
    await s.access.write(ALEX, (db) => deleteUser(db, 2, { id: 1, username: 'alex', now: new Date(NOW), t: english } as Parameters<typeof deleteUser>[2]));
    await s.book((c) => void deleteClient(c, 7));
    await s.book((c) => deleteItem(c, s.drill));

    const all = entries(s.file), of = (action: string, thing: string): Kept => all.find(([a, e]) => a === action && e === thing)![2][0]!;
    assert.deepEqual(all.map(([action, thing]) => `${String(action)} ${String(thing)}`), ['Login null', 'CheckOut InventoryItem', 'CheckIn InventoryItem', 'Created Tag', 'Updated Tag',
        'ValuesErased User', 'Deleted User', 'ValuesErased Client', 'Deleted Client', 'Deleted InventoryItem']);
    const [booked] = all[1]![2].filter((row) => row.table === 'CheckoutRecords');
    assert.deepEqual([booked!.new!['Quantity'], booked!.new!['CheckedOutBy']], [2, 'Sam']);
    assert.deepEqual([of('Created', 'Tag').new, of('Updated', 'Tag').old, of('Updated', 'Tag').new].map((row) => row!['Name']), ['red', 'red', 'blue']);
    assert.equal(of('Deleted', 'User').old!['Username'], 'sam');
    assert.equal(all.at(-1)![2].find((row) => row.table === 'InventoryItems')!.old!['Name'], 'Drill');
    const text = JSON.stringify(rows(s.file, 'SELECT * FROM AuditValues'));
    for (const word of [SECRET, 'Shade', 'Colour', 'Reason', 'Token', 'light', 'dark']) assert.ok(!text.includes(word), word);
    assert.equal(await fault(s.file), null);

    assert.deepEqual(lines(), [[LATER, 'CheckoutRecords.Reason, InventoryItems.Colour, Tags.Shade, Users.Token']]);
});

test('a table made again with as many columns, but in another order or with another one: read by their names, never a secret by the wrong one', async (t) => {
    const lines = logged(t), s = stock(t);
    setting(s.file, 'module.audit.enabled', 'true');
    beginHistory(s.file);
    /** Makes a table again with its columns in this order. */
    const again = (table: string, order: (columns: string[]) => string[]): void => {
        const made = String(rows(s.file, 'SELECT sql FROM sqlite_schema WHERE name = ?', table)[0]!['sql']), columns = made.slice(made.indexOf('(') + 1, made.lastIndexOf(')')).trim().split(/,\n\s*/);
        sql(s.file, `DROP TABLE ${table}`);
        sql(s.file, `CREATE TABLE "${table}" (${order(columns).join(', ')})`);
    };
    const add = (columns: string, values: string): Promise<unknown> => s.access.write(ALEX, (db) => run(db, `INSERT INTO WebhookEndpoints (${columns}) VALUES (${values})`));
    const known = 'Url, Events, Secret, Enabled, CreatedAt', values = `'https://a.example', 'low-stock', '${SECRET}', 1, '2027-01-01 00:00:00'`;
    again('WebhookEndpoints', (columns) => [columns[0]!, ...columns.slice(1).reverse()]);
    sql(s.file, 'INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', LATER, '2027-01-01 00:00:00');
    await add(known, values);
    await s.access.write(ALEX, (db) => run(db, `UPDATE WebhookEndpoints SET Secret = '${SECRET} 2', Events = 'all'`));
    const [[, , [made]], [, , [changed]]] = entries(s.file) as [[unknown, unknown, Kept[]], [unknown, unknown, Kept[]]];
    assert.deepEqual([made!.new!['Url'], made!.new!['Events'], made!.new!['Enabled'], made!.hidden], ['https://a.example', 'low-stock', 1, { Secret: 'set' }]);
    assert.deepEqual([changed!.old, changed!.new, changed!.hidden], [{ Events: 'low-stock' }, { Events: 'all' }, { Secret: 'changed' }]);

    again('WebhookEndpoints', (columns) => columns.map((column) => column.replace('"Events"', '"Topics"')));
    await assert.rejects(add(known.replace('Events', 'Topics'), values), /does not know the columns of WebhookEndpoints$/);
    assert.deepEqual([entries(s.file).length, rows(s.file, 'SELECT Id FROM WebhookEndpoints'), await fault(s.file)], [2, [], null]);
    assert.ok(!JSON.stringify(rows(s.file, 'SELECT * FROM AuditValues')).includes(SECRET));
    // Nothing was left out
    assert.deepEqual(lines(), []);
});

test('without a migration it does not know, or without a column it knows, the change is refused as ever', async (t) => {
    const lines = logged(t), s = later(t, false), before = s.everything();
    const book = (): Promise<unknown> => s.book((c) => checkOut(c, { itemId: s.drill, checkedOutBy: 'Sam', quantity: 1, notes: null }));
    const say = (body: string) => (db: Db): void => asSqlite(db).exec(body);
    await assert.rejects(book(), /does not know the (table Later|columns of (InventoryItems|CheckoutRecords))$/);
    await assert.rejects(s.access.write(ALEX, say("INSERT INTO Later (Text) VALUES ('x')")), /does not know the table Later/);
    await assert.rejects(s.access.write(ALEX, say("INSERT INTO Tags (Name) VALUES ('red')")), /does not know the columns of Tags/);
    assert.equal(s.everything(), before);
    sql(s.file, 'INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES (?, ?)', LATER, '2027-01-01 00:00:00');
    sql(s.file, 'DROP TABLE Tags');
    sql(s.file, 'CREATE TABLE Tags (Id INTEGER PRIMARY KEY, Label TEXT, Shade TEXT)');
    await assert.rejects(s.access.write(ALEX, say("INSERT INTO Tags (Label) VALUES ('red')")), /does not know the columns of Tags/);
    // With the history switched off nothing is recorded, so the same change goes through, and the log has nothing to say
    assert.notEqual(rows(s.file, 'SELECT EntryId FROM AuditValues').length, 0);
    setting(s.file, 'module.audit.enabled', 'false');
    await s.access.write(ALEX, say("INSERT INTO Tags (Label) VALUES ('red')"));
    assert.deepEqual([rows(s.file, 'SELECT Label FROM Tags').length, entries(s.file), lines()], [1, [], []]);
});
