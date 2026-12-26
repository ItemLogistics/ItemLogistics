// The SQL of the app as PostgreSQL reads it (#50): each rule of the translator, every statement of the source, and, with a PostgreSQL
// from tests/postgres/run.sh that sorts as German does, the same rows in the same order as SQLite.
import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import { bindValues, translate } from '../src/db/postgres/translate.ts';
import { headNames, onPostgres, psql, sourceTexts, testDatabase } from './postgres-helpers.ts';

const NAMES = new Set(['Items', 'Tags', 'Id', 'Name', 'SKU', 'Key', 'Quantity', 'IsLost', 'ItemId']);
const pg = (sql: string): string => translate(sql, NAMES).text;

const RULES: readonly (readonly [what: string, sql: string, text: string])[] = [
    ['a parameter without a number', 'SELECT Id FROM Items WHERE Id = ? AND Quantity > ?', 'SELECT "Id" FROM "Items" WHERE "Id" = $1 AND "Quantity" > $2'],
    ['a parameter used twice keeps its number', 'SELECT 1 WHERE ?2 > 1 OR ?1 > 1 OR ?2 > 2', 'SELECT 1 WHERE $1 > 1 OR $2 > 1 OR $1 > 2'],
    ['names in capitals and small letters, also those nobody knows', 'SELECT i.Name AS ShownName, i.SKU, count(*) AS n FROM Items AS i GROUP BY i.Name, i.SKU',
        'SELECT i."Name" AS "ShownName", i."SKU", count(*) AS n FROM "Items" AS i GROUP BY i."Name", i."SKU"'],
    ['a name that is a word of SQL in other letters', 'SELECT Id AS Of, Name AS Like FROM Items AS Cross WHERE Cross.Id = ?', 'SELECT "Id" AS "Of", "Name" AS "Like" FROM "Items" AS "Cross" WHERE "Cross"."Id" = $1'],
    ['what is in quotes, a string or a comment stays', `SELECT "Id" /* Id ? */ FROM "Items" WHERE Name = 'Id ? :x it''s "Ä"' -- Name ?`,
        `SELECT "Id" /* Id ? */ FROM "Items" WHERE "Name" = 'Id ? :x it''s "Ä"' -- Name ?`],
    ['instr', 'SELECT Id FROM Items WHERE instr(lower(Name), ?) > 0', 'SELECT "Id" FROM "Items" WHERE strpos(lower("Name"), $1) > 0'],
    ['lower of a column stays as the index has it', 'SELECT lower("i"."Name") FROM Items AS "i"', 'SELECT lower("i"."Name") FROM "Items" AS "i"'],
    ['lower of a parameter', 'SELECT Id FROM Items WHERE lower(Name) = lower(?)', 'SELECT "Id" FROM "Items" WHERE lower("Name") = lower(CAST($1 AS text) COLLATE "C")'],
    ['upper of a constant', "SELECT Id FROM Items WHERE upper(Name) = upper('ä')", `SELECT "Id" FROM "Items" WHERE upper("Name") = upper('ä' COLLATE "C")`],
    ['lower of something put together', "SELECT Id FROM Items WHERE lower(Name) = lower(? || 'Ä')", `SELECT "Id" FROM "Items" WHERE lower("Name") = lower(CAST($1 AS text) COLLATE "C" || 'Ä' COLLATE "C")`],
    ['LIKE without ESCAPE', 'SELECT Id FROM Items WHERE lower(Name) LIKE lower(?) OR lower(SKU) NOT LIKE lower(?)',
        `SELECT "Id" FROM "Items" WHERE lower("Name") LIKE lower(CAST($1 AS text) COLLATE "C") ESCAPE '' OR lower("SKU") NOT LIKE lower(CAST($2 AS text) COLLATE "C") ESCAPE ''`],
    ['LIKE with ESCAPE', "SELECT Id FROM Items WHERE lower(Name) LIKE lower(?) ESCAPE '\\'", `SELECT "Id" FROM "Items" WHERE lower("Name") LIKE lower(CAST($1 AS text) COLLATE "C") ESCAPE '\\'`],
    ['NOCASE beside a parameter', 'SELECT Id FROM Items WHERE i.SKU = ? COLLATE NOCASE AND Id > ?', 'SELECT "Id" FROM "Items" WHERE lower(i."SKU") = lower(CAST($1 AS text) COLLATE "C") AND "Id" > $2'],
    ['NOCASE on both sides', 'SELECT 1 FROM Items WHERE (Name) COLLATE NOCASE <> SKU COLLATE NOCASE', 'SELECT 1 FROM "Items" WHERE lower(("Name")) <> lower("SKU")'],
    ['NOCASE beside a list', "SELECT 1 FROM Items WHERE SKU COLLATE NOCASE NOT IN (?, 'Ab')", `SELECT 1 FROM "Items" WHERE lower("SKU") NOT IN (lower(CAST($1 AS text) COLLATE "C"), lower('Ab' COLLATE "C"))`],
    ['NOCASE beside a name with its table, a function, a CASE and a bracket', "SELECT 1 FROM Items AS i WHERE i.SKU = coalesce(i.Name, ?) COLLATE NOCASE OR CASE WHEN i.Id = 1 THEN i.SKU ELSE '' END = i.Name COLLATE NOCASE OR i.SKU COLLATE NOCASE = (? || 'x')",
        `SELECT 1 FROM "Items" AS i WHERE lower(i."SKU") = lower((coalesce(i."Name", $1)) COLLATE "C") OR lower((CASE WHEN i."Id" = 1 THEN i."SKU" ELSE '' END) COLLATE "C") = lower(i."Name") OR lower(i."SKU") = lower((CAST($2 AS text) COLLATE "C" || 'x' COLLATE "C"))`],
    ['NOCASE in an order before NULLS and LIMIT', 'SELECT i.Name AS Name, Id FROM Items AS i ORDER BY SKU COLLATE NOCASE NULLS FIRST, Name COLLATE NOCASE LIMIT 1', 'SELECT i."Name" AS "Name", "Id" FROM "Items" AS i ORDER BY lower("SKU") NULLS FIRST, lower("Name") LIMIT 1'],
    ['LIKE with a value in a bracket', "SELECT Id FROM Items WHERE lower(Name) LIKE lower('%' || ? || '%')", `SELECT "Id" FROM "Items" WHERE lower("Name") LIKE lower('%' COLLATE "C" || CAST($1 AS text) COLLATE "C" || '%' COLLATE "C") ESCAPE ''`],
    ['NOCASE in an order', 'SELECT Id FROM Items ORDER BY Name COLLATE NOCASE DESC, SKU COLLATE NOCASE, Id', 'SELECT "Id" FROM "Items" ORDER BY lower("Name") DESC, lower("SKU") , "Id"'],
    ['json_each', 'SELECT Id FROM Items WHERE Name IN (SELECT "value" FROM json_each(?))',
        'SELECT "Id" FROM "Items" WHERE "Name" IN (SELECT "value" FROM (SELECT "e"."value" COLLATE "C" AS "value" FROM json_array_elements_text(CAST($1 AS json)) AS "e" ("value")) AS "json_each")'],
    ['json_each with a name in quotes and no AS', 'SELECT "j"."value" FROM json_each(?1) "j"',
        'SELECT "j"."value" FROM (SELECT "e"."value" COLLATE "C" AS "value" FROM json_array_elements_text(CAST($1 AS json)) AS "e" ("value")) "j"'],
    ['json_each with a name', 'SELECT "j"."value" FROM json_each(?1) AS "j"',
        'SELECT "j"."value" FROM (SELECT "e"."value" COLLATE "C" AS "value" FROM json_array_elements_text(CAST($1 AS json)) AS "e" ("value")) AS "j"'],
    ['numbers as text and as numbers', 'SELECT CAST(Id AS TEXT), CAST(? AS BIGINT), CAST(SKU AS INTEGER) FROM Items', 'SELECT CAST("Id" AS TEXT) COLLATE "C", CAST($1 AS BIGINT), CAST("SKU" AS BIGINT) FROM "Items"'],
    ['constants a query gives', "SELECT 'x' AS Kind, CASE WHEN Id = 1 THEN 'a' ELSE 'B' END, coalesce(Name, '') FROM Items WHERE Name IN ('x', 'y')",
        `SELECT 'x' COLLATE "C" AS "Kind", CASE WHEN "Id" = 1 THEN 'a' COLLATE "C" ELSE 'B' COLLATE "C" END, coalesce("Name", '') FROM "Items" WHERE "Name" IN ('x', 'y')`],
    ['a constant in a later column, behind a function', "SELECT Id, substr(Name, 1, 2), 'ä' AS k, 'z' m FROM Items", `SELECT "Id", substr("Name", 1, 2), 'ä' COLLATE "C" AS k, 'z' COLLATE "C" m FROM "Items"`],
    ['constants without a column, wherever they stand', "SELECT coalesce(NULL, 'ä'), ('b'), 'c' || Id, nullif('d', '') FROM Items WHERE 'ä' > 'z' AND ('x' < 'y') = (Id = 1) ORDER BY CASE WHEN Id = 1 THEN 'a' ELSE 'b' END",
        `SELECT coalesce(NULL, 'ä' COLLATE "C"), ('b' COLLATE "C"), 'c' COLLATE "C" || "Id", nullif('d' COLLATE "C", '' COLLATE "C") FROM "Items" WHERE 'ä' COLLATE "C" > 'z' COLLATE "C" AND ('x' COLLATE "C" < 'y' COLLATE "C") = ("Id" = 1) ORDER BY CASE WHEN "Id" = 1 THEN 'a' COLLATE "C" ELSE 'b' COLLATE "C" END`],
    ['constants beside a column stay as an index has them', "SELECT CASE WHEN Id = 1 THEN 'a' ELSE Name END, replace(Name, 'a', 'b') FROM Items WHERE Name = 'x' AND 'y' < Name AND Name BETWEEN 'a' AND 'b' AND (Name, SKU) > ('a', 'b')",
        `SELECT CASE WHEN "Id" = 1 THEN 'a' ELSE "Name" END, replace("Name", 'a', 'b') FROM "Items" WHERE "Name" = 'x' AND 'y' < "Name" AND "Name" BETWEEN 'a' AND 'b' AND ("Name", "SKU") > ('a', 'b')`],
    ['a parameter that is text by what stands around it', "SELECT ? || Id, length(?), (?) || 'x' FROM Items WHERE ? < 'z' AND upper(coalesce(?, ?)) = Name",
        `SELECT CAST($1 AS text) COLLATE "C" || "Id", length(CAST($2 AS text) COLLATE "C"), (CAST($3 AS text) COLLATE "C") || 'x' COLLATE "C" FROM "Items" WHERE $4 < 'z' COLLATE "C" AND upper(coalesce(CAST($5 AS text) COLLATE "C", CAST($6 AS text) COLLATE "C")) = "Name"`],
    ['a parameter that has its type from beside it', 'SELECT CASE WHEN Id = ? THEN ? ELSE Quantity END, coalesce(?, 0), ? + 1, (SELECT max(Id) FROM Tags) > ? FROM Items WHERE (? IS NULL OR Name = ?) AND Id BETWEEN ? AND ? AND (Id, Name) > (?, ?) AND (Name) IN (?, ?) AND Name IS DISTINCT FROM ? AND ? IS NOT DISTINCT FROM SKU LIMIT ? OFFSET ?',
        'SELECT CASE WHEN "Id" = $1 THEN $2 ELSE "Quantity" END, coalesce($3, 0), $4 + 1, (SELECT max("Id") FROM "Tags") > $5 FROM "Items" WHERE ($6 IS NULL OR "Name" = $7) AND "Id" BETWEEN $8 AND $9 AND ("Id", "Name") > ($10, $11) AND ("Name") IN ($12, $13) AND "Name" IS DISTINCT FROM $14 AND $15 IS NOT DISTINCT FROM "SKU" LIMIT $16 OFFSET $17'],
    ['a parameter that is a condition, or beside a part of a CASE', "SELECT CASE WHEN ? THEN (NULL) || Name ELSE ? END, ? IS NULL FROM Items WHERE ? OR NOT ?", 'SELECT CASE WHEN $1 THEN (NULL) || "Name" ELSE $2 END, $3 IS NULL FROM "Items" WHERE $4 OR NOT $5'],
    ['a part of a parameter', 'SELECT substr(?, 1, ?)', 'SELECT substr(CAST($1 AS text) COLLATE "C", 1, $2)'],
    ['a constant beside a column of the same UNION', "SELECT Name FROM Items UNION SELECT DISTINCT 'ä' FROM Tags", `SELECT "Name" FROM "Items" UNION SELECT DISTINCT 'ä' COLLATE "C" FROM "Tags"`],
    ['a parameter beside a column of the same UNION', 'WITH RECURSIVE Up (Id, n) AS (SELECT ?, 0 UNION SELECT ItemId, n + 1 FROM Tags) SELECT Id FROM Up', 'WITH RECURSIVE "Up" ("Id", n) AS (SELECT $1, 0 UNION SELECT "ItemId", n + 1 FROM "Tags") SELECT "Id" FROM "Up"'],
    ['parameters and constants for the columns of a row', "INSERT INTO Tags (Id, Name) SELECT ?, 'a' FROM Items WHERE Id = ?", `INSERT INTO "Tags" ("Id", "Name") SELECT $1, 'a' FROM "Items" WHERE "Id" = $2`],
    ['parameters for several rows and for a change', "INSERT INTO Tags (Id, Name) VALUES (?, coalesce(?, ?)), (?, 'a') ON CONFLICT (Id) DO UPDATE SET Name = coalesce(?, ?)", `INSERT INTO "Tags" ("Id", "Name") VALUES ($1, coalesce($2, $3)), ($4, 'a') ON CONFLICT ("Id") DO UPDATE SET "Name" = coalesce($5, $6)`],
    ['sum gives a whole number', 'SELECT sum(Quantity) / count(*), sum(Quantity) FILTER (WHERE Id > 1) OVER (ORDER BY Id) FROM Items', 'SELECT CAST(sum("Quantity") AS BIGINT) / count(*), CAST(sum("Quantity") FILTER (WHERE "Id" > 1) OVER (ORDER BY "Id") AS BIGINT) FROM "Items"'],
    ['LIMIT -1', 'SELECT Id FROM Items ORDER BY Id LIMIT -1 OFFSET ?', 'SELECT "Id" FROM "Items" ORDER BY "Id" LIMIT ALL OFFSET $1'],
    ['CROSS JOIN with and without a condition', 'SELECT 1 FROM Items AS a CROSS JOIN Tags AS b ON b.ItemId = a.Id CROSS JOIN (SELECT 1 AS One) AS c WHERE a.Id = 1',
        'SELECT 1 FROM "Items" AS a INNER JOIN "Tags" AS b ON b."ItemId" = a."Id" CROSS JOIN (SELECT 1 AS "One") AS c WHERE a."Id" = 1'],
    ['CROSS JOIN without a condition before a join that has one', 'SELECT 1 FROM Items AS a CROSS JOIN Tags AS b JOIN Tags AS c ON c.Id = b.Id', 'SELECT 1 FROM "Items" AS a CROSS JOIN "Tags" AS b JOIN "Tags" AS c ON c."Id" = b."Id"'],
    ['CROSS JOIN with a query and a condition', 'SELECT 1 FROM Items AS a CROSS JOIN (SELECT Id FROM Tags WHERE Id > 1) AS b ON b.Id = a.Id', 'SELECT 1 FROM "Items" AS a INNER JOIN (SELECT "Id" FROM "Tags" WHERE "Id" > 1) AS b ON b."Id" = a."Id"'],
    ['INDEXED BY', 'SELECT Id FROM Items INDEXED BY IX_Items_Name WHERE Name = ?', 'SELECT "Id" FROM "Items" WHERE "Name" = $1'],
    ['NOT INDEXED', 'SELECT Id FROM Items NOT INDEXED ORDER BY Id', 'SELECT "Id" FROM "Items" ORDER BY "Id"'],
    ['a double row', 'INSERT INTO Tags (Key, Name) VALUES (?, ?) ON CONFLICT (Key) DO UPDATE SET Name = excluded.Name',
        'INSERT INTO "Tags" ("Key", "Name") VALUES ($1, $2) ON CONFLICT ("Key") DO UPDATE SET "Name" = excluded."Name"'],
    ['a constant between two constants', "SELECT Id FROM Items WHERE 'ä' BETWEEN 'a' AND 'z'", `SELECT "Id" FROM "Items" WHERE 'ä' COLLATE "C" BETWEEN ('a' COLLATE "C") AND 'z' COLLATE "C"`],
    ['between texts with a type, and one put together', "SELECT Id FROM Items WHERE Name NOT BETWEEN CAST(? AS TEXT) AND CAST(? AS TEXT) OR Name BETWEEN ? || 'a' AND 'z' OR Name BETWEEN lower(?) AND 'z'",
        `SELECT "Id" FROM "Items" WHERE "Name" NOT BETWEEN (CAST($1 AS TEXT) COLLATE "C") AND CAST($2 AS TEXT) COLLATE "C" OR "Name" BETWEEN (CAST($3 AS text) COLLATE "C" || 'a' COLLATE "C") AND 'z' COLLATE "C" OR "Name" BETWEEN (lower(CAST($4 AS text) COLLATE "C")) AND 'z'`],
    ['savepoints', 'ROLLBACK TO lookup', 'ROLLBACK TO lookup'],
    ['the end of a statement', 'DELETE FROM Items;', 'DELETE FROM "Items";'],
];
test('each rule', () => {
    // A word that goes leaves its spaces
    const single = (text: string): string => text.replace(/ +/g, ' ').trim();
    for (const [what, sql, text] of RULES) assert.equal(single(pg(sql)), text, what);
    for (const same of ['BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT lookup', 'RELEASE lookup']) assert.equal(pg(same), same);
});

