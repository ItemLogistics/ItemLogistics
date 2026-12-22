// How a case is matched to its route (matchCase in lib/cases.mjs), on the real route lists. Needs no server:
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchCase, routeIndex, splitTarget } from './lib/cases.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const index = routeIndex([...read('routes.json'), ...read('routes-extra.json')]);
const match = c => matchCase(index, { method: 'GET', ...c });

test('splitTarget keeps only the handler of the query', () => {
    assert.deepEqual(splitTarget('/Settings'), { path: '/Settings', handler: null });
    assert.deepEqual(splitTarget('/Settings?tab=network'), { path: '/Settings', handler: null });
    assert.deepEqual(splitTarget('/Settings?tab=users&handler=AddUser'), { path: '/Settings', handler: 'AddUser' });
    assert.deepEqual(splitTarget('/Settings?handler='), { path: '/Settings', handler: null });
});

test('a handler case maps to its handler route', () => {
    assert.deepEqual(match({ path: '/Inventory?handler=EditItemData&id=3' }), { route: 'GET /Inventory?handler=EditItemData' });
    assert.deepEqual(match({ method: 'POST', path: '/Settings?tab=users&handler=AddUser' }),
        { route: 'POST /Settings?handler=AddUser' });
});

test('a page case with another query parameter maps to the page route', () => {
    assert.deepEqual(match({ path: '/Settings?tab=network' }), { route: 'GET /Settings' });
    assert.deepEqual(match({ path: '/Inventory' }), { route: 'GET /Inventory' });
});

test('a handler case does not cover the page without a handler', () => {
    assert.notDeepEqual(match({ path: '/Inventory?handler=EditItemData' }), { route: 'GET /Inventory' });
    assert.match(match({ path: '/Inventory?handler=EditItemData', route: '/Inventory' }).error, /handler EditItemData/);
    assert.match(match({ path: '/Inventory', route: '/Inventory?handler=EditItemData' }).error, /handler \(none\)/);
});

test('an unknown handler, a wrong method or a wrong spelling fails', () => {
    assert.match(match({ path: '/Inventory?handler=NoSuchHandler' }).error, /not in routes\.json/);
    assert.match(match({ method: 'POST', path: '/Inventory?handler=EditItemData' }).error, /not in routes\.json/);
    assert.match(match({ path: '/Inventory?handler=edititemdata' }).error, /not in routes\.json/);
});

test('an alias leads only to the route without a handler, and the path is checked against the alias', () => {
    assert.deepEqual(match({ path: '/Settings/Index' }), { route: 'GET /Settings' });
    assert.deepEqual(match({ path: '/Settings/Index?tab=users' }), { route: 'GET /Settings' });
    assert.match(match({ path: '/Inventory/Index?handler=EditItemData' }).error, /not in routes\.json/);
    assert.match(match({ method: 'POST', path: '/Settings/Index' }).error, /not in routes\.json/);
    assert.match(match({ path: '/Settings', route: '/Settings/Index' }).error, /does not fit \/Settings\/Index/);
    assert.match(match({ path: '/Settings/Index', route: '/Settings' }).error, /does not fit \/Settings$/);
});

test('a lenient case: another case, a slash at the end and a handler no route has lead to the route it names', () => {
    const odd = c => match({ lenient: true, ...c });
    assert.deepEqual(odd({ path: '/reports', route: '/Reports' }), { route: 'GET /Reports' });
    assert.deepEqual(odd({ path: '/Reports/', route: '/Reports' }), { route: 'GET /Reports' });
    assert.deepEqual(odd({ path: '/REPORTS/INDEX', route: '/Reports/Index' }), { route: 'GET /Reports' });
    assert.deepEqual(odd({ path: '/Reports?handler=exportcsv', route: '/Reports?handler=ExportCsv' }), { route: 'GET /Reports?handler=ExportCsv' });
    assert.deepEqual(odd({ path: '/Reports?handler=ExportCsv&handler=ExportLostCsv', route: '/Reports?handler=ExportCsv' }),
        { route: 'GET /Reports?handler=ExportCsv' });
    assert.deepEqual(odd({ path: '/Reports?handler=Nope', route: '/Reports' }), { route: 'GET /Reports' });
    // Still checked: the path has to be the one of the route, and a handler the page has is not the page without one
    assert.match(odd({ path: '/Settings', route: '/Reports' }).error, /does not fit/);
    assert.match(odd({ path: '/Reports//', route: '/Reports' }).error, /does not fit/);
    assert.match(odd({ path: '/Reports?handler=exportcsv', route: '/Reports' }).error, /handler ExportCsv/);
    assert.match(odd({ path: '/Reports?handler=exportcsv', route: '/Reports?handler=ExportLostCsv' }).error, /handler ExportCsv/);
    // Without lenient none of them passes
    for (const path of ['/Reports?handler=exportcsv', '/Reports?handler=Nope']) assert.match(match({ path }).error, /not in routes\.json/);
});

test('a template route checks the path sent against the template', () => {
    assert.deepEqual(match({ path: '/health' }), { route: 'GET /health' });
    assert.match(match({ path: '/health/extra', route: '/health' }).error, /does not fit/);
});
