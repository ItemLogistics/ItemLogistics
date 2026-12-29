// Software and licences on devices (#459, software.ts), read: the only place that reads the lists and an entry, but for its name in the audit history
// (audit/things.ts, modules/audit/names.ts). Whether a licence has a key is all that is read of the key here: the key itself has one way of its own
// (shownKey in software.ts).
//
// A device is a piece with a serial number that is not removed, of a reusable item. A row of DeviceSoftware whose piece is anything else by now counts
// as none (db/v0006-software.ts), so every statement about them joins the piece and its item (DEVICES).
//
// Where an entry stands is not stored: it follows from its end and the day it is in the time zone of the site, which the caller says. The end is the
// last good day.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { addDays, today, zoneOfDb } from '../lib/zone.ts';
import { isOn } from '../modules/registry.ts';
import { shortDate } from '../pages/dates.ts';
import type { PageTexts } from '../pages/texts.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { byCulture } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';
import { folded, labelOf, sameLabel } from './software-label.ts';

/** So many days before its end an entry says so, when it has no number of its own. */
export const REMIND_DAYS = 30;

/** What an entry needs beside its label to be told from every other one: nothing, its end, or its number, with its end if it has one. */
export type Apart = 'end' | 'id' | null;

export interface SoftwareEntry {
    readonly id: number;
    readonly name: string;
    readonly version: string | null;
    /** null: software, which has none */
    readonly seats: number | null;
    readonly hasKey: boolean;
    /** yyyy-MM-dd */
    readonly endsOn: string | null;
    /** No reminder for this end; another one has its reminder again */
    readonly isQuiet: boolean;
    /** null: REMIND_DAYS */
    readonly remindDays: number | null;
    /** The repeated check: so many days, months or years (maintenance-due.ts); null: there is none */
    readonly checkEvery: number | null;
    readonly checkUnit: number | null;
    readonly nextCheckOn: string | null;
    readonly checkedOn: string | null;
    readonly checkedBy: string | null;
    readonly notes: string | null;
    /** As it is stored: every write that changes the entry sets it */
    readonly updatedAt: string;
    /** On so many devices, which is the number of its seats in use */
    readonly used: number;
    readonly apart: Apart;
}

export type SoftwareState = 'current' | 'soon' | 'expired';

/** Whether the module is on. While it is off the entries stay in the database, and nothing shows them. */
export const hasSoftware = (db: Db): boolean => isOn(db, 'software');

/** A licence has seats, software has none. */
export const isLicence = ({ seats }: Pick<SoftwareEntry, 'seats'>): boolean => seats !== null;

/** Where an entry stands on a day (yyyy-MM-dd). */
export function softwareState({ endsOn, remindDays }: Pick<SoftwareEntry, 'endsOn' | 'remindDays'>, day: string): SoftwareState {
    if (endsOn === null) return 'current';
    if (endsOn < day) return 'expired';
    return endsOn <= addDays(day, remindDays ?? REMIND_DAYS) ? 'soon' : 'current';
}

/** The rows "d" that count, each with its piece "u" and the item "i" of that. */
export const DEVICES = `"DeviceSoftware" AS "d" INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "d"."UnitId" AND "u"."RetiredAt" IS NULL
    INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" AND "i"."ItemType" = ${REUSABLE}`;
const COLUMNS = `"s"."Id", "s"."Name", "s"."Version", "s"."Seats", "s"."LicenceKey" IS NOT NULL AS "HasKey", "s"."EndsOn", "s"."EndSeenFor", "s"."RemindDays", "s"."CheckEvery", "s"."CheckUnit", "s"."NextCheckOn",
    "s"."CheckedOn", "s"."CheckedBy", "s"."Notes", "s"."UpdatedAt"`;

/** On how many devices an entry is. */
export const usedSeats = (db: Db, id: number): number => int32(get(db, `SELECT count(*) AS "Used" FROM ${DEVICES} WHERE "d"."SoftwareId" = ?`, int(id))!['Used'], 'Used');

/** The same for each entry; one on no device is not in it. */
export const usedByEntry = (db: Db): Map<number, number> =>
    new Map(all(db, `SELECT "d"."SoftwareId", count(*) AS "Used" FROM ${DEVICES} GROUP BY "d"."SoftwareId" -- any order`).map((r) => [int32(r['SoftwareId'], 'SoftwareId'), int32(r['Used'], 'Used')]));

