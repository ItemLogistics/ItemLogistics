// One server for one database (#50). Two would both send the notifications and both cut the history, so a server holds a lock on a
// connection of its own from before `migrate` until it ends. PostgreSQL gives it back by itself when that connection ends, also when the
// server was killed; when its computer or the network went away, that takes about 25 seconds (postgres/worker.ts). While the server runs, the state of
// this connection says whether the database is there (front/health.ts), and when it breaks the server ends (front/stop.ts), as another one
// could have the lock from then on. Commands that write beside a server, such as `migrate`, only take the lock of a write (writer.ts);
// what must not run beside one tries to get this lock (put-back.ts).
import type { Postgres, PostgresDb } from './client.ts';

/** The number of the lock, the same in every version: servers of two versions can be at one database during an update. */
export const SERVER_LOCK = 5_016_042_121;

/** A database can end connections that say nothing for a while: this one may be silent for as long as it likes. */
export const mayBeSilent = (db: PostgresDb): void =>
    void db.own("SELECT set_config('idle_session_timeout', '0', false) WHERE current_setting('idle_session_timeout', true) IS NOT NULL").all();

let own: ServerLock | null = null;
/** Whether the server of this process still holds its lock; null: there is none that took it. */
export const holdsDatabase = (): boolean | null => (own === null ? null : own.stands);

export class ServerLock {
    private readonly server: Postgres;
    private readonly answerMs: number;
    private db: PostgresDb | null = null;

    /** answerMs: how long it may sleep for an answer. */
    constructor(server: Postgres, answerMs = 5_000) {
        this.server = server;
        this.answerMs = answerMs;
    }

    /** Asks for the lock without waiting for it; false: another server has it. Throws when the database cannot be reached. */
    take(): boolean {
        if (this.db !== null && !this.db.stands) this.db = null;
        if (this.db === null) {
            this.db = this.server.open({ answerMs: this.answerMs });
            mayBeSilent(this.db);
        }
        if (this.db.own(`SELECT pg_try_advisory_lock(${SERVER_LOCK}) AS "Mine"`).get()!['Mine'] !== 1) return false;
        own = this;
        return true;
    }

    get stands(): boolean { return this.db !== null && this.db.stands; }
}
