// What a restore takes over from the data in use into the prepared backup (#65 step 11), as the last thing before the copy, so
// that nothing handed out meanwhile is missed. An error in one of these is a warning, never a stop: the data in use may be
// the damaged one, and the restore is more important.
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { all, int, run, scalar, withImmediate, type Db } from '../db/sqlite.ts';
import { certificateFit, certPath, readCertificate } from '../hosting/cert-file.ts';
import { httpsSettings } from '../hosting/settings.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import { setValue } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import type { Log } from './copy.ts';

/**
 * The settings that belong to files of this server, https.pfx and certs/, which no backup holds: with the password of an older
 * backup the certificate would not open, and the service would not start.
 */
export const SERVER_SETTINGS = ['https.enabled', 'https.mode', 'https.port', 'https.domain', 'https.cert.password',
    'https.letsencrypt.email', 'https.letsencrypt.tos'] as const;
const KEYS = SERVER_SETTINGS.map((key) => `'${key}'`).join(', ');

/**
 * The label of a location holds its id, so one printed after the backup was made must not open another location: new locations
 * go on after the highest id ever given, in the backup or in the data in use. newIds: the backup is older than the table and
 * has just been given new ids, so it takes those of the data in use by the names.
 */
function keepLocations(copy: Db, newIds: boolean): void {
    if (newIds) {
        run(copy, 'UPDATE main.Locations SET Id = -Id');
        run(copy, 'UPDATE main.Locations SET Id = (SELECT l.Id FROM live.Locations l WHERE l.Name = Locations.Name) '
            + 'WHERE Name IN (SELECT Name FROM live.Locations)');
        run(copy, "UPDATE main.Locations SET Id = (SELECT COALESCE(MAX(seq), 0) FROM live.sqlite_sequence WHERE name = 'Locations') - Id WHERE Id < 0");
    }
    const last = scalar(copy, `SELECT MAX(Id) FROM (
        SELECT seq AS Id FROM main.sqlite_sequence WHERE name = 'Locations'
        UNION ALL SELECT seq FROM live.sqlite_sequence WHERE name = 'Locations'
        UNION ALL SELECT MAX(Id) FROM main.Locations)`);
    run(copy, "DELETE FROM main.sqlite_sequence WHERE name = 'Locations'");
    if (typeof last === 'number') run(copy, "INSERT INTO main.sqlite_sequence (name, seq) VALUES ('Locations', ?)", int(last));
}

interface Template {
    readonly Id: number;
    readonly Prefix: string;
    readonly NextNumber: number;
}

/**
 * A number given after the backup was made may already be on a label: a template goes on from where the same one (same id or
 * same prefix, ignoring the case) has got to in the data in use.
 */
function keepNumbers(copy: Db): void {
    const templates = (from: string): Template[] => all(copy, `SELECT Id, Prefix, NextNumber FROM ${from}.NumberTemplates`) as unknown as Template[];
    const current = templates('live');
    for (const { Id, Prefix, NextNumber } of templates('main')) {
        const reached = Math.max(NextNumber, ...current.filter((t) => t.Id === Id || equalsIgnoreCase(t.Prefix, Prefix)).map((t) => t.NextNumber));
        if (reached > NextNumber) run(copy, 'UPDATE main.NumberTemplates SET NextNumber = ? WHERE Id = ?', int(reached), int(Id));
    }
}

/**
 * The rows of the data in use replace those of the backup, also a missing one; whether they did. A new server has none: then the
 * backup's stay.
 */
function keepServerSettings(copy: Db): boolean {
    const rows = all(copy, `SELECT Key, Value, UpdatedAt FROM live.AppSettings WHERE Key IN (${KEYS})`) as { Key: string; Value: string | null; UpdatedAt: string }[];
    if (rows.length === 0) return false;
    run(copy, `DELETE FROM main.AppSettings WHERE Key IN (${KEYS})`);
    for (const { Key, Value, UpdatedAt } of rows) run(copy, 'INSERT INTO main.AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', Key, Value, UpdatedAt);
    return true;
}

/**
 * Whatever happened before: with a certificate file the password does not open, the service would not start, so HTTPS goes off.
 * own: the settings are those this server already uses with this file. Then only a password that is wrong for sure counts, as
 * the server can open forms of the file that cannot be read here (cert-file.ts).
 */
function checkCertificate(copy: Db, live: string, own: boolean, log: Log): void {
    const { enabled, mode, certPassword } = httpsSettings(copy);
    const folder = dirname(live);
    if (!enabled || mode !== 'manual' || !existsSync(certPath(folder))) return;
    const fit = certificateFit(readCertificate(folder)!, certPassword);
    if (fit === 'fits' || (own && fit !== 'wrong password')) return;
    withImmediate(copy, () => setValue(copy, 'https.enabled', 'false'));
    log('warn', 'the restored settings do not open the certificate of this server: HTTPS is off', { event: 'restore-https-off', reason: fit });
}

/** All of it, on the prepared backup; each step whole or not at all. */
export function keepFromLive(copy: Db, live: string, newLocations: boolean, log: Log): void {
    const step = (what: string, body: () => void): void => {
        try {
            body();
        } catch (error) {
            log('warn', `the restore could not take over ${what} from the data in use`, { event: 'restore-keep', error: errorText(error) });
        }
    };
    let own = false;
    step('anything', () => {
        run(copy, 'ATTACH DATABASE ? AS live', `${pathToFileURL(live).href}?mode=ro`);
        try {
            step('the numbers of the locations', () => withImmediate(copy, () => keepLocations(copy, newLocations)));
            step('the number templates', () => withImmediate(copy, () => keepNumbers(copy)));
            step('the HTTPS settings', () => void (own = withImmediate(copy, () => keepServerSettings(copy))));
        } finally {
            run(copy, 'DETACH DATABASE live');
        }
    });
    step('a certificate that fits', () => checkCertificate(copy, live, own, log));
}
