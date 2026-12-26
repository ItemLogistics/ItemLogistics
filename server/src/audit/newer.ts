// The history on the tables of a later release (#50). After an update that failed the data can stay on them while the release from before
// goes on, and a value of a changed row is found by its position (tables.ts). So once the database has a migration this release does not
// know, the values of every change are put in place by the names of their columns, also when their number is the same: the later release can
// have made a table again in another order. A column or a table this release does not know is left out: it never sets one, so nothing a
// person did is lost. It is said once in the log for each start. A change is refused when a column this release knows is gone, as a value,
// even a secret one, would be stored by the wrong name. Without such a migration things.ts refuses a table that does not fit.
import { all, columnsOf, type Db } from '../db/db.ts';
import { MIGRATIONS } from '../db/migrations.ts';
import { isBehindIndex } from '../db/search-names.ts';
import { log } from '../log.ts';
import type { Change, Value } from './changeset.ts';
import { TABLES } from './tables.ts';
import { columnsKnown } from './things.ts';

const KNOWN: ReadonlySet<string> = new Set(MIGRATIONS.map(({ id }) => id));
/** The databases, by their location, of which the log has said it since the start */
const said = new Set<string>();

/** The migrations of a later release that this database has had. */
const laterMigrations = (db: Db): string[] => all(db, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((row) => String(row['Id'])).filter((id) => !KNOWN.has(id));

/** Says once what the history leaves out from now on, for all tables at once: the first change has only some of them in it. */
function say(db: Db, later: readonly string[]): void {
    const location = db.location() ?? '';
    if (said.has(location)) return;
    said.add(location);
    const columns = Object.keys(TABLES).flatMap((table) => {
        const known = columnsKnown(table)!;
        return known.length === 0 ? [] : columnsOf(db, table).filter((name) => !known.includes(name)).map((name) => `${table}.${name}`);
    });
    log('warn', 'the database has the tables of a later version: columns and tables this version does not know are not in the audit history',
        { event: 'audit-later-tables', migrations: later.join(', '), columns: columns.join(', ') });
}

/**
 * Where the values of a changed table are that this release knows, in its order: 'as they are' when each is where it looks for it, null for
 * a table it does not know. count: of the values a change of it has.
 */
function placesIn(db: Db, table: string, count: number): readonly number[] | 'as they are' | null {
    const known = columnsKnown(table);
    if (isBehindIndex(table) || known?.length === 0) return 'as they are';
    if (known === undefined) return null;
    const here = columnsOf(db, table), at = known.map((name) => here.indexOf(name));
    if (at.includes(-1) || here.length !== count) throw new Error(`The audit history does not know the columns of ${table}`);
    return here.length === known.length && at.every((from, to) => from === to) ? 'as they are' : at;
}

/** The changes with their values where this release looks for them; as they are when no later release has changed the tables. */
export function fitted(db: Db, changes: readonly Change[]): readonly Change[] {
    const later = changes.length === 0 ? [] : laterMigrations(db);
    if (later.length === 0) return changes;
    const places = new Map<string, ReturnType<typeof placesIn>>();
    for (const { table, old, new: added } of changes) if (!places.has(table)) places.set(table, placesIn(db, table, (old ?? added)!.length));
    // A table that only has another order leaves nothing out
    if (changes.some(({ table, old, new: added }) => { const at = places.get(table)!; return at === null || (at !== 'as they are' && at.length < (old ?? added)!.length); })) say(db, later);
    const inPlace = (values: readonly Value[], at: readonly number[]): Value[] => at.map((i) => values[i]);
    return changes.flatMap((change): Change[] => {
        const at = places.get(change.table)!;
        if (at === 'as they are') return [change];
        if (at === null) return [];
        switch (change.op) {
            case 'insert': return [{ ...change, new: inPlace(change.new, at) }];
            case 'delete': return [{ ...change, old: inPlace(change.old, at) }];
            // Of a change to an unknown column alone nothing is left, and entries.ts makes no entry of it
            case 'update': return [{ ...change, old: inPlace(change.old, at), new: inPlace(change.new, at) }];
        }
    });
}
