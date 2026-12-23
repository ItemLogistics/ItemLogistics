// What the contract test recorded of a page (tests/contract), for the tests that compare a part of it with a record.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SAFE_HEADERS } from '../src/front/pipeline.ts';

const CONTRACT = new URL('../../tests/contract/', import.meta.url);

/** A module of the contract test, imported when a test runs, as it has no types. */
export const contract = async (path: string) => import(new URL(path, CONTRACT).href);

/** Of the recorded names of headers those the app sends itself: without the ones the front puts on every answer. */
export const ownHeaders = (names: readonly string[]): string[] => names.filter((n) => !SAFE_HEADERS.some(([name]) => name.toLowerCase() === n));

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
