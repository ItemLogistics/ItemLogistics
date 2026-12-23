// How a case is matched to its route (matchCase in lib/cases.mjs), on the real route lists. Needs no server:
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRoutes, matchCase, routeIndex, splitTarget } from './lib/cases.mjs';

const index = routeIndex(loadRoutes());
const match = c => matchCase(index, { method: 'GET', ...c });

test('splitTarget keeps only the handler of the query', () => {
    assert.deepEqual(splitTarget('/Settings'), { path: '/Settings', handler: null });
    assert.deepEqual(splitTarget('/Settings?tab=network'), { path: '/Settings', handler: null });
    assert.deepEqual(splitTarget('/Settings?tab=users&handler=AddUser'), { path: '/Settings', handler: 'AddUser' });
    assert.deepEqual(splitTarget('/Settings?handler='), { path: '/Settings', handler: null });
});

test('a handler case maps to its handler route', () => {
    assert.deepEqual(match({ path: '/Settings?handler=CategoryItemsJson&id=3' }), { route: 'GET /Settings?handler=CategoryItemsJson' });
    assert.deepEqual(match({ method: 'POST', path: '/Settings?tab=users&handler=AddUser' }),
        { route: 'POST /Settings?handler=AddUser' });
});

test('a page case with another query parameter maps to the page route', () => {
    assert.deepEqual(match({ path: '/Settings?tab=network' }), { route: 'GET /Settings' });
    assert.deepEqual(match({ path: '/Inventory' }), { route: 'GET /Inventory' });
});

test('a handler case does not cover the page without a handler', () => {
    assert.notDeepEqual(match({ path: '/Settings?handler=CategoryItemsJson' }), { route: 'GET /Settings' });
    assert.match(match({ path: '/Settings?handler=CategoryItemsJson', route: '/Settings' }).error, /handler CategoryItemsJson/);
    assert.match(match({ path: '/Settings', route: '/Settings?handler=CategoryItemsJson' }).error, /handler \(none\)/);
});

test('an unknown handler, a wrong method or a wrong spelling fails', () => {
    assert.match(match({ path: '/Inventory?handler=NoSuchHandler' }).error, /not in routes\.json/);
    assert.match(match({ method: 'POST', path: '/Settings?handler=CategoryItemsJson' }).error, /not in routes\.json/);
    assert.match(match({ path: '/Settings?handler=categoryitemsjson' }).error, /not in routes\.json/);
});

// No page of the list has an alias any more: Node's pages have a row of their own for each address
test('an alias leads only to the route without a handler, and the path is checked against the alias', () => {
    const page = { method: 'GET', kind: 'page', aliases: ['/Old/Index'] };
    const old = routeIndex([{ ...page, path: '/Old' }, { ...page, path: '/Old?handler=Rows' }]);
    const at = c => matchCase(old, { method: 'GET', ...c });
    assert.deepEqual(at({ path: '/Old/Index' }), { route: 'GET /Old' });
    assert.deepEqual(at({ path: '/Old/Index?category=1' }), { route: 'GET /Old' });
    assert.match(at({ path: '/Old/Index?handler=Rows' }).error, /not in routes\.json/);
    assert.match(at({ method: 'POST', path: '/Old/Index' }).error, /not in routes\.json/);
    assert.match(at({ path: '/Old', route: '/Old/Index' }).error, /does not fit \/Old\/Index/);
    assert.match(at({ path: '/Old/Index', route: '/Old' }).error, /does not fit \/Old$/);
});

test('a lenient case: another case, a slash at the end and a handler no route has lead to the route it names', () => {
    const odd = c => match({ lenient: true, ...c });
    assert.deepEqual(odd({ path: '/reports', route: '/Reports' }), { route: 'GET /Reports' });
    assert.deepEqual(odd({ path: '/Reports/', route: '/Reports' }), { route: 'GET /Reports' });
    assert.deepEqual(odd({ path: '/REPORTS/INDEX', route: '/Reports/Index' }), { route: 'GET /Reports/Index' });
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
