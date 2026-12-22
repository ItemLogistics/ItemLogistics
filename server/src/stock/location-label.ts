// The code on the label of a location (#65 step 10b, LocationLabel.cs), for example LOC00012. It is made from the Id, so
// it stays valid after a rename. It has no hyphen, because a scanner that is set to another keyboard types another
// character for it. wwwroot/js/site.js knows the same pattern (isLocationLabel).
import { trimNet } from '../lib/dotnet-case.ts';

export const locationLabel = (id: number): string => `LOC${String(id).padStart(5, '0')}`;

/** The Id a label stands for; null when the text is no label. A number too large for an Id gives 0, which no location has. */
export function labelledId(code: string): number | null {
    const digits = trimNet(code).match(/^LOC([0-9]{5,})$/i)?.[1];
    if (digits === undefined) return null;
    const id = Number(digits);
    return id > 2_147_483_647 ? 0 : id;
}
