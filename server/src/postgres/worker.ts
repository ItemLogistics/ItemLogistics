// The thread that talks to PostgreSQL (#50), and the only file that uses the package pg. It is a bundle of its own, node/postgres.mjs, which
// a server with SQLite never loads. The server sends one statement and sleeps until its answer is there (db/postgres/client.ts), so
// everything here has an end. Neither the password nor a value of a statement goes into the text of an error.
import { Socket } from 'node:net';
import { workerData } from 'node:worker_threads';
import pg, { type Client, type Result } from 'pg';
import type { Answer, Ask, Fault, Group, Run, Start, Status } from '../db/postgres/messages.ts';
import { PASSWORD, type PostgresPlace } from '../db/place.ts';

const CONNECT_MS = 10_000, ALIVE_MS = 10_000;
/** So many statements stay ready on a connection. */
const KEPT = 500;

interface Connection { readonly client: Client; readonly socket: Socket; readonly names: Map<string, string>; made: number; open: boolean; busy: boolean }

const { port, signal } = workerData as Start;
const connections = new Map<number, Promise<Connection>>();
let place: PostgresPlace, password: string | null = null;

function say(answer: Answer): void {
    port.postMessage(answer);
    Atomics.add(signal, 0, 1);
    Atomics.notify(signal, 0);
}

/**
 * What every statement of a connection relies on. A server whose client is gone ends the statement after 10 s, and notices a dead
 * computer after 25 s instead of 2 hours; only Linux can look for the first, and only from version 14 on. An older server is refused with
 * its version (db/postgres/migrate.ts), and for that the connection has to open.
 */
const settingsOf = (group: Group): string => {
    const settings = {
        default_transaction_read_only: group === 'reading' ? 'on' : 'off', default_transaction_isolation: group === 'reading' ? 'repeatable read' : 'read committed',
        standard_conforming_strings: 'on', jit: 'off', tcp_keepalives_idle: '10', tcp_keepalives_interval: '5', tcp_keepalives_count: '3', tcp_user_timeout: '30000',
    };
    return `${Object.entries(settings).map(([name, value]) => `SET ${name} = '${value}'`).join('; ')}; `
        + "SELECT set_config('client_connection_check_interval', '10000', false) WHERE version() LIKE '%linux%' AND current_setting('client_connection_check_interval', true) IS NOT NULL";
};

async function connect(on: number, group: Group): Promise<Connection> {
    const socket = new Socket(), { host, port: number, database, user, tls } = place;
    const client = new pg.Client({
        // A function, as pg looks for a file of the account with passwords when there is none
        host, port: number, database, user, password: () => password ?? '',
        // Checked against the CAs of this Node, with --use-system-ca also those of the system
        ssl: tls === 'off' ? false : { rejectUnauthorized: tls === 'verify' },
        stream: () => socket, connectionTimeoutMillis: CONNECT_MS, application_name: 'ItemLogistics', client_encoding: 'UTF8', types: { getTypeParser: () => (text) => text },
    });
    const connection: Connection = { client, socket, names: new Map(), made: 0, open: true, busy: true };
    const ended = (): void => {
        if (!connection.open) return;
        connection.open = false;
        socket.destroy();
        connections.delete(on);
        // Whoever waits for an answer gets it from there
        if (!connection.busy) say({ gone: on });
    };
    client.on('error', ended).on('end', ended);
    socket.once('connect', () => socket.setKeepAlive(true, 10_000, 5_000, 3));
    try {
        await client.connect();
        await client.query({ text: settingsOf(group), rowMode: 'array' });
        return connection;
    } catch (error) {
        connection.open = false;
        socket.destroy();
        connections.delete(on);
        throw new Unconnected(error);
    }
}

const REASONS: Readonly<Record<string, string>> = {
    '28P01': 'it does not take this account with this password', '28000': 'it does not let this account in from here (pg_hba.conf)', '3D000': 'it has no such database',
    '42501': 'this account may not use the database', '53300': 'it has no connection left', '57P03': 'it is starting or stopping',
    ECONNREFUSED: 'nothing answers there', ENOENT: 'nothing answers there', EACCES: 'this account may not open the socket', ENOTFOUND: 'there is no computer with this name',
    EAI_AGAIN: 'the name of the computer cannot be looked up', ETIMEDOUT: 'it does not answer', EHOSTUNREACH: 'there is no way to this computer', ENETUNREACH: 'there is no way to this computer',
    ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for another name',
};

class Unconnected extends Error {
    readonly fault: Fault;
    constructor(cause: unknown) {
        super('');
        const { code = '', message = '' } = cause as { code?: string; message?: string };
        const [kind, text] = message.includes('support SSL') ? ['NO_TLS', 'it has no TLS']
            : /password must be a/.test(message) ? ['NO_PASSWORD', `it wants a password, and ${PASSWORD} is not set`]
            : message === 'timeout expired' ? ['ETIMEDOUT', REASONS['ETIMEDOUT']!]
            : [code, REASONS[code] ?? (/CERT|SIGNED|UNABLE_TO_/.test(code) ? `its certificate is not trusted (${code})` : `the connection failed (${code || 'no reason given'})`)];
        this.fault = { kind: 'connect', code: kind!, text: text! };
    }
}

