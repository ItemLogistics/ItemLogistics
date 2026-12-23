// Helpers of the notification tests (notify-*.test.ts): a database of this release with settings, endpoints and
// notifications written directly, local receivers that answer as a test asks, and a sender on a clock the test moves.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { int } from '../src/db/sqlite.ts';
import { createSender, type NotifyContext, type Sender } from '../src/notify/sender.ts';
import { PATIENT_MS } from './helpers.ts';
import { clock, NOW, signinDb } from './signin-helpers.ts';

export { NOW } from './signin-helpers.ts';
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;

type Value = string | number | bigint | null;
const bind = (values: Value[]): (string | bigint | null)[] => values.map((v) => (typeof v === 'number' ? int(v) : v));

/** A database file of this release (current.sql, WAL unless told otherwise, the accounts of the sign-in tests). */
export const notifyDb = (t: { after(fn: () => void): void }, options: { wal?: boolean } = {}): string => signinDb(t, options);

// The tests' own connections wait for a lock as the app's do: a server under test writes every few milliseconds.
const open = (file: string): DatabaseSync => new DatabaseSync(file, { timeout: 5_000 });

/** Waits until done() holds, which has to come (a fixed pause is too short on a busy machine); an error when it did not within ms. */
export async function until(done: () => boolean, ms = PATIENT_MS): Promise<void> {
    for (const end = performance.now() + ms; !done(); await new Promise((r) => setTimeout(r, 20)))
        if (performance.now() >= end) throw new Error(`not within ${ms} ms: ${String(done)}`);
}

export function sql(file: string, statement: string, ...values: Value[]): void {
    const db = open(file);
    try {
        db.prepare(statement).run(...bind(values));
    } finally {
        db.close();
    }
}

export function rows(file: string, statement: string, ...values: Value[]): Record<string, unknown>[] {
    const db = open(file);
    try {
        return db.prepare(statement).all(...bind(values)).map((r) => ({ ...r }));
    } finally {
        db.close();
    }
}

export function setting(file: string, key: string, value: string | null): void {
    sql(file, `INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')
        ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`, key, value);
}

/** ntfy on, with a topic on the server given, every switch on (or those listed). */
export function ntfyOn(file: string, server: string, options: { token?: string | null; topic?: string; on?: string[] } = {}): void {
    setting(file, 'ntfy.server', server);
    setting(file, 'ntfy.topic', options.topic ?? 'secret-topic-4711');
    setting(file, 'ntfy.token', options.token === undefined ? 'tk_secret_token' : options.token);
    for (const name of ['checkout', 'checkin', 'lost', 'lowstock', 'login'])
        setting(file, `ntfy.notify.${name}`, (options.on ?? [name]).includes(name) ? 'true' : 'false');
}

/** The webhooks module on, and an endpoint; its id. */
export function addEndpoint(file: string, url: string, options: { events?: string; secret?: string | null; enabled?: boolean } = {}): number {
    setting(file, 'module.webhooks.enabled', 'true');
    sql(file, `INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt) VALUES (?, ?, ?, ?, '2026-01-01 00:00:00')`,
        url, options.events ?? 'all', options.secret === undefined ? 'hook-secret-0815' : options.secret, options.enabled === false ? 0 : 1);
    return Number(rows(file, 'SELECT max(Id) AS id FROM WebhookEndpoints')[0]!['id']);
}

/** A row of Notifications as a release with .NET wrote it (Source dotnet); its id. */
export function notify(file: string, kind: string, name: string, payload: unknown, createdAt = NOW): number {
    sql(file, "INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt) VALUES (?, ?, ?, 'dotnet', ?)", kind, name,
        typeof payload === 'string' ? payload : JSON.stringify(payload), createdAt);
    return Number(rows(file, 'SELECT max(Id) AS id FROM Notifications')[0]!['id']);
}

export const deliveries = (file: string): Record<string, unknown>[] => rows(file, 'SELECT * FROM NotificationDeliveries ORDER BY Id');
export const fact = (file: string, key: string): string | undefined =>
    rows(file, 'SELECT Value FROM NodeState WHERE Key = ?', key)[0]?.['Value'] as string | undefined;

export interface Received {
    readonly method: string;
    readonly path: string;
    readonly headers: IncomingHttpHeaders;
    readonly body: string;
}

/** What a receiver answers: a status (default 200), headers, a body; hang: never answers. */
export interface Reply {
    readonly status?: number;
    readonly headers?: Record<string, string>;
    readonly body?: string;
    readonly hang?: boolean;
}

export interface Receiver {
    readonly base: string;
    readonly port: number;
    readonly got: Received[];
    /** The answers to give, in order; once used up, 200. */
    replies: Reply[];
    close(): Promise<void>;
}

export async function receiver(t: { after(fn: () => Promise<void> | void): void }, replies: Reply[] = []): Promise<Receiver> {
    const got: Received[] = [];
    const state = { replies };
    const server: Server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
            got.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
            const reply = state.replies.shift() ?? {};
            if (reply.hang) return;
            res.writeHead(reply.status ?? 200, reply.headers ?? {}).end(reply.body ?? '');
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const close = (): Promise<void> => new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
    });
    t.after(close);
    return {
        base: `http://127.0.0.1:${port}`, port, got, close,
        get replies() {
            return state.replies;
        },
        set replies(value) {
            state.replies = value;
        },
    };
}

export interface LogLine {
    readonly level: string;
    readonly msg: string;
    readonly [field: string]: unknown;
}

export interface Harness {
    readonly ctx: NotifyContext;
    readonly sender: Sender;
    readonly lines: LogLine[];
    readonly clock: ReturnType<typeof clock>;
    /** One tick, then every send it started is done and its result written. */
    run(): Promise<void>;
}

/** A sender on the file with a clock the test moves; no timers: the test ticks. */
export function harness(t: { after(fn: () => void): void }, file: string, options: { second?: number } = {}): Harness {
    const time = clock();
    const lines: LogLine[] = [];
    const ctx: NotifyContext = {
        file, second: options.second ?? SECOND, outbound: 'loopback', now: time.now,
        log: (level, msg, fields = {}) => void lines.push({ level, msg, ...fields }),
    };
    const sender = createSender(ctx, { tick: false });
    t.after(() => sender.stop());
    return {
        ctx, sender, lines, clock: time,
        run: async () => {
            sender.tick();
            await sender.idle();
        },
    };
}
