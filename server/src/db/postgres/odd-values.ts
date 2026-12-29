// What an ordinary SQLite file can hold and PostgreSQL cannot, for `database move` (#50, move.ts). SQLite keeps a fraction, a text or bytes in a
// column for whole numbers, and the character 0 in a text. Every value of the file is looked at before anything is written:
//   - An amount (AMOUNTS) that is a fraction or a text becomes a whole number, the one that a booking reads (stock/items.ts int32). A few pages
//     calculate with the fraction or can do nothing with it, such as the forecast, so they can say something else after the move.
//   - A sign-in or a message with such a value is left out, a message with its deliveries: the app skips it, or it runs out.
//   - The character 0 in a text becomes U+FFFD, as in everything the app writes there (client.ts).
// All of these are named in the log. Everything else is refused with its table, Id and column. That is also so for a number that says which row, which
// role or which kind is meant: cut to a whole number it would mean another one. And for the history: an entry must stay as it is, or
// its hash does not fit any more. And for two texts that must differ, such as the names of two tags, and would be the same with U+FFFD.
//
// A value itself is never named, as it can be a secret.
import type { Value } from '../db.ts';
import type { Log } from '../migrator.ts';
import { MOVE_KEYS } from '../moved.ts';
import { RefusedError } from '../rebuild.ts';
import { sequences } from '../schema.ts';
import { all, ident, type Db as SqliteDb } from '../sqlite.ts';
import { nameOf, rawRows, type Cells, type CopiedTable } from './copy.ts';

/** The numbers of pieces, months and digits, by table. */
const AMOUNTS: Readonly<Record<string, readonly string[]>> = {
    CheckoutRecords: ['Quantity'], InventoryItems: ['Quantity', 'MinimumQuantity', 'CheckedOutCount', 'LostCount', 'OutForMaintenanceCount'],
    ItemCosts: ['UsefulLifeMonths'], KitCheckouts: ['Quantity'], KitComponents: ['Quantity'], KitConsumableAllocations: ['AllocatedQuantity', 'UsedQuantity'],
    MaintenanceSchedules: ['IntervalValue'], MaintenanceVisits: ['Quantity'], NumberTemplates: ['NextNumber', 'Digits'],
    PreparedConsumables: ['Quantity', 'HandedOver'], SoftwareEntries: ['Seats', 'RemindDays', 'CheckEvery'], StockMovements: ['Quantity'],
};
/** What the app works off or lets run out. */
const WORKING: ReadonlySet<string> = new Set(['NotificationDeliveries', 'Notifications', 'Sessions']);
const HISTORY: ReadonlySet<string> = new Set(['AuditCuts', 'AuditEntries', 'AuditValues']);

const NAMED = 20;
/** The app and its search read no number beyond this (db.ts). */
const SAFE = BigInt(Number.MAX_SAFE_INTEGER), INT = 2n ** 31n;
/** The longest entry of an index in PostgreSQL, and what each of its values and the entry itself take besides their bytes. */
const ENTRY_BYTES = 2_704, BESIDE = 8;

const CUT = 'a fraction or a text, cut to a whole number: look at it, as a page that went by the fraction can say something else now', ZERO = 'the character 0 became U+FFFD';
const LEFT_OUT = 'left out: a sign-in, or a message with its deliveries, that has something else where a whole number belongs';

/** The whole number a booking reads of an amount; null when it can read none. */
function amountOf(value: number | string): bigint | null {
    const n = typeof value === 'number' ? Math.trunc(value) : Number(/^\s*[+-]?\d+/.exec(value)?.[0] ?? 0);
    return Number.isFinite(n) && BigInt(n) >= -INT && BigInt(n) < INT ? BigInt(n) : null;
}

/** What a look at the values found, by what was done with them. */
class Findings {
    readonly refused: string[] = [];
    private more = 0;
    private readonly changed = new Map<string, { readonly table: string; readonly column: string | null; readonly what: string; rows: number; readonly names: string[] }>();

    refuse(text: string): void {
        if (this.refused.length < NAMED) this.refused.push(text);
        else this.more++;
    }
    change(table: string, column: string | null, what: string, name: string): void {
        const key = JSON.stringify([table, column, what]);
        let found = this.changed.get(key);
        if (found === undefined) this.changed.set(key, found = { table, column, what, rows: 0, names: [] });
        found.rows++;
        if (found.names.length < NAMED) found.names.push(name);
    }
    /** Names every value that does not go along as it is, then throws when one of them cannot go at all. */
    say(log: Log): void {
        for (const { table, column, what, rows, names } of this.changed.values())
            log('warn', column === null ? 'left-out' : 'converted', { table, ...(column !== null && { column }), what, rows, first: names.join(', ') });
        if (this.refused.length > 0) throw new RefusedError(`the file has values that PostgreSQL cannot keep as they are: ${this.refused.join('; ')}${this.more > 0 ? `; and ${this.more} more` : ''}`);
    }
}