test('what only SQLite knows is refused, with the text', () => {
    const refused: readonly (readonly [string, string])[] = [
        ['INSERT OR IGNORE INTO Items (Id) VALUES (?)', 'INSERT OR IGNORE'], ['INSERT OR REPLACE INTO Items (Id) VALUES (?)', 'INSERT OR REPLACE'], ['REPLACE INTO Items (Id) VALUES (?)', 'REPLACE'],
        ['UPDATE OR IGNORE Items SET Id = 1', 'UPDATE OR IGNORE'], ['PRAGMA journal_mode', 'PRAGMA'], ['BEGIN IMMEDIATE', 'IMMEDIATE'], ['VACUUM INTO ?', 'VACUUM'], ['CREATE TABLE a (b)', 'CREATE'],
        ['SELECT rowid FROM Items', 'rowid'], ['SELECT "s".rowid FROM Items AS "s"', 'rowid'], ['SELECT 1 FROM sqlite_master', 'sqlite_master'], ['SELECT 1 FROM main.Items', 'main'], ['SELECT Id FROM Items WHERE Items MATCH ?', 'MATCH'],
        ['SELECT last_insert_rowid()', 'last_insert_rowid()'], ['SELECT typeof(Id) FROM Items', 'typeof()'], ['SELECT hex(randomblob(16))', 'hex()'], ['SELECT ifnull(Name, 1) FROM Items', 'ifnull()'],
        ['SELECT max(Id, 2) FROM Items', 'max() of several values'], ['SELECT min(Id, 2) FROM Items', 'min() of several values'], ['SELECT avg(Id) FROM Items', 'avg()'], ["SELECT datetime('now')", 'datetime()'], ["SELECT Name ->> '$.a' FROM Items", "->> '$.a'"],
        ['SELECT Id FROM Items WHERE Name LIKE ?', 'LIKE without lower() on both sides'], ['SELECT Id FROM Items WHERE lower(Name) LIKE ?', 'LIKE without lower() on both sides'], ["SELECT Id FROM Items WHERE Name GLOB 'a*'", 'GLOB'],
        ["SELECT Id FROM Items WHERE lower(Name) LIKE '%' || lower(?)", 'a value put together'], ['SELECT Id FROM Items WHERE Name IS ?', 'IS between two values'], ['SELECT Id FROM Items WHERE Name IS NOT ?', 'IS between two values'],
        ['SELECT Name COLLATE NOCASE FROM Items', 'COLLATE NOCASE here'], ['SELECT Id FROM Items WHERE Name COLLATE NOCASE IN (SELECT Name FROM Tags)', 'COLLATE NOCASE beside a query'], ['SELECT Id FROM Items ORDER BY Name COLLATE RTRIM', 'COLLATE RTRIM'],
        ['SELECT value FROM json_each(Name)', 'json_each of anything but a parameter'], ["SELECT value FROM json_each(?, '$.a')", 'json_each of anything but a parameter'], ['SELECT CAST(Name AS BLOB) FROM Items', 'BLOB'],
        ['SELECT Id FROM Items ORDER BY Id LIMIT -5', 'LIMIT with a number below 0'], ['SELECT Id FROM Items WHERE Id = ?0', '?0'], ["SELECT x'00'", "x'...'"], ['SELECT Id FROM Items WHERE Id == 1', '= 1'],
        ['SELECT 1; SELECT 2', 'several statements'], ['SELECT (1', '('], ['SELECT 1)', ')'], ["SELECT 'a", "'a"], ['SELECT @a', '@a'], ['SELECT [Id] FROM Items', '[Id]'], ['SELECT Id & 1 FROM Items', '& 1'],
        ['SELECT 1.5 * Id FROM Items', '1.5, not a whole number'], ["SELECT 'a' || Id + 1 FROM Items", '|| beside +'], ["SELECT Id * 2 || 'a' FROM Items", '|| beside +'], ["SELECT 'a' || -Id FROM Items", '|| beside +'],
        ['SELECT Quantity * .5 FROM Items', '.5, not a whole number'], ['SELECT Id FROM Items ORDER BY Id = 1 AND SKU COLLATE NOCASE', 'COLLATE NOCASE here'], ["SELECT Id FROM Items ORDER BY Name BETWEEN 'a' AND 'b' COLLATE NOCASE", 'COLLATE NOCASE here'],
        // In SQLite it also counts for what the CASE gives
        ...["Name = ? COLLATE NOCASE", "(Id = 1 OR Name COLLATE NOCASE IN ('a'))"].map((when) => [`SELECT Id FROM Items ORDER BY CASE WHEN ${when} THEN SKU ELSE '' END, Id`, 'COLLATE NOCASE in a CASE'] as const),
        ...['(Name)', '((Name))'].map((own) => [`SELECT SKU AS Name, Id FROM Items ORDER BY ${own} COLLATE NOCASE, Id`, 'a name the query gives to something else'] as const),
        ['SELECT user FROM Items', 'user'], ['SELECT Id AS user FROM Items', 'user'], ['SELECT current_date', 'current_date'], ['SELECT (CASE WHEN 1 = 1 THEN 1) END FROM Items', ')'],
        ...['SKU AS Name', 'SKU Name', "coalesce(SKU, '') AS Name", "Name || 'x' AS Name", 'SKU || Name AS Name'].map((value) => [`SELECT ${value}, Id FROM Items ORDER BY Name COLLATE NOCASE, Id`, 'a name the query gives to something else'] as const),
        ...['+ 1', "|| 'x'"].map((more) => [`SELECT Id FROM Items WHERE Name = SKU ${more} COLLATE NOCASE`, ''] as const), ['SELECT Id FROM Items WHERE Name COLLATE NOCASE = SKU * 2', 'a value put together'],
        ['SELECT Id FROM Items WHERE 2 + SKU COLLATE NOCASE = Name', 'a value put together'], ['SELECT Id FROM Items WHERE lower(Name) LIKE lower(?) || SKU', 'a value put together'],
        ...['?', '-3', '0', 'Id', '1 - 3'].map((from) => [`SELECT substr(Name, ${from}, 2) FROM Items`, 'substr() from anywhere but a fixed place'] as const),
        // PostgreSQL takes each of these as text, also a number, and sorts it as the database does
        ...['SELECT ? AS k UNION ALL SELECT ? ORDER BY k', 'SELECT ? k', 'SELECT Id, ? FROM Items', 'SELECT (?)', 'SELECT coalesce(?, ?)', 'SELECT lower(v) FROM (SELECT ? AS v) AS q', 'WITH q AS (SELECT ? AS v) SELECT v FROM q', 'INSERT INTO Tags (Name) SELECT v FROM (SELECT ? AS v) AS q',
            'SELECT Id FROM Items ORDER BY CASE WHEN Id < 3 THEN ? ELSE ? END, Id', 'SELECT max(CASE WHEN Id = 1 THEN ? ELSE ? END) FROM Items', 'SELECT CASE ? WHEN 1 THEN 2 END', 'SELECT CASE WHEN (CASE WHEN Id = 1 THEN 1 END) = 1 THEN ? END FROM Items',
            'SELECT 1 WHERE ? < ?', 'SELECT Id FROM Items WHERE ? BETWEEN ? AND ?', 'SELECT Id FROM Items WHERE ? BETWEEN Id AND ?', 'SELECT Id FROM Items WHERE ? NOT BETWEEN ? AND Id', 'SELECT Id FROM Items WHERE (? < ?) = (Id = 1)',
            'SELECT Id FROM Items WHERE (Id, ?) > (?, ?)', 'SELECT Id FROM Items WHERE ? IN (?, Id)', 'SELECT ? IS NOT DISTINCT FROM ?', 'SELECT 1 WHERE ? IS DISTINCT FROM ?', 'SELECT 1 WHERE ? < (SELECT NULL FROM Tags)', 'SELECT Id FROM Items ORDER BY ?', 'VALUES (?)'].map((sql) => [sql, 'a value without a type'] as const),
    ];
    for (const [sql, what] of refused) assert.throws(() => pg(sql), (error: Error) => error.message.startsWith('Not for PostgreSQL: ') && error.message.includes(what) && error.message.endsWith(sql.trim()), `${sql}: ${what}`);
});

