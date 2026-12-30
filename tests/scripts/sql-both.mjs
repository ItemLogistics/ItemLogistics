// sql-both.mjs: refuses SQL that SQLite takes and PostgreSQL refuses or reads in another way (#50). It reads every text with SQL of
// server/src and every whole statement (sql-texts.mjs). Run it by hand to see what it finds: node tests/scripts/sql-both.mjs
// docs/development.md has the rules, sql-both.test.mjs one planted fault for each of them.
//
// Not everything is for both databases: SQLITE_ONLY and BY_ITSELF never will be. A statement about an index of the full-text search is there
// once for each database (formOf). The test that prepares every statement on PostgreSQL leaves out all of these (notForBoth).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formOf, readSqlTexts, serverFiles } from './sql-texts.mjs';

/** Files (or folders, with / at the end) that only ever work on a SQLite file. */
export const SQLITE_ONLY = {
    'server/src/db/migrations.ts': 'the migrations of a SQLite file',
    'server/src/db/migrator.ts': 'runs the migrations of a SQLite file',
    'server/src/db/rebuild.ts': 'makes the tables of a SQLite file again',
    'server/src/db/schema.ts': 'reads and compares the tables of a SQLite file',
    'server/src/db/schema-file.ts': 'writes schema/sqlite/current.sql',
    'server/src/db/backup.ts': 'copies the file of a SQLite database',
    'server/src/db/wipe.ts': 'makes the file of a SQLite database again',
    'server/src/db/upload-check.ts': 'looks at a SQLite file somebody uploads',
    'server/src/db/sessions-carry-file.ts': 'keeps sign-ins while a SQLite file is put back',
    'server/src/restore/': 'puts the file of a SQLite database back',
    'server/src/update/': 'the updater puts a SQLite file back',
    'server/src/audit/carry.ts': 'takes the history over from one SQLite file into another',
    'server/src/audit/size.ts': 'the size of the history in a SQLite file',
    'server/src/db/sqlite.ts': 'opens a file, which only SQLite has',
    'server/src/db/search-index.ts :: dropSearchOfUpload': 'empties the search in a SQLite file somebody uploads',
    'server/src/modules/settings/database.ts :: backupBytes': 'the size of the file a backup is, which only SQLite has',
};

/** Texts that are written for one database each, or that only read SQL. */
export const BY_ITSELF = {
    'server/src/db/start/': 'makes the tables, indexes and triggers, once for each database',
    'server/src/db/v0002-asset-number.ts': 'a migration, which has a part for each database',
    'server/src/db/v0003-conditions.ts': 'a migration, which has a part for each database',
    'server/src/db/v0004-prepared-orders.ts': 'a migration, which has a part for each database',
    'server/src/db/v0005-client-services.ts': 'a migration, which has a part for each database',
    'server/src/db/v0006-software.ts': 'a migration, which has a part for each database',
    'server/src/db/v0007-seals.ts': 'a migration, which has a part for each database',
    'server/src/db/postgres/': 'the translator, which names what it refuses, and the connections to PostgreSQL',
    'server/src/postgres/': 'the thread that talks to PostgreSQL, with settings of PostgreSQL',
    'server/src/db/db.ts :: hasTable': 'asks each database about its tables in its own way',
    'server/src/db/db.ts :: columnsOf': 'asks each database about its columns in its own way',
    'server/src/db/db.ts :: waitAtMost': 'sets the time in the way of each database',
    'server/src/db/db.ts :: journalMode': 'SQLite alone has one, and PostgreSQL is not asked',
    'server/src/db/db.ts :: withImmediate': 'BEGIN IMMEDIATE is of SQLite; PostgreSQL has a writer of its own (db/postgres/writer.ts)',
    'server/src/db/db.ts :: insertMany': 'one statement for each row with SQLite, one for many rows with PostgreSQL',
    'server/src/db/db.ts :: takeIds': 'each database keeps the last Id in its own way',
    'server/src/db/search-index.ts :: emptyIndex': 'makes an index of SQLite again, also a damaged one; a table of PostgreSQL loses its rows',
    'server/src/db/db.ts :: walNormal': 'says something only to a SQLite file in WAL mode',
};

/** Statements the reader leaves open, as they are put together while the server runs; each was read by hand. */
export const READ_BY_HAND = {
    'server/src/audit/things.ts :: column': 'one row by its key, of a table and a column of the list in tables.ts',
    'server/src/audit/check.ts :: strayValues': 'one row, the lowest number; side is < or >',
    'server/src/modules/audit/read.ts :: walkSql': 'fixed columns and conditions, in the order of At and Id with a LIMIT; INDEXED BY is for SQLite',
    'server/src/modules/search/find.ts :: inBoxes': 'fixed columns and conditions with numbered parameters, one condition for each group of words; put in order in the code',
    'server/src/stock/service-read.ts :: openLines': 'fixed columns; the condition is one of three in that file, on the entry or the client of the checkout, with a parameter',
    'server/src/stock/service-read.ts :: outUnder': 'fixed columns and one of two conditions on the entry of the checkout, with a parameter',
    'server/src/modules/cost/routes.ts :: saveCost': 'an UPDATE of one row by its Id, with fixed column names',
};

