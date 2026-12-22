// What the contract test recorded of the .NET app's Reports page (tests/contract, #65 step 9), for the tests that
// compare a part of it with a record before the page itself is switched over.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const CONTRACT = new URL('../../tests/contract/', import.meta.url);

/** Until the records are in the tree the comparisons show as skipped; they start by themselves with them. */
export const skip = existsSync(new URL('writes/reports-csv.mjs', CONTRACT)) ? false : 'the records of the Reports page are not in this tree yet';

/** A module of the contract test, imported when a test runs, as it has no types. */
export const contract = async (path: string) => import(new URL(path, CONTRACT).href);

interface Answer { readonly fingerprint?: { readonly body: string } }
/** The recorded answer of a case, by the name of its file in expected/ and its key. */
export function recorded(area: string, key: string): Answer {
    const records = JSON.parse(readFileSync(new URL(`expected/${area}.json`, CONTRACT), 'utf8')) as Record<string, Answer & { answer?: Answer }>;
    const record = records[key];
    assert.ok(record !== undefined, `${area}: ${key}`);
    return record.answer ?? record;
}

/** The recorded content of a page: one line for each tag and, in quotes, for each text. */
export function recordedPage(area: string, key: string): string {
    const id = recorded(area, key).fingerprint?.body;
    assert.ok(id !== undefined, `${area}: ${key} is no page`);
    return readFileSync(new URL(`expected/fragments/${id}.txt`, CONTRACT), 'utf8');
}
