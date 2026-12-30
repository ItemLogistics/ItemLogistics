// PostgreSQL as a Db (#50). node:sqlite answers at once and a network does not: so a thread talks to PostgreSQL (server/src/postgres/worker.ts),
// and the server sends it one statement and sleeps until the answer is there. A write therefore runs from its BEGIN to its COMMIT with
// nothing in between, as with SQLite. No sleep is without an end: 15 s, and for a command as long as the thread says that the statement goes on.
//
// Connections stay open. open() lends one and close() gives it back, both without a word to the database. There are two groups of 20:
// those that read see one state of the data in a transaction and can change nothing, the others write. Is none free, open() throws the error
// of a busy database, as a wait would hold up the very work that gives one back. paged(), for reads that let other work go on in between,
// waits for its turn instead, and leaves four of the reading ones for open().
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from 'node:worker_threads';
import type { Db, Named, Row, Statement, Value } from '../db.ts';
import { placeText, type PostgresPlace } from '../place.ts';
import { SEARCH_TABLES } from '../start/search.ts';
import { TABLES } from '../start/tables.ts';
import { ConnectError, Lost, PostgresError } from './errors.ts';
import type { Answer, Ask, Group, Limits, Run, Start, Status } from './messages.ts';
import { bindValues, translate, type Translated } from './translate.ts';
import { write } from './writer.ts';

export { ConnectError, Lost, NotKnown, PostgresError } from './errors.ts';

/** The names that came with a migration after the first (migrations.ts); test/postgres-prepare.test.ts finds one that is missing. */
const ADDED = ['AssetNumber', 'AssetKey', 'Conditions', 'ConditionId', 'PreparedOrders', 'ForName', 'Wanted', 'ReviewOn', 'ReadyAt', 'ReadyBy', 'CreatedBy', 'EndedAt', 'EndedBy', 'Outcome',
    'PreparedRecords', 'OrderId', 'HandedOverAt', 'PreparedConsumables', 'HandedOver', 'ClientServices', 'ServiceId', 'StartsOn', 'EndsOn',
    'SoftwareEntries', 'Version', 'Seats', 'LicenceKey', 'RemindDays', 'CheckEvery', 'CheckUnit', 'NextCheckOn', 'CheckedOn', 'CheckedBy', 'EndSeenFor', 'DeviceSoftware', 'SoftwareId', 'HasSoftware',
    'Seals', 'SealedAt', 'SealedBy', 'LookedAt', 'LookedBy', 'TouchedAt'];
/** Every table and column, for the translator. */
export const NAMES: ReadonlySet<string> = new Set([...ADDED, ...TABLES.flatMap((t) => [t.name, ...t.columns.map((c) => c.name)]), ...Object.entries(SEARCH_TABLES).flatMap(([name, columns]) => [name, ...columns])]);

export const MOST = 20, MOST_PAGED = 16;
/** The longest sleep for an answer. A statement of a request ends a second earlier, so that its own error comes back. */
const ANSWER_MS = 15_000, STATEMENT_MS = 14_000, IDLE_MS = 60_000;
/** A command hears of its statement every 10 s. */
const SILENT_MS = 30_000, PAGED_WAIT_MS = 10_000, END_MS = 2_000;

export interface PostgresOptions {
    readonly readOnly?: boolean;
    /** How long a statement waits for a lock of another connection. */
    readonly timeoutMs?: number;
    /** command: for one that may take minutes, such as a migration, in a process that serves nobody. */
    readonly limits?: Limits;
    /** The longest sleep for one answer, when that is less than usual. */
    readonly answerMs?: number;
    /** The moment (performance.now()) after which no answer is waited for any more. */
    readonly until?: number;
}
export interface PostgresDb extends Db {
    /** A statement in PostgreSQL's own words, which is not translated and not kept ready; without values also several of them. */
    own(text: string): Statement;
    /** Another timeoutMs, from the next statement on until close(). */
    waitAtMost(ms: number): void;
    /** withImmediate (db.ts) on PostgreSQL: writer.ts. */
    writeAlone<T>(body: () => T, retries: number): T;
    /** Whether the connection still stands, as far as the thread has noticed; nothing is asked and nothing waited for. */
    readonly stands: boolean;
}

