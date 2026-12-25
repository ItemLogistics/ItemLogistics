// The failed sign-ins in the audit history (#236): "SignInFailed" about the account when the name typed is one, else about an
// "unknown name" without the text, as people type passwords into the name field too. No address of the network is stored.
//
// So that an attack cannot fill the disk, an hour gets at most 100 entries. The tries after them, and those the brake refused, for
// which nothing is read or written (brake.ts), are counted, and one entry at the end of the hour, or of the server, has their number.
// The answer of a try waits for its entry, the same for a known and an unknown name, at most a second, and is never another one.
import { event, switchedOn, type About } from '../audit/events.ts';
import { SERVER, type Who } from '../audit/who.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Log } from './store.ts';

const ACTION = 'SignInFailed';
/** What such an entry is about when there is no such account; translated where it is shown (modules/texts/stored.ts). */
export const UNKNOWN_NAME = 'unknown name';
const PER_HOUR = 100;
const HOUR_MS = 3_600_000;
const WAIT_MS = 1_000;

export class SignInFailures {
    private readonly log: Log;
    private readonly hourMs: number;
    private db: DbAccess | null = null;
    /** Whether the last try found the module on: without it nothing is counted */
    private on = false;
    private written = 0;
    private more = 0;
    private hour: NodeJS.Timeout | undefined;

    constructor(log: Log, hourMs = HOUR_MS) {
        [this.log, this.hourMs] = [log, hourMs];
    }

    /** A try with a wrong name or password. */
    async failed(db: DbAccess, who: Who, account: { readonly Id: number; readonly Username: string } | undefined): Promise<void> {
        this.db = db;
        if (this.written >= PER_HOUR) return this.count();
        const about: About = account === undefined ? { type: 'User', id: null, name: UNKNOWN_NAME } : { type: 'User', id: account.Id, name: account.Username };
        try {
            this.on = db.read(switchedOn);
            if (!this.on) return;
            // Counted before the wait, as many tries come at once
            this.written++;
            await event(db, who, { action: ACTION, about }, { deadlineMs: WAIT_MS }).catch((error: unknown) => {
                this.written--;
                throw error;
            });
            this.begin();
        } catch (error) {
            if (this.on) this.count();
            this.warn(error);
        }
    }

    /** A try the brake refused: only a number, as such a try costs no look at the database. */
    refused(): void {
        if (this.on) this.count();
    }

    /** The end of the hour: writes the number of the tries without an entry of their own, and begins to count anew. */
    async end(): Promise<void> {
        clearTimeout(this.hour);
        this.hour = undefined;
        const { db, more } = this;
        this.written = this.more = 0;
        if (db === null || more === 0) return;
        try {
            await event(db, SERVER, { action: ACTION, about: { type: 'User', id: null }, values: { more } });
        } catch (error) {
            this.more += more;
            this.begin();
            this.warn(error);
        }
    }

    private count(): void {
        this.more++;
        this.begin();
    }
    private begin(): void {
        if (this.hour !== undefined) return;
        this.hour = setTimeout(() => void this.end(), this.hourMs);
        this.hour.unref();
    }
    private warn(error: unknown): void {
        this.log('warn', 'a failed sign-in is not in the audit history', { event: 'audit-event', action: ACTION, error: errorText(error) });
    }
}
