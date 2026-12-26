// What the server asks of its database, whichever it is (#50). It is a part of what node:sqlite's DatabaseSync has, so a connection to a
// SQLite file is one; postgres/client.ts makes the one to PostgreSQL. A statement is written once for both (docs/development.md).

export type Value = null | number | bigint | string;
export type Row = Record<string, unknown>;
export type Named = Record<string, Value>;

/** The values of a statement stand in their order; before them there can be one object with those that have a name. */
export interface Statement {
    all(...values: Value[]): Row[];
    all(named: Named, ...values: Value[]): Row[];
    get(...values: Value[]): Row | undefined;
    get(named: Named, ...values: Value[]): Row | undefined;
    /** changes: the rows that were added, changed or deleted. */
    run(...values: Value[]): { changes: number | bigint };
    run(named: Named, ...values: Value[]): { changes: number | bigint };
    iterate(...values: Value[]): Iterable<Row>;
    iterate(named: Named, ...values: Value[]): Iterable<Row>;
    /** Whole numbers as bigint from now on. Otherwise one beyond 2^53 is an error. */
    setReadBigInts(enabled: boolean): void;
}

export interface Db {
    prepare(sql: string): Statement;
    /** Whether a transaction is open, also one in which a statement has failed. */
    readonly isTransaction: boolean;
    /** The path of the file, or the name of the database as placeText (place.ts) gives it. */
    location(): string | null;
    close(): void;
}
