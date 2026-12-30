// The software and the licences that can be on devices (#459): added, changed and deleted by Admin and Manager. An entry is no stock: no counter, no
// push, no webhook and no line in the activity log; the audit history has it. It is a licence, which has seats, or software, which has none and is
// one entry for each version. It never becomes the other one.
//
// A licence can have a key. It is stored encrypted (licence-key.ts) and given out by shownKey alone. No refusal here says anything of it, and the
// answers kept in ScanRequests are { id } only. While the stored one cannot be read, all else works: another one takes its place, and it can be removed.
import { get, insert, int, run, type Db } from '../db/db.ts';
import { KeyFileError } from '../db/licence-key-file.ts';
import { recordEvent } from '../audit/events.ts';
import { apiDate } from '../lib/answers.ts';
import { isDay } from '../lib/date-input.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { today, zoneOfDb } from '../lib/zone.ts';
import { shortDate } from '../pages/dates.ts';
import { Refused, type StockChange } from './change.ts';
import type { LicenceKeys, Opened } from './licence-key.ts';
import { DAYS, nextDueDate, YEARS } from './maintenance-due.ts';
import { once } from './scan-requests.ts';
import { labelOf } from './software-label.ts';
import { isLicence, softwareById, softwareLabelled, type SoftwareEntry } from './software-read.ts';
import { UNPRINTABLE } from './unit-edit.ts';

export const NAME_MAX = 100, VERSION_MAX = 50, KEY_MAX = 4_000, NOTES_MAX = 2_000, SEATS_MAX = 100_000, REMIND_MAX = 730, EVERY_MAX = 999;

export type SoftwareKind = 'software' | 'licence';

export interface SoftwareInput {
    readonly name: string | null;
    readonly version: string | null;
    /** Only of a licence, which needs them */
    readonly seats: number | null;
    /** Only of a licence; null: it has none, or keeps the one it has */
    readonly key: string | null;
    /** yyyy-MM-dd */
    readonly endsOn: string | null;
    readonly remindDays: number | null;
    /** Both or neither: every so many days, months or years (maintenance-due.ts) */
    readonly checkEvery: number | null;
    readonly checkUnit: number | null;
    /** yyyy-MM-dd; null: counted from today */
    readonly nextCheckOn: string | null;
    readonly notes: string | null;
}

export interface SoftwareChange extends SoftwareInput {
    readonly id: number;
    /** When the entry was changed last, as the window read it */
    readonly updatedAt: string | null;
    readonly removeKey: boolean;
}

export interface SoftwareRenewal {
    readonly id: number;
    /** The end as the window showed it */
    readonly endsOnBefore: string | null;
    /** yyyy-MM-dd */
    readonly endsOn: string | null;
    /** Only of a licence; null: it keeps the one it has */
    readonly key: string | null;
    /** Only of a licence; null: as many as before */
    readonly seats: number | null;
}

const textOf = (entered: string | null): string | null => (isBlank(entered) ? null : trimNet(entered!));
export const invalid = ({ t }: StockChange): Refused => new Refused(t('The request is not valid.'));
/** Whether a text of several lines has what nobody sees. */
const hasUnprintable = (text: string): boolean => UNPRINTABLE.test(text.replace(/\r\n?|\n/g, ''));

function dayOf({ t }: StockChange, entered: string | null): string | null {
    const day = textOf(entered);
    if (day !== null && !isDay(day)) throw new Refused(t('This is not a valid date.'));
    return day;
}

function numberOf({ t }: StockChange, entered: number | null, least: number, most: number): bigint | null {
    if (entered !== null && (entered < least || entered > most)) throw new Refused(t('Enter a whole number from {0} to {1}.', least, most));
    return entered === null ? null : int(entered);
}

/** Both as they are stored; refused when they cannot be. */
export function nameAndVersion({ t }: StockChange, input: Pick<SoftwareInput, 'name' | 'version'>): [string, string | null] {
    const name = textOf(input.name), version = textOf(input.version);
    if (name === null) throw new Refused(t('Name is required.'));
    if (name.length > NAME_MAX) throw new Refused(t('The name can have at most {0} characters.', NAME_MAX));
    if (version !== null && version.length > VERSION_MAX) throw new Refused(t('The version can have at most {0} characters.', VERSION_MAX));
    if (UNPRINTABLE.test(name)) throw new Refused(t('The name contains characters that cannot be printed.'));
    if (version !== null && UNPRINTABLE.test(version)) throw new Refused(t('The version contains characters that cannot be printed.'));
    return [name, version];
}

function keyOf({ t }: StockChange, entered: string | null): string | null {
    const key = textOf(entered);
    if (key !== null && key.length > KEY_MAX) throw new Refused(t('The licence key can have at most {0} characters.', KEY_MAX));
    if (key !== null && hasUnprintable(key)) throw new Refused(t('The licence key contains characters that cannot be printed.'));
    return key;
}

