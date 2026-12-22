// pages/handlers.ts (#65 step 9): ?handler= as Razor Pages reads it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { HANDLERS } from '../src/modules/reports/tabs.ts';
import { pageHandler } from '../src/pages/handlers.ts';

test('the first value names the handler, in any case; an unknown one or none is null', async () => {
    const app = new Hono();
    app.get('/Reports', (c) => c.json(pageHandler(c, HANDLERS)));
    const cases: [string, string | null][] = [
        ['', null], ['?tab=jobs', null], ['?handler=ExportCsv', 'ExportCsv'], ['?handler=exportcsv', 'ExportCsv'], ['?HANDLER=EXPORTJOBSCSV', 'ExportJobsCsv'],
        ['?tab=lost&handler=ExportLostCsv&show=writtenoff', 'ExportLostCsv'], ['?handler=Nope', null], ['?handler=', null], ['?handler', null],
        ['?handler=Nope&handler=ExportCsv', null], ['?handler=ExportCsv&handler=Nope', 'ExportCsv'], ['?handler=&handler=ExportCsv', null],
        ['?handler=%45xportCheckoutsCsv', 'ExportCheckoutsCsv'], ['?handler=ExportCsv%20', null], ['?handler=ExportC%C5%BFv', null],
    ];
    for (const [query, name] of cases) assert.equal(await (await app.request(`/Reports${query}`)).json(), name, query);
});
