// What the server (client.ts) and the thread that talks to PostgreSQL (server/src/postgres/worker.ts) say to each other.
import type { MessagePort } from 'node:worker_threads';
import type { PostgresPlace } from '../place.ts';

/** What the thread gets as it starts. signal: one number, raised and notified after each answer, as the server sleeps on it. */
export interface Start { readonly port: MessagePort; readonly signal: Int32Array<SharedArrayBuffer> }

/** Reading connections see one state of the data in a transaction, and can change nothing. */
export type Group = 'reading' | 'writing';
/** request: a statement ends after 14 s; command: it may take as long as it needs. */
export type Limits = 'request' | 'command';

export interface Run {
    readonly do: 'run';
    readonly id: number;
    /** A connection, by a number that is never used again; it is opened with its first statement. */
    readonly on: number;
    readonly group: Group;
    /** SET statements that go before this one. */
    readonly settings: string | null;
    readonly text: string;
    readonly values: readonly (string | null)[];
    /** Whether the statement is kept ready on the server for the next time. */
    readonly keep: boolean;
    readonly bigInts: boolean;
    readonly limits: Limits;
}
export type Ask =
    | { readonly do: 'begin'; readonly place: PostgresPlace; readonly password: string | null }
    | Run
    | { readonly do: 'drop'; readonly on: number }
    | { readonly do: 'end'; readonly id: number };

/** I: outside a transaction, T: in one, E: in one in which a statement has failed. */
export type Status = 'I' | 'T' | 'E';
/** connect: the connection could not be opened; lost: it broke; statement: PostgreSQL refused the statement. */
export interface Fault { readonly kind: 'connect' | 'lost' | 'statement'; readonly code: string; readonly text: string }

export type Answer =
    | { readonly id: number; readonly columns: readonly string[]; readonly rows: readonly (readonly unknown[])[]; readonly changes: number; readonly tag: string; readonly status: Status }
    | { readonly id: number; readonly fault: Fault; readonly status: Status }
    /** A long statement goes on. */
    | { readonly alive: number }
    /** A connection broke while nobody used it. */
    | { readonly gone: number }
    /** The thread cannot go on. */
    | { readonly ended: string };