test('the values come to their parameters as node:sqlite hands them out', () => {
    const db = new DatabaseSync(':memory:');
    // A parameter alone in a SELECT needs a type
    const typed = (sql: string): ReturnType<typeof translate> => translate(sql.replace(/\?\d*|:\w+/g, 'CAST($& AS BIGINT)'), NAMES);
    const cases: readonly (readonly [string, readonly (SQLInputValue | Record<string, SQLInputValue>)[]])[] = [
        ['SELECT ?1 AS a, ?2 AS b, ?1 AS c', [1, 2]], ['SELECT ?2 AS a, ?1 AS b', [1, 2]], ['SELECT ? AS a, ?1 AS b, ? AS c', [1, 2]], ['SELECT :now AS a, :max AS b, :now AS c', [{ now: 1, max: 2 }]],
        ['SELECT :now AS a, ? AS b, ? AS c', [{ now: 1 }, 2, 3]], ['SELECT ? AS a, :now AS b, ? AS c', [{ now: 1 }, 2, 3]], ['SELECT ?3 AS a, ?1 AS b', [1, 2, 3]], ['SELECT ? AS a', [null]], ['SELECT ? AS a, ? AS b', [new Uint8Array([1, 2]), 3]],
    ];
    for (const [sql, given] of cases) {
        const translated = typed(sql), values = bindValues<unknown>(translated, given);
        const row = db.prepare(sql).get(...given as SQLInputValue[]) as Record<string, unknown>;
        const numbers = [...translated.text.matchAll(/\$(\d+)/g)].map((m) => values[Number(m[1]) - 1]);
        assert.deepEqual(numbers, Object.values(row), sql);
    }
    const two = typed('SELECT ?, ?'), named = typed('SELECT :a');
    for (const given of [[1], [1, 2, 3], [1, undefined]]) assert.throws(() => bindValues(two, given), /value/);
    assert.throws(() => bindValues(named, []), /No value for :a/);
    assert.throws(() => bindValues(named, [{ a: 1, b: 2 }]), /No parameter :b/);
    // A list may hold what PostgreSQL cannot store; everything else is left to the client
    const list = translate('SELECT Id FROM Items WHERE Id = ? AND Name IN (SELECT value FROM json_each(?))', NAMES);
    assert.deepEqual(bindValues(list, ['a\\u0000', JSON.stringify(['\0', '\\u0000', '\uD800', 'Ä"'])]), ['a\\u0000', JSON.stringify(['\uFFFD', '\\u0000', '\uFFFD', 'Ä"'])]);
    assert.equal(typed('SELECT ?, ?'), two, 'a text is read once');
});

