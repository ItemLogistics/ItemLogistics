// The rows of AppSettings, read and written as the .NET app's SettingsService and ModuleSwitch did (#65 steps 6 and 7):
// on the caller's connection, each time, so a change of the Settings page counts at once and Node caches nothing.
import { efDate, get, run, type Db } from '../db/sqlite.ts';

/** AppSettings.Value of a key: undefined without the row, null for a row whose value is NULL. */
export function setting(db: Db, key: string): string | null | undefined {
    const row = get(db, 'SELECT Value FROM AppSettings WHERE Key = ?', key);
    return row === undefined ? undefined : (row['Value'] as string | null);
}

/** ModuleSwitch.IsOn of module.<key>.enabled: a module that is off by default is on only with "true". */
export function moduleOn(db: Db, key: string, enabledByDefault = false): boolean {
    const stored = setting(db, `module.${key}.enabled`);
    return enabledByDefault ? stored !== 'false' : stored === 'true';
}

/** A switch that is on by default (InternetSwitches, ModuleSwitch): on unless its value is exactly "false". */
export const switchOn = (db: Db, key: string): boolean => setting(db, key) !== 'false';

/**
 * Writes a value as SettingsService.SetAsync writes it through EF: the row's Value and UpdatedAt changed (EF's date text), or
 * the row added. null keeps the row, its Value NULL: read as if nothing was set. Called inside the caller's BEGIN IMMEDIATE.
 * Two statements, as an INSERT ... ON CONFLICT DO UPDATE takes a number of the table for a row that is there already.
 */
export function setValue(db: Db, key: string, value: string | null, now: Date = new Date()): void {
    const at = efDate(now);
    if (run(db, 'UPDATE AppSettings SET Value = ?, UpdatedAt = ? WHERE Key = ?', value, at, key) > 0) return;
    run(db, 'INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', key, value, at);
}

/** Writes a switch, "true" or "false", as setValue. */
export const setSwitch = (db: Db, key: string, on: boolean, now: Date = new Date()): void => setValue(db, key, on ? 'true' : 'false', now);

/** Takes the row away: for a key that belongs to something deleted (email.off.<id> of a user). A setting is cleared with null. */
export function deleteSetting(db: Db, key: string): void {
    run(db, 'DELETE FROM AppSettings WHERE Key = ?', key);
}
