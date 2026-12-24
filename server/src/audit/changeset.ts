// The rows a transaction changed, read from what SQLite's session tracking noted (db.createSession(), session.changeset()),
// for the audit history (#236). The format is SQLite's own (ext/session/sqlite3session.c): per table 'T', the number of
// columns, a flag for each column of the primary key and the name, then its rows: the operation, a flag for a change made by a
// trigger or a foreign key, and the values with their types. Anything else throws, so that the change is rolled back rather
// than recorded wrongly.

/** undefined: not in the changeset, as an update holds only the key and the changed columns. null is NULL in the database. */
export type Value = string | number | Uint8Array | null | undefined;

/** One changed row, its values by the position of the column in the table. A new key is a deletion and an insertion. */
export type Change =
    | { readonly table: string; readonly op: 'insert'; readonly old: null; readonly new: readonly Value[] }
    | { readonly table: string; readonly op: 'delete'; readonly old: readonly Value[]; readonly new: null }
    | { readonly table: string; readonly op: 'update'; readonly old: readonly Value[]; readonly new: readonly Value[] };

const TABLE = 0x54, INSERT = 18, DELETE = 9, UPDATE = 23;
const ABSENT = 0, INTEGER = 1, REAL = 2, TEXT = 3, BLOB = 4, NULL = 5;

class Reader {
    readonly #bytes: Buffer;
    #at = 0;

    constructor(bytes: Uint8Array) {
        this.#bytes = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    get done(): boolean {
        return this.#at === this.#bytes.length;
    }

    fail(what: string): never {
        throw new Error(`Changeset not understood at byte ${this.#at}: ${what}`);
    }

    /** The place of the next bytes, which are then behind the reader. */
    #skip(length: number): number {
        const at = this.#at;
        if (at + length > this.#bytes.length) this.fail('it ends too early');
        this.#at += length;
        return at;
    }

    byte(): number {
        return this.#bytes[this.#skip(1)]!;
    }

    /** A length: 7 bits in each byte, the highest first. SQLite has none of more than 31 bits. */
    length(): number {
        let value = 0;
        for (let i = 0; i < 5; i++) {
            const byte = this.byte();
            value = value * 128 + (byte & 0x7f);
            if (byte < 0x80) return value;
        }
        return this.fail('a length is too large');
    }

    name(): string {
        const end = this.#bytes.indexOf(0, this.#at);
        if (end <= this.#at) this.fail('a table has no name');
        const at = this.#skip(end - this.#at + 1);
        return this.#bytes.toString('utf8', at, end);
    }

    #value(): Value {
        const type = this.byte();
        switch (type) {
            case ABSENT: return undefined;
            case NULL: return null;
            case REAL: return this.#bytes.readDoubleBE(this.#skip(8));
            case INTEGER: {
                const value = this.#bytes.readBigInt64BE(this.#skip(8));
                // A number would be rounded beyond 2^53, so such a one is a text
                return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
            }
            case TEXT: {
                const length = this.length(), at = this.#skip(length);
                return this.#bytes.toString('utf8', at, at + length);
            }
            case BLOB: {
                const length = this.length(), at = this.#skip(length);
                return Uint8Array.from(this.#bytes.subarray(at, at + length));
            }
            default: return this.fail(`type ${type} of a value`);
        }
    }

    /** The values of a row; whole: each one must be there. */
    row(columns: number, whole: boolean): Value[] {
        const values = Array.from({ length: columns }, () => this.#value());
        if (whole && values.includes(undefined)) this.fail('a value is missing');
        return values;
    }
}

/** The changed rows, those of a table together, in SQLite's order and not in that of the statements. */
export function readChangeset(bytes: Uint8Array): Change[] {
    const reader: Reader = new Reader(bytes), changes: Change[] = [];
    let table: string | null = null, columns = 0;
    while (!reader.done) {
        const op = reader.byte();
        if (op === TABLE) {
            columns = reader.length();
            if (columns === 0) reader.fail('a table has no columns');
            for (let i = 0; i < columns; i++) reader.byte();
            table = reader.name();
            continue;
        }
        if (table === null) reader.fail('it does not begin with a table');
        if (op !== INSERT && op !== DELETE && op !== UPDATE) reader.fail(`operation ${op}`);
        const indirect = reader.byte();
        if (indirect > 1) reader.fail(`flag ${indirect} of a row`);
        if (op === INSERT) changes.push({ table, op: 'insert', old: null, new: reader.row(columns, true) });
        else if (op === DELETE) changes.push({ table, op: 'delete', old: reader.row(columns, true), new: null });
        else changes.push({ table, op: 'update', old: reader.row(columns, false), new: reader.row(columns, false) });
    }
    return changes;
}