/** What each entry needs beside its label, over all of them; one that needs nothing is not in it. */
export function apartIn(db: Db): Map<number, Apart> {
    const byLabel = new Map<string, { readonly id: number; readonly isLicence: boolean; readonly endsOn: string | null }[]>(), found = new Map<number, Apart>();
    for (const r of all(db, 'SELECT "Id", "Name", "Version", "Seats", "EndsOn" FROM "SoftwareEntries" ORDER BY "Id"')) {
        const key = folded(labelOf(String(r['Name']), textOrNull(r['Version']))), same = byLabel.get(key);
        const entry = { id: int32(r['Id'], 'Id'), isLicence: r['Seats'] !== null, endsOn: textOrNull(r['EndsOn']) };
        if (same === undefined) byLabel.set(key, [entry]); else same.push(entry);
    }
    for (const same of byLabel.values()) if (same.length > 1) for (const entry of same) {
        // Software without an end has nobody who looked it up, so there is no end to tell it by
        const isTold = (entry.isLicence || entry.endsOn !== null) && same.every((other) => other === entry || other.endsOn !== entry.endsOn);
        found.set(entry.id, isTold ? 'end' : 'id');
    }
    return found;
}

const entryOf = (r: Row, used: number, apart: Apart): SoftwareEntry => ({
    id: int32(r['Id'], 'Id'), name: String(r['Name']), version: textOrNull(r['Version']), seats: intOrNull(r['Seats'], 'Seats'), hasKey: Number(r['HasKey']) !== 0,
    endsOn: textOrNull(r['EndsOn']), isQuiet: r['EndsOn'] !== null && r['EndSeenFor'] === r['EndsOn'], remindDays: intOrNull(r['RemindDays'], 'RemindDays'), checkEvery: intOrNull(r['CheckEvery'], 'CheckEvery'), checkUnit: intOrNull(r['CheckUnit'], 'CheckUnit'),
    nextCheckOn: textOrNull(r['NextCheckOn']), checkedOn: textOrNull(r['CheckedOn']), checkedBy: textOrNull(r['CheckedBy']), notes: textOrNull(r['Notes']), updatedAt: String(r['UpdatedAt']),
    used, apart,
});

/** null: there is none. */
export function softwareById(db: Db, id: number): SoftwareEntry | null {
    const row = get(db, `SELECT ${COLUMNS} FROM "SoftwareEntries" AS "s" WHERE "s"."Id" = ?`, int(id));
    return row === undefined ? null : entryOf(row, usedSeats(db, id), apartIn(db).get(id) ?? null);
}

/** Every entry, the earliest end first and none last. */
export function listSoftware(db: Db): SoftwareEntry[] {
    const used = usedByEntry(db), apart = apartIn(db);
    return all(db, `SELECT ${COLUMNS} FROM "SoftwareEntries" AS "s" ORDER BY "s"."EndsOn" NULLS LAST, "s"."Name", "s"."Id"`)
        .map((r) => { const id = int32(r['Id'], 'Id'); return entryOf(r, used.get(id) ?? 0, apart.get(id) ?? null); });
}

/** The software whose label is this one, whatever its case and spaces, by its Id and as it is written there; exceptId: the entry that may have it. */
export function softwareLabelled(db: Db, label: string, exceptId: number | null = null): { readonly id: number; readonly label: string } | null {
    const found = all(db, 'SELECT "Id", "Name", "Version" FROM "SoftwareEntries" WHERE "Seats" IS NULL ORDER BY "Id"')
        .find((r) => int32(r['Id'], 'Id') !== exceptId && sameLabel(labelOf(String(r['Name']), textOrNull(r['Version'])), label));
    return found === undefined ? null : { id: int32(found['Id'], 'Id'), label: labelOf(String(found['Name']), textOrNull(found['Version'])) };
}

/** Whether pages and files that are about more than the entries show something of them: not while the module is off or there is none. */
export const showsSoftware = (db: Db): boolean => hasSoftware(db) && get(db, 'SELECT 1 FROM "SoftwareEntries" LIMIT 1') !== undefined;

