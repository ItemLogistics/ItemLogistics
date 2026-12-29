// Which software and licences are on which device (#459): put on, taken off, and moved to another version, by Admin, Manager and Staff. No stock:
// no counter, no push, no webhook and no line in the activity log; the audit history has it, at the item.
//
// Every version of a software is an entry of its own (software.ts), so another version on a device is its row at another entry. What such an entry
// needs to be of use is looked up here in the same write as the row is made, so that two people cannot take the last seat of a licence.
import { all, get, insert, int, run } from '../db/db.ts';
import { isBlank } from '../lib/dotnet-case.ts';
import { Refused, type StockChange } from './change.ts';
import { flag, textOrNull } from './dto.ts';
import { idsIn } from './in-list.ts';
import { int32, REUSABLE } from './items.ts';
import { once } from './scan-requests.ts';
import { labelOf } from './software-label.ts';
import { DEVICES, isLicence, softwareLabelled, type SoftwareEntry } from './software-read.ts';
import { dropLeftSoftware, entryOr, invalid, nameAndVersion } from './software.ts';

/** The most devices one request gives another version; the window sends more of them in groups. */
export const MOST_DEVICES = 500;

/** The entry that goes on a device: by its Id or, for software, by its name and version, which is made when there is none. */
export interface Put {
    readonly softwareId: number | null;
    readonly name: string | null;
    readonly version: string | null;
}

/** Refused unless the piece is there and its category lets it have software. */
function checkDevice({ db, t }: StockChange, unitId: number): void {
    const row = get(db, `SELECT "i"."Name", "i"."ItemType", "u"."RetiredAt", "c"."Name" AS "Category", "c"."HasSoftware" FROM "ItemUnits" AS "u"
        INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" LEFT JOIN "Categories" AS "c" ON "c"."Id" = "i"."CategoryId" WHERE "u"."Id" = ?`, int(unitId));
    if (row === undefined || row['RetiredAt'] !== null) throw new Refused(t('This serial number no longer exists.'));
    if (Number(row['ItemType']) !== REUSABLE) throw new Refused(t('Only a piece with a serial number can have software.'));
    const category = textOrNull(row['Category']);
    if (category === null) throw new Refused(t('{0} has no category, so it cannot have software.', String(row['Name'])));
    if (!flag(row['HasSoftware'])) throw new Refused(t('Software is not switched on for the category {0} (Settings > Categories).', category));
}

/** Deletes software that the last device was taken off when nobody entered more of it than its name and version. One on a removed piece stays, as that can come back. */
function dropLeftBehind(change: StockChange, { id, endsOn, notes, checkEvery, ...entry }: SoftwareEntry, isMoved: boolean): void {
    if (isLicence(entry) || endsOn !== null || notes !== null || checkEvery !== null && !isMoved) return;
    run(change.db, 'DELETE FROM "SoftwareEntries" WHERE "Id" = ? AND NOT EXISTS (SELECT 1 FROM "DeviceSoftware" AS "d" WHERE "d"."SoftwareId" = "SoftwareEntries"."Id")', int(id));
}

/** The Id of the entry that is on the device now, or was already. The same request again puts nothing on it, also when it was taken off since. */
export function putSoftware(change: StockChange, requestId: string | null, unitId: number, { softwareId, name, version }: Put): number {
    const { db, t, at } = change;
    if (softwareId !== null && !(isBlank(name) && isBlank(version))) throw invalid(change);
    return once(change, requestId, `software put ${unitId}`, () => {
        dropLeftSoftware(change);
        const named = softwareId === null ? nameAndVersion(change, { name, version }) : null;
        const id = named === null ? softwareId! : softwareLabelled(db, labelOf(...named))?.id ?? null, entry = id === null ? null : entryOr(change, id);
        const isThere = id !== null && get(db, `SELECT 1 FROM ${DEVICES} WHERE "d"."SoftwareId" = ? AND "d"."UnitId" = ?`, int(id), int(unitId)) !== undefined;
        if (isThere) return { id };
        checkDevice(change, unitId);
        if (entry !== null && isLicence(entry) && entry.used >= entry.seats!) throw new Refused(t('No seat of {0} is free.', labelOf(entry.name, entry.version)));
        const put = id ?? insert(db, 'INSERT INTO "SoftwareEntries" ("Name", "Version", "CreatedAt", "UpdatedAt") VALUES (?, ?, ?, ?)', ...named!, at, at);
        insert(db, 'INSERT INTO "DeviceSoftware" ("SoftwareId", "UnitId", "CreatedAt") VALUES (?, ?, ?)', int(put), int(unitId), at);
        return { id: put };
    }).id;
}

