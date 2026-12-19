// db-writes.mjs <data dir> <snapshot file> [compare]: proof that a contract run wrote nothing. Without "compare" it
// saves every row of every table of the database in <data dir> to the snapshot file; with "compare" it reads the
// database again and lists every row that is new, gone or changed since, and fails if there is one. The database is
// opened read-only, so the server can keep running. run.sh does this around the cases with CHECK_WRITES=1.
//
// What is left out (the sign-ins of the run) is listed in lib/db-rows.mjs, which phase B shares.
import { readFileSync, writeFileSync } from 'node:fs';
import { dbFile, readRows } from './lib/db-rows.mjs';

const [dir, file, mode] = process.argv.slice(2);
if (!dir || !file || (mode && mode !== 'compare')) {
    console.error('usage: node db-writes.mjs <data dir> <snapshot file> [compare]');
    process.exit(2);
}

// Every row as "table<TAB>json", the ignored rows and columns removed, sorted so that the order of the rows does not
// matter. The id counters of AUTOINCREMENT tables too: a row added and deleted again leaves no row, but moves the
// counter. ActivityLogs and Notifications count the sign-ins of every run (lib/db-rows.mjs, signInRow).
function snapshot() {
    const { tables, sequence } = readRows(dbFile(dir));
    const rows = [];
    for (const [table, list] of Object.entries(tables)) for (const row of list) rows.push(`${table}\t${JSON.stringify(row)}`);
    for (const [name, seq] of Object.entries(sequence))
        if (name !== 'ActivityLogs' && name !== 'Notifications') rows.push(`sqlite_sequence\t${JSON.stringify({ name, seq })}`);
    return rows.sort();
}

if (!mode) {
    const rows = snapshot();
    writeFileSync(file, rows.join('\n') + '\n');
    console.log(`db-writes: ${rows.length} rows saved`);
} else {
    const before = new Set(readFileSync(file, 'utf8').split('\n').filter(Boolean));
    const after = new Set(snapshot());
    const gone = [...before].filter(r => !after.has(r));
    const added = [...after].filter(r => !before.has(r));
    for (const r of gone) console.log(`- ${r}`);
    for (const r of added) console.log(`+ ${r}`);
    if (gone.length || added.length) {
        console.error(`db-writes: the run changed the database (${gone.length} rows gone or changed, ${added.length} new or changed)`);
        process.exit(1);
    }
    console.log(`db-writes: no change in ${after.size} rows`);
}
