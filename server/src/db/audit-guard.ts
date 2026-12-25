// A trigger that lets the audit history (#236) only be added to was missing or changed, and the migrator has made it again. It
// cannot write an entry (nothing in src/db knows the history), so it leaves a fact in NodeState, in the transaction of the repair, and
// the server makes the entry HistoryUnprotected of it (audit/head-note.ts).
import { efDate, run, type Db } from './sqlite.ts';

export const REPAIRED_KEY = 'audit.triggers-repaired';

export interface Repaired {
    readonly at: string;
    readonly triggers: readonly string[];
}

export function noteRepaired(db: Db, triggers: readonly string[]): void {
    const fact: Repaired = { at: efDate(), triggers };
    run(db, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value', REPAIRED_KEY, JSON.stringify(fact));
}

/** An uploaded backup is another matter: what it says of its own triggers is about its past, or made up. */
export const forgetRepaired = (db: Db): void => void run(db, 'DELETE FROM NodeState WHERE Key = ?', REPAIRED_KEY);

/** What the fact says; a text that is none of ours says nothing more than that it is there. */
export function readRepaired(value: unknown): Repaired {
    try {
        const { at, triggers } = JSON.parse(String(value)) as Partial<Repaired>;
        if (typeof at === 'string' && Array.isArray(triggers)) return { at, triggers: triggers.map(String) };
    } catch {
        // Said below
    }
    return { at: '', triggers: [] };
}