/** The entry of a list a place (a piece or a statement of readSqlTexts) belongs to, or undefined. */
export const entryOf = (list, { file, within }) => Object.keys(list).find((key) => {
    const [path, name] = key.split(' :: ');
    return (path.endsWith('/') ? file.startsWith(path) : file === path) && (name === undefined || within.includes(name));
});
const otherwise = (place) => entryOf(SQLITE_ONLY, place) !== undefined || entryOf(BY_ITSELF, place) !== undefined;
export const notForBoth = (place) => otherwise(place) || formOf(place.sql ?? '') === 'sqlite';

// ---- The tables ----

const FLAGS = ['AllowPartial', 'ComesBack', 'Discarded', 'Enabled', 'IsActive', 'IsLost', 'IsMetadataMatched', 'IsPublic', 'LeftStock', 'LocationRequired',
    'NeedsReconciliation', 'Persistent'];

/** The tables of schema/sqlite/current.sql: name -> { columns: name -> may be NULL, unique: lists of columns }. */
export function tablesOf(sql) {
    const tables = new Map();
    for (const [, name, body] of sql.matchAll(/^CREATE TABLE "(\w+)" \(([\s\S]*?)\);$/gm)) {
        const columns = new Map([...body.matchAll(/(?:^|,)\s*"(\w+)" [A-Z]+( NOT)?/gm)].map((m) => [m[1], m[2] === undefined]));
        const unique = [...body.matchAll(/"(\w+)"[^,\n]* PRIMARY KEY(?! \()/g)].map((m) => [m[1]]);
        for (const m of body.matchAll(/PRIMARY KEY \(([^)]*)\)/g)) unique.push([...m[1].matchAll(/\w+/g)].map(String));
        tables.set(name, { columns, unique });
    }
    for (const [, table, columns] of sql.matchAll(/^CREATE UNIQUE INDEX "\w+"\s+ON "(\w+)" \(([^)]*)\);$/gm)) tables.get(table).unique.push([...columns.matchAll(/\w+/g)].map(String));
    for (const [, name, columns] of sql.matchAll(/^CREATE VIRTUAL TABLE "(\w+)" USING fts5\((.*), tokenize/gm)) {
        tables.set(name, { columns: new Map([...columns.matchAll(/"(\w+)"/g)].map((m) => [m[1], true])), unique: [['rowid'], ['Id']] });
    }
    return tables;
}

// ---- The words of a statement ----

const TOKEN = /(\s+)|(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*'?)|("(?:[^"]|"")*"?)|(⟨[^⟩]*⟩)|(\?\d*|[:@]\w+)|(\d[\w.]*)|([A-Za-z_][\w$]*)|(->>|->|\|\||<>|!=|<=|>=|==|[\s\S])/g;
const KINDS = ['', 'space', 'comment', 'text', 'quoted', 'unknown', 'param', 'number', 'word', 'sign'];
const KEYWORDS = new Set(`ABORT ALL AND AS ASC BETWEEN BIGINT BY CASE CAST COLLATE CONFLICT CROSS CURRENT DEFAULT DELETE DESC DISTINCT DO ELSE END ESCAPE EXCEPT EXISTS FIRST FROM GLOB GROUP
    HAVING IGNORE IN INDEXED INNER INSERT INTERSECT INTO IS JOIN LAST LEFT LIKE LIMIT MATCH MATERIALIZED NOCASE NOT NOTHING NULL NULLS OFFSET ON OR ORDER OUTER OVER PARTITION PRECEDING
    PRAGMA RECURSIVE REPLACE RETURNING ROWS SELECT SET TEXT THEN UNBOUNDED UNION UPDATE USING VALUES WHEN WHERE WITH`.split(/\s+/));

/** The tokens of a text: { kind, text, up }, up the word as a keyword is compared ('' for a quoted name or a text). */
function tokens(sql) {
    const found = [];
    for (const m of sql.matchAll(TOKEN)) {
        const n = m.findIndex((part, i) => i > 0 && part !== undefined), kind = KINDS[n];
        if (kind !== 'space') found.push({ kind, text: m[0], up: kind === 'word' ? m[0].toUpperCase() : kind === 'sign' ? m[0] : '' });
    }
    return found;
}
const plainName = (t) => (t.kind === 'quoted' ? t.text.slice(1, -1).replaceAll('""', '"') : t.text);
const isName = (t) => t !== undefined && (t.kind === 'quoted' || t.kind === 'unknown' || (t.kind === 'word' && !KEYWORDS.has(t.up)));
const COMPARES = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', '==', 'IS', 'IN', 'LIKE', 'BETWEEN', 'GLOB', 'MATCH']);
const COUNTS = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '||']);
const AGGREGATES = new Set(['COUNT', 'SUM', 'MIN', 'MAX', 'AVG', 'TOTAL']);

