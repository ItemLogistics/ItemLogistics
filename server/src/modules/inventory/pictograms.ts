// The hazard pictograms of the list (#65 step 10h; GhsPictograms.cs before): the names a safety data sheet stores, as
// "Flammable; Corrosive", and the picture of each in wwwroot/img/ghs. ghsPictogramImg in site.js has the same words.
import { containsIgnoreCase, equalsIgnoreCase, trimNet } from '../../lib/dotnet-case.ts';

/** The first word a name contains, in this order, gives its picture: the special names come before the general ones. */
const PICTURES = [
    ['explos', 'GHS01'], ['flam', 'GHS02'], ['oxidi', 'GHS03'], ['compressed gas', 'GHS04'], ['gas cylinder', 'GHS04'], ['corros', 'GHS05'],
    ['acute tox', 'GHS06'], ['toxic', 'GHS06'], ['environ', 'GHS09'], ['health', 'GHS08'], ['irritant', 'GHS07'], ['harmful', 'GHS07'],
] as const;

export type Picture = (typeof PICTURES)[number][1];

/** The picture of a name, or null when no word fits. */
export const pictureOf = (name: string): Picture | null => PICTURES.find(([word]) => containsIgnoreCase(name, word))?.[1] ?? null;

/** The names of a stored text, trimmed and without blank ones. */
export const pictogramNames = (stored: string | null): string[] => (stored ?? '').split(';').map(trimNet).filter((name) => name !== '');

/** Adds the names a list does not have yet, ignoring case. */
export function addNames(to: string[], names: readonly string[]): void {
    for (const name of names) if (!to.some((known) => equalsIgnoreCase(known, name))) to.push(name);
}
