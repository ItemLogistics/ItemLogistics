// db-imports.mjs: puts the imports of the database right in server/src (#50). A file takes the type Db and the helpers from db/db.ts and
// openDb from db/open.ts, as its database can be PostgreSQL. Only a file that works on a SQLite file alone (SQLITE_ONLY of sql-both.mjs)
// takes them from db/sqlite.ts, and those of BOTH, which need something of SQLite's connection. For a branch from before that:
//
//   node tests/scripts/db-imports.mjs           changes the import lines of every file that has it wrong, and names the files
//   node tests/scripts/db-imports.mjs --check   only names them, and ends with 1 when there is one
//
// It changes lines like import { a, type B } from '../db/sqlite.ts'; alone. What takes from db/sqlite.ts in another way (export ... from,
// import * as, import(), double quotes) it names with its line, to be put right by hand, and ends with 1. Run it as often as you like;
// what is right stays as it is. server/test/db-imports.test.ts refuses a file that has it wrong.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entryOf, SQLITE_ONLY } from './sql-both.mjs';
import { serverFiles } from './sql-texts.mjs';

/** Files for both databases that take something from db/sqlite.ts all the same: what, and why. */
export const BOTH = {
    'server/src/db/open.ts': { names: ['openDb'], reason: 'opens a SQLite file or PostgreSQL' },
    'server/src/db/migration.ts': { names: ['Db'], reason: 'the part of a migration for SQLite gets a connection to its file' },
    'server/src/db/search-index.ts': { names: ['asSqlite'], reason: 'an index of SQLite that is damaged can only be dropped with its protection off' },
    'server/src/audit/record.ts': { names: ['asSqlite'], reason: 'SQLite notes the changed rows itself; with PostgreSQL triggers do (db/postgres/noted.ts)' },
    'server/src/db/postgres/copy.ts': { names: ['all', 'openDb', 'run', 'Db'], reason: 'copies the rows of PostgreSQL into a SQLite file, and back' },
    'server/src/db/postgres/move.ts': { names: ['openDb', 'run', 'scalar', 'Db'], reason: 'moves the data of a SQLite file into PostgreSQL, and marks the file' },
    'server/src/db/postgres/odd-values.ts': { names: ['all', 'ident', 'Db'], reason: 'looks at every value of a SQLite file before it goes into PostgreSQL' },
    'server/src/db/postgres/put-back.ts': { names: ['openDb', 'run', 'scalar', 'Db'], reason: 'reads a SQLite file into PostgreSQL' },
};
const HOME = 'server/src/db/', IMPORT = /^import (type )?\{([^}]*)\} from '([^']+)';\n/gm;

const plainName = (name) => name.replace(/^type\s+/, '').split(/\s+as\s+/)[0];
/** The file under server/src/db a name comes from, for this file. */
function homeOf(file, name) {
    if (BOTH[file]?.names.includes(plainName(name))) return 'sqlite.ts';
    return plainName(name) === 'openDb' ? 'open.ts' : 'db.ts';
}

const onlySqlite = (file) => entryOf(SQLITE_ONLY, { file, within: [] }) !== undefined || file === `${HOME}db.ts` || file === `${HOME}sqlite.ts`;

/** The numbers of the lines that name db/sqlite.ts in another way than an import line this script can change. */
export function byHand(file, text) {
    if (onlySqlite(file)) return [];
    // An import line keeps its line breaks, so that the numbers stay right
    const rest = text.replace(IMPORT, (line) => line.replace(/[^\n]/g, ''));
    return [...rest.matchAll(/(['"`])([^'"`\n]*\/sqlite\.ts)\1/g)].filter(([, , path]) => posix.join(posix.dirname(file), path) === `${HOME}sqlite.ts`)
        .map(({ index }) => rest.slice(0, index).split('\n').length);
}

/** The text of a file with its imports of the database as they should be. */
export function withImports(file, text) {
    if (onlySqlite(file)) return text;
    const from = (path) => (path.startsWith('.') ? posix.join(posix.dirname(file), path) : path), found = new Map();
    let first = -1;
    const mine = [...text.matchAll(IMPORT)].filter(([, , , path]) => ['db.ts', 'open.ts', 'sqlite.ts'].some((name) => from(path) === HOME + name));
    if (!mine.some(([, , , path]) => from(path) === `${HOME}sqlite.ts`)) return text;
    for (const [, type, names, path] of mine) for (const name of names.split(',').map((n) => n.trim()).filter((n) => n !== '')) {
        const home = from(path) === `${HOME}sqlite.ts` ? homeOf(file, name) : posix.basename(path);
        if (!found.has(home)) found.set(home, new Set());
        found.get(home).add(type === undefined || name.startsWith('type ') ? name : `type ${name}`);
    }
    const lines = [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([home, set]) => {
        const names = [...set], types = names.every((name) => name.startsWith('type '));
        const path = posix.relative(posix.dirname(file), HOME + home);
        return `import ${types ? 'type ' : ''}{ ${names.map((name) => (types ? name.slice(5) : name)).join(', ')} } from '${path.startsWith('.') ? path : `./${path}`}';\n`;
    }).join('');
    const same = new Set(mine.map(([line]) => line));
    if (lines === mine.map(([line]) => line).join('')) return text;
    return text.replace(IMPORT, (line) => { if (!same.has(line)) return line; first++; return first === 0 ? lines : ''; });
}

/**
 * The files whose imports of the database are not as they should be: { file, text, lines } with the text put right, and the lines that are left
 * to do by hand, as they are in that text, or with check in the file as it is, which nobody changes then.
 */
export const wrongImports = (root, check = false) => serverFiles(root).flatMap((path) => {
    const file = path.slice(root.length).replace(/^\//, ''), text = readFileSync(path, 'utf8'), right = withImports(file, text), lines = byHand(file, check ? text : right);
    return right === text && lines.length === 0 ? [] : [{ file, text: right, lines }];
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const root = fileURLToPath(new URL('../../', import.meta.url)), check = process.argv[2] === '--check';
    for (const { file, text, lines } of wrongImports(root, check)) {
        if (!check) writeFileSync(join(root, file), text);
        console.log(lines.length === 0 ? file : `${file}: by hand: line ${lines.join(', ')}`);
        if (check || lines.length > 0) process.exitCode = 1;
    }
}