/** The index of the bracket that closes the one at i, or the end. */
function closing(list, i) {
    for (let depth = 0; i < list.length; i++) { if (list[i].text === '(') depth++; else if (list[i].text === ')' && --depth === 0) return i; }
    return list.length;
}
/** Parts of a list between the tokens stop accepts, outside brackets and CASE ... END. */
function split(list, stop) {
    const parts = [[]];
    for (let i = 0, cases = 0; i < list.length; i++) {
        if (list[i].text === '(') { const end = closing(list, i); parts.at(-1).push(...list.slice(i, end + 1)); i = end; continue; }
        if (list[i].up === 'CASE') cases++;
        if (cases === 0 && stop(list[i])) parts.push([]); else parts.at(-1).push(list[i]);
        if (list[i].up === 'END') cases--;
    }
    return parts;
}
const commas = (list) => split(list, (t) => t.text === ',').filter((part) => part.length > 0);
/** Whether an expression is true or false: PostgreSQL does not take it for 1 or 0. */
function isCondition(list) {
    const outside = [];
    for (let i = 0, cases = 0; i < list.length; i++) {
        if (list[i].up === 'CASE') cases++;
        if (cases === 0) outside.push(list[i]);
        if (list[i].up === 'END') cases--;
        if (list[i].text === '(') { const end = closing(list, i); if (i === 0 && end === list.length - 1) return list[1]?.up !== 'SELECT' && isCondition(list.slice(1, end)); i = end; }
    }
    return outside.some((t) => COMPARES.has(t.up) || ['AND', 'OR', 'NOT', 'EXISTS'].includes(t.up));
}

// ---- What a text alone shows ----

const OTHER_WORDS = {
    LAST_INSERT_ROWID: 'insert(db, ...)', TYPEOF: 'CASE WHEN x BETWEEN ? AND ?', RANDOMBLOB: 'a value of node:crypto', ROWID: 'the key', STRFTIME: 'a time made in the code',
    DATETIME: 'a time made in the code', JULIANDAY: 'a time made in the code', GROUP_CONCAT: 'put it together in the code', IFNULL: 'coalesce', IIF: 'CASE WHEN', GLOB: 'lower(x) LIKE lower(?)',
    JSON_TREE: 'read it in the code', JSON_VALID: 'read it in the code', JSON_EXTRACT: 'read it in the code', TOTAL: 'coalesce(sum(x), 0)', CHAR: 'a parameter', PRAGMA: 'nothing: it is for SQLite only',
    SQLITE_MASTER: 'nothing: every database has all tables', SQLITE_SCHEMA: 'nothing: every database has all tables', SQLITE_SEQUENCE: 'nothing: it is for SQLite only', BLOB: 'octet_length(x) for a size',
};

/** Those of them that are no function. */
const ALONE = new Set(['ROWID', 'GLOB', 'PRAGMA', 'SQLITE_MASTER', 'SQLITE_SCHEMA', 'SQLITE_SEQUENCE', 'BLOB']);

