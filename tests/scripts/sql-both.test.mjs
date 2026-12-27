// Every SQL text of the server is one that SQLite and PostgreSQL both understand in the same way (#50), but for what sql-both.mjs lists with its
// reason. docs/development.md has the rules. Run with: node --test tests/scripts/sql-both.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BY_ITSELF, entryOf, findFaults, notForBoth, READ_BY_HAND, SQLITE_ONLY } from './sql-both.mjs';
import { formOf, readSqlTexts } from './sql-texts.mjs';

const root = new URL('../../', import.meta.url).pathname;
const texts = readSqlTexts(root);
const at = ({ file, line }) => `${file}:${line}`;

test('every SQL text is for both databases, and no entry of the lists is stale', () => {
    const found = findFaults(root, texts);
    assert.deepEqual(found.filter((f) => !notForBoth(f)).map((f) => `${at(f)} ${f.fault}`), [],
        'SQL that PostgreSQL refuses or reads in another way. docs/development.md has the rules.');
    for (const reason of [SQLITE_ONLY, BY_ITSELF].flatMap(Object.values)) assert.ok(reason.length > 20, `${reason}: give a longer reason`);
});

test('the reader finds the whole statement of every text, and leaves open only what was read by hand', () => {
    const { pieces, statements } = texts;
    assert.ok(statements.length > 800, `only ${statements.length} statements were found`);
    const open = statements.filter((s) => s.open && !notForBoth(s));
    assert.deepEqual(open.filter((s) => entryOf(READ_BY_HAND, s) === undefined).map((s) => `${at(s)} ${s.sql}`), []);
    for (const key of Object.keys(READ_BY_HAND)) assert.ok(open.some((s) => entryOf(READ_BY_HAND, s) === key), `${key}: not open any more, take it out of READ_BY_HAND`);
    // A piece that looks like a statement is one, or it is the beginning of others
    const whole = new Set(statements.map((s) => `${s.file}:${s.at}`));
    const lost = pieces.filter((p) => entryOf(BY_ITSELF, p) === undefined && /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\s/.test(p.text) && !whole.has(`${p.file}:${p.at}`) && !statements.some((s) => s.sql.includes(p.text.split('⟨')[0])));
    assert.deepEqual(lost.map((p) => `${at(p)} ${p.text}`), []);
});

