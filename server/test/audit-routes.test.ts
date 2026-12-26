// What the audit history (#236) has of each route that changes data or hands it out: tests/contract/audit-routes.json says "rows"
// (an entry follows from the changed rows), "event" (src/audit/events.ts), or "none: " and why. A new route, a new handler of a
// page or a new file to download fails here until somebody decides. Whether the list is true is checked by
// tests/contract/run.sh, which sends every write and compares the rows with the entries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HANDLERS } from '../src/modules/reports/tabs.ts';
import { GET_HANDLERS, POST_HANDLERS } from '../src/modules/settings/handlers.ts';
import { ROUTES } from '../src/routes/table.ts';
import { contract } from './contract-records.ts';

const LIST = JSON.parse(readFileSync(new URL('../../tests/contract/audit-routes.json', import.meta.url), 'utf8')) as Record<string, string>;
/** The handlers of the Settings page that only read for the page itself. */
const FOR_THE_PAGE = ['CategoryItemsJson', 'LocationItemsJson', 'LocationsJson', 'RestoreAnswer', 'TagItemsJson'];

test('every route that changes data or hands it out is in the list, and nothing else', async () => {
    const { WRITING_GETS } = await contract('lib/writes.mjs') as { WRITING_GETS: string[] };
    const wanted = [
        ...ROUTES.filter(({ method }) => method !== 'GET').flatMap(({ method, pattern, handlers = [] }) =>
            [`${method} ${pattern}`, ...handlers.map((name) => `${method} ${pattern}?handler=${name}`)]),
        ...Object.keys(POST_HANDLERS).map((name) => `POST /Settings?handler=${name}`),
        ...HANDLERS.map((name) => `GET /Reports?handler=${name}`),
        ...Object.keys(GET_HANDLERS).filter((name) => !FOR_THE_PAGE.includes(name)).map((name) => `GET /Settings?handler=${name}`),
        ...ROUTES.filter(({ method, pattern }) => method === 'GET' && pattern.endsWith('.csv')).map(({ pattern }) => `GET ${pattern}`),
        ...WRITING_GETS,
    ];
    assert.deepEqual(Object.keys(LIST).sort(), [...new Set(wanted)].sort());
    assert.deepEqual(FOR_THE_PAGE.filter((name) => !(name in GET_HANDLERS)), []);
});

test('each says rows, event, or none with a reason', () => {
    assert.deepEqual(Object.entries(LIST).filter(([, has]) => has !== 'rows' && has !== 'event' && !/^none: .{20,}$/.test(has)), []);
});
