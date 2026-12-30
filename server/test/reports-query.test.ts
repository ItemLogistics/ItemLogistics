// The query of the Reports page (#65 step 9): each key read as the .NET app reads it, also with odd values, and the
// tabs a visitor has.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CheckoutFilter } from '../src/modules/reports/data/checkout-list.ts';
import { reportQuery, type ReportQuery } from '../src/modules/reports/query.ts';
import { TABS, type Gates } from '../src/modules/reports/tabs.ts';
import { MODULES } from '../src/modules/registry.ts';
import { textsOf } from './report-helpers.ts';

const TODAY = '2026-03-31';
const EVERY = Object.fromEntries(MODULES.map((m) => [m.key, true]));
const ADMIN: Gates = { roles: ['Admin'], modules: EVERY, reconcile: true, conditions: [], services: false, software: true };
const query = (text: string, gates: Gates = ADMIN): ReportQuery => reportQuery(`http://127.0.0.1/Reports${text}`, gates, TODAY);
const tab = (text: string, gates?: Gates): string => query(text, gates).tab.name;

test('the tab counts by its first value, in any case; none or an unknown one is stock', () => {
    for (const { name } of TABS) {
        assert.equal(tab(`?tab=${name}`), name);
        assert.equal(tab(`?TAB=${name.toUpperCase()}`), name);
    }
    for (const text of ['', '?tab=', '?tab=%20', '?tab', '?tab=nope', '?tab=jobs%20', '?tab=&tab=jobs', '?tab=nope&tab=jobs', '?tab=jobs,lost', '?tab=job%C5%BF', '?handler=ExportCsv'])
        assert.equal(tab(text), 'stock', text);
    assert.equal(tab('?tab=lost&tab=jobs'), 'lost');
});

test('a tab the visitor does not have falls back to stock, whatever case it is written in', () => {
    const without = (key: string): Gates => ({ ...ADMIN, modules: { ...EVERY, [key]: false } });
    for (const [name, key] of [['jobs', 'jobs'], ['kits', 'kits'], ['reconcile', 'kits'], ['maintenance', 'maintenance'], ['valuation', 'cost'], ['forecast', 'forecast'], ['barcodes', 'labels'], ['pieces', 'asset-number']] as const)
        for (const written of [name, name.toUpperCase()]) assert.equal(tab(`?tab=${written}`, without(key)), 'stock', written);
    assert.equal(tab('?tab=reconcile', { ...ADMIN, reconcile: false, conditions: [] }), 'stock');
    assert.equal(tab('?tab=kits', { ...ADMIN, reconcile: false, conditions: [] }), 'kits');
    assert.deepEqual([tab('?tab=Software'), tab('?tab=software', { ...ADMIN, software: false })], ['software', 'stock']);
    const viewer: Gates = { ...ADMIN, roles: ['Viewer'] };
    assert.deepEqual(TABS.filter((x) => !x.shown(viewer)).map((x) => x.name), ['audit', 'valuation', 'forecast']);
    // The audit history is for an admin alone, and only with its module
    for (const roles of [['Manager'], ['Viewer'], ['Staff'], []]) assert.equal(tab('?tab=Audit', { ...ADMIN, roles }), 'stock', roles.join());
    assert.equal(tab('?tab=audit', without('audit')), 'stock');
    assert.equal(tab('?tab=Valuation', viewer), 'stock');
    assert.equal(tab('?tab=Valuation', { ...ADMIN, roles: ['Manager'] }), 'valuation');
    assert.deepEqual(TABS.filter((x) => x.shown({ roles: ['Viewer'], modules: {}, reconcile: true, conditions: [], services: false, software: false })).map((x) => x.name),
        ['stock', 'checkout', 'lost', 'inventory', 'expiry', 'activity']);
});

