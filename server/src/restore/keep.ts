// What a restore takes over from the data in use into the prepared backup (#65 step 11), as the last thing before the copy, so
// that nothing handed out meanwhile is missed. An error in one of these is a warning, never a stop: the data in use may be
// the damaged one, and the restore is more important.
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OWN_TABLE } from '../audit/things.ts';
import { REPAIRED_KEY } from '../db/audit-guard.ts';
import { all, ident, int, run, scalar, withImmediate, type Db } from '../db/sqlite.ts';
import { certificateFit, certPath, readCertificate } from '../hosting/cert-file.ts';
import { httpsSettings } from '../hosting/settings.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import { setValue } from '../lib/settings.ts';
import { errorText } from '../log.ts';
import { audit } from '../modules/audit/module.ts';
import type { Log } from './copy.ts';

/**
 * The settings that belong to files of this server, https.pfx and certs/, which no backup holds: with the password of an older
 * backup the certificate would not open, and the service would not start.
 */
export const SERVER_SETTINGS = ['https.enabled', 'https.mode', 'https.port', 'https.domain', 'https.cert.password',
    'https.letsencrypt.email', 'https.letsencrypt.tos'] as const;
const KEYS = SERVER_SETTINGS.map((key) => `'${key}'`).join(', ');

/** The switch of the audit history, and how long its entries are kept: an old backup must not switch it off or shorten it without a word. */
const HISTORY = 'module.audit.enabled', KEEP_TIME = audit.form.keep.key;

/**
 * No server gives out as many numbers. A counter beyond this comes from a file that was made or is broken: kept, it would stay through
 * every later restore, and near 2^53 the numbers after it could not be read any more.
 */
const HIGHEST = 2 ** 40;
/** The highest usable number of a SELECT of Ids; null for none. */
const highest = (copy: Db, ids: string): number | null =>
    (scalar(copy, `SELECT MAX(Id) FROM (${ids}) WHERE typeof(Id) = 'integer' AND Id <= ${HIGHEST}`) ?? null) as number | null;

/**
 * The highest number of a table ever given, in the backup or in the data in use, by their counters. Where one of them cannot be right,
 * the rows and the audit history tell it: an entry about a thing holds its number.
 */
function lastGiven(copy: Db, thing: string, table: string): number | null {
    const both = (ids: (side: string) => string): string => ['main', 'live'].map(ids).join(' UNION ALL ');
    const counters = both((side) => `SELECT seq AS Id FROM ${side}.sqlite_sequence WHERE name = '${table}'`);
    const wrong = scalar(copy, `SELECT EXISTS (SELECT 1 FROM (${counters}) WHERE typeof(Id) <> 'integer' OR Id > ${HIGHEST})`) === 1;
    return highest(copy, [counters, `SELECT Id FROM main.${ident(table)}`, ...(wrong ? [`SELECT Id FROM live.${ident(table)}`,
        both((side) => `SELECT EntityId FROM ${side}.AuditEntries WHERE EntityType = '${thing}' AND TakenFrom IS NULL`)] : [])].join(' UNION ALL '));
}

/**
 * New rows of a table go on after the highest number ever given. The audit history knows a thing by its number (#236): an item made
 * after the restore must not get that of one made after the backup, whose entries stay.
 */
function keepSequence(copy: Db, thing: string, table: string): void {
    const last = lastGiven(copy, thing, table);
    run(copy, 'DELETE FROM main.sqlite_sequence WHERE name = ?', table);
    if (last !== null) run(copy, 'INSERT INTO main.sqlite_sequence (name, seq) VALUES (?, ?)', table, int(last));
}

/**
 * The numbers of all things of the audit history. The label of a location holds its id, so one printed after the backup was made
 * must not open another location either. newIds: the backup is older than the table of the locations, which have just been given new
 * ids, so they take those of the data in use by the names.
 */
