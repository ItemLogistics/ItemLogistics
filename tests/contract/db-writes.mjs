// db-writes.mjs <data dir> <snapshot file> [compare]: proof that a contract run wrote nothing. Without "compare" it
// saves every row of every table of the database in <data dir> to the snapshot file; with "compare" it reads the
// database again and lists every row that is new, gone or changed since, and fails if there is one. The database is
// opened read-only, so the server can keep running. run.sh does this around the cases with CHECK_WRITES=1.
//
// Left out, as they change on every run without any case writing data:
//   - ApiKeys.LastUsedAt: every request with the API key sets it (PublicApiFilter)
//   - Users.LastLoginAt and the ActivityLogs rows with the action "Login": the sign-in of the four users at the start
//     of a run sets and writes them
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IGNORED = { ApiKeys: ['LastUsedAt'], Users: ['LastLoginAt'] };
const ignoredRow = (table, row) => table === 'ActivityLogs' && row.Action === 'Login';

const [dir, file, mode] = process.argv.slice(2);
if (!dir || !file || (mode && mode !== 'compare')) {
    console.error('usage: node db-writes.mjs <data dir> <snapshot file> [compare]');
    process.exit(2);
}

// Every row as "table<TAB>json", the ignored columns removed, sorted so that the order of the rows does not matter.
function snapshot() {
    const db = new DatabaseSync(join(dir, 'inventory-dev.db'), { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all().map(t => t.name);
    const rows = [];
    for (const table of tables)
        for (const row of db.prepare(`SELECT * FROM "${table}"`).all()) {
            if (ignoredRow(table, row)) continue;
            for (const column of IGNORED[table] ?? []) delete row[column];
            rows.push(`${table}\t${JSON.stringify(row)}`);
        }
    // The id counters of AUTOINCREMENT tables too: a row added and deleted again leaves no row, but moves the counter.
    // ActivityLogs counts the sign-ins of every run.
    const seq = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get();
    if (seq) for (const row of db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all())
        if (row.name !== 'ActivityLogs') rows.push(`sqlite_sequence\t${JSON.stringify(row)}`);
    db.close();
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