/** The faults of a text that need no more than the text: also pieces of a statement. */
function wordFaults(list, names) {
    const faults = [], say = (text) => faults.push(text);
    list.forEach((t, i) => {
        const next = list[i + 1], before = list[i - 1];
        const isColumn = before?.text === '.' && t.up !== 'ROWID' || next?.text === '.' || (before?.up === 'AS' && t.up !== 'BLOB');
        if (t.kind === 'word' && t.up in OTHER_WORDS && !isColumn && (next?.text === '(' || ALONE.has(t.up))) say(`${t.text}: say ${OTHER_WORDS[t.up]}`);
        if (t.text === '->' || t.text === '->>') say(`${t.text}: read it in the code`);
        if (t.text === '==') say('==: say =');
        if (t.up === 'INSERT' && next?.up === 'OR') say(`INSERT OR ${list[i + 2]?.text ?? ''}: say ON CONFLICT DO NOTHING or ON CONFLICT (...) DO UPDATE`);
        if (t.up === 'UPDATE' && next?.up === 'OR') say('UPDATE OR: not on PostgreSQL');
        if (t.up === 'REPLACE' && next?.up === 'INTO') say('REPLACE INTO: say INSERT ... ON CONFLICT (...) DO UPDATE');
        if (t.up === 'INTO' && isName(next) && list[i + 2] !== undefined && list[i + 2].text !== '(') say('INSERT without a list of columns: name them');
        if (t.up === 'IS' && next !== undefined && !['NULL', 'NOT', 'DISTINCT'].includes(next.up)) say('IS between two values: say IS NOT DISTINCT FROM');
        if (t.up === 'IS' && next?.up === 'NOT' && list[i + 2] !== undefined && !['NULL', 'DISTINCT'].includes(list[i + 2].up)) say('IS NOT between two values: say IS DISTINCT FROM');
        if (t.kind === 'word' && /[a-z]/.test(t.text) && /[A-Z]/.test(t.text) && !names.has(t.text)) say(`${t.text}: no table or column, so put it in double quotes`);
        if (t.up === 'LIKE') {
            const left = list.slice(0, list[i - 1]?.up === 'NOT' ? i - 1 : i), right = list.slice(i + 1);
            const lowered = (part) => part[0]?.up === 'LOWER' && part[1]?.text === '(';
            let from = left.length - 1;
            if (left[from]?.text === ')') { for (let depth = 0; from >= 0; from--) { if (left[from].text === ')') depth++; else if (left[from].text === '(' && --depth === 0) break; } from--; }
            if (!lowered(left.slice(Math.max(from, 0))) || !lowered(right)) say('LIKE: say lower(x) LIKE lower(?)');
        }
        conditionFaults(list, i, say);
        if (t.kind !== 'word' || next?.text !== '(') return;
        const args = commas(list.slice(i + 2, closing(list, i + 1)));
        if (['MAX', 'MIN'].includes(t.up) && args.length > 1) say(`${t.text}(a, b): say CASE WHEN a > b THEN a ELSE b END`);
        if (['MAX', 'MIN', 'SUM', 'AVG', 'TOTAL', 'COALESCE', 'ABS'].includes(t.up) && args.some(isCondition)) say(`${t.text}() of a condition: say CASE WHEN ... THEN 1 ELSE 0 END in it`);
    });
    return faults;
}

/** A number as a condition, and a condition as a number. */
function conditionFaults(list, i, say) {
    const t = list[i];
    if (isName(t) && list[i + 1]?.text !== '.' && list[i + 1]?.text !== '(' && t.kind !== 'unknown') {
        let from = list[i - 1]?.text === '.' ? i - 2 : i, to = i;
        while (list[from - 1]?.text === '(' && list[to + 1]?.text === ')' && !(isName(list[from - 2]) || AGGREGATES.has(list[from - 2]?.up))) { from--; to++; }
        const before = list[from - 1]?.up, after = list[to + 1]?.up;
        const asked = ['WHERE', 'AND', 'OR', 'NOT', 'ON', 'WHEN', 'HAVING'].includes(before) || before === '(' && ['AND', 'OR'].includes(after) || ['AND', 'OR', 'THEN'].includes(after) && before === undefined;
        const between = before === 'AND' && list.slice(0, from).findLast((x) => ['BETWEEN', 'WHERE', 'OR', 'ON', 'WHEN'].includes(x.up))?.up === 'BETWEEN';
        if (asked && !between && !COMPARES.has(after) && !COUNTS.has(after) && !['.', '(', 'NOT', 'COLLATE'].includes(after) && list[to + 1]?.kind !== 'unknown') say(`${plainName(t)} as a condition: say <> 0 or = 0`);
    }
    if (t.text === '(' && list[i + 1]?.up !== 'SELECT' && !(list[i - 1]?.kind === 'word' && (!KEYWORDS.has(list[i - 1].up) || ['CAST', 'IN'].includes(list[i - 1].up)))) {
        const end = closing(list, i), exists = list[i - 1]?.up === 'EXISTS';
        if ((exists || isCondition(list.slice(i + 1, end))) && (COUNTS.has(list[end + 1]?.up) || (!exists && COUNTS.has(list[i - 1]?.up)))) say('A condition compared or counted with a number: say CASE WHEN ... THEN 1 ELSE 0 END');
    }
    if (t.up === 'EXISTS' && COUNTS.has(list[closing(list, i + 1) + 1]?.up)) say('EXISTS compared with a number: say EXISTS or NOT EXISTS');
    if (t.up === 'CASE') {
        const values = [];
        let depth = 0, value = null;
        for (let k = i + 1; k < list.length; k++) {
            if (list[k].text === '(') { const end = closing(list, k); value?.push(...list.slice(k, end + 1)); k = end; continue; }
            if (depth === 0 && ['WHEN', 'THEN', 'ELSE', 'END'].includes(list[k].up)) {
                if (value !== null) values.push(value);
                value = ['THEN', 'ELSE'].includes(list[k].up) ? [] : null;
                if (list[k].up === 'END') break;
                continue;
            }
            if (list[k].up === 'CASE') depth++; else if (list[k].up === 'END') depth--;
            value?.push(list[k]);
        }
        const kinds = new Set(values.filter((v) => v[0]?.up !== 'NULL').map(isCondition));
        if (kinds.size > 1) say('CASE gives a condition in one part and a value in another: say CASE WHEN ... THEN 1 ELSE 0 END');
    }
}