/** What each of these entries is called where several stand side by side, by its Id: its label, and behind it what tells it from another one of that name. */
export function namesOf(texts: Pick<PageTexts, 'lang' | 't'>, entries: readonly Pick<SoftwareEntry, 'id' | 'name' | 'version' | 'endsOn' | 'seats' | 'apart'>[]): Map<number, string> {
    const { t } = texts;
    return new Map(entries.map((entry) => {
        const { id, name, version, endsOn, apart } = entry, label = labelOf(name, version);
        const end = endsOn !== null ? `${t('End')} ${shortDate(texts, endsOn)}` : isLicence(entry) ? t('No end') : null;
        return [id, apart === null ? label : `${label} (${[end, apart === 'id' ? t('no. {0}', id) : null].filter((part) => part !== null).join(' · ')})`];
    }));
}

/** For whom an answer names what is on a piece: in the language of the visitor, and as it stands at this moment (milliseconds). */
export interface Asking {
    readonly texts: Pick<PageTexts, 'lang' | 't'>;
    readonly now: number;
}
/** What an answer says about the software of a piece: software only with some, maySoftware only where more can be put on it. */
export type PieceSoftware = { readonly software?: Json; readonly maySoftware?: true };

/** The software and the licences on each piece of an item, or on one of them alone, for a piece that is not removed; nothing while the module is off. */
export function softwareJson(db: Db, itemId: number, asking: Asking | undefined, unitId: number | null = null): (piece: number) => PieceSoftware {
    if (asking === undefined || !hasSoftware(db)) return () => ({});
    const { texts, now } = asking, found = all(db, `SELECT "d"."UnitId", "s"."Id", "s"."Name", "s"."Version", "s"."Seats", "s"."EndsOn", "s"."RemindDays" FROM ${DEVICES}
        INNER JOIN "SoftwareEntries" AS "s" ON "s"."Id" = "d"."SoftwareId" WHERE "u"."InventoryItemId" = ? AND (CAST(? AS BIGINT) IS NULL OR "u"."Id" = ?) ORDER BY "s"."Id", "d"."UnitId"`,
    int(itemId), unitId === null ? null : int(unitId), unitId === null ? null : int(unitId));
    const may: PieceSoftware = get(db, `SELECT 1 FROM "InventoryItems" AS "i" INNER JOIN "Categories" AS "c" ON "c"."Id" = "i"."CategoryId"
        WHERE "i"."Id" = ? AND "i"."ItemType" = ${REUSABLE} AND "c"."HasSoftware" = 1`, int(itemId)) === undefined ? {} : { maySoftware: true };
    if (found.length === 0) return () => may;
    const apart = apartIn(db), day = today(zoneOfDb(db), now), entries = new Map(found.map((r) => {
        const id = int32(r['Id'], 'Id');
        return [id, { id, name: String(r['Name']), version: textOrNull(r['Version']), seats: intOrNull(r['Seats'], 'Seats'), endsOn: textOrNull(r['EndsOn']), remindDays: intOrNull(r['RemindDays'], 'RemindDays'), apart: apart.get(id) ?? null }];
    }));
    const names = namesOf(texts, [...entries.values()]), onPiece = new Map<number, { readonly id: number; readonly label: string; readonly licence: boolean; readonly endsOn: string | null; readonly state: SoftwareState }[]>();
    for (const r of found) {
        const entry = entries.get(int32(r['Id'], 'Id'))!, unit = int32(r['UnitId'], 'UnitId'), known = onPiece.get(unit);
        const row = { id: entry.id, label: names.get(entry.id)!, licence: isLicence(entry), endsOn: entry.endsOn, state: softwareState(entry, day) };
        if (known === undefined) onPiece.set(unit, [row]); else known.push(row);
    }
    for (const rows of onPiece.values()) rows.sort((a, b) => Number(a.licence) - Number(b.licence) || byCulture(a.label, b.label) || a.id - b.id);
    return (piece) => { const software = onPiece.get(piece); return { ...(software === undefined ? {} : { software }), ...may }; };
}

/** Whether any category lets its devices have software. */
export const anyWithSoftware = (db: Db): boolean => get(db, 'SELECT 1 FROM "Categories" WHERE "HasSoftware" = 1 LIMIT 1') !== undefined;