/** What the check says of the functions of one file, by the name of the function. */
function check(t, code, file = 'stock/planted.ts') {
    const folder = mkdtempSync(join(tmpdir(), 'sql-both-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const path = join(folder, 'server', 'src', file);
    mkdirSync(join(path, '..'), { recursive: true });
    mkdirSync(join(folder, 'schema', 'sqlite'), { recursive: true });
    copyFileSync(join(root, 'schema', 'sqlite', 'current.sql'), join(folder, 'schema', 'sqlite', 'current.sql'));
    writeFileSync(path, code);
    return (name) => findFaults(folder).filter((f) => f.within.includes(name)).map((f) => f.fault);
}
/** A file with one function for each text; a text is the code of a string. */
const functions = (texts) => texts.map((text, i) => `export function f${i}(db: Db, id: bigint) {\n    return all(db, ${text}, id);\n}\n`).join('');

const PLANTED = [
    // Conditions
    [`'SELECT "Id" FROM "CheckoutRecords" WHERE "IsLost" ORDER BY "Id"'`, /^IsLost as a condition/],
    [`'SELECT "Id" FROM "CheckoutRecords" WHERE "UnitId" IS NULL AND NOT ("IsLost") ORDER BY "Id"'`, /^IsLost as a condition/],
    [`'SELECT "Id" FROM Users WHERE (IsActive OR Role = 0) ORDER BY Id'`, /^IsActive as a condition/],
    [`'SELECT count(*) FROM "CheckoutRecords" WHERE CASE WHEN "IsLost" THEN 1 ELSE 0 END = 1'`, /^IsLost as a condition/],
    [`'SELECT max("IsLost" <> 0) FROM "CheckoutRecords"'`, /^max\(\) of a condition/],
    [`'SELECT sum("Quantity" > 1) FROM "CheckoutRecords"'`, /^sum\(\) of a condition/],
    [`'SELECT coalesce(sum("State" IN (1, 2)), 0) FROM NotificationDeliveries'`, /^sum\(\) of a condition/],
    [`'SELECT "Id", CASE WHEN "Quantity" > 1 THEN 1 ELSE EXISTS (SELECT 1 FROM "Tags") END AS "Some" FROM "InventoryItems" ORDER BY "Id"'`, /^CASE gives a condition in one part/],
    [`'SELECT "Id" FROM "InventoryItems" WHERE EXISTS (SELECT 1 FROM "Tags") = 1 ORDER BY "Id"'`, /^EXISTS compared with a number/],
    [`'SELECT "Id" FROM "InventoryItems" WHERE ("Quantity" > 1) = 0 ORDER BY "Id"'`, /^A condition compared or counted/],
    // Words
    [`'INSERT OR IGNORE INTO "Tags" ("Name") VALUES (?)'`, /^INSERT OR IGNORE/],
    [`'REPLACE INTO "Tags" ("Name") VALUES (?)'`, /^REPLACE INTO/],
    [`'INSERT INTO "Tags" VALUES (?, ?)'`, /^INSERT without a list of columns/],
    [`'SELECT last_insert_rowid()'`, /^last_insert_rowid/],
    [`'SELECT "Id" FROM "Tags" WHERE typeof("Name") = ? ORDER BY "Id"'`, /^typeof/],
    [`'SELECT rowid FROM "Tags" ORDER BY rowid'`, /^rowid/],
    [`"SELECT strftime('%s', ?)"`, /^strftime/],
    [`'SELECT group_concat("Name") FROM "Tags"'`, /^group_concat/],
    [`'SELECT ifnull("Description", ?) FROM "InventoryItems" ORDER BY "Id"'`, /^ifnull/],
    [`'SELECT "Id" FROM "Tags" WHERE "Name" GLOB ? ORDER BY "Id"'`, /^GLOB/],
    [`'SELECT max("Quantity", 0) FROM "InventoryItems" ORDER BY "Id"'`, /^max\(a, b\)/],
    [`'SELECT "Id" FROM "Tags" WHERE "Name" IS ? ORDER BY "Id"'`, /^IS between two values/],
    [`'SELECT "Id" FROM "Tags" WHERE "Name" LIKE ? ORDER BY "Id"'`, /^LIKE/],
    [`'SELECT "Id" FROM "Tags" WHERE lower("Name") LIKE ? ORDER BY "Id"'`, /^LIKE/],
    [`'SELECT "Id" FROM "Tags" WHERE "Id" IN (SELECT "value" FROM json_each(?)) ORDER BY "Id"'`, /^json_each/],
    [`'SELECT length(CAST("Name" AS BLOB)) FROM "Tags" ORDER BY "Id"'`, /^BLOB/],
    [`"SELECT \\"Details\\" ->> '$.a' FROM \\"ActivityLogs\\" ORDER BY \\"Id\\""`, /^->>/],
    [`'SELECT count(*) FROM json_tree(?)'`, /^json_tree/],
    [`'SELECT name FROM sqlite_schema ORDER BY name'`, /^sqlite_schema/],
    [`'PRAGMA user_version'`, /^PRAGMA/],
    [`'SELECT Id, Name AS firstName FROM Tags ORDER BY Id'`, /^firstName: no table or column/],
    // Queries
    [`'SELECT "Id" FROM (SELECT "Id" FROM "Tags") ORDER BY "Id"'`, /^A query in FROM without a name/],
    [`'WITH RECURSIVE "n" ("Id") AS (SELECT ? UNION SELECT "Id" FROM "n") SELECT "Id" FROM "n" ORDER BY "Id"'`, /^A parameter alone in SELECT/],
    [`'SELECT "Name", max("Id") FROM "Tags"'`, /^Name is neither counted nor in GROUP BY/],
    [`'SELECT "u"."Id", "l"."Name", count(*) FROM "ItemUnits" AS "u" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "u"."LocationId" GROUP BY "u"."Id" ORDER BY "u"."Id"'`, /^Name is neither counted/],
    // Orders
    [`'SELECT "Id" FROM "Tags"'`, /^Several rows without ORDER BY/],
    [`'SELECT "Id" FROM "Vendors" WHERE lower("Name") = ? LIMIT 1'`, /^LIMIT without ORDER BY/],
    [`'SELECT "Id" FROM "Vendors" ORDER BY "Name"'`, /^ORDER BY leaves rows with equal values/],
    [`'SELECT "Id" FROM "Clients" ORDER BY "LastName", "Id"'`, /^ORDER BY LastName can be NULL/],
    [`'SELECT "UnitId", max("CheckedInAt") AS "Last" FROM "CheckoutRecords" GROUP BY "UnitId" ORDER BY "Last" DESC, "UnitId" NULLS LAST'`, /^ORDER BY max\(\.\.\.\) can be NULL/],
];

test('a planted fault of every kind is found', (t) => {
    const faults = check(t, functions(PLANTED.map(([text]) => text)));
    PLANTED.forEach(([text, wanted], i) => assert.ok(faults(`f${i}`).some((f) => wanted.test(f)), `${text}\nwanted: ${wanted}\nfound: ${JSON.stringify(faults(`f${i}`))}`));
});

test('a fault in a piece of text, behind a variable or in what a caller hands over is found', (t) => {
    const faults = check(t, `
const LOST = 'AND "r"."IsLost"';
const from = (where: string) => \`SELECT "r"."Id" FROM "CheckoutRecords" AS "r" WHERE \${where}\`;
export function piece(db: Db) { return all(db, \`SELECT "Id" FROM "CheckoutRecords" AS "r" WHERE "r"."UnitId" IS NULL \${LOST} ORDER BY "Id"\`); }
export function order(db: Db, newest: boolean) { const by = newest ? '"Name" DESC' : '"Id"'; return all(db, \`SELECT "Id" FROM "Vendors" ORDER BY \${by}\`); }
export function caller(db: Db) { return all(db, from('"r"."UnitId" IS NOT NULL')); }
export function pages(db: Db) { for (let last = -Infinity; ;) last = all(db, 'SELECT "Id" FROM "Tags" WHERE "Id" > ? ORDER BY "Id" LIMIT 9', last).length; }
`);
    assert.match(faults('piece').join('\n'), /^IsLost as a condition/);
    assert.match(faults('order').join('\n'), /^ORDER BY leaves rows with equal values/);
    // It is told where the text stands, not where it is called
    assert.match(faults('from').join('\n'), /^Several rows without ORDER BY/);
    assert.match(faults('pages').join('\n'), /^-Infinity/);
});

test('what only a running server knows is taken both ways, and a statement made of names alone is read', (t) => {
    const order = (code) => `{ ${code} return all(db, \`SELECT "v"."Name" FROM "Vendors" AS "v" \${order}\`); }`;
    const faults = check(t, `
const COLUMNS = 'SELECT "Name" FROM "Vendors"', OPEN = 'WHERE "Phone" IS NULL', BY_ID = 'ORDER BY "v"."Id"';
export function names(db: Db) { return all(db, \`\${COLUMNS} \${OPEN}\`); }
export function member(db: Db, page: Page) ${order(`const order = page.next ? BY_ID : '';`)}
export function missing(db: Db) ${order(`const found = get(db, 'SELECT 1 FROM "Tags" WHERE "Id" = 1'), order = found === undefined ? '' : BY_ID;`)}
export function there(db: Db) ${order(`const found = get(db, 'SELECT 1 FROM "Tags" WHERE "Id" = 1'), order = found !== undefined ? BY_ID : '';`)}
export function not(db: Db, page: Page) ${order(`const order = !page.next ? BY_ID : '';`)}
export function both(db: Db, page: Page) ${order(`const order = page.next && page.count > 0 ? BY_ID : '';`)}
export function or(db: Db, page: Page) ${order(`const order = page.order || '';`)}
export function nothing(db: Db, page: Page) ${order(`const order = page.order ?? '';`)}
const by = (page: Page): string => { if (page.kind === 'all') return ''; return BY_ID; };
export function inside(db: Db, page: Page) ${order('const order = by(page);')}
export function fine(db: Db, page: Page) ${order(`const order = page.next ? BY_ID : 'ORDER BY "v"."Name", "v"."Id"';`)}
`);
    for (const name of ['names', 'member', 'missing', 'there', 'not', 'both', 'or', 'nothing', 'inside']) assert.match(faults(name).join('\n'), /^Several rows without ORDER BY/, name);
    assert.deepEqual(faults('fine'), []);
});

test('what a built-in says about something unknown is taken both ways, too', (t) => {
    const order = (code) => `{ ${code} return all(db, \`SELECT "v"."Name" FROM "Vendors" AS "v" \${order}\`); }`, BY = `'ORDER BY "v"."Id"'`;
    const ways = {
        ofSet: "new Set(['a', 'b']).has(page.kind)", ofMap: "new Map([['a', 1]]).has(page.kind)", ofList: "['a', 'b'].includes(page.kind)", listed: "[page.kind, 'a'].includes('b')", ofPattern: '/^a/.test(page.kind)', ofText: "`a-${page.kind}`.startsWith('a-b')",
        key: "page.kind in { a: 1 }", member: "'next' in page", kind: 'page.kind instanceof Map', sum: 'page.count - 1 > 0', part: 'page.count % 2 === 0', number: 'Number(page.count) > 3', place: "['a', 'b'].indexOf(page.kind) >= 0",
        whole: 'Number.isInteger(page.count)', list: 'Array.isArray(page.kind)', truth: 'Boolean(page.kind)', found: "/^a/.exec(page.kind) !== null",
    };
    const code = Object.entries(ways).flatMap(([name, way]) => [[name, `${way} ? ${BY} : ''`], [`${name}Not`, `${way} ? '' : ${BY}`]])
        .map(([name, way]) => `export function ${name}(db: Db, page: Page) ${order(`const order = ${way};`)}\n`).join('');
    const faults = check(t, `${code}
const by = (page: Page): string => { switch (page.kind) { case 'all': return ''; default: return ${BY}; } };
export function branch(db: Db, page: Page) ${order('const order = by(page);')}
export function known(db: Db) ${order(`const order = ['a', 'b'].includes('a') && new Set(['a']).has('a') && 'a' in { a: 1 } && /a/.test('a') && 3 - 1 > 0 ? ${BY} : '';`)}
`);
    for (const name of [...Object.keys(ways).flatMap((n) => [n, `${n}Not`]), 'branch']) assert.match(faults(name).join('\n'), /^Several rows without ORDER BY/, name);
    assert.deepEqual(faults('known'), []);
});

test('a statement of names alone is read whatever the names are like', (t) => {
    const faults = check(t, `
const columns = 'SELECT "Name" FROM "Vendors"', open = 'WHERE "Phone" IS NULL';
export function small(db: Db) { return all(db, \`\${columns} \${open}\`); }
export function added(db: Db) { return all(db, columns + ' ' + open); }
export function called(db: Db) { return db.prepare(columns.trim() + ' ' + open).all(); }
`);
    for (const name of ['small', 'added', 'called']) assert.match(faults(name).join('\n'), /^Several rows without ORDER BY/, name);
});

test('code without an end stops after the same number of steps, not after a time', (t) => {
    const faults = check(t, `
const next = (page: Page): string => { let text = ''; while (page.more()) text = page.text; return text; };
export function endless(db: Db, page: Page) { return all(db, \`SELECT "Name" FROM "Vendors" WHERE "Name" = '\${next(page)}'\`); }
`);
    assert.match(faults('endless').join('\n'), /^Several rows without ORDER BY/);
});

test('what both databases understand is let through', (t) => {
    const good = [
        `'SELECT "Id", "IsLost" FROM "CheckoutRecords" WHERE "IsLost" <> 0 AND NOT ("Quantity" = 0) AND "Id" BETWEEN ? AND ? ORDER BY "Id"'`,
        `'SELECT "Name", ("Quantity" > 1 AND "SKU" IS NOT NULL) AS "Many" FROM "InventoryItems" WHERE "Id" = ?'`,
        `'SELECT coalesce(sum(CASE WHEN "IsLost" = 0 THEN "Quantity" ELSE 0 END), 0) AS "Sum" FROM "CheckoutRecords"'`,
        `'SELECT "Id" FROM "Tags" -- any order'`,
        `'SELECT 1 FROM "Tags" LIMIT 1'`,
        `'SELECT "Id" FROM "Tags" WHERE lower("Name") LIKE lower(?) ORDER BY "Name", "Id"'`,
        `'SELECT "c"."Id" FROM "Clients" AS "c" ORDER BY "c"."LastName" NULLS FIRST, "c"."Id"'`,
        `'SELECT "UnitId" FROM "CheckoutRecords" WHERE "UnitId" > ? ORDER BY "UnitId", "Id"'`,
        `'SELECT DISTINCT "KitItemId" FROM "KitCheckouts" ORDER BY "KitItemId"'`,
        `'SELECT "InventoryItemId", sum("Quantity") AS "Pieces" FROM "CheckoutRecords" GROUP BY "InventoryItemId" ORDER BY "InventoryItemId"'`,
        `'SELECT "u"."Id", "i"."Name" FROM "ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" ORDER BY "u"."Id"'`,
        `'SELECT "e"."Id" FROM (SELECT "Id" FROM "Tags" ORDER BY "Id" LIMIT 5) AS "e" ORDER BY "e"."Id"'`,
        `'WITH RECURSIVE "n" ("Id") AS (SELECT CAST(? AS BIGINT) UNION SELECT "Id" FROM "n") SELECT "Id" FROM "n" ORDER BY "Id"'`,
        `'INSERT INTO "Tags" ("Name") VALUES (?) ON CONFLICT DO NOTHING'`,
        `'INSERT INTO "Tags" ("Name") SELECT ? WHERE 1 = 1'`,
    ];
    const faults = check(t, functions(good));
    good.forEach((text, i) => assert.deepEqual(faults(`f${i}`), [], text));
});

test('a statement about an index of the full-text search is one for SQLite or one for PostgreSQL, and rowid comes from one constant', (t) => {
    const [index, written, table, mixed, unordered, other] = [
        '`SELECT "s".${ID} AS "Id" FROM "SearchItems" AS "s" WHERE "s"."SearchItems" MATCH ? ORDER BY "s".${ID}`',
        `'SELECT "s".rowid AS "Id" FROM "SearchItems" AS "s" WHERE "s"."SearchItems" MATCH ? ORDER BY "s".rowid'`,
        `'SELECT "s"."Id" FROM "SearchItems" AS "s" WHERE instr("s"."Name", ?) > 0 ORDER BY "s"."Id"'`,
        `'SELECT "s"."Id" FROM "SearchItems" AS "s" WHERE "s"."SearchItems" MATCH ? ORDER BY "s"."Id"'`,
        `'SELECT "s"."Id" FROM "SearchItems" AS "s"'`,
        `'SELECT "t"."Id" FROM "Tags" AS "t" WHERE "t".rowid = ? -- any order'`,
    ], planted = [index, written, table, mixed, unordered, other];
    const faults = check(t, `const ID = 'rowid';\n${functions(planted)}`);
    assert.deepEqual(planted.slice(1).map((text) => formOf(text)), ['sqlite', 'postgres', 'sqlite', 'postgres', null]);
    assert.deepEqual([faults('f0'), faults('f1'), faults('f2')], [[], ['rowid: say the key'], []]);
    assert.match(faults('f3').join(), /^SQLite does not take it: no such column: s\.Id$/);
    assert.match(faults('f4').join(), /^Several rows without ORDER BY/);
    assert.match(faults('f5').join(), /^rowid: say the key$/);
    const place = { file: 'server/src/modules/search/find.ts', within: [] };
    assert.deepEqual([notForBoth({ ...place, sql: written }), notForBoth({ ...place, sql: table }), notForBoth(place)], [true, false, false]);
});

test('a query of WITH or FROM has the key of its one table, under the name it gives it', (t) => {
    const from = (id) => `\`WITH "texts" ("Of", "Text") AS MATERIALIZED (SELECT ${id}, "Name" FROM "InventoryItems")
        SELECT "m"."It" FROM (SELECT "x"."Of" AS "It", "x"."Text" FROM "texts" AS "x" ORDER BY "x"."Of" LIMIT 5) AS "m" ORDER BY "m"."It"\``;
    const faults = check(t, functions([from('"Id"'), from('"Quantity"')]));
    assert.deepEqual(faults('f0'), []);
    assert.match(faults('f1').join(), /^ORDER BY leaves rows with equal values in any order/);
});

test('files for SQLite only are not looked at, and those of a later pull request are known as such', (t) => {
    const code = functions([`'SELECT "Id" FROM "Tags"'`]);
    assert.deepEqual(check(t, code, 'restore/planted.ts')('f0'), []);
    assert.equal(check(t, code, 'signin/planted.ts')('f0').length, 1);
    assert.equal(notForBoth({ file: 'server/src/signin/planted.ts', within: [] }), false);
    assert.equal(notForBoth({ file: 'server/src/db/postgres/planted.ts', within: [] }), true);
    // A function alone
    assert.equal(notForBoth({ file: 'server/src/modules/settings/database.ts', within: ['backupBytes'] }), true);
    assert.equal(notForBoth({ file: 'server/src/modules/settings/database.ts', within: ['saveCopy'] }), false);
});
