// What software and licences (#459) there is something to do about, for the overview, the page and the summary mail, so that they cannot differ:
//   end    it ends soon, or has ended, and nobody said "No more reminder" for this end. From so many days before the end as the entry says; past
//          from the day after, as the end is the last good day
//   check  the day of its repeated check has come; past from the day after
// An entry can have both reasons and then has two rows. Software on no device has none, a licence always counts. The day is the one in the time zone
// of the site, and the caller says it. Neither the key nor the notes are read here.
//
// And what is done about it, each time with the day the person saw: a second click, a page from yesterday or somebody else at the same entry changes
// nothing. A new end is given by renewSoftware (software.ts), as a new key can come with it.
import { all, int, run, type Db } from '../db/db.ts';
import { today, zoneOfDb } from '../lib/zone.ts';
import type { StockChange } from './change.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { byNameThenId, codePointOrder, int32 } from './items.ts';
import { nextDueDate } from './maintenance-due.ts';
import { apartIn, isLicence, softwareState, usedByEntry, type SoftwareEntry } from './software-read.ts';
import { dropLeftSoftware, entryOr } from './software.ts';

/** A row has what namesOf (software-read.ts) needs; who shows it makes the text. */
export interface SoftwareDue extends Pick<SoftwareEntry, 'id' | 'name' | 'version' | 'endsOn' | 'seats' | 'apart'> {
    readonly why: 'end' | 'check';
    /** The day it is about, yyyy-MM-dd */
    readonly date: string;
    readonly isPast: boolean;
    readonly isLicence: boolean;
    /** On so many devices, which is the number of seats in use */
    readonly devices: number;
}

/** The earliest first. today: yyyy-MM-dd. moduleOn: whether the module is on; while it is off there is nothing, and nothing is read. */
export function softwareDue(db: Db, today: string, moduleOn: boolean): SoftwareDue[] {
    if (!moduleOn) return [];
    const found = all(db, `SELECT "Id", "Name", "Version", "Seats", "EndsOn", "EndSeenFor", "RemindDays", "NextCheckOn" FROM "SoftwareEntries"
        WHERE "EndsOn" IS NOT NULL OR "NextCheckOn" <= ? -- any order`, today).flatMap((r) => {
        const entry = { id: int32(r['Id'], 'Id'), name: String(r['Name']), version: textOrNull(r['Version']), seats: intOrNull(r['Seats'], 'Seats'), endsOn: textOrNull(r['EndsOn']) };
        const check = textOrNull(r['NextCheckOn']), is = softwareState({ endsOn: entry.endsOn, remindDays: intOrNull(r['RemindDays'], 'RemindDays') }, today);
        return [
            ...(entry.endsOn !== null && is !== 'current' && r['EndSeenFor'] !== r['EndsOn'] ? [{ ...entry, why: 'end' as const, date: entry.endsOn }] : []),
            ...(check !== null && check <= today ? [{ ...entry, why: 'check' as const, date: check }] : []),
        ];
    });
    if (found.length === 0) return [];
    const used = usedByEntry(db), apart = apartIn(db);
    return found.map((row) => ({ ...row, isPast: row.date < today, isLicence: isLicence(row), devices: used.get(row.id) ?? 0, apart: apart.get(row.id) ?? null }))
        .filter((row) => row.isLicence || row.devices > 0)
        // Of the same entry on the same day the end comes first, as it was found
        .sort((a, b) => codePointOrder(a.date, b.date) || byNameThenId(a, b));
}

/** It was checked today, and the next check is counted from today. Nothing happens when that of dueOn was done already. */
export function checkedSoftware(change: StockChange, id: number, dueOn: string | null): void {
    dropLeftSoftware(change);
    const { nextCheckOn, checkEvery, checkUnit, checkedOn } = entryOr(change, id);
    if (nextCheckOn === null || nextCheckOn !== dueOn || checkEvery === null || checkUnit === null) return;
    const day = today(zoneOfDb(change.db), change.now.getTime()), next = nextDueDate(day, checkEvery, checkUnit);
    // Checked today already, in another window
    if (checkedOn === day && next === nextCheckOn) return;
    run(change.db, 'UPDATE "SoftwareEntries" SET "CheckedOn" = ?, "CheckedBy" = ?, "NextCheckOn" = ?, "UpdatedAt" = ? WHERE "Id" = ?', day, change.actor.username, next, change.at, int(id));
}

/** No reminder for the end endsOn any more, while the entry still has it; the next end has one again. null: remind of the end it has after all. */
export function quietSoftware(change: StockChange, id: number, endsOn: string | null): void {
    dropLeftSoftware(change);
    const entry = entryOr(change, id);
    if (endsOn === null ? !entry.isQuiet : entry.isQuiet || entry.endsOn !== endsOn) return;
    run(change.db, 'UPDATE "SoftwareEntries" SET "EndSeenFor" = ?, "UpdatedAt" = ? WHERE "Id" = ?', endsOn, change.at, int(id));
}