const INT8 = 20, INT2 = 21, INT4 = 23, NUMERIC = 1700, BOOL = 16;
class TooLarge extends Error {}

/** As node:sqlite gives a value: whole numbers as numbers, true and false as 1 and 0, everything else as text. */
function read(text: string | null, type: number, bigInts: boolean): unknown {
    if (text === null) return null;
    if (type === BOOL) return bigInts ? BigInt(text === 't') : Number(text === 't');
    if (![INT8, INT2, INT4, NUMERIC].includes(type)) return text;
    if (bigInts && /^-?\d+$/.test(text)) return BigInt(text);
    const number = Number(text);
    if (Math.abs(number) > Number.MAX_SAFE_INTEGER) throw new TooLarge('a number beyond 2^53');
    return number;
}

/** The name the statement has on the server, which reads it once for each connection. */
async function nameOf(connection: Connection, text: string): Promise<string> {
    const { names, client } = connection;
    let name = names.get(text);
    if (name !== undefined) names.delete(text); else name = `s${++connection.made}`;
    names.set(text, name);
    // After an error in a transaction PostgreSQL takes nothing but its end
    if (names.size > KEPT && client.getTransactionStatus() !== 'E') {
        const [oldest, old] = names.entries().next().value!;
        names.delete(oldest);
        if (old in client.connection.parsedStatements) {
            await client.query({ text: `DEALLOCATE ${old}`, rowMode: 'array' });
            delete client.connection.parsedStatements[old];
        }
    }
    return name;
}

const CHANGES = new Set(['INSERT', 'UPDATE', 'DELETE', 'MERGE']);

/** pg tells of an error as soon as it arrives. What became of the transaction stands in the message after it, which may come by itself. */
async function settled({ client, socket }: Connection): Promise<void> {
    if (client.readyForQuery || socket.destroyed) return;
    await new Promise<void>((go) => {
        const done = (): void => {
            client.connection.off('readyForQuery', done);
            socket.off('close', done);
            go();
        };
        client.connection.on('readyForQuery', done);
        socket.on('close', done);
    });
}

async function run(ask: Run): Promise<void> {
    const { id, on, text, values, bigInts } = ask;
    // The server waits on for a long statement as long as it hears of it
    const alive = ask.limits === 'command' ? setInterval(() => say({ alive: id }), ALIVE_MS) : undefined;
    let connection: Connection | undefined;
    const status = (): Status => connection?.client.getTransactionStatus() ?? 'I';
    try {
        if (!connections.has(on)) connections.set(on, connect(on, ask.group));
        connection = await connections.get(on)!;
        connection.busy = true;
        const { client } = connection;
        if (ask.settings !== null) await client.query({ text: ask.settings, rowMode: 'array' });
        const found = await client.query({ text, rowMode: 'array', ...(ask.keep ? { name: await nameOf(connection, text), values: [...values] } : values.length > 0 ? { values: [...values] } : {}) });
        const result = Array.isArray(found) ? found.at(-1)! : found, tag = result.command ?? '';
        connection.busy = false;
        say({ id, columns: result.fields.map((f) => f.name), rows: rowsOf(result, bigInts), changes: CHANGES.has(tag) ? result.rowCount ?? 0 : 0, tag, status: status() });
    } catch (error) {
        if (connection !== undefined) {
            await settled(connection);
            connection.busy = false;
        }
        say({ id, fault: faultOf(error, connection?.open ?? false), status: status() });
    } finally {
        clearInterval(alive);
    }
}
const rowsOf = ({ rows, fields }: Result, bigInts: boolean): unknown[][] => rows.map((row) => row.map((cell, i) => read(cell, fields[i]!.dataTypeID, bigInts)));

function faultOf(error: unknown, open: boolean): Fault {
    if (error instanceof Unconnected) return error.fault;
    if (error instanceof TooLarge) return { kind: 'statement', code: 'ERR_OUT_OF_RANGE', text: `${error.message}: read it as bigint` };
    const { code = '', message = '', severity } = error as { code?: string; message?: string; severity?: string };
    if (!open || severity === 'FATAL' || severity === undefined) return { kind: 'lost', code: code || 'LOST', text: 'the connection broke' };
    // The errors of class 22 have the value in their text
    return { kind: 'statement', code, text: code.startsWith('22') ? 'a value does not fit where it is used' : message };
}

async function drop(on: number): Promise<void> {
    const connection = await connections.get(on)?.catch(() => undefined);
    connections.delete(on);
    if (connection === undefined) return;
    connection.open = false;
    connection.socket.destroy();
}

port.on('message', (ask: Ask) => {
    if (ask.do === 'begin') ({ place, password } = ask);
    else if (ask.do === 'run') void run(ask);
    else if (ask.do === 'drop') void drop(ask.on);
    else void Promise.allSettled([...connections.values()].map(async (c) => { const connection = await c; connection.open = false; await connection.client.end(); }))
        .then(() => say({ id: ask.id, columns: [], rows: [], changes: 0, tag: 'END', status: 'I' }));
});
process.on('uncaughtException', (error) => { say({ ended: (error as { code?: string }).code ?? error.name }); process.exit(1); });