function keepIds(copy: Db, newIds: boolean): void {
    if (newIds) {
        const last = lastGiven(copy, 'Location', 'Locations') ?? 0;
        run(copy, 'UPDATE main.Locations SET Id = -Id');
        run(copy, 'UPDATE main.Locations SET Id = (SELECT l.Id FROM live.Locations l WHERE l.Name = Locations.Name) '
            + 'WHERE Name IN (SELECT Name FROM live.Locations)');
        run(copy, 'UPDATE main.Locations SET Id = ? - Id WHERE Id < 0', int(last));
    }
    for (const [thing, table] of OWN_TABLE) keepSequence(copy, thing, table);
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
 * Writes a setting as the data in use has it. The audit history knows it by the Id of its row, so a row that is there keeps its Id,
 * and a new one gets that of the data in use, if nothing in the backup ever had it.
 */
function takeSetting(copy: Db, key: string): void {
    if (run(copy, 'UPDATE main.AppSettings SET (Value, UpdatedAt) = (SELECT Value, UpdatedAt FROM live.AppSettings WHERE Key = ?1) WHERE Key = ?1', key) > 0) return;
    run(copy, `INSERT INTO main.AppSettings (Id, Key, Value, UpdatedAt) SELECT CASE WHEN Id <= ${HIGHEST} AND NOT EXISTS (SELECT 1 FROM main.AppSettings AS m WHERE m.Id = l.Id)
        AND NOT EXISTS (SELECT 1 FROM main.AuditEntries WHERE EntityType = 'AppSetting' AND EntityId = l.Id AND TakenFrom IS NULL) THEN Id END, Key, Value, UpdatedAt
        FROM live.AppSettings AS l WHERE Key = ?`, key);
}

/**
 * The rows of the data in use replace those of the backup, also a missing one; whether they did. A new server has none: then the
 * backup's stay.
 */
function keepServerSettings(copy: Db): boolean {
    const keys = all(copy, `SELECT Key FROM live.AppSettings WHERE Key IN (${KEYS})`).map((row) => String(row['Key']));
    if (keys.length === 0) return false;
    run(copy, `DELETE FROM main.AppSettings WHERE Key IN (${KEYS}) AND Key NOT IN (SELECT Key FROM live.AppSettings)`);
    for (const key of keys) takeSetting(copy, key);
    return true;
}

const isSet = (copy: Db, key: string): boolean => scalar(copy, 'SELECT EXISTS (SELECT 1 FROM live.AppSettings WHERE Key = ?)', key) === 1;

/** The keep time stays as it is on this server: one without it keeps every entry, whatever the backup says. */
function keepKeepTime(copy: Db): void {
    if (isSet(copy, KEEP_TIME)) takeSetting(copy, KEEP_TIME);
    else run(copy, 'DELETE FROM main.AppSettings WHERE Key = ?', KEEP_TIME);
}

/**
 * Whether the audit history is written stays as it is on this server. One that never chose takes a backup that has it on, and none
 * that has it off.
 */
function keepHistorySwitch(copy: Db): void {
    if (isSet(copy, HISTORY)) takeSetting(copy, HISTORY);
    else run(copy, "DELETE FROM main.AppSettings WHERE Key = ? AND Value IS NOT 'true'", HISTORY);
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
    // No warning but the end of the restore, as it needs only the backup: with its time, entries would be deleted for good. The row
    // stays, as the history knows the setting by its Id
    run(copy, "UPDATE main.AppSettings SET Value = 'forever' WHERE Key = ?", KEEP_TIME);
    let own = false;
    step('anything', () => {
        run(copy, 'ATTACH DATABASE ? AS live', `${pathToFileURL(live).href}?mode=ro`);
        try {
            step('the numbers already given', () => withImmediate(copy, () => keepIds(copy, newLocations)));
            step('the number templates', () => withImmediate(copy, () => keepNumbers(copy)));
            step('how long the audit history is kept', () => withImmediate(copy, () => keepKeepTime(copy)));
            step('the settings of this server', () => void (own = withImmediate(copy, () => {
                keepHistorySwitch(copy);
                return keepServerSettings(copy);
            })));
            // Its entry waits while the module is off (audit/head-note.ts); it is about the history that stays
            step('that the protection of the audit history was made again', () => void run(copy,
                'INSERT OR REPLACE INTO main.NodeState (Key, Value) SELECT Key, Value FROM live.NodeState WHERE Key = ?', REPAIRED_KEY));
        } finally {
            run(copy, 'DETACH DATABASE live');
        }
    });
    step('a certificate that fits', () => checkCertificate(copy, live, own, log));
}