/** As it is stored, and never otherwise: without the file of the key nothing is booked. */
function encryptedKey({ t }: StockChange, keys: LicenceKeys, key: string): string {
    try {
        return keys.encrypt(key);
    } catch (error) {
        if (!(error instanceof KeyFileError)) throw error;
        throw new Refused(t("The licence key cannot be saved, so nothing was saved. The file licence.key in the data folder of the server cannot be made or read; the server's log names the reason."));
    }
}

/** The repeated check as it is stored: CheckEvery, CheckUnit, NextCheckOn. */
function checkOf(change: StockChange, { checkEvery, checkUnit, nextCheckOn }: SoftwareInput): [bigint | null, bigint | null, string | null] {
    if ((checkEvery === null) !== (checkUnit === null) || (checkUnit !== null && (checkUnit < DAYS || checkUnit > YEARS))) throw invalid(change);
    const every = numberOf(change, checkEvery, 1, EVERY_MAX), next = dayOf(change, nextCheckOn);
    if (every === null) return [null, null, null];
    return [every, int(checkUnit!), next ?? nextDueDate(today(zoneOfDb(change.db), change.now.getTime()), checkEvery!, checkUnit!)];
}

/** Refuses fewer seats than are in use. One with more in use than it has can be changed all the same, and get some of what is missing. */
function enoughSeats({ t }: StockChange, seats: number, before: SoftwareEntry, label: string): void {
    const { used } = before;
    if (before.seats === null || seats >= before.seats || seats >= used) return;
    throw new Refused(used === 1 ? t('{0} has {1} seat in use. Fewer are not possible.', label, used) : t('{0} has {1} seats in use. Fewer are not possible.', label, used));
}

type Stored = readonly [name: string, version: string | null, seats: bigint | null, endsOn: string | null, remindDays: bigint | null,
    checkEvery: bigint | null, checkUnit: bigint | null, nextCheckOn: string | null, notes: string | null];

/** The fields as they are stored, but for the key. before: the entry they are for, null for a new one. */
function fieldsOf(change: StockChange, input: SoftwareInput, kind: SoftwareKind, before: SoftwareEntry | null): Stored {
    const { db, t } = change, [name, version] = nameAndVersion(change, input), notes = textOf(input.notes);
    if (kind === 'software') {
        if (input.seats !== null || textOf(input.key) !== null) throw invalid(change);
        const other = softwareLabelled(db, labelOf(name, version), before?.id ?? null);
        if (other !== null) throw new Refused(t('There is already an entry {0}.', other.label));
    } else if (input.seats === null) throw new Refused(t('Enter a whole number from {0} to {1}.', 1, SEATS_MAX));
    const seats = numberOf(change, input.seats, 1, SEATS_MAX);
    if (before !== null && input.seats !== null) enoughSeats(change, input.seats, before, labelOf(name, version));
    if (notes !== null && notes.length > NOTES_MAX) throw new Refused(t('The notes can have at most {0} characters.', NOTES_MAX));
    return [name, version, seats, dayOf(change, input.endsOn), numberOf(change, input.remindDays, 0, REMIND_MAX), ...checkOf(change, input), notes];
}

export function entryOr({ db, t }: StockChange, id: number): SoftwareEntry {
    const entry = softwareById(db, id);
    if (entry === null) throw new Refused(t('This entry no longer exists.'));
    return entry;
}

/** Deletes what is on a device or names an entry that is gone for good, which an older release leaves behind; that of a removed piece stays, as it can come back. */
export function dropLeftSoftware(change: StockChange): void {
    run(change.db, `DELETE FROM "DeviceSoftware" WHERE NOT EXISTS (SELECT 1 FROM "ItemUnits" AS "u" WHERE "u"."Id" = "DeviceSoftware"."UnitId")
        OR NOT EXISTS (SELECT 1 FROM "SoftwareEntries" AS "s" WHERE "s"."Id" = "DeviceSoftware"."SoftwareId")`);
}