/** Whatever the category says by now. What is not on it any more is a success. */
export function takeSoftware(change: StockChange, unitId: number, softwareId: number): void {
    const { db } = change;
    dropLeftSoftware(change);
    if (get(db, 'SELECT 1 FROM "DeviceSoftware" WHERE "SoftwareId" = ? AND "UnitId" = ?', int(softwareId), int(unitId)) === undefined) return;
    const entry = entryOr(change, softwareId);
    run(db, 'DELETE FROM "DeviceSoftware" WHERE "SoftwareId" = ? AND "UnitId" = ?', int(softwareId), int(unitId));
    dropLeftBehind(change, entry, false);
}

export interface VersionChange {
    readonly softwareId: number;
    /** Its name and version as the window shows them */
    readonly from: string | null;
    readonly version: string | null;
    readonly units: readonly ({ readonly unitId: number } | null)[] | null;
}

/**
 * Moves devices to another version of a software, all of them or none. The entry of that version is made when there is none. One without a repeated
 * check gets that of the old one, with its day as it is, and one without days for its reminder those too: tookCheck says that it got the check.
 */
export function changeVersion(change: StockChange, requestId: string | null, { softwareId, from, version, units }: VersionChange): { readonly id: number; readonly tookCheck: boolean } {
    const { db, t, at } = change, asked = [...new Set((units ?? []).map((unit) => unit?.unitId ?? null))];
    if (asked.length === 0 || asked.includes(null)) throw invalid(change);
    if (units!.length > MOST_DEVICES) throw new Refused(t('At most {0} devices can get another version at once.', MOST_DEVICES));
    return once(change, requestId, `software version ${softwareId}`, () => {
        dropLeftSoftware(change);
        const old = entryOr(change, softwareId), wasChanged = (): Refused => new Refused(t('This entry was changed in the meantime. Open it again.'));
        if (isLicence(old)) throw invalid(change);
        if (from !== labelOf(old.name, old.version)) throw wasChanged();
        if (isBlank(version)) throw new Refused(t('Enter the new version.'));
        const [name, wanted] = nameAndVersion(change, { name: old.name, version }), found = softwareLabelled(db, labelOf(name, wanted));
        if (found?.id === old.id) throw new Refused(t('It is this version already.'));
        const ids = JSON.stringify(asked), there = get(db, `SELECT count(*) AS "There" FROM ${DEVICES} WHERE "d"."SoftwareId" = ? AND "d"."UnitId" IN ${idsIn()}`, int(old.id), ids)!;
        if (int32(there['There'], 'There') !== asked.length) throw wasChanged();

        const before = found === null ? null : entryOr(change, found.id), tookCheck = old.checkEvery !== null && (before?.checkEvery ?? null) === null;
        const check = tookCheck ? old : before, number = (value: number | null | undefined): bigint | null => (value === null || value === undefined ? null : int(value));
        const given = [number(before?.remindDays ?? old.remindDays), number(check?.checkEvery), number(check?.checkUnit), check?.nextCheckOn ?? null] as const;
        const id = before?.id ?? insert(db, `INSERT INTO "SoftwareEntries" ("Name", "Version", "RemindDays", "CheckEvery", "CheckUnit", "NextCheckOn", "CreatedAt", "UpdatedAt")
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, name, wanted, ...given, at, at);
        if (before !== null && (tookCheck || before.remindDays === null && old.remindDays !== null))
            run(db, 'UPDATE "SoftwareEntries" SET "RemindDays" = ?, "CheckEvery" = ?, "CheckUnit" = ?, "NextCheckOn" = ?, "UpdatedAt" = ? WHERE "Id" = ?', ...given, at, int(id));

        // One that has the new version too only loses the old one
        const both = new Set(all(db, `SELECT "UnitId" FROM "DeviceSoftware" WHERE "SoftwareId" = ? AND "UnitId" IN ${idsIn()} -- any order`, int(id), ids).map((r) => int32(r['UnitId'], 'UnitId')));
        const rest = asked.filter((unit) => !both.has(unit!));
        if (both.size > 0) run(db, `DELETE FROM "DeviceSoftware" WHERE "SoftwareId" = ? AND "UnitId" IN ${idsIn()}`, int(old.id), JSON.stringify([...both]));
        if (rest.length > 0) run(db, `UPDATE "DeviceSoftware" SET "SoftwareId" = ? WHERE "SoftwareId" = ? AND "UnitId" IN ${idsIn()}`, int(id), int(old.id), JSON.stringify(rest));
        dropLeftBehind(change, old, true);
        return { id, tookCheck };
    });
}
