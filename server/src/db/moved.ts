// The marks of a move from a SQLite file to PostgreSQL (#50, postgres/move.ts), in NodeState. Two databases cannot be saved in one step, so each
// says what it knows of the move, by the number of the move:
//   database.moving      in the file: everything is copied and compared, and the COMMIT of PostgreSQL comes next
//   database.moved-from  in PostgreSQL, in the transaction with the rows: this is the data of that file
//   database.moved-to    in the file: PostgreSQL has it, and nobody works in this file any more
// A move that was stopped between the two COMMITs is over when PostgreSQL has the number that the file is moving with, else it never was. So
// the start (place-note.ts settleMove) and the next `database move` know which of the two holds the data. Imports nothing of PostgreSQL.
import { get, run, type Db } from './db.ts';

export interface Move {
    /** The number of the move, made anew for each. */
    readonly id: string;
    /** The other side, as placeText gives it. */
    readonly place: string;
    /** In UTC */
    readonly at: string;
}

const KEYS = { moving: 'database.moving', to: 'database.moved-to', from: 'database.moved-from' } as const;
export type Mark = keyof typeof KEYS;
export const MOVE_KEYS: ReadonlySet<string> = new Set(Object.values(KEYS));

function parsed(value: string): Partial<Record<keyof Move, unknown>> {
    try { return (JSON.parse(value) ?? {}) as ReturnType<typeof parsed>; } catch { return {}; }
}
/** The mark in a database with our tables; null without one. One that cannot be read is one all the same, and fits no other. */
export function readMove(db: Db, mark: Mark): Move | null {
    const row = get(db, 'SELECT Value FROM NodeState WHERE Key = ?', KEYS[mark]);
    if (row === undefined) return null;
    const said = parsed(String(row['Value'])), text = (name: keyof Move, other: string): string => (typeof said[name] === 'string' ? said[name] : other);
    return { id: text('id', `unreadable ${mark}`), place: text('place', 'another database'), at: text('at', 'a day that cannot be read') };
}

/** Writes the mark, in the caller's transaction. */
export const markMove = (db: Db, mark: Mark, { id, place, at }: Move): void => void run(db, `INSERT INTO NodeState (Key, Value) VALUES (?, ?)
    ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value`, KEYS[mark], JSON.stringify({ id, place, at }));
export const dropMark = (db: Db, mark: Mark): void => void run(db, 'DELETE FROM NodeState WHERE Key = ?', KEYS[mark]);

/** The end of a move in the file, in the caller's transaction. */
export function endMove(file: Db, move: Move): void {
    markMove(file, 'to', move);
    dropMark(file, 'moving');
}

/** A backup that is restored is the data of this server from now on, whatever became of the database it was made of. */
export function forgetMoves(db: Db): void {
    for (const mark of Object.keys(KEYS) as Mark[]) dropMark(db, mark);
}
