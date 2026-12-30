// The module of the scan views (#462): what GET /api/scan/views says, what is in check and one decision about it (stock/waiting.ts and review.ts), and who may ask, on both databases (any-db.ts), and what of it is on the pages:
// the tiles and the bar for those who book, nothing of them for a Viewer or while the module is off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminalPage } from '../src/modules/terminal/view.ts';
import { html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { machines, type Fixture } from './machine-helpers.ts';
import { withOrdersOf } from './order-helpers.ts';
import { allOn, context } from './pages-helpers.ts';
import { reviews } from './review-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { answer, JSON_TYPE, setting, sql, stepApp, type Call } from './step7-helpers.ts';

const VIEWS = '/api/scan/views', USER = { [USER_HEADER]: Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url') };

test('the check places by name with what is in check there, and whether anything is in check or in a machine', async (t) => {
    const s = withOrdersOf(machines(t)), { call } = stepApp(s.file), drill = s.drill('Drill', 9);
    sql(s.file, 'DELETE FROM CheckPlaces');
    setting(s.file, 'module.scan-views.enabled', 'true');
    const says = async (): Promise<unknown> => {
        const [status, type, text] = await answer(await call(VIEWS, { roles: 'Staff' }));
        assert.deepEqual([status, type], [200, JSON_TYPE]);
        return JSON.parse(text);
    };
    assert.deepEqual(await says(), { places: [], inCheck: false, installed: false, returns: 'ask' });

    // As the names of locations are sorted, not as they were added
    const [b, a, u] = ['Workbench 2', 'returned', 'Überprüfung'].map((name) => {
        const id = s.shelf(name);
        sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', id);
        return { id, name, inCheck: 0 };
    });
    assert.deepEqual(await says(), { places: [a, u, b], inCheck: false, installed: false, returns: 'ask' });

    // What somebody has is neither, and what is set aside for an order is in check
    s.lend(drill, s.add(drill, 'D-1'), 'Kim');
    assert.deepEqual(await says(), { places: [a, u, b], inCheck: false, installed: false, returns: 'ask' });
    await s.move(list([row(drill, 1)], { locationId: a!.id, check: true }));
    assert.deepEqual(await says(), { places: [{ ...a, inCheck: 1 }, u, b], inCheck: true, installed: false, returns: 'ask' });
    // Still in check when its place is one no more, or deleted
    sql(s.file, 'DELETE FROM CheckPlaces');
    assert.deepEqual(await says(), { places: [], inCheck: true, installed: false, returns: 'ask' });

    const tower = s.machine('Tower', 'T1'), record = s.install(s.drill('RAM', 2), tower.ref);
    assert.deepEqual(await says(), { places: [], inCheck: true, installed: true, returns: 'ask' });
    // A part that was lost in it is not in it any more
    sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 1, CheckedInAt = ? WHERE Id = ?', '2026-12-02 08:00:00', record);
    assert.deepEqual(await says(), { places: [], inCheck: true, installed: false, returns: 'ask' });
});

test('the setting what happens to returned items is said as it is; without one, and with one that nobody can choose, it asks', async (t) => {
    const s = machines(t), { call } = stepApp(s.file);
    setting(s.file, 'module.scan-views.enabled', 'true');
    const returns = async (): Promise<unknown> => (await (await call(VIEWS, { roles: 'Staff' })).json() as { returns: unknown }).returns;
    assert.equal(await returns(), 'ask');
    for (const [stored, said] of [['stock', 'stock'], ['check', 'check'], ['ask', 'ask'], ['', 'ask'], ['Stock', 'ask'], ['repair', 'ask']] as const) {
        setting(s.file, 'module.scan-views.returns', stored);
        assert.equal(await returns(), said, stored);
    }
});

test('only who may book gets an answer, and nobody while the module is off, which it is at first', async (t) => {
    const s = machines(t), { call } = stepApp(s.file), status = async (roles: string): Promise<number> => (await call(VIEWS, { roles })).status;
    for (const role of ['Admin', 'Manager', 'Staff']) assert.equal(await status(role), 404, role);
    setting(s.file, 'module.scan-views.enabled', 'true');
    for (const role of ['Admin', 'Manager', 'Staff']) assert.equal(await status(role), 200, role);
    assert.equal(await status('Viewer'), 403);
});

test('what is in check and one decision about it: who may, with what, and never while the module is off', async (t) => {
    const s = reviews({ ...machines(t) } as Fixture), { call } = stepApp(s.file), drill = s.drill('Drill', 5), WAITING = '/api/scan/waiting', REVIEW = '/api/scan/review';
    await s.hold(drill, 2);
    const send = async (body: unknown, more: Call = {}): Promise<[number, string | null, string]> => answer(await call(REVIEW, { method: 'POST', roles: 'Staff', headers: USER, body, ...more }));
    const body = () => s.body(s.one(drill), { quantity: 1 }), before = s.everything();
    for (const roles of ['Admin', 'Manager', 'Staff']) for (const [status, type, text] of [await answer(await call(WAITING, { roles })), await send(body(), { roles })]) assert.deepEqual([status, type, text], [404, null, ''], roles);
    setting(s.file, 'module.scan-views.enabled', 'true');
    assert.deepEqual([(await call(WAITING, { roles: 'Viewer' })).status, (await send(body(), { roles: 'Viewer' }))[0]], [403, 403]);
    for (const wrong of ['{', '[]', {}, { ...body(), quantity: 'x' }, { ...body(), quantity: 2 ** 31 }, { ...body(), notes: 5 }]) assert.equal((await send(wrong))[0], 400, JSON.stringify(wrong));
    assert.deepEqual(await send({ ...body(), result: 'maybe' }), [400, 'text/plain', 'The request is not valid.']);
    assert.equal(s.everything(), before);

    for (const roles of ['Admin', 'Manager', 'Staff']) {
        const [status, type, text] = await answer(await call(WAITING, { roles }));
        assert.deepEqual([status, type, JSON.parse(text)], [200, JSON_TYPE, s.all()], roles);
    }
    const of = async (query: string): Promise<[number, unknown]> => { const res = await call(WAITING + query); return [res.status, res.status === 200 ? ((await res.json()) as { total: number }).total : null]; };
    assert.deepEqual([await of(`?item=${drill}`), await of('?item=99'), await of('?item=x'), await of('?item=')], [[200, 1], [200, 0], [400, null], [400, null]]);

    // The answer of a release is that of any other return, and the same request again gets it again
    const input = body(), [status, type, text] = await send(input), said = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual([status, type, said['itemName'], said['quantity'], said['checkedInAt'] !== null], [200, JSON_TYPE, 'Drill', 1, true]);
    assert.deepEqual(await send(input), [status, type, text]);
    assert.deepEqual([s.one(drill).quantity, s.available(drill)], [1, 4]);
    const [bad, , noted] = await send(s.body(s.one(drill), { result: 'bad', notes: 'Fan' }));
    assert.deepEqual([bad, (JSON.parse(noted) as { notes: string }).notes, s.available(drill)], [200, 'Fan', 4]);
    // A sentence that is refused is in the language of who asks
    assert.deepEqual(await send({ ...input, requestId: 'other', recordId: 999 }, { culture: 'de' }), [400, 'text/plain', 'Nicht mehr in Prüfung.']);
});

test('the tiles, the bar and their scripts are with those who book, once each; a Viewer and a page with the module off have none', () => {
    const own = /scan-(?:tiles|bar|back|views|lines|out|in|review|switch|now)\b/g;
    for (const lang of ['en', 'de']) {
        const names = lang === 'en' ? ['Check Out', 'Check In', 'Review', 'Everything', 'Parts', 'Parts and software'] : ['Ausleihen', 'Zurückgeben', 'Prüfen', 'Alles', 'Teile', 'Teile und Software'];
        for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) for (const off of [null, 'scan-views']) {
            const options = { lang, user: {}, roles: [role], modules: allOn(off) };
            const pages = { window: layout(context(options), { title: 'x', active: null, body: html`<p>x</p>` }).toString(), ...(role === 'Viewer' ? {} : { terminal: terminalPage(context(options)).toString() }) };
            for (const [name, page] of Object.entries(pages)) {
                const at = `${name} ${lang} ${role} ${off}`;
                if (off !== null || role === 'Viewer') { assert.deepEqual([...page.replace(/"scan-views":(?:true|false)/, '').matchAll(own)].map(([found]) => found), [], at); continue; }
                const tiles = page.slice(page.indexOf('id="scan-tiles"'), page.indexOf('id="scan-bar"'));
                assert.deepEqual([...tiles.matchAll(/data-view="([a-z]+)"[^>]*>.*?<span>([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]), [['out', names[0]], ['in', names[1]], ['review', names[2]], ['parts', names[name === 'window' ? 5 : 4]], ['everything', names[3]]], at);
                for (const id of ['scan-views', 'scan-tiles', 'scan-bar', 'scan-back', 'scan-now']) assert.equal(page.split(`id="${id}"`).length, 2, `${at} ${id}`);
                assert.deepEqual([...page.matchAll(/src="\/js\/(scan-(?:views|lines|out|in|review|parts|switch))\.js/g)].map((m) => m[1]), ['scan-views', 'scan-lines', 'scan-out', 'scan-in', 'scan-review', 'scan-parts', 'scan-switch'], at);
            }
        }
    }
});