interface Connection { readonly id: number; readonly group: Group; status: Status; settings: string; lent: boolean; open: boolean }
interface Waiting { readonly go: (db: PostgresDb) => void; readonly end: (error: Error) => void; readonly timer: NodeJS.Timeout; readonly options: PostgresOptions }

/** The bundle beside this one; in the sources the file itself. */
const WORKER = import.meta.url.endsWith('.ts') ? new URL('../../postgres/worker.ts', import.meta.url) : new URL('./postgres.mjs', import.meta.url);

const settingsFor = ({ timeoutMs = 2_000, limits = 'request' }: PostgresOptions): string => {
    // PostgreSQL takes no more than 2^31 - 1
    if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) throw new RangeError(`timeoutMs is ${timeoutMs}`);
    const [statement, idle] = limits === 'request' ? [STATEMENT_MS, IDLE_MS] : [0, 0];
    // 0 would be a wait without an end
    return `SET statement_timeout = ${statement}; SET idle_in_transaction_session_timeout = ${idle}; SET lock_timeout = ${Math.max(1, timeoutMs)}`;
};

export class Postgres {
    readonly place: PostgresPlace;
    /** Out of the sight of whoever prints this object. */
    readonly #password: string | null;
    private readonly file: URL;
    private readonly text: string;
    private readonly signal = new Int32Array(new SharedArrayBuffer(4));
    private worker: Worker | undefined;
    private port: MessagePort | undefined;
    private last = 0;
    private connections: Connection[] = [];
    private readonly waiting: Waiting[] = [];
    private paging = 0;
    private readonly inside = new AsyncLocalStorage<{ on: boolean }>();
    private ended = false;

    /** Nothing is opened before the first statement. worker: the file of the thread. */
    constructor(place: PostgresPlace, password: string | null, worker = WORKER) {
        this.place = place;
        this.#password = password;
        this.file = worker;
        this.text = placeText(place);
    }

    /** Lends a connection until close(). A transaction somebody forgot is rolled back there. */
    open(options: PostgresOptions = {}): PostgresDb {
        if (this.ended) throw new Lost('LOST', `${this.text}: this server uses it no more`);
        this.hear();
        // It can throw, and nothing is lent then
        const settings = settingsFor(options);
        const group: Group = options.readOnly ? 'reading' : 'writing', mine = this.connections.filter((c) => c.group === group);
        // The one given back last has the most statements ready
        let connection = mine.findLast((c) => !c.lent);
        if (connection === undefined) {
            if (mine.length >= MOST) throw new PostgresError('BUSY', `all ${MOST} ${group} connections to ${this.text} are in use`);
            connection = { id: ++this.last, group, status: 'I', settings: '', lent: false, open: true };
        } else this.connections.splice(this.connections.indexOf(connection), 1);
        connection.lent = true;
        this.connections.push(connection);
        return new Lent(this, connection, settings, options);
    }

    /**
     * Runs work on a reading connection, in which it may wait for something else between its reads. At most 16 at a time; the next ones
     * wait in their order for up to waitMs, then they get the busy error. Not for use inside of itself: it could wait for its own end.
     */
    async paged<T>(work: (db: PostgresDb) => Promise<T>, options: PostgresOptions = {}, waitMs = PAGED_WAIT_MS): Promise<T> {
        if (this.inside.getStore()?.on) throw new Error('A paged read inside a paged read could wait for itself');
        const db = await new Promise<PostgresDb>((go, end) => {
            const timer = setTimeout(() => {
                this.waiting.splice(this.waiting.findIndex((w) => w.timer === timer), 1);
                end(new PostgresError('BUSY', `no connection to ${this.text} was free within ${waitMs} ms`));
            }, waitMs);
            this.waiting.push({ go, end, timer, options: { ...options, readOnly: true } });
            this.next();
        });
        const here = { on: true };
        try {
            return await this.inside.run(here, () => work(db));
        } finally {
            here.on = false;
            this.paging--;
            try { db.close(); } finally { this.next(); }
        }
    }
    /** Lends to those that wait, as long as there is something to lend. */
    private next(): void {
        while (this.waiting.length > 0 && this.paging < MOST_PAGED && this.connections.filter((c) => c.group === 'reading' && c.lent).length < MOST) {
            const { go, end, timer, options } = this.waiting.shift()!;
            clearTimeout(timer);
            try {
                const db = this.open(options);
                this.paging++;
                go(db);
            } catch (error) { end(error as Error); }
        }
    }