test('the tabs are in the order of the navigation, with their titles and exports', () => {
    assert.deepEqual(TABS.map((x) => x.name), ['stock', 'checkout', 'lost', 'inventory', 'pieces', 'software', 'kits', 'reconcile', 'expiry', 'barcodes', 'activity', 'audit', 'valuation', 'forecast', 'maintenance', 'jobs']);
    assert.deepEqual(TABS.filter((x) => x.export !== 'ExportCsv').map((x) => [x.name, x.export]),
        [['checkout', 'ExportCheckoutsCsv'], ['lost', 'ExportLostCsv'], ['pieces', 'ExportPiecesCsv'], ['software', 'ExportSoftwareCsv'], ['audit', 'ExportAuditCsv'], ['jobs', 'ExportJobsCsv']]);
    const titles = (lang: string, state: { onlyOut: boolean; writtenOff: boolean; installed?: boolean }): string[] => TABS.map((x) => x.title(textsOf(lang), { installed: false, ...state }));
    assert.deepEqual(titles('en', { onlyOut: true, writtenOff: false }), ['Stock Levels Report', 'Checked Out Items', 'Lost Items Report', 'Take Inventory', 'Serial numbers', 'Software and licences', 'Incomplete Kits',
        'Kit Reconciliation', 'Expiry Report', 'Barcode Sheet', 'Activity Log', 'Audit history', 'Inventory Valuation', 'Consumption Forecast', 'Maintenance Due Report', 'Jobs Report']);
    assert.deepEqual(titles('en', { onlyOut: false, writtenOff: true }).slice(1, 3), ['Checkouts', 'Written-Off Items']);
    assert.equal(titles('en', { onlyOut: true, installed: true, writtenOff: false })[1], 'Installed Parts');
    // Every text is translated
    for (const state of [{ onlyOut: true, writtenOff: false }, { onlyOut: false, writtenOff: true }, { onlyOut: true, installed: true, writtenOff: false }])
        titles('de', state).forEach((title, i) => assert.notEqual(title, titles('en', state)[i]));
});

const checkouts = (text: string): CheckoutFilter => query(text).checkouts;
const OUT: CheckoutFilter = { show: 'Out', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: true };

test('the checkouts show what is out unless one other state is named', () => {
    for (const text of ['', '?show=', '?show=nope', '?show=out', '?show=0', '?show=Used', '?show=4', '?show=6', '?show=Lost,Lost', '?show=Lost&show=Lost', '?show=Returned,Lost', '?from=2026-01-01&to=2026-01-02'])
        assert.deepEqual(checkouts(text), OUT, text);
    for (const [text, show] of [['?show=lost', 'Lost'], ['?show=%20WRITTENOFF%20', 'WrittenOff'], ['?show=5', 'All'], ['?show=%2B1', 'Returned'], ['?show=&show=All', 'All']] as const)
        assert.deepEqual(checkouts(text), { ...OUT, show, from: '2026-03-01' }, text);
});

test('people, installed parts and what is in check are lists of their own, by name in any case and without a period (#11)', () => {
    for (const [text, show] of [['People', 'People'], ['people', 'People'], ['INSTALLED', 'Installed'], ['expectedback', 'ExpectedBack'], ['inCheck', 'InCheck'], ['%20installed%20', 'Installed']] as const) {
        assert.deepEqual(checkouts(`?show=${text}`), { ...OUT, show }, text);
        assert.deepEqual(checkouts(`?show=${text}&from=2026-01-01&to=2026-01-02&client=4&q=a`), { ...OUT, show, clientId: 4, text: 'a' }, text);
        assert.equal(checkouts(`?show=${text}&overdue=true`).onlyOverdue, show === 'People', text);
    }
    assert.equal(checkouts('?show=Installed&show=').show, 'Installed');
    // One value, no number, and no list
    for (const text of ['Installed,People', 'Installed,Lost', 'Installed&show=Lost', 'In%20check', '7', '8']) assert.deepEqual(checkouts(`?show=${text}`), OUT, text);
    assert.equal(query('?show=Installed').jobs.show, 'All');
});

test('overdue is one value, exactly true, and only for what is out', () => {
    assert.equal(checkouts('?overdue=true').onlyOverdue, true);
    for (const text of ['?overdue=True', '?overdue=on', '?overdue=', '?overdue=true&overdue=true', '?overdue=true&overdue=', '?overdue=%20true', '?show=All&overdue=true'])
        assert.equal(checkouts(text).onlyOverdue, false, text);
});