/** Its Id. The same request again adds nothing and gives the Id of the entry it added. */
export function addSoftware(change: StockChange, requestId: string | null, kind: string | null, input: SoftwareInput, keys: LicenceKeys): number {
    if (kind !== 'software' && kind !== 'licence') throw invalid(change);
    return once(change, requestId, 'software', () => {
        dropLeftSoftware(change);
        const fields = fieldsOf(change, input, kind, null), key = keyOf(change, input.key);
        return { id: insert(change.db, `INSERT INTO "SoftwareEntries" ("Name", "Version", "Seats", "EndsOn", "RemindDays", "CheckEvery", "CheckUnit", "NextCheckOn", "Notes", "LicenceKey", "CreatedAt", "UpdatedAt")
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ...fields, key === null ? null : encryptedKey(change, keys, key), change.at, change.at) };
    }).id;
}

/**
 * Its Id. Every field but the key has the value it shall have. An answer can get lost and the request come again, so whether somebody else changed
 * the entry since the window read it is asked only the first time.
 */
export function changeSoftware(change: StockChange, requestId: string | null, { id, updatedAt, removeKey, ...input }: SoftwareChange, keys: LicenceKeys): number {
    const { db, t } = change;
    return once(change, requestId, `software change ${id}`, () => {
        dropLeftSoftware(change);
        const before = entryOr(change, id), key = keyOf(change, input.key);
        if (removeKey && key !== null) throw invalid(change);
        if (apiDate(before.updatedAt) !== updatedAt) throw new Refused(t('This entry was changed in the meantime. Open it again.'));
        const fields = fieldsOf(change, input, isLicence(before) ? 'licence' : 'software', before);
        const { name, version, seats, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, notes } = before;
        const is = [name, version, seats, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, notes];
        if (fields.some((field, i) => (typeof field === 'bigint' ? Number(field) : field) !== is[i]))
            run(db, `UPDATE "SoftwareEntries" SET "Name" = ?, "Version" = ?, "Seats" = ?, "EndsOn" = ?, "RemindDays" = ?, "CheckEvery" = ?, "CheckUnit" = ?, "NextCheckOn" = ?, "Notes" = ?, "UpdatedAt" = ?
                WHERE "Id" = ?`, ...fields, change.at, int(id));
        const isOther = key !== null && isOtherKey(db, id, keys, key);
        if (isOther || removeKey && before.hasKey) run(db, 'UPDATE "SoftwareEntries" SET "LicenceKey" = ?, "UpdatedAt" = ? WHERE "Id" = ?', isOther ? encryptedKey(change, keys, key) : null, change.at, int(id));
        return { id };
    }).id;
}

/**
 * Its Id. The same entry gets a later end and stays on its devices. As with a change, whether it still has the end the window showed is asked only
 * the first time. lang: the language of change.t, for the day in a refusal.
 */
export function renewSoftware(change: StockChange, requestId: string | null, { id, endsOnBefore, endsOn, ...input }: SoftwareRenewal, lang: string, keys: LicenceKeys): number {
    const { db, t } = change;
    return once(change, requestId, `software renew ${id}`, () => {
        dropLeftSoftware(change);
        const before = entryOr(change, id), end = dayOf(change, endsOn), key = keyOf(change, input.key), seats = numberOf(change, input.seats, 1, SEATS_MAX);
        if (endsOnBefore === null || end === null || !isLicence(before) && (seats !== null || key !== null)) throw invalid(change);
        if (before.endsOn !== endsOnBefore) throw new Refused(t('This entry was changed in the meantime. Open it again.'));
        if (end <= before.endsOn) throw new Refused(t('The new end must be after {0}.', shortDate({ lang, t }, before.endsOn)));
        if (input.seats !== null) enoughSeats(change, input.seats, before, labelOf(before.name, before.version));
        run(db, 'UPDATE "SoftwareEntries" SET "EndsOn" = ?, "Seats" = ?, "UpdatedAt" = ? WHERE "Id" = ?', end, seats ?? (before.seats === null ? null : int(before.seats)), change.at, int(id));
        if (key !== null && isOtherKey(db, id, keys, key)) run(db, 'UPDATE "SoftwareEntries" SET "LicenceKey" = ? WHERE "Id" = ?', encryptedKey(change, keys, key), int(id));
        return { id };
    }).id;
}

/** Refused while it is on a device. Its key goes with it, and so does what is left of it on removed pieces. */
export function deleteSoftware(change: StockChange, id: number): void {
    const { db, t } = change, { name, version, used } = entryOr(change, id), label = labelOf(name, version);
    if (used > 0) throw new Refused(used === 1 ? t('{0} is still on {1} device. Take it off there first.', label, used) : t('{0} is still on {1} devices. Take it off there first.', label, used));
    dropLeftSoftware(change);
    run(db, 'DELETE FROM "DeviceSoftware" WHERE "SoftwareId" = ?', int(id));
    run(db, 'DELETE FROM "SoftwareEntries" WHERE "Id" = ?', int(id));
}

/** The key as it is stored, which is encrypted. */
function storedKey(db: Db, id: number): { readonly stored: string; readonly label: string } | null {
    const row = get(db, 'SELECT "Name", "Version", "LicenceKey" FROM "SoftwareEntries" WHERE "Id" = ? AND "LicenceKey" IS NOT NULL', int(id));
    return row === undefined ? null : { stored: String(row['LicenceKey']), label: labelOf(String(row['Name']), row['Version'] as string | null) };
}

/** Whether an entry has another key than this one, or none. One that cannot be read is another one. */
function isOtherKey(db: Db, id: number, keys: LicenceKeys, key: string): boolean {
    const found = storedKey(db, id), now = found === null ? null : keys.open(found.stored);
    return now === null || !('key' in now) || now.key !== key;
}

/**
 * The key of a licence for the one route that gives it out, in a write that records who saw it; null: there is none. One that cannot be read is not
 * shown, so nothing is recorded, and why it cannot is for the log.
 */
export function shownKey(db: Db, id: number, keys: LicenceKeys): Opened | null {
    const found = storedKey(db, id);
    if (found === null) return null;
    const now = keys.open(found.stored);
    if ('key' in now) recordEvent(db, { action: 'LicenceKeyShown', about: { type: 'Software', id, name: found.label } });
    return now;
}