    /**
     * Ends the thread and every connection at once, without a word to the database: whoever has one gets the error of a broken connection.
     * The next open() begins anew, or with forGood throws that error as well.
     */
    cut(forGood: boolean): void {
        this.ended = forGood;
        this.stop();
        this.next();
    }

    stands(connection: Connection): boolean {
        this.hear();
        return connection.open;
    }

    /** Ends every connection and the thread. */
    close(): void {
        for (const { end, timer } of this.waiting.splice(0)) { clearTimeout(timer); end(new Lost('LOST', `${this.text}: closed`)); }
        if (this.port !== undefined) try { this.ask({ do: 'end', id: ++this.last }, END_MS); } catch { /* it goes with the thread */ }
        this.stop();
    }

    /** Runs one statement on a lent connection. */
    run(connection: Connection, settings: string, statement: Pick<Run, 'text' | 'values' | 'keep' | 'bigInts'>, { limits = 'request', answerMs = limits === 'command' ? SILENT_MS : ANSWER_MS, until }: PostgresOptions): Extract<Answer, { tag: string }> {
        this.hear();
        if (!connection.open) throw new Lost('LOST', `${this.text}: the connection broke`);
        const changed = connection.settings === settings ? null : settings;
        let answer;
        try {
            answer = this.ask({ do: 'run', id: ++this.last, on: connection.id, group: connection.group, settings: changed, ...statement, limits }, until === undefined ? answerMs : Math.max(0, Math.min(answerMs, until - performance.now())));
        } catch (error) { this.drop(connection); throw error; }
        connection.status = answer.status;
        // After an error outside a transaction it could be the settings that were refused, so they go once more with the next statement
        connection.settings = 'fault' in answer && answer.status === 'I' && changed !== null ? '' : settings;
        if ('fault' in answer) {
            const { kind, code, text } = answer.fault;
            if (kind === 'statement') throw new PostgresError(code, text);
            this.drop(connection);
            throw kind === 'connect' ? new ConnectError(code, `${this.text} cannot be used: ${text}`) : new Lost(code, `${this.text}: ${text}`);
        }
        // PostgreSQL answers the COMMIT of a transaction in which a statement failed with a ROLLBACK, and says no more about it
        if (answer.tag === 'ROLLBACK' && /^\s*COMMIT\b/i.test(statement.text)) throw new PostgresError('25P02', 'nothing was saved, as a statement of the transaction had failed');
        return answer;
    }

    giveBack(connection: Connection): void {
        connection.lent = false;
        if (connection.status !== 'I') this.drop(connection);
        this.next();
    }
    private drop(connection: Connection): void {
        connection.open = false;
        connection.status = 'I';
        this.connections = this.connections.filter((c) => c !== connection);
        this.port?.postMessage({ do: 'drop', on: connection.id } satisfies Ask);
    }