test('the period goes back 30 days unless the address has a first day, even an empty one', () => {
    const period = (text: string): (string | null)[] => [checkouts(text).from, checkouts(text).to];
    assert.deepEqual(period('?show=All'), ['2026-03-01', null]);
    assert.deepEqual(period('?show=All&to=2026-03-15'), ['2026-03-01', '2026-03-15']);
    assert.deepEqual(period('?show=All&from='), [null, null]);
    assert.deepEqual(period('?show=All&from'), [null, null]);
    assert.deepEqual(period('?show=All&from=soon&to=2026-02-30'), [null, null]);
    assert.deepEqual(period('?show=All&FROM=1.2.2026&to=2/3/2026'), ['2026-02-01', '2026-02-03']);
    assert.deepEqual(period('?show=All&from=2026-02-01&from=2026-02-02'), [null, null]);
    assert.deepEqual(period('?show=All&from=2026-02-01&from='), ['2026-02-01', null]);
});

test('the client is a whole number, a text is trimmed and an empty one filters nothing', () => {
    for (const [text, id] of [['5', 5], ['%205', 5], ['%2B5', 5], ['0005', 5], ['-1', -1], ['', null], ['x', null], ['5.0', null], ['5,6', null], ['99999999999', null]] as const)
        assert.equal(checkouts(`?client=${text}`).clientId, id, text);
    assert.equal(checkouts('?client=5&client=6').clientId, null);
    assert.equal(checkouts('?client=5&client=').clientId, 5);
    for (const [text, q] of [['?q=%20a+b%C2%A0', 'a b'], ['?q=+', null], ['?q=a&q=b', 'a,b'], ['?q=a&q=', 'a'], ['?Q=%C3%A4', 'ä'], ['', null]] as const)
        assert.equal(checkouts(text).text, q, text);
});

test('the jobs are filtered by texts and one kind of line', () => {
    assert.deepEqual(query('?client=%20M%C3%BCller%20&job=J-1&item=drill&show=used').jobs, { client: 'Müller', jobNumber: 'J-1', item: 'drill', show: 'Used' });
    for (const text of ['', '?show=nope', '?show=Out,Lost', '?show=7', '?client=&job=+&item=']) assert.deepEqual(query(text).jobs, { client: null, jobNumber: null, item: null, show: 'All' }, text);
    // The same number names another line than another checkout state
    assert.equal(query('?show=1').jobs.show, 'Reusable');
});

test('written off is one value, exactly so, and only it has a period', () => {
    assert.deepEqual(query('?show=writtenoff&from=2026-01-01').lost, { writtenOff: true, from: '2026-01-01', to: null });
    for (const text of ['?show=WrittenOff&from=2026-01-01', '?show=writtenoff&show=&from=2026-01-01', '?from=2026-01-01'])
        assert.deepEqual(query(text).lost, { writtenOff: false, from: null, to: null }, text);
});

test('the labels are those of the locations or the serial numbers for one value, exactly so; the one to tick is taken as written', () => {
    assert.deepEqual(query('?show=locations&pick=5').labels, { show: 'locations', pick: '5' });
    assert.deepEqual(query('?show=serials&pick=7').labels, { show: 'serials', pick: '7' });
    assert.deepEqual(query('?show=Locations&pick=%205').labels, { show: 'items', pick: ' 5' });
    assert.deepEqual(query('?show=locations&show=&pick=5&pick=6').labels, { show: 'items', pick: '5,6' });
    for (const text of ['', '?show=items', '?show=Serials', '?show=serials&show=', '?show=serials&show=locations', '?show=writtenoff']) assert.equal(query(text).labels.show, 'items', text);
});

test('the labels are those of the seals only while their module is on (#460)', () => {
    const labels = (on: boolean): ReportQuery['labels'] => query('?show=seals&pick=7', { ...ADMIN, modules: { ...EVERY, seals: on } }).labels;
    assert.deepEqual([labels(true), labels(false)], [{ show: 'seals', pick: '7' }, { show: 'items', pick: '7' }]);
});

test('the activity has the days of the address and no default', () => {
    assert.deepEqual(query('?tab=activity').activity, { from: null, to: null });
    assert.deepEqual(query('?tab=activity&from=2026-01-01&to=nope').activity, { from: '2026-01-01', to: null });
});