test('every statement of the source is translated, but for those a later pull request changes', async (t) => {
    const names = headNames(), texts = await sourceTexts(), refused: string[] = [];
    let later = 0;
    for (const { place, sql, later: isLater } of texts) {
        try { translate(sql, names); } catch (error) { if (isLater) later++; else refused.push(`${place} ${(error as Error).message}`); }
    }
    assert.deepEqual(refused, []);
    assert.ok(names.size > 150 && texts.length > 600, `${names.size} names, ${texts.length} statements`);
    t.diagnostic(`${texts.length} statements, ${later} refused that are for SQLite only or not ready`);
});

/** Rows as text, the way both databases can be compared: true and false as 1 and 0. */
const rowsOf = (output: string): string[][] => (output === '' ? [] : output.replace(/\n$/, '').split('\x1e')).map((row) => row.split('\x1f').map((cell) => ({ t: '1', f: '0' })[cell] ?? cell));
const literal = (value: SQLInputValue): string => (value === null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`);

// The statement of itemsWith in modules/audit/report.ts, and one for each rule that could give other rows
const FOUND = `SELECT Id, Name, SKU FROM Items WHERE lower(SKU) LIKE lower(?) ESCAPE '\\' OR lower(Name) LIKE lower(?) ESCAPE '\\' ORDER BY Name COLLATE NOCASE, Id LIMIT 11`;
const COMPARED: readonly (readonly [string, readonly SQLInputValue[], number])[] = [
    [FOUND, ['%Übergang%', '%Übergang%'], 3], [FOUND, ['%ÜBER%', '%ÜBER%'], 3], [FOUND, ['%über%', '%über%'], 1], [FOUND, ['%50\\%%', '%50\\%%'], 1], [FOUND, ['%b%', '%b%'], 8],
    ['SELECT Id FROM Items WHERE SKU = ? COLLATE NOCASE OR Name = ? COLLATE NOCASE ORDER BY Id', ['äB-1', 'BOHRER'], 3],
    ["SELECT Id FROM Items WHERE Name COLLATE NOCASE IN (?, 'ÜBERGANG a') ORDER BY Id", ['bohrer'], 4],
    ['SELECT Id FROM Items WHERE lower(Name) LIKE lower(?) ORDER BY Id', ['%C:\\t%'], 1],
    ['SELECT Id FROM Items WHERE lower(Name) = lower(?) ORDER BY Id', ['ÜBERGANG A'], 2],
    ["SELECT Id FROM Items WHERE instr(lower(Name), lower(? || 'GANG')) > 0 ORDER BY Id", ['Über'], 3],
    ['SELECT Name FROM Items ORDER BY Name, Id', [], 12],
    ['SELECT value FROM json_each(?) ORDER BY value', [JSON.stringify(['z', 'Ä', 'a', 'Z', 'ä', '', 'é'])], 7],
    ['SELECT Id FROM Items WHERE Name IN (SELECT value FROM json_each(?)) ORDER BY Id', [JSON.stringify(['Übergang A', 'übergang a', 'Zange'])], 2],
    ['SELECT Id FROM Items WHERE Id IN (SELECT CAST(value AS BIGINT) FROM json_each(?)) ORDER BY Id', [JSON.stringify([3, 1, 99])], 2],
    ["SELECT CASE WHEN Quantity > 1 THEN 'ä' WHEN Quantity = 1 THEN 'Z' ELSE 'b' END AS Kind, count(*) FROM Items GROUP BY Kind ORDER BY Kind", [], 3],
    ["SELECT 'ä' AS Kind UNION ALL SELECT 'z' UNION ALL SELECT 'Z' ORDER BY Kind", [], 3],
    ['SELECT CAST(? AS TEXT) AS Kind UNION ALL SELECT CAST(? AS TEXT) UNION ALL SELECT CAST(Id AS TEXT) FROM Items ORDER BY Kind', ['z', 'ä'], 14],
    ["SELECT Id, substr(Name, 1, 1), 'ä' AS k FROM Items UNION ALL SELECT Id, '', 'z' FROM Items ORDER BY k, Id", [], 24],
    ["SELECT 'ä' || Id AS k FROM Items UNION ALL SELECT 'z' || Id FROM Items ORDER BY k", [], 24], ["SELECT ? || Id AS k FROM Items UNION ALL SELECT ? || Id FROM Items ORDER BY k", ['ä', 'z'], 24],
    ["SELECT 'ä' k UNION ALL SELECT 'z' ORDER BY k", [], 2], ["SELECT ('ä') AS k UNION ALL SELECT ('z') ORDER BY k", [], 2],
    ["SELECT coalesce(NULL, 'ä') AS k UNION ALL SELECT coalesce(NULL, 'z') ORDER BY k", [], 2], ["SELECT nullif(?, '') AS k UNION ALL SELECT nullif(?, '') ORDER BY k", ['ä', 'z'], 2],
    ["SELECT Id FROM Items WHERE ? < 'z' ORDER BY Id", ['ä'], 0], ["SELECT Id FROM Items WHERE 'ä' > 'z' ORDER BY Id", [], 12], ["SELECT Id FROM Items WHERE ('ä' > 'z') = (Id > 3) ORDER BY Id", [], 9],
    ["SELECT Id FROM Items WHERE CAST(? AS TEXT) BETWEEN 'z' AND 'é' ORDER BY Id", ['ä'], 12], ['SELECT Id FROM Items WHERE CAST(? AS BIGINT) BETWEEN ? AND ? ORDER BY Id', [10, 9, 20], 12],
    ["SELECT Id FROM Items WHERE 'ä' BETWEEN 'a' AND 'z' ORDER BY Id", [], 0], ['SELECT Id FROM Items WHERE Name BETWEEN CAST(? AS TEXT) AND CAST(? AS TEXT) ORDER BY Id', ['B', 'a'], 4],
    ["SELECT Id FROM Items WHERE Name NOT BETWEEN ? || 'a' AND 'z' ORDER BY Id", ['Z'], 9], ['SELECT Id FROM Items WHERE Name BETWEEN lower(?) AND lower(?) ORDER BY Id', ['A', 'C'], 2],
    ['SELECT i.Name AS Name, i.Id FROM Items AS i ORDER BY (Name) COLLATE NOCASE, i.Id', [], 12],
    ["SELECT max(CASE WHEN Id = 1 THEN 'ä' ELSE 'z' END), min(coalesce(SKU, 'ä')) FROM Items", [], 1], ["SELECT Id FROM Items ORDER BY CASE WHEN Id < 3 THEN 'ä' ELSE 'z' END, Id", [], 12],
    ['SELECT lower(v) FROM (SELECT CAST(? AS TEXT) AS v) AS q', ['ÄB'], 1], ['SELECT upper(replace(?, ?, ?)) AS a, length(?) AS b', ['äb', 'b', 'ö', 'äöü'], 1],
    ['SELECT sum(Quantity) / count(*), sum(Quantity) / 2, sum(Quantity) % 4, sum(Quantity) FILTER (WHERE Id > 2) / 4 FROM Items', [], 1],
    ['SELECT Id, sum(Quantity) OVER (ORDER BY Id) / 2 AS Half, CAST(Quantity * 3 / 2 AS INTEGER) AS More FROM Items ORDER BY Id', [], 12], ["SELECT 'a' || (Id + 1) AS k FROM Items ORDER BY k", [], 12],
    ['SELECT i.Name AS Name, i.Id FROM Items AS i ORDER BY Name COLLATE NOCASE, i.Id LIMIT 5', [], 5],
    ['SELECT Id, Name FROM Items ORDER BY Id LIMIT -1 OFFSET ?', [9], 3],
    ['SELECT a.Id, b.Id AS Other FROM Items AS a CROSS JOIN Items AS b ON b.Quantity = a.Id ORDER BY a.Id, b.Id', [], 10],
    ['SELECT Id, SKU IS NULL AS Without, Name > SKU AS Behind FROM Items NOT INDEXED ORDER BY SKU NULLS FIRST, Id', [], 12],
    ['SELECT substr(Name, 1, 2) AS Head, length(Name), octet_length(Name) FROM Items ORDER BY Id', [], 12],
];
const ITEMS = [['Übergang A', 'ÄB-1', 1], ['übergang b', null, 2], ['Übergang b', 'äb-1', 2], ['ÜBERGANG a', 'x', 0], ['Bohrer', 'B 50%', 1], ['bohrer', 'b 500', 1], ['Zange', null, 3], ['zange B', 'Z', 1],
    ['C:\\temp', 'c', 1], ['C:temp', 'C', 1], ['apfel', 'é', 0], ['Öl, blau', 'ö', 1]] as const;

test('PostgreSQL that sorts as German does gives the same rows in the same order as SQLite', onPostgres, (t) => {
    const lite = new DatabaseSync(':memory:'), address = testDatabase(t);
    assert.deepEqual(rowsOf(psql(address, "SELECT 'ä' < 'z', lower('Ä')", ['-F', '\x1f', '-R', '\x1e'])), [['1', 'ä']], 'the database compares by bytes, so the test would prove nothing');
    lite.exec('CREATE TABLE Items (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, SKU TEXT, Quantity INTEGER NOT NULL)');
    psql(address, 'CREATE TABLE "Items" ("Id" bigint PRIMARY KEY, "Name" text COLLATE "C" NOT NULL, "SKU" text COLLATE "C", "Quantity" bigint NOT NULL)');
    const insert = 'INSERT INTO Items (Id, Name, SKU, Quantity) VALUES (?, ?, ?, ?)';
    const run = (sql: string, given: readonly SQLInputValue[]): string => {
        const translated = translate(sql, NAMES), values = bindValues<SQLInputValue>(translated, given).map(literal).join(', ');
        return `PREPARE s AS ${translated.text}\n; EXECUTE s${values === '' ? '' : `(${values})`}; DEALLOCATE s;\n`;
    };
    ITEMS.forEach((item, i) => lite.prepare(insert).run(i + 1, ...item));
    psql(address, ITEMS.map((item, i) => run(insert, [i + 1, ...item])).join(''));
    for (const [sql, values, count] of COMPARED) {
        const expected = lite.prepare(sql).all(...values).map((row) => Object.values(row).map((cell) => (cell === null ? '<null>' : String(cell))));
        assert.equal(expected.length, count, sql);
        assert.deepEqual(rowsOf(psql(address, run(sql, values), ['-F', '\x1f', '-R', '\x1e', '-P', 'null=<null>'])), expected, sql);
    }
});