    private start(): MessagePort {
        // It would only be noticed when the sleep for the first answer ends
        if (this.file.protocol === 'file:' && !existsSync(this.file)) throw new Lost('ENOENT', `${this.text} cannot be used: ${fileURLToPath(this.file)} is missing`);
        const { port1, port2 } = new MessageChannel(), start: Start = { port: port2, signal: this.signal };
        // An empty environment: a thread gets a copy of all of it otherwise, and pg reads settings of its own there
        const worker = new Worker(this.file, { workerData: start, transferList: [port2], env: {}, name: 'postgres' });
        const ended = (): void => { if (this.worker === worker) this.stop(); };
        worker.on('error', ended).on('exit', ended);
        // It keeps no process from ending
        worker.unref();
        port1.postMessage({ do: 'begin', place: this.place, password: this.#password } satisfies Ask);
        this.worker = worker;
        return this.port = port1;
    }
    /** Without the thread every connection is gone; the next statement starts another one. */
    private stop(): void {
        const { worker, port } = this;
        this.worker = this.port = undefined;
        for (const connection of this.connections) { connection.open = false; connection.status = 'I'; }
        this.connections = [];
        port?.close();
        void worker?.terminate();
    }

    /** What came while nobody waited, and the answer to id when it is there. One that comes too late is thrown away by its number. */
    private hear(id = -1): Extract<Answer, { id: number }> | 'alive' | undefined {
        let heard: ReturnType<Postgres['hear']>;
        while (this.port !== undefined) {
            const answer = (receiveMessageOnPort(this.port) as { message: Answer } | undefined)?.message;
            if (answer === undefined) break;
            if ('ended' in answer) this.stop();
            else if ('gone' in answer) { const connection = this.connections.find((c) => c.id === answer.gone); if (connection !== undefined) this.drop(connection); }
            else if ('alive' in answer) { if (answer.alive === id) heard = 'alive'; }
            else if (answer.id === id) return answer;
        }
        return heard;
    }
    private ask(ask: Extract<Ask, { id: number }>, patienceMs: number): Extract<Answer, { id: number }> {
        const port = this.port ?? this.start();
        port.postMessage(ask);
        for (let until = performance.now() + patienceMs; ;) {
            // Read before the look, so that an answer in between ends the sleep at once
            const seen = Atomics.load(this.signal, 0), left = until - performance.now(), heard = this.hear(ask.id);
            if (heard === 'alive') { until = performance.now() + patienceMs; continue; }
            if (heard !== undefined) return heard;
            if (this.port !== port) throw new Lost('LOST', `${this.text}: the thread that talks to it has ended`);
            if (left <= 0) throw new Lost('ETIMEDOUT', `${this.text} did not answer within ${patienceMs / 1000} s`);
            Atomics.wait(this.signal, 0, seen, left);
        }
    }
}

class Lent implements PostgresDb {
    private readonly pool: Postgres;
    private readonly connection: Connection;
    private settings: string;
    private readonly options: PostgresOptions;
    private closed = false;
    constructor(pool: Postgres, connection: Connection, settings: string, options: PostgresOptions) {
        this.pool = pool;
        this.connection = connection;
        this.settings = settings;
        this.options = options;
    }

    get isTransaction(): boolean { return !this.closed && this.connection.status !== 'I'; }
    location(): string { return placeText(this.pool.place); }
    get postgres(): PostgresDb { return this; }
    waitAtMost(ms: number): void { this.settings = settingsFor({ ...this.options, timeoutMs: ms }); }
    writeAlone<T>(body: () => T, retries: number): T { return write(this, (options) => this.pool.open(options), body, retries, this.options.until); }
    get stands(): boolean { return !this.closed && this.pool.stands(this.connection); }

    prepare(sql: string): Statement {
        this.isOpen();
        const translated = translate(sql, NAMES);
        return this.statement(translated.text, true, translated);
    }
    own(text: string): Statement {
        this.isOpen();
        return this.statement(text, false);
    }
    close(): void {
        this.isOpen();
        try { if (this.isTransaction) this.own('ROLLBACK').run(); } finally {
            this.closed = true;
            this.pool.giveBack(this.connection);
        }
    }

    private isOpen(): void { if (this.closed) throw new Error('database is not open'); }
    private statement(text: string, keep: boolean, translated?: Translated): Statement {
        let bigInts = false;
        const run = (given: readonly (Value | Named)[]): Extract<Answer, { tag: string }> => {
            this.isOpen();
            const values = translated === undefined ? given as readonly Value[] : bindValues<Value>(translated, given);
            return this.pool.run(this.connection, this.settings, { text, values: values.map(bound), keep, bigInts }, this.options);
        };
        const all = (...given: (Value | Named)[]): Row[] => {
            const { columns, rows } = run(given);
            return rows.map((row) => {
                const made = Object.create(null) as Row;
                for (let i = 0; i < columns.length; i++) made[columns[i]!] = row[i];
                return made;
            });
        };
        return {
            all, iterate: all, get: (...given: (Value | Named)[]) => all(...given)[0], run: (...given: (Value | Named)[]) => ({ changes: run(given).changes }),
            setReadBigInts: (enabled) => { bigInts = enabled; },
        };
    }
}

/** A value as PostgreSQL reads it from text; its type comes from the statement. The character 0 cannot be stored there. */
function bound(value: Value): string | null {
    if (value === null) return null;
    if (typeof value === 'string') return value.includes('\0') ? value.replaceAll('\0', '\uFFFD') : value;
    if (typeof value === 'number' || typeof value === 'bigint') return String(value);
    throw new TypeError(`A value of the type ${typeof value} cannot be stored`);
}
