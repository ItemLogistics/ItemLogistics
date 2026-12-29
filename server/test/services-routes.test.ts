// The contracts of the clients (#461) over HTTP (src/modules/services/routes.ts, view.ts): what each role may, the answers and refusals, the day in the
// zone of the site, the page with its filters and windows, the part in the window of a client, the name an admin chose, and texts that look like markup.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { withServices } from './service-helpers.ts';
import { answer, JSON_TYPE, justSent, setting, sql, stepApp, type Call } from './step7-helpers.ts';

type Json = Record<string, unknown>;
const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url'), KEY = 'services-test-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'], GONE = 'This entry no longer exists.';

/** zone: that of the site; at: now. */
function fixture(t: TestContext, zone = 'Pacific/Auckland', at = '2026-12-15T12:00:00Z') {
    const s = withServices(t);
    setting(s.file, 'general.timezone', zone);
    const { call } = stepApp(s.file, Date.parse(at));
    const post = async (action: string, body: unknown, more: Call = {}) => answer(await call(`/api/services/${action}`, { method: 'POST', body, ...more, headers: { [USER_HEADER]: KIM } }));
    const read = async (path: string, roles: string | null = 'Viewer'): Promise<[number, unknown]> => {
        const res = await call(path, { roles }), text = await res.text();
        return [res.status, text === '' ? null : JSON.parse(text) as unknown];
    };
    const app = createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => Date.parse(at) });
    const page = async (path = '/Services', { role = 'Manager', lang = 'en' } = {}): Promise<string> => {
        const state = shell({ user: {}, path: path.split('?')[0]!, returnUrl: encodeURIComponent(path), zone });
        const res = await app.request(path, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, ...justSent(), [SHELL_HEADER]: encodeShell(state) } });
        assert.equal(res.status, 200, path);
        return await res.text();
    };
    return { ...s, call, post, read, page };
}
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();
const rowsOf = (page: string): string[] => [...page.matchAll(/<tr class="il-line"[\s\S]*?<\/tr>/g)].map(([row]) => textOf(row));
const block = (page: string, id = 'services-page'): Json => JSON.parse(new RegExp(`id="${id}">([\\s\\S]*?)</script>`).exec(page)![1]!) as Json;
const scripts = (page: string): string[] => [...page.matchAll(/<script src="\/js\/([a-z-]*service[a-z-]*)\.js/g)].map((m) => m[1]!);
const BODY = { name: 'SLA', number: 'V-1', startsOn: '2026-01-01', endsOn: '2027-01-14', notes: 'by phone' };

test('add, change, read and delete: the answers, what has ended last, and unknown Ids', async (t) => {
    const s = fixture(t), full = { id: 1, ...BODY, state: 'soon', client: { id: 4, name: 'Ada Miller' } }, nothing = { out: [], lost: [], others: [] };
    const booked = async (action: string, body: Json): Promise<Json> => { const [status, type, text] = await s.post(action, body); assert.deepEqual([status, type], [200, JSON_TYPE], text); return JSON.parse(text) as Json; };
    assert.deepEqual(await booked('add', { requestId: 'r1', clientId: 4, ...BODY }), full);
    assert.deepEqual(await booked('add', { requestId: 'r1', clientId: 4, ...BODY }), full, 'the same request again');
    assert.deepEqual(await s.read('/api/services/1'), [200, { ...full, ...nothing }]);
    // Another client in the body of a change is not read
    assert.deepEqual(await booked('change', { id: 1, clientId: 5, ...BODY, name: 'Updates', endsOn: '2026-12-15' }), { ...full, name: 'Updates', endsOn: '2026-12-15', state: 'ended' });
    await booked('add', { clientId: 4, name: 'Maintenance' });
    await booked('add', { clientId: 4, name: 'Later', startsOn: '2027-01-01', endsOn: '2028-01-01' });
    const none = { number: null, startsOn: null, endsOn: null };
    assert.deepEqual(await s.read('/api/clients/4/services'), [200, [
        { id: 3, ...none, name: 'Later', startsOn: '2027-01-01', endsOn: '2028-01-01', state: 'planned' }, { id: 2, ...none, name: 'Maintenance', state: 'active' },
        { id: 1, name: 'Updates', number: 'V-1', startsOn: '2026-01-01', endsOn: '2026-12-15', state: 'ended' }]]);
    assert.deepEqual(await s.read('/api/clients/5/services'), [200, []]);
    for (const path of ['/api/services/99', '/api/services/x', '/api/clients/99/services']) assert.deepEqual(await s.read(path), [404, null], path);
    assert.deepEqual(await s.post('delete', { id: 2 }), [200, null, '']);
    for (const action of ['change', 'delete']) assert.deepEqual(await s.post(action, { id: 2, name: 'x' }), [400, 'text/plain', GONE], action);
    assert.deepEqual(await s.post('add', { ...BODY }), [400, 'text/plain', 'Choose a client.']);
    assert.deepEqual(await s.post('add', { clientId: 4, ...BODY, endsOn: '2025-01-01' }, { culture: 'de' }), [400, 'text/plain', 'Das Ende liegt vor dem Beginn.']);
});

test('the day is that of the site: in Auckland it is the 16th already', async (t) => {
    for (const [zone, state] of [['Pacific/Auckland', 'ended'], ['UTC', 'soon']] as const) {
        const s = fixture(t, zone), { id } = await s.entry({ endsOn: '2026-12-15' });
        assert.equal(((await s.read(`/api/services/${id}`))[1] as Json)['state'], state);
        assert.equal(rowsOf(await s.page()).length, state === 'ended' ? 0 : 1);
    }
});

test('who may what: every signed-in visitor reads, Admin and Manager book, and while the module is off there is nothing', async (t) => {
    const s = fixture(t), { id } = await s.entry();
    for (const roles of [...ROLES, null]) {
        for (const path of ['/Services', `/api/services/${id}`, '/api/clients/4/services']) if (path !== '/Services' || roles === null) assert.equal((await s.call(path, { roles })).status, roles === null ? 403 : 200, `${roles} ${path}`);
        const books = roles === 'Admin' || roles === 'Manager';
        for (const action of ['add', 'change', 'delete']) {
            assert.equal((await s.post(action, action === 'add' ? {} : { id: 99, name: 'x' }, { roles }))[0], books ? 400 : 403, `${roles} ${action}`);
            if (books) for (const body of ['{', '[]', '{"id":"x","clientId":"x"}']) assert.deepEqual(await s.post(action, body, { roles }), [400, JSON_TYPE, '{"error":"The request is not valid."}'], `${action} ${body}`);
        }
    }
    for (const action of ['add', 'change', 'delete']) assert.equal((await s.call(`/api/services/${action}`, { method: 'POST', body: { id } })).status, 503, `${action} without an account`);
    setting(s.file, 'module.services.enabled', 'false');
    for (const path of ['/Services', `/api/services/${id}`, '/api/clients/4/services']) assert.equal((await s.call(path)).status, 404, path);
    assert.equal((await s.post('delete', { id }))[0], 404);
    assert.equal(s.stored().length, 1);
});

test('the page: what has not ended, the earliest end first; the search, the client and what else is shown', async (t) => {
    const s = fixture(t);
    await s.entry({ name: 'Maintenance' }, 5);
    await s.entry({ name: 'Updates', number: 'V-7', startsOn: '2026-01-01', endsOn: '2027-01-14' });
    await s.entry({ name: 'SLA', startsOn: '2027-02-01' });
    await s.entry({ name: 'Old', endsOn: '2026-12-15' });
    const updates = 'Updates Ada Miller V-7 Start Jan 1, 2026 End Jan 14, 2027 Ends soon', sla = 'SLA Ada Miller Start Feb 1, 2027 No end Not started yet', bea = 'Maintenance Bea No end Active', old = 'Old Ada Miller End Dec 15, 2026 Ended';
    for (const [query, rows] of [
        ['', [updates, bea, sla]], ['?show=ended', [old]], ['?show=ALL', [old, updates, bea, sla]], ['?show=x', [updates, bea, sla]], ['?q=v-7', [updates]], ['?q=%20bea%20', [bea]], ['?q=miller&show=all', [old, updates, sla]],
        ['?client=4', [updates, sla]], ['?client=4&q=sla', [sla]], ['?client=99', []], ['?q=nothing', []],
    ] as const) {
        const page = await s.page(`/Services${query}`);
        assert.deepEqual(rowsOf(page), rows, query);
        assert.ok(textOf(page).includes(rows.length === 1 ? '1 entry' : `${rows.length} entries`), query);
        assert.equal(page.includes('Nothing matches the filter.'), rows.length === 0);
        assert.equal(page.includes('>Clear filters</a>'), query !== '' && query !== '?show=x', query);
    }
    // The cross takes away the client and keeps the rest; the search keeps the client
    const page = await s.page('/Services?client=4&q=a%26b&show=all');
    assert.match(page, /<a class="il-chip il-srv-whose" href="\/Services\?q=a%26b&amp;show=all" aria-label="Remove: Client: Ada Miller">/);
    assert.ok(page.includes('<input type="hidden" name="client" value="4" />') && page.includes('value="a&amp;b"'));
    assert.deepEqual(rowsOf(await s.page('/Services', { lang: 'de' }))[0], 'Updates Ada Miller V-7 Beginn 1. Jan. 2026 Ende 14. Jan. 2027 Endet bald');
    assert.ok(textOf(await fixture(t).page()).includes('Nothing here.'));
});

test('one that has ended stands at the top of the list while something is out under it, with how much; what was lost alone does not keep it there', async (t) => {
    const s = fixture(t), drill = s.drill('Drill', 9), { id } = await s.entry({ name: 'Old', endsOn: '2026-12-15' });
    await s.entry();
    await s.entry({ name: 'Soon', endsOn: '2026-12-20' });
    const [one, two, lost] = [await s.out(drill, null, { quantity: 3 }), await s.out(drill), await s.out(drill)];
    for (const record of [one, two, lost]) s.link('CheckoutRecords', record, id);
    await s.lose(lost);
    const soon = 'Soon Ada Miller End Dec 20, 2026 Ends soon', none = 'Maintenance Ada Miller No end Active';
    assert.deepEqual(rowsOf(await s.page()), ['Old Ada Miller End Dec 15, 2026 Ended Checkouts 2 1 lost', soon, none]);
    assert.equal(rowsOf(await s.page('/Services', { lang: 'de' }))[0], 'Old Ada Miller Ende 15. Dez. 2026 Beendet Ausleihen 2 1 verloren');
    assert.match(await s.page(), /<option value="current" selected="selected">Not ended or still out<\/option>/);
    for (const record of [one, two]) await s.back(record);
    assert.deepEqual(rowsOf(await s.page()), [soon, none]);
    assert.deepEqual(rowsOf(await s.page('/Services?show=ended')), ['Old Ada Miller End Dec 15, 2026 Ended Checkouts 0 1 lost']);
});

test('each role gets what it may do, and the window or the form the address asks for', async (t) => {
    const s = fixture(t);
    await s.entry();
    for (const role of ROLES) {
        const page = await s.page('/Services?client=4&add=1', { role }), books = role === 'Admin' || role === 'Manager';
        for (const part of ['id="service-add"', 'id="serviceEditModal"', 'id="serviceDeleteModal"', 'id="service-edit"', 'id="service-names"']) assert.equal(page.includes(part), books, `${role} ${part}`);
        assert.ok(page.includes('id="serviceViewModal"'), role);
        assert.deepEqual([block(page), scripts(page)], [{ open: null, ...(books ? { add: true } : {}), ...(role === 'Viewer' ? {} : { canAssign: true }), ...(role === 'Staff' ? {} : { canReport: true }), client: { id: 4, name: 'Ada Miller' } },
            [...(role === 'Viewer' ? [] : ['service-pick', 'service-link']), 'service-words', 'service-out', 'services']], role);
        assert.match(page, /<a href="\/Services" class="topnav-link active" aria-current="page" title="Contracts">/);
    }
    assert.deepEqual(block(await s.page('/Services?open=1')), { open: 1, canAssign: true, canReport: true });
    assert.deepEqual(block(await s.page('/Services?client=99&open=x')), { open: null, canAssign: true, canReport: true });
    // Without the reports there is no way to them
    setting(s.file, 'module.reports.enabled', 'false');
    assert.deepEqual(block(await s.page('/Services')), { open: null, canAssign: true });
});

test('an entry says whether the report has a checkout of it, open or ended; a kit without any other item is not in it', async (t) => {
    const s = fixture(t), drill = s.drill('Drill', 9), { id } = await s.entry(), { id: other } = await s.entry({ name: 'SLA' });
    const inReport = async (): Promise<unknown[]> => Promise.all([id, other].map(async (one) => ((await s.read(`/api/services/${one}`))[1] as Json)['inReport']));
    sql(s.file, "INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation, ClientId, ServiceId) VALUES (?, 'Ada Miller', 1, '2026-12-01 08:00:00', 0, 0, 4, ?)", s.kit('Box of screws', []), id);
    assert.deepEqual([(((await s.read(`/api/services/${id}`))[1] as Json)['out'] as Json[]).length, await inReport()], [1, [undefined, undefined]]);
    const record = await s.out(drill);
    s.link('CheckoutRecords', record, id);
    assert.deepEqual(await inReport(), [true, undefined]);
    await s.back(record);
    assert.deepEqual(await inReport(), [true, undefined], 'also once it is over');
});

test('a chosen name stands in the menu, on the page and for the scripts, in every language; markup is text everywhere', async (t) => {
    const s = fixture(t), odd = '<b>"x"</script>';
    s.client(6, null, odd, null);
    await s.entry({ name: odd, number: odd }, 6);
    for (const [name, lang, title] of [['', 'de', 'Verträge'], ['Sub Services', 'de', 'Sub Services'], ['=1+1', 'en', '=1+1'], ['Nr; "x"', 'en', 'Nr; &quot;x&quot;'], [odd, 'en', '&lt;b&gt;&quot;x&quot;&lt;/script&gt;'], ['N'.repeat(40), 'en', 'N'.repeat(40)]] as const) {
        setting(s.file, 'module.services.name', name);
        const page = await s.page('/Services?client=6', { lang });
        for (const part of [`<h1 class="mb-0">${title}</h1>`, ` title="${title}"`, `<title>${title} - ItemLogistics</title>`, `aria-label="${title}"`]) assert.ok(page.includes(part), `${name}: ${part}`);
        assert.ok(!page.includes(odd), name);
        assert.deepEqual(rowsOf(page).map((row) => row.slice(0, odd.length)), [odd]);
        assert.deepEqual([(block(page)['client'] as Json)['name'], (block(page, 'app-config')['services'] as Json)['all']], [odd, name || 'Verträge']);
    }
});

test('the scripts of the Terminal, which has a block of its own, get the name too, and nothing while the module is off', async (t) => {
    const s = fixture(t), told = async (path: string, lang: string): Promise<unknown> => block(await s.page(path, { lang, role: 'Admin' }), 'app-config')['services'];
    for (const path of ['/Terminal', '/Clients']) {
        setting(s.file, 'module.services.enabled', 'true');
        setting(s.file, 'module.services.name', '');
        assert.deepEqual([await told(path, 'en'), await told(path, 'de')], [{ all: 'Contracts', one: 'Contract' }, { all: 'Verträge', one: 'Vertrag' }], path);
        setting(s.file, 'module.services.name', 'Sub Services');
        assert.deepEqual(await told(path, 'de'), { all: 'Sub Services', one: 'Sub Services' }, path);
        setting(s.file, 'module.services.enabled', 'false');
        assert.equal(await told(path, 'en'), undefined, path);
    }
});

test('the Clients page reads the entries of a client only while the module is on and there is any', async (t) => {
    const s = fixture(t), has = async (role = 'Manager'): Promise<string[]> => scripts(await s.page('/Clients', { role }));
    const bare = async () => (await s.page('/Clients')).replace(/((?:RequestVerificationToken" type="hidden"|id="af-token") value=)"[^"]*"/g, '$1'), plain = await bare();
    // What a checkout needs is there as soon as the module is on: a page stays open, and the first entry can come meanwhile
    const book = ['service-pick', 'service-link'], both = ['service-words', 'client-services'];
    assert.deepEqual([await has(), await has('Viewer')], [book, []]);
    const { id } = await s.entry();
    assert.deepEqual([await has(), await has('Viewer')], [[...book, ...both], both]);
    // One that an older release left behind counts as none
    sql(s.file, 'UPDATE ClientServices SET ClientId = 77 WHERE Id = ?', id);
    assert.deepEqual((await bare()).split('\n'), plain.split('\n'));
    sql(s.file, 'UPDATE ClientServices SET ClientId = 4 WHERE Id = ?', id);
    setting(s.file, 'module.services.enabled', 'false');
    assert.deepEqual(await has(), []);
});