/** An index with a text: its columns by their place in the table. changed: what its changed rows have there. */
interface TextIndex { readonly places: readonly number[]; readonly unique: boolean; readonly changed: Set<string> }

/** As PostgreSQL sorts them, a text by its bytes. */
const order = (a: string | bigint, b: string | bigint): number => (typeof a === 'string' ? Buffer.compare(Buffer.from(a), Buffer.from(b as string)) : Number(a - (b as bigint)));

/** The rows of a file as they go into PostgreSQL, the same each time they are read. */
export class FittingRows {
    private readonly file: SqliteDb;
    private readonly tables: readonly CopiedTable[];
    /** The messages that are left out, whose deliveries go too */
    private readonly gone: ReadonlySet<unknown>;
    /** The tables in which a text of the key was changed, so that their rows come in another order */
    private readonly rekeyed = new Set<string>();

    constructor(file: SqliteDb, tables: readonly CopiedTable[]) {
        this.file = file;
        this.tables = tables;
        const statement = file.prepare(`SELECT "Id" FROM "Notifications" WHERE typeof("CreatedAt") <> 'integer' OR "CreatedAt" NOT BETWEEN -${SAFE} AND ${SAFE}`);
        statement.setReadBigInts(true);
        this.gone = new Set(statement.all().map((row) => row['Id']));
    }

    /** Looks at every value, names those that are changed or left out, and throws when one cannot go along. */
    look(log: Log): void {
        const found = new Findings();
        for (const table of this.tables) {
            const indexes = this.indexesOf(table);
            let place = 0;
            for (const row of rawRows(this.file, table)) {
                const name = nameOf(table, row, ++place), kept = this.fit(table, row, name, found);
                if (kept === null) continue;
                for (const index of indexes) {
                    this.fitsIndex(table, index, kept, name, found);
                    if (index.unique && index.places.some((at) => kept[at] !== row[at])) this.staysAlone(table, index, kept, row, name, found);
                }
                if (table.columns.some((column, i) => kept[i] !== row[i] && table.key.includes(column.name))) this.rekeyed.add(table.name);
            }
        }
        const last = sequences(this.file);
        // What stands there is a number of SQLite, unless somebody wrote it by hand
        for (const { name, counted } of this.tables) if (counted && (typeof (last.get(name) ?? 0n) !== 'bigint' || last.get(name)! > SAFE)) found.refuse(`${name}: the last Id that was given out is no whole number up to 2^53, and the app cannot read it`);
        found.say(log);
    }

    /** The rows of a table that go along, in the order of the key they have then. Only after look, which refuses what does not fit. */
    rows(table: CopiedTable): Iterable<Cells> {
        if (!this.rekeyed.has(table.name)) return this.kept(table);
        // Only small tables have a text as their key: sign-ins, notes of the server, answers of the lookups
        const key = table.key.map((name) => table.columns.findIndex((c) => c.name === name));
        return [...this.kept(table)].sort((a, b) => key.reduce((found, i) => found || order(a[i] as string | bigint, b[i] as string | bigint), 0));
    }
    private *kept(table: CopiedTable): Generator<Cells> {
        for (const row of rawRows(this.file, table)) {
            const kept = this.fit(table, row, '', null);
            if (kept !== null) yield kept;
        }
    }

    /** The row, or one with changed values; null: it stays behind. */
    private fit(table: CopiedTable, from: readonly unknown[], name: string, found: Findings | null): Cells | null {
        if (table.name === 'NodeState' && MOVE_KEYS.has(String(from[0]))) return null;
        let row = from;
        const change = (i: number, value: Value): void => { if (row === from) row = [...from]; (row as unknown[])[i] = value; };
        const refuse = (column: string, why: string): void => found?.refuse(`${table.name}, ${name}: ${column} ${why}`);
        let out = table.name === 'NotificationDeliveries' && this.gone.has(from[table.columns.findIndex((c) => c.name === 'NotificationId')]);
        for (const [i, { name: column, whole }] of table.columns.entries()) {
            const value = from[i], history = HISTORY.has(table.name);
            if (value === null) continue;
            if (value instanceof Uint8Array) refuse(column, `holds bytes and not a ${whole ? 'whole number' : 'text'}`);
            else if (!whole) {
                const text = this.fitText(table, from, i, name, found);
                if (text !== value) change(i, text);
            } else if (typeof value === 'bigint' && value <= SAFE && value >= -SAFE) continue;
            else if (WORKING.has(table.name) && !table.key.includes(column)) out = true;
            else if (typeof value === 'bigint') refuse(column, 'is beyond 2^53, which the app cannot read');
            else {
                const cut = !history && AMOUNTS[table.name]?.includes(column) ? amountOf(value as number | string) : null;
                if (cut === null) refuse(column, `is not a whole number${history ? ', and an entry of the history must stay as it is' : ''}`);
                else {
                    change(i, cut);
                    found?.change(table.name, column, CUT, name);
                }
            }
        }
        if (!out) return row as Cells;
        found?.change(table.name, null, LEFT_OUT, name);
        return null;
    }

