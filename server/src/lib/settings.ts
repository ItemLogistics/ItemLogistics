// The rows of AppSettings, read and written as the .NET app's SettingsService and ModuleSwitch did (#65 steps 6 and 7):
// on the caller's connection, each time, so a change of the Settings page counts at once and Node caches nothing.
// A page asks for some thirty of them. With PostgreSQL each would be a way there and back, so there a connection that only reads gets all
// of them with the first one (settingsTogether).
import { all, efDate, get, run, type Db } from '../db/db.ts';

/** What the connections of settingsTogether have read; null: nothing yet. */
const together = new WeakMap<Db, Map<string, string | null> | null>();
/**
 * With PostgreSQL, setting() reads all settings at once on this connection, and asks no more until it is closed. For a connection that only reads, or a
 * write that changes no setting but with the functions of this file. With SQLite, where a statement costs next to nothing, nothing changes.
 */
export function settingsTogether(db: Db): void {
    if (db.postgres !== undefined) together.set(db, null);
}

/** AppSettings.Value of a key: undefined without the row, null for a row whose value is NULL. */
export function setting(db: Db, key: string): string | null | undefined {
    let known = together.get(db);
    if (known === null) {
        known = new Map(all(db, 'SELECT Key, Value FROM AppSettings -- any order').map((row) => [String(row['Key']), row['Value'] as string | null]));
        together.set(db, known);
    }
    if (known !== undefined) return known.get(key);
    const row = get(db, 'SELECT Value FROM AppSettings WHERE Key = ?', key);
    return row === undefined ? undefined : (row['Value'] as string | null);
}

/** A switch that is on by default (InternetSwitches): on unless its value is exactly "false". That of a module is read by modules/registry.ts. */
export const switchOn = (db: Db, key: string): boolean => setting(db, key) !== 'false';

/**
 * Writes a value as SettingsService.SetAsync writes it through EF: the row's Value and UpdatedAt changed (EF's date text), or
 * the row added. null keeps the row, its Value NULL: read as if nothing was set, but a module is then off, whatever its default
 * (modules/registry.ts). Called inside the caller's BEGIN IMMEDIATE.
 * Two statements, as an INSERT ... ON CONFLICT DO UPDATE takes a number of the table for a row that is there already.
 */
export function setValue(db: Db, key: string, value: string | null, now: Date = new Date()): void {
    const at = efDate(now);
    together.delete(db);
    if (run(db, 'UPDATE AppSettings SET Value = ?, UpdatedAt = ? WHERE Key = ?', value, at, key) > 0) return;
    run(db, 'INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', key, value, at);
}

/** Writes a switch, "true" or "false", as setValue. */
export const setSwitch = (db: Db, key: string, on: boolean, now: Date = new Date()): void => setValue(db, key, on ? 'true' : 'false', now);

/** Takes the row away: for a key that belongs to something deleted (email.off.<id> of a user). A setting is cleared with null. */
export function deleteSetting(db: Db, key: string): void {
    together.delete(db);
    run(db, 'DELETE FROM AppSettings WHERE Key = ?', key);
}
