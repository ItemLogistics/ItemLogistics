// Reports > Software (#459): every software and licence with the devices it is on, a row for each of the two together, and one row for what is on no device. The filter
// is that of the page of the module (software/filter.ts), but its text finds a device too, by what stands in its row. Neither the key of a licence, nor whether there is one,
// nor the notes are in a row.
import type { Db } from '../../../db/db.ts';
import { containsIgnoreCase } from '../../../lib/dotnet-case.ts';
import { inTurns } from '../../../lib/event-loop.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import { devicesByEntry, type ListedDevice } from '../../../stock/software-devices.ts';
import { softwareDue } from '../../../stock/software-due.ts';
import { labelOf } from '../../../stock/software-label.ts';
import { isLicence, listSoftware, namesOf, softwareState, type SoftwareEntry, type SoftwareState } from '../../../stock/software-read.ts';
import { chosen, type Kinds, type Shown } from '../../software/filter.ts';

export interface SoftwareFilter {
    readonly text: string | null;
    readonly kind: Kinds;
    readonly show: Shown;
}

export interface SoftwareRow extends Pick<SoftwareEntry, 'id' | 'name' | 'version' | 'seats' | 'used' | 'endsOn' | 'nextCheckOn'> {
    /** What it is called where another one has the same name and version */
    readonly label: string;
    readonly isLicence: boolean;
    readonly state: SoftwareState;
    /** null: it is on no device */
    readonly device: ListedDevice | null;
}

/** The rows the filter leaves, the entries as on their page and the devices of each by item and serial number. today: the day in the site's time zone. */
export async function softwareList(db: Db, { text, kind, show }: SoftwareFilter, today: string, texts: Pick<PageTexts, 'lang' | 't'>): Promise<SoftwareRow[]> {
    const all = listSoftware(db), due = new Set(show === 'due' ? softwareDue(db, today, true).map(({ id }) => id) : []);
    const entries = chosen(all, today, { query: null, kind, show }, due), names = namesOf(texts, entries), devices = await devicesByEntry(db), rows: SoftwareRow[] = [];
    const has = (word: string | null): boolean => text === null || word !== null && containsIgnoreCase(word, text);
    for (const entry of entries) {
        const { id, name, version, seats, used, endsOn, nextCheckOn } = entry, isNamed = has(labelOf(name, version));
        const about = { id, name, version, seats, used, endsOn, nextCheckOn, label: names.get(id)!, isLicence: isLicence(entry), state: softwareState(entry, today) }, on = devices.get(id) ?? [];
        if (on.length === 0 && isNamed) rows.push({ ...about, device: null });
        await inTurns(on, (device) => {
            if (isNamed || [device.item, device.sku, device.serialNumber, device.asset, device.place, ...device.around, device.holder(texts.t)].some(has)) rows.push({ ...about, device });
        });
    }
    return rows;
}