// ---- What a whole statement shows ----

const CLAUSES = ['SELECT', 'FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'RETURNING'];
/** The queries of a statement, those in brackets too: { depth, parts of a UNION, order, limit, any, insert }. */
function queries(list, depth = 0, insert = false) {
    const found = [];
    const own = []; // The tokens outside brackets, a bracket with what it holds as one
    for (let i = 0; i < list.length; i++) {
        if (list[i].text !== '(') { own.push(list[i]); continue; }
        const end = closing(list, i), inner = list.slice(i + 1, end);
        own.push({ kind: 'group', text: '()', up: '()', inner });
        found.push(...queries(inner, depth + 1));
        i = end;
    }
    const start = own.findIndex((t) => t.up === 'SELECT');
    if (start < 0) return found;
    const inserts = insert || own.slice(0, start).some((t) => t.up === 'INSERT');
    const query = { depth, insert: inserts, parts: [], order: [], limit: null, any: own.some((t) => t.kind === 'comment' && /\bany order\b/.test(t.text)) };
    let part, clause;
    for (const t of own.slice(start).filter((x) => x.kind !== 'comment')) {
        if (t.up === 'SELECT') query.parts.push(part = { SELECT: [], FROM: [], WHERE: [], GROUP: [], HAVING: [] });
        if (['UNION', 'INTERSECT', 'EXCEPT'].includes(t.up)) { clause = undefined; continue; }
        if (CLAUSES.includes(t.up)) { clause = t.up; if (clause === 'LIMIT') query.limit = []; continue; }
        if (clause === undefined || t.up === 'BY') continue;
        if (clause === 'ORDER') query.order.push(t); else if (clause === 'LIMIT') query.limit.push(t); else part[clause]?.push(t);
        if (t.up === 'CONFLICT') break;
    }
    return [query, ...found];
}

const list = (own, stop) => own.reduce((parts, t) => { if (stop(t)) parts.push([]); else parts.at(-1).push(t); return parts; }, [[]]);
/** A column as "alias.name" (alias '' without one); null: the tokens are something else. */
function column(part) {
    const t = part.filter((x) => x.text !== '+' && x.kind !== 'comment');
    if (t.length === 1 && isName(t[0])) return ['', plainName(t[0])];
    return t.length === 3 && t[1].text === '.' && isName(t[0]) && isName(t[2]) ? [plainName(t[0]), plainName(t[2])] : null;
}
/** The tables of FROM: { alias, table (null: a query or a name of WITH), on, left, inner }. */
function sources(from) {
    const found = [];
    let current;
    const begin = (left) => found.push(current = { alias: null, table: null, named: false, on: [], left, inner: null, about: false });
    begin(false);
    for (let i = 0; i < from.length; i++) {
        const t = from[i];
        if (t.up === 'JOIN' || t.text === ',') { begin(['LEFT', 'OUTER'].includes(from[i - 1]?.up)); continue; }
        if (['INNER', 'LEFT', 'CROSS', 'OUTER', 'AS'].includes(t.up)) continue;
        if (t.up === 'ON') { current.about = true; continue; }
        if (current.about) { current.on.push(t); continue; }
        if (t.up === 'INDEXED') { i += from[i - 1]?.up === 'NOT' ? 0 : 2; continue; }
        if (t.kind === 'group') { if (current.table === null) current.inner = t.inner; else current.named = true; continue; }
        if (!isName(t)) continue;
        if (current.table === null && current.inner === null) { current.table = plainName(t); current.alias = plainName(t); }
        else { current.alias = plainName(t); current.named = true; }
    }
    return found;
}
/** Conditions joined with AND, those in brackets around one of them too. */
const conjuncts = (own) => list(own, (t) => t.up === 'AND').flatMap((c) => (c.length === 1 && c[0].kind === 'group' && !c[0].inner.some((t) => t.up === 'OR' || t.up === 'SELECT') ? conjuncts(c[0].inner) : [c]));

function orderFaults(query, tables, withs) {
    const faults = [], [first] = query.parts;
    const from = first.FROM.length === 0 ? [] : sources(first.FROM);
    const known = (alias) => { const s = from.find((f) => f.alias === alias); return s && tables.get(s.table); };
    /** The alias of a column that is named without one. */
    const owner = ([alias, name]) => (alias !== '' ? alias : from.find((f) => tables.get(f.table)?.columns.has(name))?.alias ?? (from.length === 1 ? from[0].alias : ''));
    const equal = [...conjuncts(first.WHERE), ...from.flatMap((f) => conjuncts(f.on))].map((c) => list(c, (t) => t.text === '=')).filter((c) => c.length === 2);
    const fixed = (part) => column(part) === null && part.every((t) => ['param', 'text', 'number', 'unknown', 'group'].includes(t.kind));
    // Which row it is follows from these columns: the ones given, and for each table those that make its row the only one
    const settled = (given, items = null) => {
        const seen = new Set(given.map(([alias, name]) => `${owner([alias, name])}.${name}`)), done = new Set();
        for (const [a, b] of equal) for (const [x, y] of [[a, b], [b, a]]) if (column(x) !== null && fixed(y)) seen.add(`${owner(column(x))}.${column(x)[1]}`);
        for (let more = true; more;) {
            more = false;
            for (const f of from) {
                const keys = tables.get(f.table)?.unique ?? (f.inner ? innerKeys(f.inner, tables, withs) : withs.get(f.table) ?? []);
                if (!done.has(f.alias) && keys.some((key) => key.every((name) => seen.has(`${f.alias}.${name}`)))) { done.add(f.alias); more = true; }
            }
            for (const [a, b] of equal) for (const [x, y] of [[a, b], [b, a]]) {
                const to = column(x), of = column(y);
                if (to === null || of === null) continue;
                const [here, there] = [`${owner(to)}.${to[1]}`, `${owner(of)}.${of[1]}`];
                if (!seen.has(here) && (seen.has(there) || done.has(owner(of)))) { seen.add(here); more = true; }
            }
        }
        // Rows in which everything is the same can change places
        return from.every((f) => done.has(f.alias)) || (items !== null && items.every((item) => {
            const c = column(list(item, (t) => t.up === 'AS')[0]);
            return c !== null && (done.has(owner(c)) || seen.has(`${owner(c)}.${c[1]}`));
        }));
    };
    const aggregate = (part) => part.some((t, i) => (AGGREGATES.has(t.up) && part[i + 1]?.kind === 'group' && part[i + 2]?.up !== 'OVER')
        || (t.kind === 'group' && t.inner[0]?.up !== 'SELECT' && aggregate(queriesOwn(t.inner))));
    const items = list(first.SELECT.filter((t) => t.up !== 'DISTINCT' && t.up !== 'ALL'), (t) => t.text === ',');
    const constant = query.parts.every((p) => p.SELECT.every((t) => ['number', 'text', 'param'].includes(t.kind) || t.text === ',' || t.up === 'AS' || t.up === 'NULL') && p.SELECT.length > 0);
    const single = query.parts.length === 1 && (from.length === 0 || (first.GROUP.length === 0 && aggregate(first.SELECT)) || settled([]));
    if (single || (constant && !query.any)) return faults;
    if (query.order.length === 0) {
        if (!query.any) faults.push(query.limit === null ? 'Several rows without ORDER BY: add one, or -- any order when it does not matter' : 'LIMIT without ORDER BY: add one, or -- any order when only the existence counts');
        return faults;
    }
    const terms = list(query.order, (t) => t.text === ',').map((term) => {
        const end = term.findIndex((t) => ['ASC', 'DESC', 'NULLS', 'COLLATE'].includes(t.up) || t.kind === 'unknown' && term.indexOf(t) > 0);
        return { value: end < 0 ? term : term.slice(0, end), nulls: term.some((t) => t.up === 'NULLS') };
    });
    const named = new Map(items.map((item) => { const as = item.findIndex((t) => t.up === 'AS'); return as < 0 ? [column(item)?.[1], item] : [plainName(item[as + 1]), item.slice(0, as)]; }));
    const columns = terms.map((t) => { const c = column(t.value); return c !== null && c[0] === '' && named.has(c[1]) ? column(named.get(c[1])) ?? c : c; });
    const whole = (names) => names.length > 0 && names.every((n) => n !== null && columns.some((c) => c !== null && c[1] === n[1]));
    const unique = query.parts.length > 1 || first.SELECT[0]?.up === 'DISTINCT' ? whole(items.map((item) => column(item.slice(0, item.findIndex((t) => t.up === 'AS') < 0 ? undefined : item.findIndex((t) => t.up === 'AS')))))
        : first.GROUP.length > 0 ? whole(list(first.GROUP, (t) => t.text === ',').map(column)) : settled(columns.filter((c) => c !== null), items);
    if (!query.any && !unique) faults.push('ORDER BY leaves rows with equal values in any order: end it with a unique column (Id, Key, Username)');
    const said = [...conjuncts(first.WHERE), ...from.filter((f) => !f.left).flatMap((f) => conjuncts(f.on))];
    terms.forEach((term, i) => {
        const c = columns[i];
        if (term.nulls) return;
        const computed = c === null || (c[0] === '' && named.has(c[1]) && column(named.get(c[1])) === null);
        const about = computed ? (c === null ? term.value : named.get(c[1])) : null;
        if (computed) { if (about.length > 0 && about[0].up === 'MAX' || about[0]?.up === 'MIN' || about[0]?.up === 'AVG' || about[0]?.up === 'SUM') faults.push(`ORDER BY ${about[0].text}(...) can be NULL: add NULLS FIRST or NULLS LAST`); return; }
        const f = from.find((s) => s.alias === owner(c));
        if (f === undefined || !(f.left || known(f.alias)?.columns.get(c[1]))) return;
        // A comparison leaves no NULL
        const excluded = said.some((s) => !s.some((t) => t.up === 'OR') && s.length > 1 && [s.slice(0, 1), s.slice(0, 3), s[0].up === 'LOWER' ? s[1]?.inner ?? [] : []].some((p) => { const n = column(p); return n !== null && owner(n) === f.alias && n[1] === c[1]; })
            && !(s.some((t) => t.up === 'IS') && !s.some((t) => t.up === 'NOT')));
        if (!excluded) faults.push(`ORDER BY ${c[1]} can be NULL: add NULLS FIRST or NULLS LAST`);
    });
    return faults;
}
/** The columns that make a row of a query in FROM the only one, as it names them: those it is grouped by, or those of its one table. named: the names WITH gives them. */
function innerKeys(inner, tables, withs, named = []) {
    const [query] = queries(inner);
    if (query === undefined || query.parts.length !== 1 || query.parts[0].FROM.length === 0) return [];
    const [{ SELECT, FROM, GROUP }] = query.parts, from = sources(FROM), names = new Map();
    list(SELECT, (t) => t.text === ',').forEach((item, i) => {
        const [value, as] = list(item, (t) => t.up === 'AS'), name = named[i] ?? (as === undefined ? undefined : plainName(as[0]));
        if (name !== undefined && column(value) !== null) names.set(column(value)[1], name);
    });
    const keys = GROUP.length > 0 ? [list(GROUP, (t) => t.text === ',').map((g) => column(g)?.[1] ?? '')] : from.length === 1 ? tables.get(from[0].table)?.unique ?? withs.get(from[0].table) ?? [] : [];
    return keys.map((key) => key.map((name) => names.get(name) ?? name));
}

function groupFaults(part, tables) {
    if ([...part.SELECT, ...part.HAVING].some((t) => t.up === 'OVER')) return [];
    const from = part.FROM.length === 0 ? [] : sources(part.FROM);
    const items = list(part.SELECT, (t) => t.text === ',');
    const groups = list(part.GROUP, (t) => t.text === ',').filter((g) => g.length > 0).map((g) => (g.length === 1 && g[0].kind === 'number' ? items[Number(g[0].text) - 1] ?? g : g)).map((g) => list(g, (t) => t.up === 'AS')[0]);
    const text = (part_) => part_.map((t) => (t.inner ? `(${text(t.inner)})` : plainName(t))).join(' ');
    const refs = [];
    let counted = false;
    const look = (own) => own.forEach((t, i) => {
        if (AGGREGATES.has(t.up) && (own[i + 1]?.kind === 'group' || own[i + 1]?.text === '(')) counted = true;
        if (t.kind === 'group' && !AGGREGATES.has(own[i - 1]?.up) && t.inner[0]?.up !== 'SELECT') { look(queriesOwn(t.inner)); return; }
        if (!isName(t) || t.kind === 'unknown' || own[i + 1]?.text === '.' || own[i - 1]?.up === 'AS' || ['group'].includes(own[i + 1]?.kind)) return;
        refs.push(own[i - 1]?.text === '.' ? [plainName(own[i - 2]), plainName(t)] : ['', plainName(t)]);
    });
    const grouped = groups.map(text);
    for (const item of [...items, part.HAVING]) if (!grouped.includes(text(list(item, (t) => t.up === 'AS')[0]))) look(item);
    if (groups.length === 0 && !counted) return [];
    const keys = groups.map(column).filter((c) => c !== null);
    const covered = ([alias, name]) => keys.some((k) => k[1] === name && (k[0] === alias || k[0] === '' || alias === '')
        || (tables.get(from.find((f) => f.alias === (k[0] || from[0]?.alias))?.table)?.unique[0]?.join() === k[1] && (k[0] === alias || from.length === 1)));
    return refs.filter((ref) => !covered(ref)).map(([, name]) => `${name} is neither counted nor in GROUP BY: name it there`);
}
/** Tokens with each bracket as one, as queries() has them. */
function queriesOwn(inner) {
    const own = [];
    for (let i = 0; i < inner.length; i++) { if (inner[i].text !== '(') { own.push(inner[i]); continue; } const end = closing(inner, i); own.push({ kind: 'group', text: '()', up: '()', inner: inner.slice(i + 1, end) }); i = end; }
    return own;
}

/** The faults of a whole statement: orders, groups, names of queries, values without a type. */
function statementFaults(all, tables) {
    const faults = [], withs = new Map();
    const words = all.filter((t) => t.kind !== 'comment');
    words.forEach((t, i) => {
        // WITH "name" ("Column") AS (a UNION b): with UNION a row is there once
        if (t.up !== 'AS' || words[i + 1]?.text !== '(' && words[i + 1]?.up !== 'MATERIALIZED') return;
        const back = words[i - 1]?.text === ')' ? words.slice(0, i).findLastIndex((x) => x.text === '(') : i, name = words[back - 1];
        if (!isName(name)) return;
        const named = back === i ? [] : words.slice(back + 1, i - 1).filter(isName).map(plainName), open = words[i + 1].text === '(' ? i + 1 : i + 2;
        withs.set(plainName(name), [...(named.length > 0 ? [named] : []), ...innerKeys(words.slice(open + 1, closing(words, open)), tables, withs, named)]);
    });
    for (const query of queries(all)) {
        if (query.depth === 0 && !query.insert || query.limit !== null) faults.push(...orderFaults(query, tables, withs));
        for (const part of query.parts) {
            faults.push(...groupFaults(part, tables));
            for (const f of part.FROM.length === 0 ? [] : sources(part.FROM)) if (f.inner !== null && !f.named) faults.push('A query in FROM without a name: give it one with AS');
            if (!query.insert) for (const item of list(part.SELECT, (t) => t.text === ',')) if (item[0]?.kind === 'param' && (item.length === 1 || item[1].up === 'AS')) faults.push('A parameter alone in SELECT has no type: say CAST(? AS BIGINT) or CAST(? AS TEXT)');
        }
    }
    return faults;
}

// ---- All of them ----

/** The one file that names json_each: idsIn and textsIn. */
const LISTS = 'server/src/stock/in-list.ts';

/** Every fault under server/src: { file, line, within, fault }. texts: what readSqlTexts gave for this folder. */
export function findFaults(root, texts = readSqlTexts(root)) {
    const files = texts.sources, [pieces, statements] = [texts.pieces, texts.statements].map((all) => all.filter((place) => !otherwise(place)));
    const tables = tablesOf(readFileSync(join(root, 'schema', 'sqlite', 'current.sql'), 'utf8'));
    const names = new Set([...tables].flatMap(([name, { columns }]) => [name, ...columns.keys()]));
    const missing = FLAGS.filter((flag) => !names.has(flag));
    if (missing.length > 0) throw new Error(`No such flag column any more: ${missing.join(', ')}`);
    const found = new Map(), withSql = new Set();
    const add = (place, fault) => found.set(`${place.file}:${place.line}:${fault}`, { file: place.file, line: place.line, within: place.within, fault });
    for (const piece of pieces) {
        const words = tokens(piece.text).filter((t) => t.kind !== 'comment');
        if (!words.some((t) => names.has(plainName(t)) || t.kind === 'param' || t.up === 'SELECT')) continue;
        withSql.add(piece.file);
        for (const fault of wordFaults(words, names)) add(piece, fault);
        if (piece.file !== LISTS && words.some((t) => t.up === 'JSON_EACH')) add(piece, `json_each: take idsIn or textsIn (${LISTS})`);
    }
    for (const s of statements) {
        const all = tokens(s.sql), form = formOf(s.sql);
        for (const fault of [...wordFaults(all.filter((t) => t.kind !== 'comment'), names), ...statementFaults(all, tables)]) if (form !== 'sqlite' || !fault.startsWith('rowid:')) add(s, fault);
        if (s.fault !== null) add(s, `SQLite does not take it: ${s.fault}`);
    }
    for (const path of serverFiles(root)) {
        const file = path.slice(root.length).replace(/^\//, ''), source = files.get(path);
        if (withSql.has(file)) for (const m of source.mask.matchAll(/-Infinity\b/g)) add({ file, line: source.line(m.index), within: source.around(m.index).map((f) => f.name) }, '-Infinity is no number for a column: say Number.MIN_SAFE_INTEGER');
    }
    return [...found.values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}

if (import.meta.url === `file://${process.argv[1]}`) {
    for (const f of findFaults(new URL('../../', import.meta.url).pathname)) console.log(`${f.file}:${f.line}  ${f.fault}`);
}
