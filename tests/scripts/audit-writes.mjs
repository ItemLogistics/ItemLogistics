// audit-writes.mjs: finds every place of the server that could change the database past the recorder of the audit history
// (server/src/audit/record.ts, #236). A change of the app goes through DbAccess.write (server/src/lib/db-access.ts), which records
// it. Any other file that opens the database to write to it, or begins a transaction that writes, is in audit-writes-allowed.json
// with its reason, and audit-writes.test.mjs fails on one that is not. Run it by hand to see the list:
// node tests/scripts/audit-writes.mjs
//
// It reads the source files under server/src, their comments blanked: openDb( without { readOnly: true }, new DatabaseSync(,
// withImmediate(, BEGIN IMMEDIATE or EXCLUSIVE in a string, backup of node:sqlite, which writes a whole file, and one of these
// functions under another name; for PostgreSQL new Postgres( and connectTo(, which gives one, the lock of the one writer and postgres.writeAlone(. A database in memory is not the file.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLES } from '../../server/src/audit/tables.ts';
import { blankTsComments, findNodeStockWrites, NODE_SOURCE } from './stock-writes.mjs';

const call = String.raw`(?:<[^()]*>)?\s*\(`;
const PLACES = {
    'opens the file': new RegExp(String.raw`(?<!function\s+)\b(?:openDb|connectTo)${call}|\bnew\s+(?:\w+\.)?(?:DatabaseSync|Postgres)\s*\(`, 'g'),
    'begins a write': new RegExp(String.raw`(?<!function\s+)\bwithImmediate${call}|['"\x60]\s*BEGIN\s+(?:IMMEDIATE|EXCLUSIVE)\b|\bpg_advisory_(?:xact_)?lock\b|\bpostgres!?\??\.writeAlone\s*(?:<[^()]*>)?\(`, 'gi'),
    'copies a file': /\bbackup\b[^;]*\}\s*from\s*'node:sqlite'/g,
    'under another name': /\b(?:openDb|connectTo|withImmediate|DatabaseSync|backup|Postgres)\s+as\s+\w|import\s+(?:\w+|\*\s*as\s+\w+)[^;{]*from\s*'node:sqlite'/g,
};
// Handed on instead of called, looked for outside the imports
const HANDED_ON = /\b(?:openDb|connectTo|withImmediate)\b(?!(?:<[^()]*>)?\s*\()|[=(,]\s*DatabaseSync\s*[;,)]/g;
const IMPORTS = /^(?:import|export)\b[^;'"]*from\s*'[^']*'/gm;

// The arguments of a call as text, from the character after its bracket to the one that closes it
function argumentsFrom(code, start) {
    let depth = 1, i = start;
    for (; i < code.length && depth > 0; i++) depth += '([{'.includes(code[i]) ? 1 : ')]}'.includes(code[i]) ? -1 : 0;
    return code.slice(start, i - 1);
}
const onlyReads = args => /^\s*':memory:'/.test(args) || /\{[^{}]*\breadOnly:\s*true\b/.test(args);
// The transaction runs its work in the recorder: audited(...) of the same connection is all of it. Only DbAccess.write has a block
// around it, with what may follow there: the index of the search, which is in no entry, and the deadline
const AFTER = /^;\s*left = refreshSearch\(\w+\);\s*if \(signal !== null && performance\.now\(\) >= until\) throw notMade\('[^']*'\);\s*return result;\s*\}/;
function isRecorded(args) {
    const start = args.match(/^\s*(\w+),\s*\(\)\s*=>\s*(\{\s*const result = )?audited\(\1,/);
    if (start === null) return false;
    const work = start[0].lastIndexOf('(') + 1;
    const after = args.slice(work + argumentsFrom(args, work).length + 1);
    const rest = start[2] === undefined ? after : after.replace(AFTER, '');
    return /^\s*(?:,\s*\w+\s*)?,?\s*$/.test(rest);
}

// Each place: { file, line, what, recorded }
export function findWriters(root) {
    const found = [];
    const read = file => {
        const code = blankTsComments(readFileSync(join(root, file), 'utf8'));
        const add = (at, what, recorded = false) => found.push({ file, line: code.slice(0, at).split('\n').length, what, recorded });
        for (const [what, pattern] of Object.entries(PLACES)) for (const m of code.matchAll(pattern)) {
            const args = m[0].endsWith('(') ? argumentsFrom(code, m.index + m[0].length) : '';
            if (what !== 'opens the file' || !onlyReads(args)) add(m.index, what, what === 'begins a write' && isRecorded(args));
        }
        for (const m of code.replace(IMPORTS, text => text.replace(/[^\n]/g, ' ')).matchAll(HANDED_ON)) add(m.index, 'under another name');
    };
    const walk = folder => {
        for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
            const file = `${folder}/${entry.name}`;
            if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(file); }
            else if (!entry.name.endsWith('.d.ts') && NODE_SOURCE.test(entry.name)) read(file);
        }
    };
    walk('server/src');
    return found.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}

// What the statements in each file write: { file, line, name, recorded }, name the table, for an UPDATE with its columns. recorded:
// the history has to hold it, as it is a table of the list in tables.ts and not only columns of it that are left out
export function writesOf(root) {
    return findNodeStockWrites(root, Object.keys(TABLES)).map(({ file, line, table, write }) => {
        const listed = TABLES[table], columns = write.match(/^UPDATE\((.+)\)$/)?.[1];
        const leftOut = listed !== undefined && ('leftOut' in listed || (columns !== undefined && columns.split(',').every(column => listed.columns[column] === 'skip')));
        return { file, line, name: listed !== undefined && 'leftOut' in listed ? table : `${table}(${columns ?? write})`, recorded: !leftOut };
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url))
    for (const w of findWriters(fileURLToPath(new URL('../../', import.meta.url)))) console.log(`${w.recorded ? 'recorded' : 'listed'}  ${w.file}:${w.line}  ${w.what}`);
