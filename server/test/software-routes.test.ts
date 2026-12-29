// The software and the licences (#459) over HTTP (src/modules/software/routes.ts, view.ts): what each role may, the answers and refusals, the day in the
// zone of the site, the page with its filters and windows, and texts that look like markup. The key has its own test, software-key.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { licence, software, withSoftware } from './software-helpers.ts';
import { answer, JSON_TYPE, justSent, setting, sql, stepApp, type Call } from './step7-helpers.ts';

type Json = Record<string, unknown>;
const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url'), KEY = 'software-test-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'], GONE = 'This entry no longer exists.';

/** zone: that of the site; at: now. */
function fixture(t: TestContext, zone = 'Pacific/Auckland', at = '2026-12-15T12:00:00Z') {
    const s = withSoftware(t);
    setting(s.file, 'general.timezone', zone);
    const { call, time } = stepApp(s.file, Date.parse(at));
    const post = async (action: string, body: unknown, more: Call = {}) => answer(await call(`/api/software/${action}`, { method: 'POST', body, ...more, headers: { [USER_HEADER]: KIM } }));
    const read = async (id: number | string, roles: string | null = 'Manager'): Promise<[number, Json | null]> => {
        const res = await call(`/api/software/${id}`, { roles }), text = await res.text();
        assert.match(res.headers.get('cache-control') ?? '', /no-store/);
        return [res.status, text === '' ? null : JSON.parse(text) as Json];
    };
    const app = createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => Date.parse(at) });
    const page = async (query = '', { role = 'Manager', lang = 'en' } = {}): Promise<string> => {
        const path = `/Software${query}`, state = shell({ user: {}, path: '/Software', returnUrl: encodeURIComponent(path), zone });
        const res = await app.request(path, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, ...justSent(), [SHELL_HEADER]: encodeShell(state) } });
        assert.equal(res.status, 200, path);
        return await res.text();
    };
    return { ...s, call, time, post, read, page };
}
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();
const rowsOf = (page: string): string[] => [...page.matchAll(/<tr class="il-line"[\s\S]*?<\/tr>/g)].map(([row]) => textOf(row));
const block = (page: string): Json => JSON.parse(/id="software-page">([\s\S]*?)<\/script>/.exec(page)![1]!) as Json;
const scripts = (page: string): string[] => [...page.matchAll(/<script src="\/js\/(software[a-z-]*)\.js/g)].map((m) => m[1]!);

const NONE = { version: null, endsOn: null, remindDays: null, checkEvery: null, checkUnit: null, nextCheckOn: null, checkedOn: null, checkedBy: null };
const BODY = { name: 'Adobe CC', version: '2026', seats: 10, key: 'AB-12', endsOn: '2027-01-14', remindDays: 60, checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-02', notes: 'by phone' };

test('add, change, read and delete: the answers, the same request twice, and unknown Ids', async (t) => {
    const s = fixture(t), { key: _key, ...shown } = BODY;
    const booked = async (action: string, body: Json): Promise<Json> => { const [status, type, text] = await s.post(action, body); assert.deepEqual([status, type], [200, JSON_TYPE], text); return JSON.parse(text) as Json; };
    const added = await booked('add', { requestId: 'r1', kind: 'licence', ...BODY }), full = { id: 1, kind: 'licence', ...shown, used: 0, state: 'soon', isQuiet: false, checkedOn: null, checkedBy: null, hasKey: true };
    assert.deepEqual(added, { ...full, updatedAt: added['updatedAt'] });
    assert.match(String(added['updatedAt']), /^2026-12-15T12:00:00/);
    assert.deepEqual(await booked('add', { requestId: 'r1', kind: 'licence', ...BODY }), added, 'the same request again');
    assert.deepEqual(await s.read(1), [200, { ...added, title: 'Adobe CC 2026', devices: [] }]);
    for (const role of ['Staff', 'Viewer']) { const { notes: _notes, hasKey: _has, ...open } = added; assert.deepEqual(await s.read(1, role), [200, { ...open, title: 'Adobe CC 2026', devices: [] }], role); }

    s.time.add(60_000);
    const { key: _, ...noKey } = BODY, asked = { requestId: 'r2', id: 1, updatedAt: added['updatedAt'], removeKey: false, ...noKey, endsOn: '2026-12-15' };
    const changed = await booked('change', { ...asked, kind: 'software' });
    assert.deepEqual(changed, { ...added, endsOn: '2026-12-15', state: 'expired', updatedAt: changed['updatedAt'] }, 'another kind in the body of a change is not read');
    assert.notEqual(changed['updatedAt'], added['updatedAt']);
    assert.deepEqual(await booked('change', asked), changed, 'its answer was lost');
    assert.deepEqual(await s.post('change', { ...asked, requestId: 'r3' }), [400, 'text/plain', 'This entry was changed in the meantime. Open it again.']);
    assert.deepEqual(await booked('change', { ...asked, requestId: 'r4', updatedAt: changed['updatedAt'], removeKey: true }).then((e) => e['hasKey']), false);

    const system = await booked('add', { requestId: 'r5', kind: 'software', name: 'Debian', version: '13' });
    assert.deepEqual(system, { id: 2, kind: 'software', name: 'Debian', seats: null, used: 0, state: 'current', isQuiet: false, updatedAt: system['updatedAt'], ...NONE, version: '13', notes: null, hasKey: false });
    assert.deepEqual(await s.post('add', { requestId: 'r6', kind: 'software', name: 'debian 13' }, { culture: 'de' }), [400, 'text/plain', 'Einen Eintrag Debian 13 gibt es schon.']);
    for (const id of [99, 'x', '1.0']) assert.deepEqual(await s.read(id), [404, null], String(id));
    assert.deepEqual(await s.post('delete', { id: 2 }), [200, null, '']);
    assert.deepEqual(await s.post('delete', { id: 2 }), [400, 'text/plain', GONE]);
    // The request that added it, sent again once somebody has deleted it
    assert.deepEqual(await s.post('add', { requestId: 'r5', kind: 'software', name: 'Debian', version: '13' }), [400, 'text/plain', GONE]);
    assert.deepEqual(await s.post('change', { ...asked, requestId: 'r7', id: 2 }), [400, 'text/plain', GONE]);
});

test('two people with the same window: what each of them reads again before it saves stays, and nobody overwrites the other unseen', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence({ endsOn: '2027-01-14' }));
    const send = async (requestId: string, updatedAt: unknown, more: Json) => s.post('change', { requestId, id, updatedAt, removeKey: false, name: 'Adobe CC', seats: 5, endsOn: '2027-01-14', ...more });
    const old = (await s.read(id))[1]!['updatedAt'];
    s.time.add(1_000);
    assert.equal((await send('a', old, { notes: 'mine' }))[0], 200);
    assert.equal((await send('b', old, { endsOn: '2028-01-14' }))[0], 400);
    const [, now] = await s.read(id);
    s.time.add(1_000);
    assert.equal((await send('c', now!['updatedAt'], { notes: now!['notes'], endsOn: '2028-01-14' }))[0], 200);
    const [, last] = await s.read(id);
    assert.deepEqual([last!['notes'], last!['endsOn']], ['mine', '2028-01-14']);
});

test('the day is that of the site: in Auckland it is the 16th already', async (t) => {
    for (const [zone, state] of [['Pacific/Auckland', 'expired'], ['UTC', 'soon']] as const) {
        const s = fixture(t, zone), id = await s.add('licence', licence({ endsOn: '2026-12-15' }));
        assert.equal((await s.read(id))[1]!['state'], state);
        assert.equal(rowsOf(await s.page()).length, state === 'expired' ? 0 : 1);
    }
});

test('who may what: every signed-in visitor reads, Admin and Manager book, and while the module is off there is nothing', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence());
    for (const roles of [...ROLES, null]) {
        assert.equal((await s.call(`/api/software/${id}`, { roles })).status, roles === null ? 403 : 200, String(roles));
        if (roles === null) assert.equal((await s.call('/Software', { roles })).status, 403);
        const books = roles === 'Admin' || roles === 'Manager';
        for (const action of ['add', 'change', 'delete']) {
            assert.equal((await s.post(action, action === 'add' ? {} : { id: 99, name: 'x' }, { roles }))[0], books ? 400 : 403, `${roles} ${action}`);
            if (books) for (const body of ['{', '[]', '{"id":"x","seats":"x"}', '{"id":1.5,"seats":1.5}']) assert.deepEqual(await s.post(action, body, { roles }), [400, JSON_TYPE, '{"error":"The request is not valid."}'], `${action} ${body}`);
        }
    }
    for (const action of ['add', 'change', 'delete']) assert.equal((await s.call(`/api/software/${action}`, { method: 'POST', body: { id } })).status, 503, `${action} without an account`);
    setting(s.file, 'module.software.enabled', 'false');
    for (const path of ['/Software', '/Software/Index', `/api/software/${id}`]) assert.equal((await s.call(path)).status, 404, path);
    for (const action of ['add', 'change', 'delete']) assert.equal((await s.post(action, { id }))[0], 404, action);
    assert.equal(s.stored().length, 1);
});