    private fitText(table: CopiedTable, row: readonly unknown[], i: number, name: string, found: Findings | null): string {
        const text = row[i] as string, column = table.columns[i]!.name;
        // What cannot be read as text is read as U+FFFD, so the bytes say which of the two it was
        if (found !== null && text.includes('\uFFFD') && !this.isText(table, row, i)) found.refuse(`${table.name}, ${name}: ${column} has bytes that are no text`);
        if (!text.includes('\0')) return text;
        if (HISTORY.has(table.name)) {
            found?.refuse(`${table.name}, ${name}: ${column} has the character 0, which PostgreSQL cannot store, and an entry of the history must stay as it is`);
            return text;
        }
        found?.change(table.name, column, ZERO, name);
        return text.replaceAll('\0', '\uFFFD');
    }

    private isText(table: CopiedTable, row: readonly unknown[], i: number): boolean {
        const keys = table.key.map((key) => row[table.columns.findIndex((c) => c.name === key)] as Value);
        const bytes = this.file.prepare(`SELECT CAST(${ident(table.columns[i]!.name)} AS BLOB) AS "Bytes" FROM ${ident(table.name)} WHERE ${table.key.map((key) => `${ident(key)} = ?`).join(' AND ')}`).get(...keys)?.['Bytes'];
        // Without the row it was its key that could not be read, and that is said of the key
        return bytes === undefined ? !table.key.includes(table.columns[i]!.name) : Buffer.from(row[i] as string, 'utf8').equals(bytes as Uint8Array);
    }

    private indexesOf(table: CopiedTable): TextIndex[] {
        return all(this.file, `PRAGMA index_list(${ident(table.name)})`).map((index) => ({
            unique: index['unique'] === 1, changed: new Set<string>(), places: all(this.file, `PRAGMA index_info(${ident(String(index['name']))})`).map((c) => table.columns.findIndex(({ name }) => name === c['name'])),
        })).filter(({ places }) => places.some((place) => place >= 0 && !table.columns[place]!.whole));
    }

    /** By the bytes as they are: PostgreSQL may pack them, but nobody can know by how much. */
    private fitsIndex(table: CopiedTable, { places }: TextIndex, row: Cells, name: string, found: Findings): void {
        const texts = places.filter((place) => typeof row[place] === 'string'), bytes = texts.map((place) => Buffer.byteLength(row[place] as string));
        if (bytes.reduce((sum, n) => sum + n, 0) + BESIDE * (places.length + 1) <= ENTRY_BYTES) return;
        found.refuse(`${table.name}, ${name}: ${texts.map((place) => table.columns[place]!.name).join(' and ')} ${texts.length > 1 ? 'are' : 'is'} too long for an index of PostgreSQL (${bytes.reduce((sum, n) => sum + n, 0)} bytes)`);
    }

    /** Whether a row with a changed text still differs from every other one where PostgreSQL wants that. */
    private staysAlone(table: CopiedTable, { places, changed }: TextIndex, kept: Cells, row: readonly unknown[], name: string, found: Findings): void {
        const values = places.map((place) => kept[place] ?? null), key = JSON.stringify(values.map(String));
        // NULL is never the same as another NULL
        if (values.includes(null)) return;
        const other = this.file.prepare(`SELECT 1 FROM ${ident(table.name)} WHERE ${places.map((place) => `${ident(table.columns[place]!.name)} = ?`).join(' AND ')}`).get(...values);
        if (other !== undefined || changed.has(key))
            found.refuse(`${table.name}, ${name}: ${places.filter((place) => kept[place] !== row[place]).map((place) => table.columns[place]!.name).join(' and ')} would be the same as in another row, as PostgreSQL cannot store the character 0 and U+FFFD takes its place`);
        changed.add(key);
    }
}
