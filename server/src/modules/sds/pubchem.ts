// PubChem's safety data (#65 step 7g), ported from the .NET app's PubChemSdsFetcher: a chemical name to a CID, then the
// GHS classification (signal word, pictograms, hazard and precautionary statements) and the CAS number of that CID, or,
// without a CID, the names PubChem's autocomplete suggests. Each call is a GET of lib/outbound/get.ts with the
// User-Agent "ItemLogistics/1.0 (sds-lookup)", inside the request's one budget of 10 s.
//
// Answers are read as System.Text.Json's JsonElement read them there (the readers of ../lookup/sources.ts): whatever
// made .NET throw into one of its catches ends that part where it threw. The CID part then has no CID; the GHS part
// keeps the fields it had set before (signal word, pictograms, hazard statements, precautionary statements, in this
// order); the suggestions keep those read before.
//
// Changed on purpose:
//   - GHS and CAS are asked at the same time, after the CID (.NET asked one after the other).
//   - The CID call failing before PubChem answered (network, the down state, the budget) is 'failed': the route says
//     "Lookup failed: no connection." and asks no suggestions (.NET answered "No exact chemical match").
//   - The CID goes into the paths of GHS and CAS escaped (Uri.EscapeDataString), as the name does; a CID that is an
//     object or an array (no real answer has one) counts as none.
// A result is complete, and may be saved (../lookup/cache.ts), only when every call it needed was answered with JSON
// that was read to its end: a sheet whose GHS or CAS view failed or gave no data (PubChem answers 404 for a compound
// without that heading) is answered but not saved, nor a miss whose CID answer was unreadable or whose suggestions
// failed.
import { containsIgnoreCase, escapeDataString, isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { Failure, Got, Lookups } from '../../lib/outbound/get.ts';
import { userAgent } from '../../lib/outbound/http.ts';
import { Drop, isObject, Num, prop, reviver, str, tooDeep } from '../lookup/sources.ts';

const SDS_UA = userAgent('sds-lookup');
export const SUGGESTIONS = 6;
const COMPOUND_PAGE = 'https://pubchem.ncbi.nlm.nih.gov/compound/';
/** Failures where PubChem answered, just without data (as the refresh of the barcode lookup counts them). */
const ANSWERED: ReadonlySet<Failure> = new Set(['status', 'too-big', 'redirect', 'invalid-url']);

/** The fields of a sheet PubChem gives: the SafetyDataSheets columns but the key, the item, the name and the time. */
export interface Sheet {
    readonly cid: string;
    casNumber: string | null;
    signalWord: string | null;
    pictograms: string | null;
    hazardStatements: string | null;
    precautionaryStatements: string | null;
    readonly sdsUrl: string;
}

export type Fetched =
    | { readonly kind: 'found'; readonly sheet: Sheet; readonly complete: boolean }
    | { readonly kind: 'miss'; readonly suggestions: string[]; readonly complete: boolean }
    | { readonly kind: 'failed'; readonly failure: Failure };

/** JsonElement.ToString(): a number as written, a string as it is, True, False, "" for null; undefined for the rest. */
function elementText(value: unknown): string | undefined {
    if (value instanceof Num) return value.lexeme;
    if (typeof value === 'string') return str(value)!;
    if (value === true) return 'True';
    if (value === false) return 'False';
    return value === null ? '' : undefined;
}

/** The first CID of PubChem's IdentifierList, or null (none, or an empty text); Drop for what .NET threw on. */
export function cidOf(json: unknown): string | null {
    if (tooDeep(json)) throw new Drop();
    const list = prop(json, 'IdentifierList');
    if (list === undefined) return null;
    const cids = prop(list, 'CID');
    if (!Array.isArray(cids) || cids.length === 0) return null;
    const text = elementText(cids[0]);
    return text === undefined || text === '' ? null : text;
}

/** PUG-View nests Record > Section[] > (Section[] | Information[]): every Information, in the order .NET walked them. */
function collect(element: unknown, into: unknown[]): unknown[] {
    if (!isObject(element)) return into;
    if (Object.hasOwn(element, 'Record')) collect(element['Record'], into);
    const information = element['Information'];
    if (Object.hasOwn(element, 'Information') && Array.isArray(information)) into.push(...information);
    const sections = element['Section'];
    if (Object.hasOwn(element, 'Section') && Array.isArray(sections)) for (const s of sections) collect(s, into);
    return into;
}

/** The first Information whose Name contains the text, ignoring case; throws on an entry that is no object before it. */
function find(info: readonly unknown[], name: string): unknown {
    for (const i of info) {
        const n = prop(i, 'Name');
        if (typeof n === 'string' && containsIgnoreCase(str(n)!, name)) return i;
    }
    return undefined;
}

/** Value.StringWithMarkup[].String: each one that is not blank, trimmed; lazy, as .NET's yield. */
function* strings(information: unknown): Generator<string> {
    const value = prop(information, 'Value');
    if (value === undefined) return;
    const list = prop(value, 'StringWithMarkup');
    if (!Array.isArray(list)) return;
    for (const s of list) {
        const text = prop(s, 'String');
        if (typeof text !== 'string') continue;
        const v = str(text)!;
        if (!isBlank(v)) yield trimNet(v);
    }
}

function firstString(info: readonly unknown[], name: string): string | null {
    const match = find(info, name);
    return match === undefined ? null : (strings(match).next().value ?? null);
}

function joinStrings(info: readonly unknown[], name: string, separator: string): string | null {
    const match = find(info, name);
    if (match === undefined) return null;
    const items = [...new Set(strings(match))];
    return items.length > 0 ? items.join(separator) : null;
}

/** The pictogram names, in the Markup's "Extra" fields (the String is only space for the icons). */
function pictograms(info: readonly unknown[]): string | null {
    const match = find(info, 'Pictogram');
    if (match === undefined) return null;
    const names: string[] = [];
    const value = prop(match, 'Value');
    const list = value === undefined ? undefined : prop(value, 'StringWithMarkup');
    if (Array.isArray(list)) {
        for (const s of list) {
            const markup = prop(s, 'Markup');
            if (!Array.isArray(markup)) continue;
            for (const m of markup) {
                const extra = prop(m, 'Extra');
                if (typeof extra !== 'string') continue;
                const v = str(extra)!;
                if (!isBlank(v) && !names.includes(v)) names.push(v);
            }
        }
    }
    return names.length > 0 ? names.join('; ') : null;
}

/** The JSON of an answer that has data: a 2xx with JSON; undefined for any other. */
const dataOf = (got: Got): unknown => (got.answered && got.status >= 200 && got.status <= 299 ? got.json : undefined);

/** Reads the GHS view into the sheet, field by field as .NET set them; whether it was read to its end. */
export function readGhs(json: unknown, sheet: Sheet): boolean {
    if (json === undefined) return false;
    try {
        if (tooDeep(json)) throw new Drop();
        const info = collect(json, []);
        sheet.signalWord = firstString(info, 'Signal');
        sheet.pictograms = pictograms(info);
        sheet.hazardStatements = joinStrings(info, 'GHS Hazard Statements', '\n');
        sheet.precautionaryStatements = joinStrings(info, 'Precautionary Statement', '\n');
        return true;
    } catch (error) {
        if (error instanceof Drop) return false;
        throw error;
    }
}

/** Reads the CAS view into the sheet; whether it was read to its end. */
export function readCas(json: unknown, sheet: Sheet): boolean {
    if (json === undefined) return false;
    try {
        if (tooDeep(json)) throw new Drop();
        sheet.casNumber = firstString(collect(json, []), 'CAS');
        return true;
    } catch (error) {
        if (error instanceof Drop) return false;
        throw error;
    }
}

/** The autocomplete's compound names (not blank, at most 6), and whether the answer was read to its end. */
export function readSuggestions(json: unknown): { suggestions: string[]; complete: boolean } {
    const suggestions: string[] = [];
    if (json === undefined) return { suggestions, complete: false };
    try {
        if (tooDeep(json)) throw new Drop();
        const terms = prop(json, 'dictionary_terms');
        const compounds = terms === undefined ? undefined : prop(terms, 'compound');
        if (Array.isArray(compounds)) {
            for (const c of compounds) {
                if (typeof c !== 'string') continue;
                const v = str(c)!;
                if (!isBlank(v)) suggestions.push(v);
            }
        }
        return { suggestions: suggestions.slice(0, SUGGESTIONS), complete: true };
    } catch (error) {
        if (error instanceof Drop) return { suggestions: suggestions.slice(0, SUGGESTIONS), complete: false };
        throw error;
    }
}

/** Looks a chemical name up (trimmed, not blank, sendable); never rejects for PubChem, only for a bug. */
export async function fetchSheet(lookups: Lookups, name: string, signal: AbortSignal): Promise<Fetched> {
    const get = (path: string): Promise<Got> => lookups.get('pubchem', path, signal, { headers: { 'User-Agent': SDS_UA }, reviver });
    const first = await get(`/rest/pug/compound/name/${escapeDataString(name)}/cids/JSON`);
    if (!first.answered && !ANSWERED.has(first.failure)) return { kind: 'failed', failure: first.failure };
    // A real miss: PubChem answered, with no CID in a readable answer or with 4xx (404 for a name it does not know)
    let cid: string | null = null;
    let realMiss = first.answered && (first.status < 200 || first.status > 299);
    if (first.answered && !realMiss && first.json !== undefined) {
        try {
            cid = cidOf(first.json);
            realMiss = cid === null;
        } catch (error) {
            if (!(error instanceof Drop)) throw error;
        }
    }
    if (cid === null) {
        const read = readSuggestions(dataOf(await get(`/rest/autocomplete/compound/${escapeDataString(name)}/json?limit=${SUGGESTIONS}`)));
        return { kind: 'miss', suggestions: read.suggestions, complete: realMiss && read.complete };
    }
    const sheet: Sheet = { cid, casNumber: null, signalWord: null, pictograms: null, hazardStatements: null, precautionaryStatements: null,
        sdsUrl: `${COMPOUND_PAGE}${cid}#section=Safety-and-Hazards` };
    const view = `/rest/pug_view/data/compound/${escapeDataString(cid)}/JSON`;
    const [ghs, cas] = await Promise.all([get(`${view}?heading=GHS+Classification`), get(`${view}?heading=CAS`)]);
    // Both read, whatever the other gave
    const ghsRead = readGhs(dataOf(ghs), sheet);
    const casRead = readCas(dataOf(cas), sheet);
    return { kind: 'found', sheet, complete: ghsRead && casRead };
}