test('the page: what has not expired, the earliest end first; the search, the kind and what else is shown', async (t) => {
    const s = fixture(t);
    assert.match(textOf(await s.page()), /No software and no licences yet\. Keep which software and licences/);
    await s.add('software', software());
    await s.add('licence', licence({ version: '2026', endsOn: '2027-01-14', checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-02' }));
    await s.add('licence', licence({ name: 'Backup', seats: 1 }));
    await s.add('software', software({ version: '9', endsOn: '2022-06-30' }));
    const adobe = 'Adobe CC 2026 Licence Seats: 5 of 5 free End Jan 14, 2027 Expiring soon Next check Jan 2, 2027', debian = 'Debian 13 Software On no device End: Not entered', backup = 'Backup Licence Seats: 1 of 1 free No end', old = 'Debian 9 Software On no device End Jun 30, 2022 Expired';
    for (const [query, rows] of [
        ['', [adobe, backup, debian]], ['?show=expired', [old]], ['?show=ALL', [old, adobe, backup, debian]], ['?show=x&kind=y', [adobe, backup, debian]], ['?kind=licence', [adobe, backup]], ['?kind=Software', [debian]], ['?kind=software&show=all', [old, debian]],
        ['?q=debian%2013', [debian]], ['?q=%20CC%20', [adobe]], ['?q=2026', [adobe]], ['?q=debian&show=all', [old, debian]], ['?q=nothing', []],
    ] as const) {
        const page = await s.page(query);
        assert.deepEqual(rowsOf(page), rows, query);
        assert.ok(textOf(page).includes(rows.length === 1 ? '1 entry' : `${rows.length} entries`), query);
        assert.equal(page.includes('Nothing matches the filter.'), rows.length === 0);
        assert.equal(page.includes('>Clear filters</a>'), !['', '?show=x&kind=y'].includes(query), query);
    }
    assert.deepEqual(rowsOf(await s.page('', { lang: 'de' })), ['Adobe CC 2026 Lizenz Plätze: 5 von 5 frei Ende 14. Jan. 2027 Läuft bald ab Nächste Kontrolle 2. Jan. 2027', 'Backup Lizenz Plätze: 1 von 1 frei Unbefristet', 'Debian 13 Software Auf keinem Gerät Ende: Nicht eingetragen']);
    // What has expired and is on a device all the same stays in the list, on top; of a removed piece it does not
    const drill = s.drill('Drill', 2), unit = s.unitOf(drill, 'A');
    s.put(4, unit);
    assert.deepEqual(rowsOf(await s.page()), [old.replace('On no device', 'on 1 device'), adobe, backup, debian]);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00' WHERE Id = ?", unit);
    assert.deepEqual(rowsOf(await s.page()), [adobe, backup, debian]);
});

test('each role gets what it may do, and the window or the form the address asks for', async (t) => {
    const s = fixture(t);
    for (const count of [0, 1]) {
        for (const role of ROLES) {
            const page = await s.page('?add=licence', { role }), books = role === 'Admin' || role === 'Manager';
            for (const part of ['data-add="software"', 'data-add="licence"', 'id="softwareEditModal"', 'id="softwareDeleteModal"', 'id="software-edit"', 'id="software-key-show"', 'software-notes']) assert.equal(page.includes(part), books, `${role} ${part}`);
            assert.ok(page.includes('id="softwareViewModal"') && page.includes('id="software-on"'), role);
            for (const part of ['id="software-scan"', 'id="software-camera"', 'id="softwareVersionModal"']) assert.equal(page.includes(part), role !== 'Viewer', `${role} ${part}`);
            assert.deepEqual([block(page), scripts(page)], [{ open: null, ...(books ? { add: 'licence' } : {}) }, ['software', 'software-devices', ...(role === 'Viewer' ? [] : ['software-due']), ...(books ? ['software-form'] : [])]], role);
            assert.match(page, /<a href="\/Software" class="topnav-link active" aria-current="page">/);
        }
        await s.add('software', software({ name: `Debian ${count}` }));
    }
    assert.deepEqual(block(await s.page('?open=1&add=x')), { open: 1 });
    assert.deepEqual(block(await s.page('?open=x&add=SOFTWARE')), { open: null, add: 'software' });
});

test('markup is text everywhere, on the page and in the answers, and two of the same name are told apart in the list and in the title', async (t) => {
    const s = fixture(t), odd = '<b>"x"</script>';
    await s.add('licence', licence({ name: odd, version: odd, notes: odd, endsOn: '2027-06-30' }));
    await s.add('licence', licence({ name: odd, version: odd }));
    const page = await s.page(`?q=${encodeURIComponent(odd)}`);
    assert.ok(!page.includes(odd) && page.includes('value="&lt;b&gt;&quot;x&quot;&lt;/script&gt;"'));
    const names = [`${odd} ${odd} (End Jun 30, 2027)`, `${odd} ${odd} (No end)`];
    assert.deepEqual(rowsOf(page).map((row, i) => row.slice(0, names[i]!.length)), names);
    assert.deepEqual([(await s.read(1))[1]!['title'], (await s.read(2))[1]!['title']], names);
});
